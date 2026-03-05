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

export class Agent {
    private srData: any;
    private maxSteps: number = 10;
    private steps: AgentStep[] = [];
    private ollamaUrl: string;
    private ollamaModel: string;
    private userSelectedProduct?: string;
    private useGroq: boolean = false;
    private _cachedSearchQuery: string | null = null;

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
        userSelectedProduct?: string, // ✅ Add parameter
        useGroq: boolean = false
    ): Promise<string> {
        try {
            // ✅ Store product selection
            this.userSelectedProduct = userSelectedProduct;
            this.useGroq = useGroq;
            console.log(`[Agent] Running with model: ${useGroq ? 'Groq' : 'Ollama'}`);  // ✅ 

            onThought("🤔 Analyzing your question...");
            await this.delay(200);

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
                    const result = await tool.execute(action.parameters, context);
                    context.gathered[action.tool] = result;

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

        // ORA- error codes are the next best anchor
        const oraMatch = allText.match(/ORA-\d{4,5}/);
        if (oraMatch) {
            const query = `${oraMatch[0]} ${baseQuery} oracle`;
            console.log(`[Agent] ORA-code web query: "${query}"`);
            return query;
        }

        // Fallback: base query + product name
        const product = this.srData.product || '';
        return product ? `${baseQuery} ${product} oracle` : `${baseQuery} oracle`;
    }

    private async planActions(question: string, userSelectedProduct?: string): Promise<AgentPlan> {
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

## KEY CONVERSATION (system messages filtered)
${messageContext}

## AVAILABLE TOOLS
${toolDescriptions}

## ENGINEER'S QUESTION
"${question}"

## INSTRUCTIONS
Select the minimum tools needed to answer the question. For Slack searches:
- Set query to empty string "" (the system will inject the correct query automatically)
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

        const synthesisPrompt = `You are an experienced Oracle Support engineer reviewing SR ${context.srNumber}.

## SR SNAPSHOT
- Product: ${context.product} | Status: ${context.status}
- Title: ${context.title}
- Customer's Core Problem: "${customerProblem.substring(0, 400)}"
- Last Engineer Action: "${engineerDiagnosis.substring(0, 300)}"

## ENGINEER'S QUESTION
"${question}"

## DATA GATHERED FROM TOOLS
${validGathered}

## HOW TO RESPOND
Write as a senior Oracle engineer briefing a colleague. Be direct and specific.

1. **Start with a one-line answer** to the question
2. **Slack results** (if present): List each thread with channel, author, key snippet, and link:
   > 📌 **#channel-name** | @username: "key snippet..." → [View thread](url)
3. **Web results** (if present) — STRICT RULES: Show MAX 3. Skip tutorials, "getting started" pages, LinkedIn, YouTube.
   PRIORITIZE: Oracle bug tracker → docs.oracle.com → community.oracle.com → forums.oracle.com
   If a Bug ID is confirmed from Slack, only show web results that mention that exact Bug ID or its patch.
   Format each as: 🌐 **[Title](url)** — one sentence on WHY it's specific to this SR (not what the page is generally about)
4. **Bug ID found**: If a Bug ID appears in Slack or web results, highlight it prominently as the likely root cause.
5. **SR Context**: Connect the data to what's happening in this SR
6. **Next Steps**: 1-3 concrete actions to take now
7. If the feature/ask is not possible: state clearly + suggest alternatives (Idea Labs, UIT, workaround)

Use markdown. No generic filler. Max 400 words.

Response:`;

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
