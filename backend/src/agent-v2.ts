// backend/agent-v2.ts
import { TOOLS, Tool } from './tools.js';
import { isSystemMessage } from './llm.js';
import { extractIssueFromSR, buildSlackQuery, shouldUseSlack } from './issue-extractor.js';
// Add Groq import
import { Groq } from 'groq-sdk';

// After existing imports, add Groq initialization
const GROQ_API_KEY = process.env.GROQ_API_KEY;
const GROQ_MODEL = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';
const groq = GROQ_API_KEY ? new Groq({ apiKey: GROQ_API_KEY }) : null;

// Module-level cache: survives across Agent instances (new Agent per request in server.ts)
// Expires after 30 minutes so fresh SR messages are picked up
const srAnalysisCache = new Map<string, { analysis: SRAnalysis; expiresAt: number }>();


interface AgentStep {
    thought: string;
    tool?: string;
    toolInput?: any;
    observation?: any;
    answer?: string;
}

interface AgentContext {
    srNumber: string;
    title: string;
    product: string;
    severity?: string;
    status?: string;
    messages: any[];
    files: any[];
    gathered: Record<string, any>;
}

interface PlanAction {
    tool: string;
    parameters: any;
    reason: string;
}

interface AgentPlan {
    summary: string;
    actions: PlanAction[];
}

interface SRAnalysis {
    architecture: string;
    errorChain: string;
    failurePattern: string;
    whatWasTried: string;
    hypothesis: string;
    specificSearchQuery: string;
    keyFacts: string[];
    whyPreviousFixFailed?: string;
    specificFix?: string;
}

type QuestionStyle = 'DIRECT_ANSWER' | 'RESEARCH' | 'TEMPLATE_FILL' | 'CONVERSATIONAL' | 'LIST_REQUEST' | 'REFINEMENT';

export class Agent {
    private srData: any;
    private maxSteps: number = 10;
    private steps: AgentStep[] = [];
    private ollamaUrl: string;
    private ollamaModel: string;
    private userSelectedProduct?: string;
    private useGroq: boolean = false;
    private _cachedSearchQuery: string | null = null;
    private _srAnalysis: SRAnalysis | null = null;
    private chatHistory: Array<{role: string, content: string}> = [];
    private _synthesisLogged: boolean = false;

    constructor(srData: any) {
        this.srData = srData;
        this.ollamaUrl = process.env.OLLAMA_URL || 'http://localhost:11434';
        this.ollamaModel = process.env.OLLAMA_MODEL || 'gemma3:latest';
    }


    async run(
        question: string,
        onThought: (thought: string) => void,
        onToolUse: (tool: string, input: any) => void,
        onResult: (result: any) => void,
        userSelectedProduct?: string,
        useGroq: boolean = false,
        chatHistory: Array<{role: string, content: string}> = []
    ): Promise<string> {
        try {
            this.userSelectedProduct = userSelectedProduct;
            this.useGroq = useGroq;
            this.chatHistory = chatHistory;
            this._synthesisLogged = false;
            console.log(`[Agent] Running with model: ${useGroq ? 'Groq' : 'Ollama'}`);

            // ── STEP 0: Classify FIRST — before preAnalyze, before planning ──────────
            const style = this.classifyQuestion(question);
            console.log(`[Agent] Question style: ${style}`);

            // ── STEP 1: Short-circuit non-research questions immediately ─────────────
            if (style === 'CONVERSATIONAL') {
                onThought('💬 Answering from conversation...');
                return this.handleConversational(question);
            }

            if (style === 'REFINEMENT') {
                onThought('✏️ Refining previous answer...');
                return await this.handleRefinement(question);
            }

            onThought("🔬 Reading full SR timeline...");
            await this.delay(200);

            // Step 0: Deep-read the SR conversation to form a hypothesis before planning
            const analysis = await this.preAnalyze();
            this._cachedSearchQuery = analysis.specificSearchQuery; // seed query cache with hypothesis-derived query
            onThought(`💡 ${analysis.hypothesis}`);
            await this.delay(200);

            // ── STEP 2: For LIST and DIRECT questions — answer from pre-analysis only ─
            if (style === 'LIST_REQUEST') {
                onThought('📋 Extracting from SR data...');
                return this.handleListRequest(question, analysis);
            }

            if (style === 'DIRECT_ANSWER') {
                const hasSpecificFix = (analysis.specificFix || '').length > 20;
                if (hasSpecificFix) {
                    onThought('✅ Found answer in SR analysis');
                    return this.handleDirectAnswer(question, analysis);
                }
                // Fall through to research if no specific fix cached
                console.log('[Agent] DIRECT_ANSWER but no specificFix cached — falling through to research');
            }

            // ── STEP 3: RESEARCH and TEMPLATE_FILL reach full tool execution ─────────
            // Step 1: Plan what tools are needed
            const plan = await this.planActions(question, userSelectedProduct);
            onThought(`📋 ${plan.summary}`);
            await this.delay(300);

            // Build context with all SR data
            let context: AgentContext = {
                srNumber: this.srData.sr_number,
                title: this.srData.title || 'Untitled',
                product: this.srData.product || 'Unknown',
                severity: this.srData.severity,
                status: this.srData.status,
                messages: this.srData.messages || [],
                files: this.srData.files || [],
                gathered: {}
            };

            // Step 2a: Detect Slack links already posted in SR — inject directly, skip search
            const slackPattern = /https:\/\/[a-z-]+\.slack\.com\/archives\/[A-Z0-9]+\/p\d+/g;
            const slackLinkMsgs = (context.messages as any[]).filter(m =>
                slackPattern.test(m.content_text || '')
            );
            slackPattern.lastIndex = 0; // reset after test()

            if (slackLinkMsgs.length > 0) {
                const allMessages = this.srData.messages || [];
                const links = slackLinkMsgs.flatMap(m => {
                    const urls = (m.content_text || '').match(slackPattern) || [];
                    return urls.map((url: string) => {
                        const strippedText = (m.content_text || '')
                            .replace(url, '')
                            .replace(/https?:\/\/\S+/g, '')
                            .trim();

                        let contextText = strippedText;
                        if (strippedText.length < 30) {
                            const msgIndex = allMessages.findIndex(
                                (x: any) => (x.content_text || '').includes(url)
                            );
                            const candidates = [allMessages[msgIndex - 1], allMessages[msgIndex + 1]]
                                .filter(Boolean)
                                .filter((x: any) =>
                                    !isSystemMessage(x) &&
                                    (x.content_text || '').trim().length > 40
                                )
                                .sort((a: any, b: any) =>
                                    (b.content_text || '').length - (a.content_text || '').length
                                );
                            contextText = candidates[0]
                                ? `"${(candidates[0].content_text || '').substring(0, 300).trim()}"`
                                : 'Engineer posted this Slack thread while investigating the SR';
                        }

                        return {
                            url,
                            channel: url.match(/archives\/([A-Z0-9]+)/)?.[1] ?? 'unknown',
                            postedBy: m.author || 'unknown',
                            text: contextText.substring(0, 300)
                        };
                    });
                });

                console.log(`[Agent] Found ${links.length} Slack link(s) in SR — skipping search`);
                onThought(`💬 Found existing Slack discussion linked in SR`);
                context.gathered['search_slack'] = {
                    success: true,
                    data: { query: '(linked in SR)', found: links.length, messages: links }
                };
                plan.actions = plan.actions.filter((a: any) => {
                    if (a.tool === 'search_slack') {
                        console.log('[Agent] Skipping search_slack — link already found in SR');
                        return false;
                    }
                    return true; // keep search_web, search_timeline, etc.
                });
            }

            // Step 2b: Execute tools in sequence
            for (const action of plan.actions) {
                const tool = TOOLS.find(t => t.name === action.tool);
                if (!tool) {
                    console.warn(`[Agent] Tool not found: ${action.tool}`);
                    onThought(`⚠️ Tool ${action.tool} not found, skipping...`);
                    continue;
                }

                onThought(`🔧 ${action.reason || `Using ${action.tool}`}...`);
                onToolUse(action.tool, action.parameters);
                await this.delay(200);

                // Validate required params are non-empty before calling tool
                const missingOrEmpty = tool.parameters.required?.filter((key: string) => {
                    const val = action.parameters[key];
                    return val === undefined || val === null || String(val).trim() === '';
                });
                if (missingOrEmpty && missingOrEmpty.length > 0) {
                    console.warn(`[Agent] Skipping ${action.tool} — required params empty: ${missingOrEmpty.join(', ')}`);
                    onThought(`⚠️ Skipping ${action.tool} — LLM didn't provide a search query, will use SR data directly`);
                    context.gathered[action.tool] = { failed: true, error: `Required params missing/empty: ${missingOrEmpty.join(', ')}` };
                    continue;
                }

                try {
                    console.log(`\n${'─'.repeat(60)}\n[Tool INPUT] ${action.tool}\n${JSON.stringify(action.parameters, null, 2)}\n${'─'.repeat(60)}`);
                    const result = await tool.execute(action.parameters, context);
                    context.gathered[action.tool] = result;
                    console.log(`[Tool OUTPUT] ${action.tool} → ${this.summarizeToolResult(action.tool, result)}`);

                    // Check if result has error
                    if (result.error) {
                        onThought(`⚠️ ${action.tool}: ${result.error}`);
                    } else {
                        // Show contextual success message
                        if (action.tool === 'search_slack' && result.found) {
                            onThought(`✅ Found ${result.found} relevant Slack discussions`);
                        } else {
                            onThought(`✅ ${action.tool} complete`);
                        }
                    }

                    // If it's a UI component, send it to frontend
                    if (action.tool === 'display_component') {
                        onResult(result);
                    }

                    await this.delay(300);
                } catch (error: any) {
                    console.error(`[Agent] Tool ${action.tool} error:`, error);
                    const isNetworkErr = error.message?.includes('Timeout') || error.message?.includes('fetch') || error.message?.includes('ECONNREFUSED');
                    onThought(`⚠️ ${action.tool} unavailable (${isNetworkErr ? 'network offline' : error.message})`);
                    context.gathered[action.tool] = { failed: true, error: error.message };
                }
            }

            // Step 3: If all external tools failed, run local fallbacks
            const hasUsefulData = Object.values(context.gathered).some(
                (r: any) => r && !r.failed && !r.error
            );

            if (!hasUsefulData) {
                console.log('[Agent] All external tools failed — running local fallback tools');
                onThought('🔄 External tools unavailable, analyzing SR data directly...');

                const localFallbacks = ['get_sr_summary', 'search_timeline', 'extract_technical_details'];
                for (const toolName of localFallbacks) {
                    const tool = TOOLS.find(t => t.name === toolName);
                    if (!tool) continue;
                    try {
                        const params = toolName === 'search_timeline'
                            ? { query: question, sr_number: context.srNumber }
                            : { include_timeline: true };
                        const result = await tool.execute(params, context);
                        if (result && !result.error) {
                            context.gathered[toolName] = result;
                            console.log(`[Agent] ✅ Local fallback ${toolName} succeeded`);
                        }
                    } catch (e: any) {
                        console.warn(`[Agent] Local fallback ${toolName} also failed:`, e.message);
                    }
                }
            }

            // Step 4: Synthesize final answer
            onThought("✨ Synthesizing answer...");
            await this.delay(200);

            const answer = await this.synthesizeAnswer(question, context);

            return answer;
        } catch (error: any) {
            console.error('[Agent] Run error:', error);
            onThought(`❌ Agent error: ${error.message}`);
            return `I encountered an error while processing your question: ${error.message}`;
        }
    }

    // Returns only meaningful SR messages, filtered using llm.ts's battle-tested logic
    private getCleanMessages(): any[] {
        return (this.srData.messages || []).filter((m: any) => {
            if (isSystemMessage(m)) return false;
            return (m.content_text || '').trim().length > 40;
        });
    }

    // ── Short-circuit handler: conversational questions ───────────────────────
    private handleConversational(question: string): string {
        const q = question.toLowerCase().trim();

        // "what did I ask / what was my last question"
        if (/what did (i|we)|what was (my|the) (last|previous)/i.test(q)) {
            const lastUser = [...this.chatHistory]
                .reverse()
                .find(h => h.role === 'user' && h.content.trim() !== question.trim());
            return lastUser
                ? `Your last question was:\n\n> "${lastUser.content.substring(0, 400)}"`
                : "I don't have any previous questions in this session.";
        }

        // "what are we talking about / what is this about"
        if (/what are we (talking|discussing)|what('s| is) this (about|regarding)/i.test(q)) {
            const cached = srAnalysisCache.get(this.srData.sr_number);
            if (cached) {
                return `We're working on SR **${this.srData.sr_number}** — ` +
                    `${this.srData.product || 'Oracle product'} issue.\n\n` +
                    `**Core problem:** ${cached.analysis.hypothesis}\n\n` +
                    `**Error chain:** ${cached.analysis.errorChain}`;
            }
            return `We're working on SR **${this.srData.sr_number}** — ` +
                `${this.srData.title || this.srData.product || 'Oracle product issue'}.`;
        }

        // Generic: return last assistant response or a simple acknowledgement
        const lastAssistant = [...this.chatHistory].reverse().find(h => h.role === 'assistant');
        if (lastAssistant) return lastAssistant.content.substring(0, 600);
        return "I'm here to help with SR analysis. What would you like to know?";
    }

    // ── Short-circuit handler: list requests from pre-analysis ────────────────
    private handleListRequest(question: string, analysis: SRAnalysis): string {
        const q = question.toLowerCase();

        if (/changes tried|fixes tried|what was tried|what (has|was) applied/i.test(q)) {
            const tried = analysis.whatWasTried;
            if (!tried || tried === 'None mentioned') {
                return `No changes have been applied yet in this SR according to the timeline.`;
            }
            return `**Changes tried so far:**\n\n- ${tried}\n\n` +
                `${analysis.whyPreviousFixFailed ? `None resolved it — ${analysis.whyPreviousFixFailed}.` : ''}`;
        }

        if (/errors|error codes|what errors/i.test(q)) {
            const errors = analysis.errorChain?.split('→').map((e: string) => `- ${e.trim()}`).join('\n')
                || '- No specific errors extracted';
            return `**Errors in this SR:**\n\n${errors}`;
        }

        if (/key facts|important (details|info)|what do we know/i.test(q)) {
            const facts = (analysis.keyFacts || []).map((f: string) => `- ${f}`).join('\n')
                || '- No key facts extracted';
            return `**Key facts from SR ${this.srData.sr_number}:**\n\n${facts}`;
        }

        // Generic: return key facts
        const facts = (analysis.keyFacts || []).map((f: string) => `- ${f}`).join('\n');
        return `**From SR ${this.srData.sr_number}:**\n\n${facts || '- Run a deeper analysis to extract details.'}`;
    }

    // ── Short-circuit handler: direct factual answer from pre-analysis ────────
    private handleDirectAnswer(_question: string, analysis: SRAnalysis): string {
        const specificFix = analysis.specificFix || '';
        return `${specificFix}\n\n*Based on: ${analysis.hypothesis}*`;
    }

    // ── Short-circuit handler: refinement (reformat previous answer) ──────────
    private async handleRefinement(question: string): Promise<string> {
        const lastAssistant = [...this.chatHistory].reverse().find(h => h.role === 'assistant');
        if (!lastAssistant) return "No previous answer to refine.";

        const prompt = `The engineer's previous answer was:
${lastAssistant.content.substring(0, 3000)}

Their new request: "${question}"

Fulfill this request using ONLY the content from the previous answer above.
Do not add new information. Do not search anything. Just reformat or extract what was asked.
If they asked for "only the template" — return only the filled template section, cleanly formatted.`;

        try {
            if (this.useGroq && groq) {
                const res = await groq.chat.completions.create({
                    model: GROQ_MODEL,
                    messages: [{ role: 'user', content: prompt }],
                    temperature: 0,
                    max_tokens: 800
                });
                return res.choices[0]?.message?.content?.trim() || lastAssistant.content.substring(0, 600);
            } else {
                const res = await fetch(`${this.ollamaUrl}/api/generate`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        model: this.ollamaModel,
                        prompt,
                        stream: false,
                        options: { temperature: 0, num_predict: 800 }
                    })
                });
                if (res.ok) {
                    const data = await res.json() as any;
                    return data.response?.trim() || lastAssistant.content.substring(0, 600);
                }
            }
        } catch (e: any) {
            console.warn('[Agent] Refinement LLM call failed:', e.message);
        }
        return lastAssistant.content.substring(0, 600);
    }

    // Classify the engineer's question to pick the right synthesis style
    private classifyQuestion(question: string): QuestionStyle {
        const q = question.toLowerCase().trim();

        // Template fill — has multiple <placeholder> fields
        if ((question.match(/<[^>]+>/g) || []).length >= 2) return 'TEMPLATE_FILL';
        if (question.includes('<') && (
            /fill|template|escalation|who:/i.test(question) ||
            question.split('\n').length > 4
        )) return 'TEMPLATE_FILL';

        // Refinement — reformat/extract from previous answer (check BEFORE conversational)
        if (/^(can you |please |just |only )?(only |just )?(return|show|give|send|output|extract|provide)\b/i.test(q) &&
            /template|table|list|summary|output|filled|above|previous/i.test(q)
        ) return 'REFINEMENT';
        if (/^(format|reformat|clean up|fix the format)\b/i.test(q)) return 'REFINEMENT';
        if (/without.*(explanation|analysis|root cause|extra|sources)/i.test(q)) return 'REFINEMENT';
        if (/just the (template|table|list|summary|output)/i.test(q)) return 'REFINEMENT';

        // Conversational — must catch BEFORE research patterns
        if (/^(what did (i|we)|thanks|thank you|ok\b|okay\b|got it|understood|makes sense)/i.test(q)) return 'CONVERSATIONAL';
        if (/^(what was my|remind me|recall|repeat what)/i.test(q)) return 'CONVERSATIONAL';
        if (/^(who is|when did|what('s| is) this (about|regarding))/i.test(q)) return 'CONVERSATIONAL';
        if (/^what are we (talking|discussing)/i.test(q)) return 'CONVERSATIONAL';
        if (/^(can you explain that|elaborate on that|what do you mean)/i.test(q)) return 'CONVERSATIONAL';
        if (/^(summarize|summary of) (this |our |the )?(conversation|chat|session)/i.test(q)) return 'CONVERSATIONAL';

        // List request
        if (/^(list|show me|what are (all |the )|give me (all|the)|enumerate|show all)/i.test(q)) return 'LIST_REQUEST';
        if (/^what (changes|errors|fixes|steps) (were|have been|did)/i.test(q)) return 'LIST_REQUEST';

        // Direct answer — specific param/setting/value question
        if (/^(which (exact |specific )?(param|timeout|setting|config|value)|what (value|param|setting|config|timeout))/i.test(q) &&
            !/resolution|investigate|root cause|find/i.test(q)
        ) return 'DIRECT_ANSWER';
        if (/^(how (do i|to|should i) (set|change|configure|update)|what (should i|do i need to) (set|change|configure))/i.test(q)) return 'DIRECT_ANSWER';
        if (/^(tell me (the |just |only )?(exact|specific)|give me (the |just |only )?(exact|specific))/i.test(q)) return 'DIRECT_ANSWER';

        // Research / deep investigation — default for action words
        if (/\b(find|search|investigate|resolution|solution|resolve|suggest a fix|root cause|diagnose|analyze)\b/i.test(q)) return 'RESEARCH';

        // Default: short questions = direct, long = research
        return q.split(/\s+/).length <= 10 ? 'DIRECT_ANSWER' : 'RESEARCH';
    }

    // Build style-specific synthesis prompt
    private buildSynthesisPrompt(
        question: string,
        style: QuestionStyle,
        analysis: SRAnalysis,
        validGathered: string,
        historyContext: string
    ): string {
        const srSnapshot = `SR: ${this.srData.sr_number} | Product: ${this.srData.product} | Status: ${this.srData.status}
Error chain: ${analysis.errorChain}
Key facts: ${(analysis.keyFacts || []).join(' | ')}
What was tried: ${analysis.whatWasTried}`;

        switch (style) {
            case 'DIRECT_ANSWER':
                return `You are a senior Oracle engineer. Answer this question directly and concisely.

SR CONTEXT:
${srSnapshot}
Pre-diagnosis: ${analysis.hypothesis}
Why previous fix failed: ${analysis.whyPreviousFixFailed || 'N/A'}
Specific fix identified: ${analysis.specificFix || 'N/A'}

${historyContext}

SEARCH RESULTS (use only if directly relevant):
${validGathered || 'No search results.'}

QUESTION: "${question}"

RULES:
- Answer the question directly. If they ask "which parameter" — list the parameters and values.
- No headers unless genuinely needed. No "Root Cause" section unless asked.
- 2-5 sentences max for simple questions.
- If the answer is a config value, lead with it: "Set jdbc.MaxConnectionReuseTime=600 in pool.xml"
- Only cite sources if they directly answer the question.`;

            case 'RESEARCH':
                return `You are a senior Oracle Support engineer writing a diagnosis for a colleague on SR ${this.srData.sr_number}.
- Product: ${this.srData.product} | Status: ${this.srData.status}
- Title: ${this.srData.title}

${historyContext}

## WHAT YOU ALREADY DIAGNOSED (use as your foundation):
- Error chain: ${analysis.errorChain}
- Failure pattern: ${analysis.failurePattern}
- What was tried: ${analysis.whatWasTried}
- Why that fix didn't work: ${analysis.whyPreviousFixFailed || 'N/A'}
- Root cause hypothesis: ${analysis.hypothesis}
- Specific fix identified: ${analysis.specificFix || 'See next steps'}
- Key evidence: ${(analysis.keyFacts || []).map((f: string) => `• ${f}`).join('\n')}

## ENGINEER'S QUESTION
"${question}"

## SEARCH RESULTS (ONLY cite sources from this section — never invent sources):
${validGathered || 'No search results.'}

## STRICT SOURCE RULES
You MUST only cite Slack threads or web links that appear in the SEARCH RESULTS section above.
If no Slack results were found, write "No relevant Slack discussions found" — do NOT invent channel names or thread snippets.
If a URL is not in the search results, do NOT write it. False sources cause real damage to support engineers.

## FORMAT YOUR ANSWER AS:

**Root Cause** — 1-2 sentences, use exact error codes and values from the diagnosis above

**Why the current fix didn't work** — specific reason tied to the actual error

**Specific Fix** — exact parameter names and values, not "consider adjusting X"

**Evidence** — the single most important log line or message that proves the root cause

**Sources** — ONLY from search results above. Format: 📌 #channel | quote → [link] or 🌐 [Title](url). If none, write "No external sources found."

**Bug ID**: If a Bug ID appears in search results, highlight it as the likely root cause.

Max 350 words. No generic filler.

Response:`;

            case 'LIST_REQUEST':
                return `You are a senior Oracle engineer. The engineer wants a list.

SR CONTEXT:
${srSnapshot}

${historyContext}

SEARCH RESULTS:
${validGathered || 'No search results.'}

QUESTION: "${question}"

RULES:
- Return a clean bullet list or numbered list
- Each item must be specific to THIS SR — not generic
- No paragraphs, no headers, no root cause analysis
- Lead with the most important item`;

            case 'CONVERSATIONAL':
                return `You are a helpful Oracle support assistant in a conversation.

${historyContext}

The engineer said: "${question}"

Respond naturally and briefly. 1-3 sentences max.
If they're asking about something from the conversation history, answer from that.
Do not run analysis. Do not cite sources. Just converse.`;

            default:
                return `Answer this question about Oracle SR ${this.srData.sr_number}:
"${question}"

Context: ${analysis.hypothesis}
${historyContext}
${validGathered}`;
        }
    }

    // Single-shot LLM call to generate a precise search query from real SR content
    private async generateSearchQuery(): Promise<string> {
        if (this._cachedSearchQuery) return this._cachedSearchQuery;

        const cleanMessages = this.getCleanMessages();
        const conversationSnippet = cleanMessages
            .slice(0, 8)
            .map((m: any) => {
                const role = (m.author || '').includes('@oracle.com') ? 'ENGINEER' : 'CUSTOMER';
                return `[${role}]: ${(m.content_text || '').substring(0, 300).trim()}`;
            })
            .join('\n---\n');

        const prompt = `You are an Oracle Support engineer generating a Slack search query.

ORACLE SR CONTEXT:
- Product: ${this.srData.product || 'Unknown'}
- Title: ${this.srData.title || 'Unknown'}

ACTUAL SR CONVERSATION:
${conversationSnippet || 'No messages available'}

OUTPUT RULES (STRICT):
- Output ONLY 3-5 technical keywords as a search query
- Focus on what the CUSTOMER cannot do or what is broken
- Use Oracle product/feature names where applicable
- NO sentences, NO punctuation, NO explanations, NO quotes
- Example good output: rename label redwood visual builder
- Example bad output: "service request messages" or "number4 start date"

YOUR QUERY:`;

        try {
            let raw = '';
            if (this.useGroq && groq) {
                const res = await groq.chat.completions.create({
                    model: GROQ_MODEL,
                    messages: [{ role: 'user', content: prompt }],
                    temperature: 0,
                    max_tokens: 25,
                });
                raw = res.choices[0]?.message?.content?.trim() || '';
            } else {
                const res = await fetch(`${this.ollamaUrl}/api/generate`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        model: this.ollamaModel,
                        prompt,
                        stream: false,
                        options: { temperature: 0, num_predict: 25 }
                    })
                });
                if (res.ok) {
                    const data = await res.json() as any;
                    raw = data.response?.trim() || '';
                }
            }

            const words = raw.split(/\s+/).filter((w: string) => w.length > 0);
            const isGarbage = (
                words.length < 2 || words.length > 7 ||
                /\d{2}\/\d{2}\/\d{4}/.test(raw) ||
                /number\d+|sr\s*\d+|start\s*date/i.test(raw) ||
                /^(search|find|look|get|show)/i.test(raw)
            );

            if (!isGarbage) {
                console.log(`[Agent] ✅ Generated search query: "${raw}"`);
                this._cachedSearchQuery = raw;
                return raw;
            }
            console.warn(`[Agent] ⚠️ Query failed validation: "${raw}" — using title fallback`);
        } catch (e: any) {
            console.warn('[Agent] generateSearchQuery failed:', e.message);
        }

        // Fallback: strip noise from SR title
        const titleWords = (this.srData.title || '')
            .toLowerCase()
            .replace(/\b(please|review|sr|service|request|oracle|issue|problem|the|a|an|in|on|at|for|with|to|of)\b/g, '')
            .replace(/\s+/g, ' ').trim()
            .split(' ')
            .filter((w: string) => w.length > 3)
            .slice(0, 5);

        const fallback = titleWords.join(' ') || 'Oracle Fusion extension';
        this._cachedSearchQuery = fallback;
        console.log(`[Agent] Using title fallback query: "${fallback}"`);
        return fallback;
    }

    // Two-call pre-analysis: Call 1 extracts raw facts, Call 2 diagnoses from those facts
    private async preAnalyze(): Promise<SRAnalysis> {
        // Check module-level cache first (survives across Agent instances)
        const cacheKey = this.srData.sr_number;
        const cached = srAnalysisCache.get(cacheKey);
        if (cached && cached.expiresAt > Date.now()) {
            console.log(`[Agent] Using cached pre-analysis for ${cacheKey}`);
            this._srAnalysis = cached.analysis;
            return cached.analysis;
        }
        if (this._srAnalysis) return this._srAnalysis;

        // Bug 1 fix: normalize LLM responses that may return objects instead of arrays
        const normalizeArray = (val: any): string[] => {
            if (Array.isArray(val)) return val.map(String);
            if (val && typeof val === 'object') return Object.entries(val).map(([k, v]) => `${k}=${v}`);
            if (typeof val === 'string' && val.trim()) return [val];
            return [];
        };

        const cleanMessages = this.getCleanMessages();
        // Bug 2 fix: truncate stack traces to avoid token limit exceeded
        const fullConversation = cleanMessages
            .map((m: any) => {
                const role = (m.author || '').includes('@oracle.com') ? '🔧 ENGINEER' : '👤 CUSTOMER';
                const raw = m.content_text || '';
                // Find first line that looks like a stack frame and cut there
                const stackStart = raw.search(/\n\s+at [\w$.]+\s*\(|\n\s+at [\w$.]+\s+\(|Exception in thread|Caused by:/);
                const content = stackStart > 150
                    ? raw.substring(0, stackStart) + '\n[stack trace truncated]'
                    : raw;
                return `[${m.timestamp || 'N/A'}] ${role}:\n${content.substring(0, 800)}`;
            })
            .join('\n\n---\n\n');

        // ── Call 1: Pure extraction — transcriptionist, not diagnostician ──
        const extractPrompt = `Extract ONLY facts from this SR conversation. No interpretation.

CONVERSATION:
${fullConversation}

Output JSON:
{
  "exactErrors": ["exact error codes and details, e.g. ORA-12170 TCPS timeout 1500ms host X"],
  "exactTimestamps": ["timestamped events, e.g. 2026-02-26T19:43 all 3 VMs hit UCP-29"],
  "exactConfigValues": ["config values mentioned, e.g. jdbc.MaxLimit was 1500 changed to 300"],
  "simultaneousEvents": "did multiple systems fail at the same time? exact timestamps and system names",
  "changesApplied": ["what was actually changed and when"],
  "engineerDiagnosis": "exact quote of the engineer's assessment if any",
  "customerObservations": ["exact quotes of what the customer observed"]
}`;

        // ── Call 2: Diagnosis based on extracted facts ──
        const diagnosisPrompt = (facts: string) => `You are a senior engineer specializing in ${this.srData.product || 'Oracle products'}.
Given these EXTRACTED FACTS from a support case:
${facts}

Product: ${this.srData.product}
Title: ${this.srData.title}

Diagnose specifically:
1. Does the failure pattern (timing, which systems failed) indicate a network event or gradual resource exhaustion?
2. Why would the changes already applied NOT fix the root cause?
3. What is the specific root cause based on the facts?
4. What exact config parameters or steps would fix this? (names and values)

Output JSON:
{
  "failurePattern": "specific pattern with evidence from the facts",
  "hypothesis": "specific root cause — not generic, reference exact error/config values",
  "whyPreviousFixFailed": "specific reason why the changes already tried didn't work",
  "specificFix": "exact parameter names and values or steps to resolve",
  "specificSearchQuery": "5-7 word query targeting this exact hypothesis",
  "keyFacts": ["3-5 most important facts that prove this diagnosis"]
}`;

        const callLLM = async (prompt: string, maxTokens: number): Promise<string> => {
            if (this.useGroq && groq) {
                const res = await groq.chat.completions.create({
                    model: GROQ_MODEL,
                    messages: [{ role: 'user', content: prompt }],
                    temperature: 0,
                    max_tokens: maxTokens,
                    response_format: { type: 'json_object' }
                });
                return res.choices[0]?.message?.content || '{}';
            } else {
                const res = await fetch(`${this.ollamaUrl}/api/generate`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        model: this.ollamaModel,
                        prompt,
                        stream: false,
                        format: 'json',
                        options: { temperature: 0, num_predict: maxTokens, num_ctx: 16384 }
                    })
                });
                if (res.ok) return ((await res.json()) as any).response || '{}';
                return '{}';
            }
        };

        try {
            const extractedRaw = await callLLM(extractPrompt, 1200);
            console.log('[Agent] Extracted facts:', extractedRaw);
            const facts = JSON.parse(extractedRaw);

            // Bug 1 fix: normalize fields that LLM may return as objects instead of arrays
            const exactErrors = normalizeArray(facts.exactErrors);
            const exactConfigValues = normalizeArray(facts.exactConfigValues);
            const exactTimestamps = normalizeArray(facts.exactTimestamps);
            const changesApplied = normalizeArray(facts.changesApplied);

            const diagnosisRaw = await callLLM(diagnosisPrompt(extractedRaw), 600);
            console.log('[Agent] Diagnosis:', diagnosisRaw);
            const diagnosis = JSON.parse(diagnosisRaw);

            if (diagnosis.hypothesis && diagnosis.specificSearchQuery) {
                this._srAnalysis = {
                    architecture: `${this.srData.product} — ${exactConfigValues.join(', ')}`,
                    errorChain: exactErrors.join(' → '),
                    failurePattern: diagnosis.failurePattern || facts.simultaneousEvents || '',
                    whatWasTried: changesApplied.join('; '),
                    hypothesis: diagnosis.hypothesis,
                    specificSearchQuery: diagnosis.specificSearchQuery,
                    keyFacts: [...exactTimestamps, ...normalizeArray(diagnosis.keyFacts)],
                    whyPreviousFixFailed: diagnosis.whyPreviousFixFailed || '',
                    specificFix: diagnosis.specificFix || ''
                };
                console.log('[Agent] Pre-analysis complete:', {
                    hypothesis: this._srAnalysis.hypothesis,
                    query: this._srAnalysis.specificSearchQuery
                });
                // Store in module-level cache with 30-minute TTL
                srAnalysisCache.set(cacheKey, { analysis: this._srAnalysis, expiresAt: Date.now() + 30 * 60 * 1000 });
                return this._srAnalysis;
            }
        } catch (e: any) {
            console.warn('[Agent] preAnalyze failed:', e.message);
        }

        // Fallback: minimal analysis
        const fallbackQuery = await this.generateSearchQuery();
        this._srAnalysis = {
            architecture: this.srData.product || 'Unknown',
            errorChain: 'See SR messages',
            failurePattern: 'See SR messages',
            whatWasTried: 'See SR messages',
            hypothesis: fallbackQuery,
            specificSearchQuery: fallbackQuery,
            keyFacts: []
        };
        // Cache fallback too — use shorter 5-minute TTL so a retry can get better analysis
        srAnalysisCache.set(cacheKey, { analysis: this._srAnalysis, expiresAt: Date.now() + 5 * 60 * 1000 });
        return this._srAnalysis;
    }

    // Builds a more specific web search query by upgrading the base query with error codes / bug IDs found in SR messages
    private async generateWebQuery(): Promise<string> {
        const baseQuery = await this.generateSearchQuery(); // reuses cache

        const allText = this.getCleanMessages()
            .map((m: any) => m.content_text || '')
            .join(' ');

        // Bug ID is the most precise anchor — use site: operator to force Oracle results
        const bugMatch = allText.match(/Bug\s+(\d{7,})/i);
        if (bugMatch) {
            const query = `"${bugMatch[0]}" site:oracle.com OR site:community.oracle.com`;
            console.log(`[Agent] Bug-anchored web query: "${query}"`);
            return query;
        }

        // Bug 5 fix: helper to deduplicate words in final query
        const dedup = (q: string) => [...new Set(q.trim().split(/\s+/))].join(' ');

        // ORA- error codes are the next best anchor
        const oraMatch = allText.match(/ORA-\d{4,5}/);
        if (oraMatch) {
            // Only prepend ORA code if not already present in baseQuery
            const combined = baseQuery.toLowerCase().includes(oraMatch[0].toLowerCase())
                ? `${baseQuery} oracle`
                : `${oraMatch[0]} ${baseQuery} oracle`;
            const query = dedup(combined);
            console.log(`[Agent] ORA-code web query: "${query}"`);
            return query;
        }

        // Fallback: base query + product name
        const product = this.srData.product || '';
        const combined = product ? `${baseQuery} ${product} oracle` : `${baseQuery} oracle`;
        return dedup(combined);
    }

    private async planActions(question: string, userSelectedProduct?: string): Promise<AgentPlan> {
        const analysis = await this.preAnalyze(); // already cached, no extra LLM call
        const cleanMessages = this.getCleanMessages();

        const customerMessages = cleanMessages.filter((m: any) =>
            !(m.author || '').toLowerCase().includes('@oracle.com')
        );
        const engineerMessages = cleanMessages.filter((m: any) =>
            (m.author || '').toLowerCase().includes('@oracle.com')
        );

        const contextMessages = [
            customerMessages[0],
            customerMessages.slice(-1)[0],
            engineerMessages.slice(-1)[0],
        ].filter(Boolean);

        const messageContext = contextMessages.length > 0
            ? contextMessages.map((m: any) => {
                const role = (m.author || '').includes('@oracle.com') ? '🔧 ENGINEER' : '👤 CUSTOMER';
                return `${role} (${m.timestamp || 'N/A'}): "${(m.content_text || '').substring(0, 250).trim()}"`;
              }).join('\n')
            : 'No messages available yet';

        const productInfo = userSelectedProduct && userSelectedProduct !== 'auto'
            ? `\n- User-Selected Product: ${userSelectedProduct}` : '';

        const toolDescriptions = TOOLS.map(t => `- ${t.name}: ${t.description}`).join('\n');

        const planningPrompt = `You are an AI agent for Oracle Support. You help engineers analyze service requests.

## SR DETAILS
- SR Number: ${this.srData.sr_number}
- Title: ${this.srData.title || 'Unknown'}
- Product: ${this.srData.product || 'Unknown'}${productInfo}
- Status: ${this.srData.status || 'Unknown'}
- Severity: ${this.srData.severity || 'Unknown'}
- Total Messages: ${(this.srData.messages || []).length}

## PRE-ANALYSIS (already computed — use to guide tool selection)
- Hypothesis: ${analysis.hypothesis}
- Error chain: ${analysis.errorChain}
- Failure pattern: ${analysis.failurePattern}
- Why previous fix failed: ${(analysis as any).whyPreviousFixFailed || 'N/A'}
- Recommended search query: "${analysis.specificSearchQuery}"

## KEY CONVERSATION (system messages filtered)
${messageContext}

## AVAILABLE TOOLS
${toolDescriptions}

## ENGINEER'S QUESTION
"${question}"

## TOOL SELECTION RULES
- If hypothesis involves a known error code or network/config issue → include search_web
- If question asks for resolution/fix or similar cases → include search_slack
- Only use extract_technical_details if pre-analysis is missing info you need
- For Slack searches: set query to "" (system will inject the correct query automatically)
- Do NOT include a channel unless you are CERTAIN it exists

Output valid JSON only:
{
  "summary": "one sentence plan",
  "actions": [
    { "tool": "tool_name", "parameters": {}, "reason": "why" }
  ]
}`;

        let plan: AgentPlan;
        try {
            if (this.useGroq && groq) {
                console.log('[Agent] Using Groq for planning');
                plan = await this.planWithGroq(planningPrompt);
            } else {
                console.log('[Agent] Using Ollama for planning');
                plan = await this.planWithOllama(planningPrompt);
            }
        } catch (error: any) {
            console.warn('[Agent] Planning failed, using fallback:', error.message);
            return this.fallbackPlan(question, userSelectedProduct);
        }

        // Post-process: always force-inject the generated query — never trust LLM for search params
        const searchQuery = await this.generateSearchQuery();
        const webQuery = await this.generateWebQuery(); // upgraded with error codes
        const issue = extractIssueFromSR(this.srData, userSelectedProduct);

        const VALID_CHANNELS = new Set([
            'help-vbstudio', 'help-visualbuilder', 'help-fusion', 'help-hcm',
            'help-oci', 'help-redwood', 'help-scm', 'help-vbcs',
            'help-procurement', 'help-integration', 'help-apex',
        ]);

        plan.actions = plan.actions.map(action => {
            if (action.tool === 'search_slack') {
                action.parameters.query = searchQuery;
                if (action.parameters.channel && !VALID_CHANNELS.has(action.parameters.channel)) {
                    console.warn(`[Agent] Removing invalid channel: "${action.parameters.channel}"`);
                    delete action.parameters.channel;
                }
                if (!action.parameters.channel && issue.suggestedChannels.length > 0) {
                    action.parameters.channel = issue.suggestedChannels[0];
                }
            }
            if (action.tool === 'search_web') {
                action.parameters.query = webQuery;
                console.log(`[Agent] Web query set to: "${webQuery}"`);
            }
            if (action.tool === 'search_kb' && !action.parameters.query?.trim()) {
                action.parameters.query = analysis.specificSearchQuery;
                console.log(`[Agent] Injected KB query: "${action.parameters.query}"`);
            }
            return action;
        });

        console.log('[Agent] Post-processed plan:', plan.actions.map(a => ({
            tool: a.tool, query: a.parameters?.query, channel: a.parameters?.channel ?? '(global)'
        })));

        return plan;
    }

    // ✅ NEW: Planning with Groq
    private async planWithGroq(prompt: string): Promise<AgentPlan> {
        if (!groq) {
            throw new Error('Groq not initialized');
        }

        const response = await groq.chat.completions.create({
            model: GROQ_MODEL,
            messages: [{ role: 'user', content: prompt }],
            temperature: 0.1,
            max_tokens: 1000,
            response_format: { type: 'json_object' }
        });

        const content = response.choices[0]?.message?.content;
        if (!content) {
            throw new Error('No response from Groq');
        }

        const plan = JSON.parse(content) as AgentPlan;

        // Validate plan structure
        if (!plan.summary || !Array.isArray(plan.actions)) {
            throw new Error('Invalid plan structure');
        }

        // Validate and filter actions
        plan.actions = plan.actions.filter(action => {
            if (!action.tool || !action.parameters) {
                console.warn('[Agent] Invalid action in plan:', action);
                return false;
            }

            // Verify tool exists
            const toolExists = TOOLS.some(t => t.name === action.tool);
            if (!toolExists) {
                console.warn('[Agent] Unknown tool in plan:', action.tool);
                return false;
            }

            // Block direct SR number searches in Slack
            if (action.tool === 'search_slack' &&
                action.parameters.query?.match(/SR\d+-\d+/i)) {
                console.log('[Agent] Blocked SR number search');
                return false;
            }

            return true;
        });

        console.log('[Agent] Generated plan with Groq:', plan);
        return plan;
    }

    // ✅ NEW: Planning with Ollama
    private async planWithOllama(prompt: string): Promise<AgentPlan> {
        const response = await fetch(`${this.ollamaUrl}/api/generate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: this.ollamaModel,
                prompt: prompt,
                stream: false,
                format: 'json',
                options: {
                    temperature: 0.1,
                    num_predict: 1000,
                    num_ctx: 4096
                }
            })
        });

        if (!response.ok) {
            throw new Error(`Ollama API error: ${response.status}`);
        }

        interface OllamaResponse {
            response: string;
        }

        const data = await response.json() as OllamaResponse;
        const plan = JSON.parse(data.response) as AgentPlan;

        // Validate plan structure
        if (!plan.summary || !Array.isArray(plan.actions)) {
            throw new Error('Invalid plan structure');
        }

        // Validate and filter actions
        plan.actions = plan.actions.filter(action => {
            if (!action.tool || !action.parameters) {
                console.warn('[Agent] Invalid action in plan:', action);
                return false;
            }

            const toolExists = TOOLS.some(t => t.name === action.tool);
            if (!toolExists) {
                console.warn('[Agent] Unknown tool in plan:', action.tool);
                return false;
            }

            if (action.tool === 'search_slack' &&
                action.parameters.query?.match(/SR\d+-\d+/i)) {
                console.log('[Agent] Blocked SR number search');
                return false;
            }

            return true;
        });

        console.log('[Agent] Generated plan with Ollama:', plan);
        return plan;
    }



    private fallbackPlan(question: string, userSelectedProduct?: string): AgentPlan {
        const lowerQ = question.toLowerCase();
        const actions: PlanAction[] = [];

        // Check for Slack search request - SMART VERSION
        if (lowerQ.includes('slack') ||
            lowerQ.includes('discussion') ||
            lowerQ.includes('team') ||
            lowerQ.includes('has anyone') ||
            lowerQ.includes('anyone discussed') ||
            lowerQ.includes('similar issue') ||
            lowerQ.includes('mentioned in slack')) {

            console.log('[Agent] Slack search requested, extracting issue from SR...');

            // ✅ Extract with user's product selection
            const issue = extractIssueFromSR(this.srData, userSelectedProduct);

            // ✅ Check if Slack should be used for this product
            if (!shouldUseSlack(issue.product || 'general')) {
                console.log(`[Agent] Product ${issue.product} doesn't use Slack, suggesting KB search instead`);
                actions.push({
                    tool: 'search_kb',
                    parameters: { query: buildSlackQuery(issue) },
                    reason: `Product ${issue.product} uses KB/Google instead of Slack`
                });
                return {
                    summary: `Will search knowledge base (Slack not used for ${issue.product})`,
                    actions
                };
            }

            const searchQuery = buildSlackQuery(issue);

            console.log('[Agent] Extracted issue:', {
                errorCodes: issue.errorCodes,
                technology: issue.technology,
                channels: issue.suggestedChannels, // ✅ Plural
                searchQuery
            });

            // Only search if we have a meaningful query
            if (searchQuery && searchQuery !== 'general') {
                // ✅ Handle multiple channels
                if (issue.suggestedChannels.length > 0) {
                    // Search each suggested channel (for VBCS: both help-visualbuilder and help-vb-studio)
                    issue.suggestedChannels.forEach((channel, index) => {
                        actions.push({
                            tool: 'search_slack',
                            parameters: {
                                query: searchQuery,
                                channel: channel,
                                limit: 5 // Limit per channel
                            },
                            reason: `Searching #${channel} for "${searchQuery}"`
                        });
                    });
                } else {
                    // No specific channels, do general search
                    actions.push({
                        tool: 'search_slack',
                        parameters: {
                            query: searchQuery,
                            limit: 10
                        },
                        reason: `Searching Slack for "${searchQuery}"`
                    });
                }
            } else {
                console.log('[Agent] No specific issue found, searching with SR title');
                actions.push({
                    tool: 'search_slack',
                    parameters: {
                        query: this.srData.title || 'issue',
                        limit: 5
                    },
                    reason: 'Searching Slack with SR title'
                });
            }
        }

        // Check for SR summary request
        if (lowerQ.includes('summary') || lowerQ.includes('overview') || lowerQ.includes('about')) {
            if (!actions.some(a => a.tool === 'get_sr_summary')) {
                actions.push({
                    tool: 'get_sr_summary',
                    parameters: { include_timeline: true },
                    reason: 'Get SR overview'
                });
            }
        }

        // Check for error/issue investigation
        if (lowerQ.includes('error') || lowerQ.includes('issue') || lowerQ.includes('problem') || lowerQ.includes('fail')) {
            if (!actions.some(a => a.tool === 'extract_technical_details')) {
                actions.push({
                    tool: 'extract_technical_details',
                    parameters: { focus: 'errors' },
                    reason: 'Extract error codes and issues'
                });
            }

            if (!actions.some(a => a.tool === 'search_timeline')) {
                actions.push({
                    tool: 'search_timeline',
                    parameters: { query: question, focus: 'errors' },
                    reason: 'Find error messages in timeline'
                });
            }
        }

        // Check for file analysis
        if (lowerQ.includes('file') || lowerQ.includes('screenshot') || lowerQ.includes('har') || lowerQ.includes('log')) {
            actions.push({
                tool: 'analyze_files',
                parameters: { file_type: 'all' },
                reason: 'Analyze uploaded files'
            });
        }

        // Check for version/configuration info
        if (lowerQ.includes('version') || lowerQ.includes('config') || lowerQ.includes('setup')) {
            if (!actions.some(a => a.tool === 'extract_technical_details')) {
                actions.push({
                    tool: 'extract_technical_details',
                    parameters: { focus: 'versions' },
                    reason: 'Extract version information'
                });
            }
        }

        // Check for KB/documentation search
        if (lowerQ.includes('kb') || lowerQ.includes('documentation') || lowerQ.includes('article') || lowerQ.includes('doc')) {
            actions.push({
                tool: 'search_kb',
                parameters: { query: question },
                reason: 'Search knowledge base'
            });
        }

        // Default: search timeline if no specific tool matched
        if (actions.length === 0) {
            actions.push({
                tool: 'search_timeline',
                parameters: { query: question },
                reason: 'Search message timeline'
            });
        }

        // Limit to max 3 actions to avoid overload
        const limitedActions = actions.slice(0, 3);

        return {
            summary: `Will use ${limitedActions.length} tool${limitedActions.length > 1 ? 's' : ''} to answer your question`,
            actions: limitedActions
        };
    }

    private async synthesizeAnswer(question: string, context: AgentContext): Promise<string> {
        const validGathered = Object.entries(context.gathered)
            .filter(([_, result]) => result && !result.failed)
            .map(([tool, result]) => {
                const simplified = this.simplifyResult(result);
                return `### ${tool}\n${JSON.stringify(simplified, null, 2)}`;
            })
            .join('\n\n');

        const cleanMessages = this.getCleanMessages();
        const meaningfulCustomerMsgs = cleanMessages.filter((m: any) => {
            const isCustomer = !(m.author || '').includes('@oracle.com');
            const hasContent = (m.content_text || '').trim().length > 60;
            const isNoise = /contact information|has changed|please review|respond as needed/i
                .test(m.content_text || '');
            return isCustomer && hasContent && !isNoise;
        });
        const customerProblem = meaningfulCustomerMsgs
            .sort((a: any, b: any) => (b.content_text || '').length - (a.content_text || '').length)
            [0]?.content_text?.substring(0, 500) || '';

        const engineerDiagnosis = cleanMessages
            .filter((m: any) =>
                (m.author || '').includes('@oracle.com') &&
                (m.content_text || '').length > 80 &&
                !/please review|checking with internal/i.test(m.content_text || '')
            )
            .sort((a: any, b: any) => (b.content_text || '').length - (a.content_text || '').length)
            [0]?.content_text?.substring(0, 400) || '';

        if (!validGathered) {
            const rawContext = cleanMessages.slice(0, 10)
                .map((m: any, i: number) =>
                    `[${i + 1}] ${m.author || 'Unknown'} (${m.timestamp || 'no time'}): ${(m.content_text || '').substring(0, 300)}`)
                .join('\n\n');

            const directPrompt = `You are an experienced Oracle Support engineer analyzing SR ${context.srNumber}.

**Engineer's Question:** ${question}
**SR Title:** ${context.title} | **Product:** ${context.product} | **Status:** ${context.status || 'Unknown'}

**SR Messages (system messages filtered):**
${rawContext}

Note: External search tools were unavailable. Answer using only the SR data above.
Write as a senior engineer briefing a colleague — direct, specific, under 350 words.`;

            try {
                if (this.useGroq && groq) {
                    return await this.synthesizeWithGroq(directPrompt);
                } else {
                    return await this.synthesizeWithOllama(directPrompt);
                }
            } catch (err) {
                return this.createFallbackAnswer(question, context);
            }
        }

        // Template fill detection — inject real SR metadata so placeholders get filled with actual values
        const isTemplateFill = question.includes('<') && (
            /fill|template|escalation|who:/i.test(question) ||
            question.split('\n').length > 4 // multi-line = likely a pasted template
        );

        if (isTemplateFill) {
            const srAnalysisForTemplate = this._srAnalysis as any;

            // Extract customer name from first non-oracle message author
            const customerMsg = this.getCleanMessages().find((m: any) => !(m.author || '').includes('@oracle.com'));
            const customerName = customerMsg?.author
                ? customerMsg.author.split('@')[0].replace(/\./g, ' ').replace(/\b\w/g, (c: string) => c.toUpperCase())
                : 'Unknown';

            const templatePrompt = `You are filling out an Oracle escalation/status template.

## SR METADATA (use these exact values — never write "Unknown" if you can derive it):
- SR Number: ${this.srData.sr_number}
- Product: ${this.srData.product || 'Unknown'}
- Severity: ${this.srData.severity || 'Unknown'}
- Status: ${this.srData.status || 'Unknown'}
- Customer: ${customerName}
- Account: ${this.srData.account || this.srData.customer || 'Unknown'}
- Assigned To: ${this.srData.owner || this.srData.assigned_to || 'Unknown'}

## DIAGNOSIS:
- Error chain: ${srAnalysisForTemplate?.errorChain || 'See SR messages'}
- Failure pattern: ${srAnalysisForTemplate?.failurePattern || 'See SR messages'}
- Root cause: ${srAnalysisForTemplate?.hypothesis || 'Under investigation'}
- Why previous fix failed: ${srAnalysisForTemplate?.whyPreviousFixFailed || 'N/A'}
- Specific fix: ${srAnalysisForTemplate?.specificFix || 'Under investigation'}
- Key facts: ${(srAnalysisForTemplate?.keyFacts || []).join('; ') || 'See messages'}

## SEARCH CONTEXT (for "Action" and "Next Steps" fields):
${validGathered.substring(0, 1500)}

## TEMPLATE TO FILL:
${question}

## RULES:
- Fill EVERY field — no <placeholders> in your output
- TEMPERATURE: "Hot" if customer reported repeated outages or business impact, else "Warm"
- SR SUB-STATUS: "CUS" if waiting on customer, "SUP" if waiting on support, "DEV" if bug filed
- HISTORY: chronological bullet points, 3-5 items max
- Return ONLY the filled template — no preamble, no "Here is the filled template:" header`;

            try {
                if (this.useGroq && groq) {
                    const res = await groq.chat.completions.create({
                        model: GROQ_MODEL,
                        messages: [{ role: 'user', content: templatePrompt }],
                        temperature: 0.1,
                        max_tokens: 1200
                    });
                    const filled = res.choices[0]?.message?.content?.trim();
                    if (filled) return filled;
                } else {
                    const res = await fetch(`${this.ollamaUrl}/api/generate`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            model: this.ollamaModel,
                            prompt: templatePrompt,
                            stream: false,
                            options: { temperature: 0.1, num_predict: 1200, num_ctx: 8192 }
                        })
                    });
                    if (res.ok) {
                        const data = await res.json() as any;
                        const filled = data.response?.trim();
                        if (filled) return filled;
                    }
                }
            } catch (e: any) {
                console.warn('[Agent] Template fill failed, falling back to normal synthesis:', e.message);
            }
        }

        const srAnalysis = this._srAnalysis as any;
        const analysisSection = srAnalysis?.hypothesis ? `
## WHAT YOU ALREADY DIAGNOSED (use as your foundation):
- Error chain: ${srAnalysis.errorChain}
- Failure pattern: ${srAnalysis.failurePattern}
- What was tried: ${srAnalysis.whatWasTried}
- Why that fix didn't work: ${srAnalysis.whyPreviousFixFailed || 'N/A'}
- Root cause hypothesis: ${srAnalysis.hypothesis}
- Specific fix identified: ${srAnalysis.specificFix || 'See next steps'}
- Key evidence: ${(srAnalysis.keyFacts as string[]).map((f: string) => `• ${f}`).join('\n')}
` : `
## SR SNAPSHOT
- Customer's Core Problem: "${customerProblem.substring(0, 400)}"
- Last Engineer Action: "${engineerDiagnosis.substring(0, 300)}"
`;

        const historySection = this.chatHistory.length > 0
            ? `\n## CONVERSATION HISTORY (this session — build on previous answers, don't repeat):\n` +
              this.chatHistory.slice(-8).map(h =>
                  `${h.role === 'user' ? '👤 Engineer' : '🤖 Agent'}: ${h.content.substring(0, 400)}`
              ).join('\n\n') + '\n\nRULE: If this question is a follow-up, answer only the delta — don\'t repeat what was already covered above.\n'
            : '';

        const synthesisPrompt = `You are a senior Oracle Support engineer writing a diagnosis for a colleague on SR ${context.srNumber}.
- Product: ${context.product} | Status: ${context.status}
- Title: ${context.title}
${historySection}${analysisSection}
## ENGINEER'S QUESTION
"${question}"

## SEARCH RESULTS (ONLY cite sources from this section — never invent sources):
${validGathered}

## STRICT SOURCE RULES
You MUST only cite Slack threads or web links that appear in the SEARCH RESULTS section above.
If no Slack results were found, write "No relevant Slack discussions found" — do NOT invent channel names or thread snippets.
If a URL is not in the search results, do NOT write it. False sources cause real damage to support engineers.

## FORMAT YOUR ANSWER AS:

**Root Cause** — 1-2 sentences, use exact error codes and values from the diagnosis above

**Why the current fix didn't work** — specific reason tied to the actual error

**Specific Fix** — exact parameter names and values, not "consider adjusting X"

**Evidence** — the single most important log line or message that proves the root cause

**Sources** — ONLY from search results above. Format: 📌 #channel | quote → [link] or 🌐 [Title](url). If none, write "No external sources found."

**Bug ID**: If a Bug ID appears in search results, highlight it as the likely root cause.

Max 350 words. No generic filler.

Response:`;

        if (!this._synthesisLogged) {
            this._synthesisLogged = true;
            console.log(`\n${'═'.repeat(60)}\n[SYNTHESIS INPUT]\nQuestion: ${question}\nHypothesis: ${this._srAnalysis?.hypothesis || 'N/A'}\nTools gathered: ${Object.keys(context.gathered).join(', ')}`);
            Object.entries(context.gathered).forEach(([tool, result]) => {
                console.log(`  └─ ${tool}: ${this.summarizeToolResult(tool, result)}`);
            });
            console.log(`Prompt length: ${synthesisPrompt.length} chars\n${'═'.repeat(60)}\n`);
        }

        try {
            // ✅ ROUTE TO GROQ OR OLLAMA
            if (this.useGroq && groq) {
                console.log('[Agent] Using Groq for synthesis');
                return await this.synthesizeWithGroq(synthesisPrompt);
            } else {
                console.log('[Agent] Using Ollama for synthesis');
                return await this.synthesizeWithOllama(synthesisPrompt);
            }
        } catch (error: any) {
            console.error('[Agent] Synthesis error:', error);
            return this.createFallbackAnswer(question, context);
        }
    }

    // ✅ NEW: Synthesize with Groq
    private async synthesizeWithGroq(prompt: string): Promise<string> {
        if (!groq) {
            throw new Error('Groq not initialized');
        }

        const response = await groq.chat.completions.create({
            model: GROQ_MODEL,
            messages: [{ role: 'user', content: prompt }],
            temperature: 0.3,
            max_tokens: 1000
        });

        const content = response.choices[0]?.message?.content;
        if (!content) {
            throw new Error('No response from Groq');
        }

        return content.trim();
    }

    // ✅ NEW: Synthesize with Ollama
    private async synthesizeWithOllama(prompt: string): Promise<string> {
        const response = await fetch(`${this.ollamaUrl}/api/generate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: this.ollamaModel,
                prompt: prompt,
                stream: false,
                options: {
                    temperature: 0.3,
                    num_predict: 1000,
                    num_ctx: 8192
                }
            })
        });

        if (!response.ok) {
            throw new Error(`Ollama API error: ${response.status}`);
        }

        interface OllamaResponse {
            response: string;
        }

        const data = await response.json() as OllamaResponse;
        return data.response.trim();
    }


    private simplifyResult(result: any): any {
        // Simplify large result objects for better LLM context
        if (!result) return result;

        if (Array.isArray(result.messages)) {
            // For Slack results, keep more context
            if (result.query) {
                return {
                    query: result.query,
                    found: result.found || 0,
                    messages: result.messages.slice(0, 5).map((m: any) => ({
                        text: m.text?.substring(0, 200) + '...',
                        channel: m.channel,
                        user: m.user,
                        url: m.url
                    }))
                };
            }
            return {
                ...result,
                messages: result.messages.slice(0, 3)
            };
        }

        if (Array.isArray(result.analyses)) {
            return {
                ...result,
                analyses: result.analyses.slice(0, 3).map((a: any) => ({
                    filename: a.filename,
                    type: a.type,
                    summary: a.analysis?.summary || 'No summary'
                }))
            };
        }

        if (Array.isArray(result.articles)) {
            return {
                ...result,
                articles: result.articles.slice(0, 3).map((a: any) => ({
                    title: a.title,
                    id: a.id || a.link
                }))
            };
        }

        return result;
    }

    private summarizeToolResult(tool: string, result: any): string {
        if (!result || result?.error || result?.failed) {
            return `❌ FAILED: ${result?.error || result?.message || 'unknown error'}`;
        }
        switch (tool) {
            case 'search_slack': {
                const msgs = result.data?.messages || result.messages || [];
                const found = result.data?.found ?? result.found ?? msgs.length;
                const top = msgs[0]?.text || msgs[0]?.content || '';
                return `✅ ${found} messages | Top: "${top.substring(0, 80)}"`;
            }
            case 'search_web': {
                const results = result.data?.results || result.results || [];
                return `✅ ${results.length} results | Top: "${(results[0]?.title || 'none').substring(0, 60)}"`;
            }
            case 'search_kb': {
                const articles = result.data?.articles || result.articles || [];
                return `✅ ${articles.length} articles | Top: "${(articles[0]?.title || 'none').substring(0, 60)}"`;
            }
            case 'extract_technical_details':
                return `✅ errors=${JSON.stringify((result.errors || []).slice(0, 3))}, versions=${JSON.stringify((result.versions || []).slice(0, 3))}`;
            case 'search_timeline':
                return `✅ ${result.found ?? 0} messages matched`;
            default:
                return `✅ done | keys: ${Object.keys(result || {}).join(', ')}`;
        }
    }

    private createFallbackAnswer(question: string, context: AgentContext): string {
        const gathered = context.gathered;
        let answer = "Based on the available information:\n\n";

        if (gathered.search_slack) {
            const slack = gathered.search_slack;
            if (slack.found && slack.found > 0) {
                answer += `### Slack Discussions Found\n\n`;
                answer += `Found ${slack.found} relevant discussions:\n\n`;

                slack.messages?.slice(0, 5).forEach((msg: any, i: number) => {
                    answer += `${i + 1}. **[#${msg.channel}]** @${msg.user}\n`;
                    answer += `   ${msg.text?.substring(0, 150)}...\n`;
                    answer += `   [View discussion →](${msg.url})\n\n`;
                });
            } else {
                answer += `No relevant Slack discussions found for this issue.\n\n`;
            }
        }

        if (gathered.search_timeline) {
            const timeline = gathered.search_timeline;
            answer += `Found ${timeline.found || 0} relevant messages in the timeline.\n`;
        }

        if (gathered.extract_technical_details) {
            const tech = gathered.extract_technical_details;
            if (tech.errors?.length > 0) {
                answer += `**Errors found:** ${tech.errors.slice(0, 3).join(', ')}\n`;
            }
            if (tech.versions?.length > 0) {
                answer += `**Versions:** ${tech.versions.slice(0, 3).join(', ')}\n`;
            }
        }

        if (gathered.analyze_files) {
            const files = gathered.analyze_files;
            answer += `${files.analyzed_files || 0} of ${files.total_files || 0} files have been analyzed.\n`;
        }

        if (gathered.search_kb) {
            const kb = gathered.search_kb;
            answer += `Found ${kb.count || 0} relevant KB articles.\n`;
        }

        return answer || "I couldn't find specific information to answer your question. Please try rephrasing or ask something more specific.";
    }

    private delay(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    // Get agent execution steps (for debugging)
    getSteps(): AgentStep[] {
        return this.steps;
    }

    // Reset agent state
    reset(): void {
        this.steps = [];
    }
}
