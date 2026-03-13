// backend/agent-v2.ts
import { TOOLS, Tool } from './tools.js';
import { isSystemMessage, groq, GROQ_MODEL, embedText, ocaClient, callWithOCA } from './llm.js';

const GROQ_FAST_MODEL = 'llama-3.1-8b-instant';
import { extractIssueFromSR, buildSlackQuery, shouldUseSlack } from './issue-extractor.js';
import { extractBugIds, getBug, bugStatusLabel, bugSeverityLabel, isBugDBConfigured } from './bugdb.js';
import { getBugFromCache, cacheBug } from './db.js';
import { CAPS } from './capabilities.js';
import { z } from 'zod';

// ── Structured Result Types ──────────────────────────────────────────────────

export interface AgentSource {
    n: number;
    url: string;
    title: string;
    domain: string;
    type: 'slack' | 'web' | 'docs' | 'sr';
}

export interface AgentResult {
    answer: string;
    sources: AgentSource[];
    followUps: string[];
    toolsUsed: number;
}

// ── Zod Schemas ───────────────────────────────────────────────────────────────

const ClassifySchema = z.object({
    style: z.enum([
        'DIRECT_ANSWER', 'RESEARCH', 'TEMPLATE_FILL',
        'CONVERSATIONAL', 'LIST_REQUEST', 'REFINEMENT',
        'BUG_LOOKUP', 'DRAFT_RESPONSE'
    ]),
});

const PreAnalysisExtractSchema = z.object({
    exactErrors: z.array(z.string()).default([]),
    exactTimestamps: z.array(z.string()).default([]),
    exactConfigValues: z.array(z.string()).default([]),
    simultaneousEvents: z.string().optional().default(''),
    changesApplied: z.array(z.string()).default([]),
    engineerDiagnosis: z.string().optional().default(''),
    customerObservations: z.array(z.string()).default([]),
});

const PreAnalysisDiagnosisSchema = z.object({
    failurePattern: z.string().default(''),
    hypothesis: z.string().min(5),
    whyPreviousFixFailed: z.string().optional().default(''),
    specificFix: z.string().optional().default(''),
    specificSearchQuery: z.string().min(3),
    keyFacts: z.array(z.string()).default([]),
});



// Module-level cache: survives across Agent instances (new Agent per request in server.ts)
// Expires after 30 minutes so fresh SR messages are picked up
const srAnalysisCache = new Map<string, { analysis: SRAnalysis; expiresAt: number }>();

/** Returns the cached pre-analysis for an SR if warm, null otherwise. */
export function getSRAnalysisFromCache(srNumber: string): SRAnalysis | null {
    const cached = srAnalysisCache.get(srNumber);
    if (cached && cached.expiresAt > Date.now()) return cached.analysis;
    return null;
}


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

interface RetrievedChunk {
    text: string;
    source: string;   // 'slack' | 'web' | 'sr_message' | 'docs'
    author?: string;
    timestamp?: string;
    url?: string;
    score?: number;
    docName?: string;
}

interface AgentMemory {
    allChunks: RetrievedChunk[];
    searchHistory: string[];
    iterationCount: number;
    confident: boolean;
    deadTools: string[];
    confirmedFacts: string[];
    openQuestions: string[];
}

interface ThinkResult {
    confident: boolean;
    reasoning: string;
    nextAction?: {
        tool: 'search_slack' | 'search_web' | 'search_timeline' | 'search_product_docs';
        query: string;
        why: string;
    };
    newFacts?: string[];
    openQuestions?: string[];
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

interface RetrievalProfile {
    maxIterations: number;
    sources: string[];
    sourceWeights: Record<string, number>;
}

const RETRIEVAL_PROFILES: Record<string, RetrievalProfile> = {
    TIMELINE: {
        maxIterations: 1,
        sources: ['timeline'],
        sourceWeights: { sr_message: 2.0, slack: 0.1, web: 0.1, docs: 0.1 }
    },
    KNOWLEDGE: {
        maxIterations: 3,
        sources: ['docs', 'web'],
        sourceWeights: { docs: 2.0, web: 1.5, slack: 1.0, sr_message: 0.1 }
    },
    DEBUG: {
        maxIterations: 4,
        sources: ['slack', 'web', 'timeline', 'docs'],
        sourceWeights: { slack: 2.0, sr_message: 1.5, web: 1.0, docs: 0.5 }
    },
    RESEARCH: {
        maxIterations: 4,
        sources: ['slack', 'web', 'timeline', 'docs'],
        sourceWeights: { slack: 1.5, web: 1.0, docs: 1.0, sr_message: 1.0 }
    }
};

type QuestionStyle = 'DIRECT_ANSWER' | 'RESEARCH' | 'TEMPLATE_FILL' | 'CONVERSATIONAL' | 'LIST_REQUEST' | 'REFINEMENT' | 'BUG_LOOKUP' | 'DRAFT_RESPONSE' | 'TIMELINE' | 'KNOWLEDGE' | 'DEBUG';

type DraftScenario =
    'followup_no_reply' | 'nudge_for_info' |
    'address_customer_issue' | 'explain_fix' | 'generic_update';

export class Agent {
    private srData: any;
    private maxSteps: number = 10;
    private steps: AgentStep[] = [];
    private ollamaUrl: string;
    private ollamaModel: string;
    private userSelectedProduct?: string;
    private _cachedSearchQuery: string | null = null;
    private _srAnalysis: SRAnalysis | null = null;
    private chatHistory: Array<{ role: string, content: string }> = [];
    private _synthesisLogged: boolean = false;
    private _mergedMsgLogged: boolean = false;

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
        chatHistory: Array<{ role: string, content: string }> = []
    ): Promise<AgentResult> {
        try {
            this.userSelectedProduct = userSelectedProduct;
            this.chatHistory = chatHistory;
            this._mergedMsgLogged = false;
            this._synthesisLogged = false;
            console.log(`[Agent] Running with model: ${this.getEffectiveModel().toUpperCase()}`);

            // ── STEP 0: Classify FIRST — before preAnalyze, before planning ──────────
            const style = await this.classifyQuestion(question);
            console.log(`[Agent] SR=${this.srData.sr_number} q="${question.substring(0, 80)}" style=${style}`);

            const profileKey = (['TIMELINE', 'KNOWLEDGE', 'DEBUG'] as const).includes(style as any) ? (style as string) : 'RESEARCH';
            const profile = RETRIEVAL_PROFILES[profileKey];
            this.maxSteps = profile.maxIterations;

            // ── STEP 1: Short-circuit truly lightweight questions ────────────────────
            if (style === 'CONVERSATIONAL') {
                onThought('Answering from conversation...');
                return { answer: await this.handleConversational(question), sources: [], followUps: [], toolsUsed: 0 };
            }

            if (style === 'REFINEMENT') {
                onThought('Refining previous answer...');
                return { answer: await this.handleRefinement(question), sources: [], followUps: [], toolsUsed: 0 };
            }

            if (style === 'DRAFT_RESPONSE') {
                onThought('Drafting customer response...');
                return { answer: await this.handleDraftResponse(question), sources: [], followUps: [], toolsUsed: 0 };
            }

            // Follow-up shortcut: skip retrieval when engineer is asking for synthesis of prior context
            const isFollowUp = /based on (all this|this|the above)|with this context|now draft|provide.*solution.*from|summarize (what|this)|so what.*(do|should)/i.test(question);
            const priorAnswer = this.chatHistory.filter(h => h.role === 'assistant').slice(-1)[0];
            if (isFollowUp && priorAnswer) {
                onThought('Follow-up detected — synthesizing from existing context...');
                const shortcutPrompt = `You are a senior Oracle Support engineer.

PRIOR ANSWER:
${priorAnswer.content.substring(0, 1200)}

SR: ${this.srData.sr_number} | Product: ${this.srData.product} | Title: ${this.srData.title}

ENGINEER FOLLOW-UP: "${question}"

Answer directly from the prior context above. Be specific, direct, and avoid repeating what was already said.
Max 300 words.`;
                onThought('Generating direct follow-up answer...');
                let shortcutAnswer = '';
                try {
                    if (this.getEffectiveModel() === 'oca') {
                        shortcutAnswer = await callWithOCA(shortcutPrompt, 600);
                    } else if (this.getEffectiveModel() === 'groq') {
                        const r = await groq!.chat.completions.create({
                            model: GROQ_MODEL,
                            messages: [{ role: 'user', content: shortcutPrompt }],
                            temperature: 0.2,
                            max_tokens: 600,
                        });
                        shortcutAnswer = r.choices[0]?.message?.content?.trim() ?? '';
                    } else {
                        const r = await fetch(`${this.ollamaUrl}/api/generate`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ model: this.ollamaModel, prompt: shortcutPrompt, stream: false, options: { temperature: 0.2, num_predict: 600 } })
                        });
                        if (r.ok) shortcutAnswer = ((await r.json()) as any).response?.trim() ?? '';
                    }
                } catch (e: any) {
                    console.warn('[Agent] Follow-up shortcut failed, falling through to full retrieval:', e.message);
                }
                if (shortcutAnswer.length > 60) {
                    return { answer: shortcutAnswer, sources: [], followUps: this.getFollowUps(style), toolsUsed: 0 };
                }
            }

            // BUG_LOOKUP: try live data, but fall through to SR synthesis if offline/not found
            if (style === 'BUG_LOOKUP') {
                onThought('Fetching live bug data from BugDB...');
                const bugResult = await this.handleBugLookup(question);
                // Return clean bug data; fall through if BugDB is offline or no ID found
                const isError = bugResult.startsWith('BugDB') || bugResult.startsWith('No bug') ||
                    bugResult.includes('unreachable') || bugResult.includes('not configured');
                if (!isError && bugResult.length > 80) {
                    return { answer: bugResult, sources: [], followUps: this.getFollowUps('BUG_LOOKUP'), toolsUsed: 0 };
                }
                onThought('BugDB unavailable — answering from SR context...');
                // fall through to SR-based synthesis below
            }

            // ══════════════════════════════════════════════════════════════
            // ReAct LOOP: observe → think → act → observe
            // ══════════════════════════════════════════════════════════════

            // ── Phase 1: Initial retrieval ────────────────────────────────
            onThought('Extracting real technical issue...');
            const realIssue = (['KNOWLEDGE', 'DEBUG'] as const).includes(style as any)
                ? question
                : await this.extractRealIssue(question);
            console.log(`[Agent] Real issue: ${realIssue.substring(0, 120)}`);
            onThought(`Real issue: ${realIssue.substring(0, 120)}`);

            const initialQueries = await this.decomposeQueries(realIssue);
            console.log(`[Agent] Queries: slack-error="${initialQueries.slackError}" slack-component="${initialQueries.slackComponent}" slack-symptom="${initialQueries.slackSymptom}" web="${initialQueries.web}" docs="${initialQueries.docs}" vector="${initialQueries.vector}"`);

            // Replace vector query with HyDE (answer-shaped embedding)
            const hydeQuery = await this.generateHyDEQuery(realIssue);
            initialQueries.vector = hydeQuery;
            console.log(`[Agent] HyDE vector query: "${hydeQuery.substring(0, 120)}"`);

            const agentContext: AgentContext = {
                srNumber: this.srData.sr_number,
                title: this.srData.title || 'Untitled',
                product: this.srData.product || 'Unknown',
                severity: this.srData.severity,
                status: this.srData.status,
                messages: this.srData.messages || [],
                files: this.srData.files || [],
                gathered: {}
            };

            onThought('Running initial parallel retrieval...');
            onToolUse('parallel_retrieve', initialQueries);
            const initialRaw = await this.retrieveAll(initialQueries, agentContext, profile.sources);

            // Guard: if SR has no vector/fallback chunks, synthesize directly from messages
            const srChunkCount = (
                initialRaw.vector?.data?.chunks ||
                initialRaw.vector?.data?.messages || []
            ).length;
            if (srChunkCount === 0 && style !== 'KNOWLEDGE' && style !== 'DEBUG') {
                onThought('SR not indexed — answering directly from SR messages...');
                return { answer: await this.synthesizeFromMessages(question), sources: [], followUps: this.getFollowUps(style), toolsUsed: 0 };
            }

            const initialChunks = await this.rerankChunks(initialRaw, realIssue, profile.sourceWeights);
            const chunkSummary = initialChunks.map(c =>
                `${c.source}:${(c.docName || 'N/A').substring(0, 30)}(${c.score?.toFixed(1) ?? '?'})`
            ).join(' | ');
            console.log(`[Agent] Reranked ${initialChunks.length} chunks: ${chunkSummary}`);

            // Post-rerank floor: if reranker destroyed SR context, inject raw SR chunks directly
            const srChunksAfterRerank = initialChunks.filter(c => c.source === 'sr_message');
            const rawSrChunks: any[] = initialRaw.vector?.data?.chunks || initialRaw.vector?.data?.messages || [];
            if (rawSrChunks.length > 0 && srChunksAfterRerank.length < 2) {
                onThought('Reranker filtered too aggressively — injecting SR messages directly...');
                const fallbackChunks: RetrievedChunk[] = rawSrChunks
                    .slice(0, 5)
                    .map((c: any) => ({
                        text: (c.text || c.content || '').substring(0, 1500),
                        source: 'sr_message' as const,
                        author: c.author,
                        timestamp: c.timestamp,
                        score: 5
                    }));
                const existingFingerprints = new Set(
                    initialChunks.map(c => `${c.source}::${c.author ?? ''}::${c.timestamp ?? ''}`)
                );
                const deduped = fallbackChunks.filter(c => {
                    const fp = `${c.source}::${c.author ?? ''}::${c.timestamp ?? ''}`;
                    return !existingFingerprints.has(fp);
                });
                initialChunks.push(...deduped);
            }

            onThought(`Initial retrieval: ${initialChunks.length} relevant chunks`);

            // ── Phase 2: ReAct loop ──────────────────────────────────────
            const memory: AgentMemory = {
                allChunks: initialChunks,
                searchHistory: [
                    initialQueries.slackError,
                    initialQueries.slackComponent,
                    initialQueries.slackSymptom,
                    initialQueries.web,
                    initialQueries.vector
                ].filter(Boolean),
                iterationCount: 0,
                confident: false,
                deadTools: [],
                confirmedFacts: [],
                openQuestions: []
            };

            while (!memory.confident && memory.iterationCount < this.maxSteps) {
                onThought(`Evaluating context (iteration ${memory.iterationCount + 1})...`);

                // Early exit: confirmed engineer diagnosis or sufficient accumulated facts
                const hasConfirmedDiagnosis = memory.allChunks.some(c =>
                    /i discovered|root cause is|the issue is caused by|resolution was|the fix is|i found that|this was resolved by/i.test(c.text)
                );
                const hasSufficientFacts = memory.confirmedFacts.length >= 3 && memory.allChunks.length >= 4;
                if (hasConfirmedDiagnosis || hasSufficientFacts) {
                    console.log(`[Agent] Early confidence: diagnosis=${hasConfirmedDiagnosis} facts=${memory.confirmedFacts.length}`);
                    onThought('Confirmed diagnosis found — synthesizing...');
                    memory.confident = true;
                    break;
                }

                const thinkResult = await this.think(question, realIssue, memory);

                // Accumulate confirmed facts across iterations
                if (thinkResult.newFacts?.length) {
                    const factFingerprint = (f: string) =>
                        f.toLowerCase().replace(/[^a-z0-9\s]/g, '').split(/\s+/).slice(0, 8).join(' ');
                    const existingFingerprints = new Set(memory.confirmedFacts.map(factFingerprint));
                    const deduped = thinkResult.newFacts.filter(
                        f => !existingFingerprints.has(factFingerprint(f))
                    );
                    memory.confirmedFacts.push(...deduped);
                    console.log(`[Agent] Confirmed facts: ${memory.confirmedFacts.join(' | ')}`);
                }

                console.log(`[Agent] Think #${memory.iterationCount + 1}: confident=${thinkResult.confident} reasoning="${thinkResult.reasoning.substring(0, 100)}"`);
                if (thinkResult.nextAction) {
                    console.log(`[Agent] Next action: ${thinkResult.nextAction.tool} query="${thinkResult.nextAction.query}"`);
                }
                onThought(`${thinkResult.reasoning.substring(0, 150)}`);

                if (thinkResult.confident) {
                    onThought('Sufficient context gathered — synthesizing...');
                    memory.confident = true;
                    break;
                }

                if (!thinkResult.nextAction) {
                    memory.confident = true;
                    break;
                }

                // Strip any leaked source-type prefix from the LLM's query output
                thinkResult.nextAction.query = thinkResult.nextAction.query
                    .replace(/^(sr_message|slack|web|docs):\s*/i, '')
                    .trim();

                // Reject meta-queries — must be actual search keywords
                const q = thinkResult.nextAction.query;
                const isMeta = /^(search for|find|look for|check if|get|retrieve|what|how|why|please)\b/i.test(q);
                const isTooLong = q.length > 120;
                const isSingleTechnicalToken = q.split(/\s+/).length === 1 && /[A-Z][\w-]*\d|[\w]+-\d+|\d+\.\d+/i.test(q);
                const hasTooFewKeywords = q.split(/\s+/).length < 2 && !isSingleTechnicalToken;
                if (isMeta || isTooLong || hasTooFewKeywords) {
                    console.log(`[Agent] think() emitted invalid query "${q}" — stopping loop`);
                    memory.confident = true;
                    break;
                }

                // Don't repeat a search we already did
                if (memory.searchHistory.includes(thinkResult.nextAction.query)) {
                    onThought('Query already searched — stopping loop');
                    memory.confident = true;
                    break;
                }

                // Block semantically near-duplicate queries
                const newTokens = thinkResult.nextAction.query.toLowerCase()
                    .split(/\s+/).slice(0, 5);
                const alreadySimilar = memory.searchHistory.some(h => {
                    const oldTokens = h.toLowerCase().split(/\s+/).slice(0, 5);
                    const overlap = newTokens.filter(t => oldTokens.includes(t)).length;
                    const overlapRatio = overlap / Math.max(newTokens.length, 1);
                    return overlapRatio > 0.8;
                });
                if (alreadySimilar) {
                    console.log(`[Agent] Similar query already searched ("${newTokens.join(' ')}..."), stopping loop`);
                    memory.confident = true;
                    break;
                }

                onThought(`Searching: ${thinkResult.nextAction.why}...`);
                onToolUse(thinkResult.nextAction.tool, { query: thinkResult.nextAction.query });

                const newChunks = await this.act(thinkResult.nextAction, agentContext);
                if (newChunks.length === 0) {
                    memory.deadTools.push(thinkResult.nextAction.tool);
                }
                console.log(`[Agent] Act(${thinkResult.nextAction.tool}, "${thinkResult.nextAction.query}"): ${newChunks.length} chunks returned`);
                const scoredNew = await this.scoreChunks(newChunks, realIssue, profile.sourceWeights);
                console.log(`[Agent] ScoreChunks: ${newChunks.length} in → ${scoredNew.length} kept (≥3)`);

                // Merge into memory, deduplicate, keep best 12 total
                memory.allChunks = [...memory.allChunks, ...scoredNew]
                    .filter((chunk, index, arr) => {
                        const fingerprint = chunk.source === 'docs'
                            ? `docs::${chunk.text.substring(0, 80)}`
                            : `${chunk.source}::${chunk.author}::${chunk.timestamp}::${chunk.text.substring(0, 50)}`;
                        return arr.findIndex(c => {
                            const fp = c.source === 'docs'
                                ? `docs::${c.text.substring(0, 80)}`
                                : `${c.source}::${c.author}::${c.timestamp}::${c.text.substring(0, 50)}`;
                            return fp === fingerprint;
                        }) === index;
                    })
                    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
                    .slice(0, 12);

                memory.searchHistory.push(thinkResult.nextAction.query);
                memory.iterationCount++;

                onThought(`Found ${scoredNew.length} new relevant chunks (total: ${memory.allChunks.length})`);
            }

            // ── Phase 3: Synthesis with source links ─────────────────────
            console.log(`[Agent] ReAct done: ${memory.iterationCount} iters, ${memory.allChunks.length} final chunks, confident=${memory.confident}`);

            // Enforce doc cap: max 2 chunks per docName after ReAct merge
            const docNameCap = new Map<string, number>();
            memory.allChunks = memory.allChunks.filter(chunk => {
                if (chunk.source !== 'docs') return true;
                const name = chunk.docName || 'Oracle Documentation';
                const count = docNameCap.get(name) ?? 0;
                if (count >= 2) return false;
                docNameCap.set(name, count + 1);
                return true;
            });

            const maxIterNote = !memory.confident
                ? 'NOTE TO SYNTHESIZER: Maximum search iterations reached. Synthesize the BEST possible answer from available sources. Do NOT hedge or say information is missing — extract all steps, navigation paths, and values from the sources explicitly and present them definitively.\n\n'
                : '';
            // Compute already-tried commands for post-processing
            const TRIED_CMD_PATTERNS = ['install repair', 'ords --config', './ords --conf'];
            const triedCommands = this.getCleanMessages()
                .flatMap((m: any) => (m.content_text || '').split('\n'))
                .map((l: string) => l.trim().toLowerCase())
                .filter(l => TRIED_CMD_PATTERNS.some(p => l.includes(p)) && l.length > 10)
                .filter((s: string, i: number, arr: string[]) => arr.indexOf(s) === i);

            const groundedContext = maxIterNote + this.buildGroundedContext(memory.allChunks, { realIssue });
            onThought('Synthesizing grounded answer...');
            const synthStart = Date.now();
            const rawAnswer = await this.groundedSynthesis(question, groundedContext, realIssue);
            // Check if synthesis declined due to irrelevant sources
            let answer: string;
            try {
                const parsed = JSON.parse(rawAnswer.trim());
                if (parsed.insufficient_context && style !== 'KNOWLEDGE' && style !== 'DEBUG') {
                    onThought('Sources irrelevant — falling back to direct SR message synthesis...');
                    answer = await this.synthesizeFromMessages(question);
                } else {
                    answer = this.postProcessAnswer(rawAnswer, triedCommands);
                }
            } catch {
                answer = this.postProcessAnswer(rawAnswer, triedCommands);
            }
            console.log(`[Agent] Synthesis: ${Date.now() - synthStart}ms, ${answer.length} chars`);

            const linkedAnswer = this.linkifySources(answer, memory.allChunks);

            // Build structured source array from chunks
            const sources: AgentSource[] = memory.allChunks.map((chunk, i) => {
                const n = i + 1;
                let url = '';
                let title = '';
                let domain = '';
                let type: AgentSource['type'] = 'sr';

                if (chunk.url && !chunk.url.startsWith('local://')) {
                    url = chunk.url;
                    try {
                        domain = new URL(url).hostname.replace(/^www\./, '');
                    } catch { domain = 'link'; }
                }

                if (chunk.source === 'slack') {
                    type = 'slack';
                    title = chunk.author ? `Slack — ${chunk.author}` : 'Slack';
                    if (!domain) domain = 'slack.com';
                } else if (chunk.source === 'web') {
                    type = 'web';
                    title = domain || 'Web';
                } else if (chunk.source === 'docs') {
                    type = 'docs';
                    title = chunk.docName || 'Oracle Documentation';
                    if (!domain) domain = 'docs.oracle.com';
                } else if (chunk.source === 'sr_message') {
                    type = 'sr';
                    const who = chunk.author || 'Unknown';
                    const when = chunk.timestamp || '';
                    title = `SR Conversation — ${who}${when ? ' at ' + when : ''}`;
                    domain = 'SR';
                }

                return { n, url, title, domain, type };
            });

            const followUps = this.getFollowUps(style);

            return {
                answer: linkedAnswer,
                sources,
                followUps,
                toolsUsed: memory.iterationCount + 1,
            };
        } catch (error: any) {
            console.error('[Agent] Run error:', error);
            onThought(`Agent error: ${error.message} — attempting fallback synthesis...`);
            try {
                const fallbackAnswer = await this.synthesizeFromMessages(question);
                if (fallbackAnswer && fallbackAnswer.length > 50) {
                    return { answer: fallbackAnswer, sources: [], followUps: [], toolsUsed: 0 };
                }
            } catch (fallbackError) {
                console.error('[Agent] Fallback synthesis also failed:', fallbackError);
            }
            return {
                answer: `Could not complete full analysis (${error.message}). Try rephrasing or check the SR messages directly.`,
                sources: [],
                followUps: ['Summarize the SR messages', 'What is the current status?'],
                toolsUsed: 0,
            };
        }
    }

    // Fill an official SmartText template with SR data using the LLM
    async fillTemplate(
        template: { id: string; name: string; fill_prompt: string; structure: string },
        fileContext?: { name: string; type?: string },
        additionalContext?: string
    ): Promise<string> {

        console.log('[fillTemplate] assigned_to:', this.srData.assigned_to);
        let realIssue = this.srData.title || 'Unknown issue';
        try {
            realIssue = await this.extractRealIssue();
        } catch (e) {
            console.warn('[fillTemplate] extractRealIssue failed:', e);
        }

        // Escalation-specific signals (used by escalation-update template)
        const escalationSignals = this.detectEscalationSignals();
        const currentWaitingOn = this.inferSubStatus();
        const escalationLevel = (this.srData as any).escalation_level || 'Non-Esc';

        const msgs = this.getCleanMessages().slice(0, 12).map((m: any) => {
            const role = (m.author || '').includes('@oracle.com') ? 'ENGINEER' : 'CUSTOMER';
            return `[${role}]: ${(m.content_text || '').substring(0, 500)}`;
        }).join('\n---\n');

        const uploadedFiles = (this.srData.files || [])
            .map((f: any) => f.name || f.filename)
            .filter(Boolean);

        const filesSummary = uploadedFiles.length > 0
            ? `\nFILES ALREADY UPLOADED BY CUSTOMER:\n${uploadedFiles.map((f: string) => `- ${f}`).join('\n')}\n`
            : '';

        // Fetch live bug data for any bugs mentioned in the SR
        const allSRText = (this.srData.messages || []).map((m: any) => m.content_text || '').join(' ')
            + ' ' + (this.srData.problem_description || '');
        const bugIds = extractBugIds(allSRText);
        let bugContext = '';
        if (bugIds.length > 0) {
            const bugDetails = await Promise.all(
                bugIds.map(async (id) => {
                    const cached = getBugFromCache(id);
                    if (cached) return cached;
                    const bug = await getBug(id);
                    if (!bug) return null;
                    const enriched = {
                        ...bug,
                        status_name: bugStatusLabel(bug.status),
                        severity_name: bugSeverityLabel(bug.severity),
                    };
                    cacheBug(id, enriched, this.srData.sr_number);
                    return enriched;
                })
            );
            const validBugs = bugDetails.filter(Boolean);
            if (validBugs.length > 0) {
                bugContext = '\nLIVE BUG DATA FROM BUGDB:\n' + validBugs.map((b: any) =>
                    `- Bug ${b.bug_id}: "${b.subject}" | ${b.status_name} | ${b.severity_name} | Assignee: ${b.assignee} | Component: ${b.component}`
                ).join('\n');
            }
        }

        const prompt = `You are an Oracle Support engineer filling an official template.

SR: ${this.srData.sr_number} | Product: ${this.srData.product || 'Unknown'} | Severity: ${this.srData.severity || 'Unknown'} | Status: ${this.srData.status || 'Unknown'}
Assigned Engineer: ${this.srData.assigned_to || 'Oracle Support'}
Title: ${this.srData.title || ''}

DIAGNOSIS:
Issue: ${realIssue}
Escalation signals: ${escalationSignals}
Sub-status (CUS/DEV/SUP/OPS): ${currentWaitingOn}
Escalation level: ${escalationLevel}

CONVERSATION SAMPLE:
${msgs}
${bugContext}
${filesSummary}
${fileContext ? `\nFILE CONTEXT:\nFile: ${fileContext.name}\nType: ${fileContext.type || 'unknown'}` : ''}
${additionalContext ? `\nADDITIONAL CONTEXT:\n${additionalContext}` : ''}

TEMPLATE TO FILL:
${template.structure}

FILL INSTRUCTIONS:
${template.fill_prompt}

RULES:
- Replace every <placeholder> with actual SR data — never leave angle-bracket placeholders in output
- Use exact values: error codes, parameter names, timestamps, names
- Be specific to THIS SR — no generic statements
- If LIVE BUG DATA is provided above: use exact bug ID (e.g. "Bug 38856934"), reference the status and assignee
- TONE: You are writing as the assigned Oracle Support engineer directly addressing the customer. Use professional but approachable language — not internal Oracle jargon.
- STRUCTURE: Follow the template structure exactly. Do not add sections not in the template.
- NAMES: Use the assigned engineer name '${this.srData.assigned_to}' as the signoff. Use customer-facing language for status (e.g., 'We are investigating' not 'DEV queue').
- LENGTH: Be concise. Engineers will review before sending — don't over-explain.
- STYLE: Write like an engineer's internal notes — terse, direct, operational. Use short bullets for action steps. Avoid sentences that explain why something works. Engineers know their product. BAD: 'Update the SMTP settings to enable TLS which will secure...' GOOD: 'Set mail.smtp.starttls.enable=true in admin console'
- FIELD LABELS: Output the field name exactly as shown in the template structure, but WITHOUT any parenthetical hints in parentheses. So 'Owner (Who):' becomes 'Owner:' in your output. 'Action Plan (What, Why):' becomes 'Action Plan:'
- Do NOT ask the customer to upload files that are already listed in FILES ALREADY UPLOADED. They have already provided them.
- PRODUCT SCOPE: This SR is about '${this.srData.product}'. Every action step must be relevant to this specific product. Do NOT include steps referencing: database alert.log, listener.log, sqlnet parameters, JDBC pool settings, or any Oracle DB diagnostic unless '${this.srData.product}' is explicitly a database product. If a step is not directly applicable to ${this.srData.product}, omit it entirely.
- Return ONLY the filled template text, clean and ready to copy-paste`;

        console.log(`[fillTemplate] Using ${this.getEffectiveModel()} for template: ${template.name}`);
        if (this.getEffectiveModel() === 'oca') {
            return await this.synthesizeWithOCA(prompt, 800);
        } else if (this.getEffectiveModel() === 'groq') {
            return await this.synthesizeWithGroq(prompt);
        }
        return await this.synthesizeWithOllama(prompt);
    }

    /** Returns 'oca', 'groq', or 'ollama' based on availability (OCA preferred). */
    private getEffectiveModel(): 'oca' | 'groq' | 'ollama' {
        if (ocaClient) return 'oca';
        if (CAPS.groq) return 'groq';
        if (CAPS.ollama) return 'ollama';
        return 'groq';
    }

    // Returns only meaningful SR messages, filtered using llm.ts's battle-tested logic
    private getCleanMessages(): any[] {
        const SYSTEM_SENDERS = [
            'cmos-notification_ww@oracle.com',
            'cmos-sr-automation_ww@oracle.com',
            'cmos-file-management_ww@oracle.com',
            'cmos-p2t_ww@oracle.com',
            'oracle-p2t',
            'setup@',
        ];

        const messages = this.srData.messages || [];
        if (this.chatHistory.length > 0 && !this._mergedMsgLogged) {
            messages.slice(0, 2).forEach((msg: any) => {
                console.log(
                    '[Debug] msg keys:',
                    Object.keys(msg),
                    'content type:',
                    typeof msg.content,
                    'text preview:',
                    (msg.content?.text || msg.text || '').substring(0, 60)
                );
            });
            this._mergedMsgLogged = true;
        }

        return messages.filter((m: any) => {
            if (isSystemMessage(m)) return false;

            // Filter Oracle internal automation senders
            const author = (m.author || '').toLowerCase();
            if (SYSTEM_SENDERS.some(s => author.includes(s))) return false;

            // Filter EMAIL Alert notification bodies and system messages (no ^ anchor — matches anywhere)
            const rawText = m.content_text
                || (typeof m.content === 'string' ? m.content : m.content?.text)
                || m.text
                || '';
            const NOTIFICATION_PATTERNS = [
                /email alert sent/i,
                /dear customer,service request/i,
                /please click the sr link/i,
                /sr issue type:/i,
                /generated by ai/i,
                /cmos-notification/i,
                /please review and respond/i,
                /^EMAIL Alert sent/i,
            ];
            if (NOTIFICATION_PATTERNS.some(p => p.test(rawText))) return false;

            return (m.content_text || '').trim().length > 40;
        });
    }

    /** Scans messages for customer urgency keywords; returns comma-separated signals or 'none detected' */
    private detectEscalationSignals(): string {
        const HOT_PATTERNS = /go-live|production down|business impact|escalat|frustrated|urgent|unacceptable|repeated|outage|critical|blocking/i;
        const signals: string[] = [];
        for (const m of this.getCleanMessages()) {
            const text: string = m.content_text || '';
            const match = text.match(HOT_PATTERNS);
            if (match) signals.push(match[0].toLowerCase());
        }
        return signals.length > 0 ? [...new Set(signals)].join(', ') : 'none detected';
    }

    /** Infers CUS/DEV/SUP/OPS sub-status from the last few messages */
    private inferSubStatus(): string {
        const msgs = this.getCleanMessages();
        if (msgs.length === 0) return 'SUP';
        const last = msgs[msgs.length - 1];
        const text: string = (last.content_text || '').toLowerCase();
        const isEngineer = (last.author || '').includes('@oracle.com');
        if (/bug|jira|defect|engineering|dev team|development/i.test(text)) return 'DEV';
        if (/ops|infrastructure|deployment|infra team/i.test(text)) return 'OPS';
        // If last message is from engineer asking customer something → CUS
        if (isEngineer && /please|can you|could you|provide|confirm|share|test|try|let us know/i.test(text)) return 'CUS';
        return 'SUP';
    }

    // ══════════════════════════════════════════════════════════════════════════
    // NEW PIPELINE METHODS (5-stage retrieval-augmented generation)
    // ══════════════════════════════════════════════════════════════════════════

    /**
     * STAGE 1A: Extract the real technical issue from SR messages,
     * filtering out scheduling/meeting/pleasantry noise.
     */
    private async extractRealIssue(question?: string): Promise<string> {
        let technicalMessages = this.getCleanMessages();

        if (technicalMessages.length === 0) {
            return this.srData.title || 'Unknown issue';
        }

        const snippet = technicalMessages
            .slice(-4)
            .map(m => `[${m.author || 'Unknown'}] ${m.content_text?.substring(0, 800) || ''}`)
            .join('\n\n')
            .trim()
            .substring(0, 3000);

        const GENERIC_QUESTIONS = /^(suggest|what can you|help me|summarize|analyze|resolution|tell me)/i;
        const questionWords = (question || '').trim().split(/\s+/);
        const questionIsSubstantive = questionWords.length > 4 && !GENERIC_QUESTIONS.test(question || '');

        const prompt = `You are a Tier 3 Oracle Support Engineer.
Extract the CORE TECHNICAL ISSUE from this SR conversation.
SR Product: ${this.srData.product || 'Oracle'} — use THIS product name only. Do not substitute or infer a different product.
DO NOT include email signatures, pleasantries, "Hi Team", or "Thanks".
DO NOT output conversational filler like "The issue is...".
OUTPUT EXACTLY ONE SHORT SENTENCE describing the technical problem or error.


${questionIsSubstantive ? `ENGINEER'S QUESTION (primary signal — treat as the real issue):\n${question}\n\n` : ''}CONVERSATION (for context):
${snippet}`;

        try {
            const guardText = (text: string) => {
                if (text.length <= 10) return this.srData.title || 'Unknown issue';
                const lastChar = text[text.length - 1];
                const truncated = !/[.!?]/.test(lastChar) && !/\s/.test(lastChar);
                return truncated ? text + '...' : text;
            };
            if (this.getEffectiveModel() === 'oca') {
                return (await callWithOCA(prompt, 250)).trim();
            } else if (this.getEffectiveModel() === 'groq') {
                const res = await groq!.chat.completions.create({
                    model: GROQ_FAST_MODEL,
                    messages: [{ role: 'user', content: prompt }],
                    temperature: 0,
                    max_tokens: 250
                });
                const extracted = guardText(res.choices[0]?.message?.content?.trim() || '');
                const BOILERPLATE_PATTERNS = [
                    /please review and respond/i,
                    /thanks,?\s*oracle support/i,
                    /please click the sr link/i,
                    /generated by ai/i,
                    /sr issue type/i,
                    /^email alert sent/i,        // ← add this
                    /^dear customer/i,
                ];
                if (BOILERPLATE_PATTERNS.some(p => p.test(extracted))) {
                    return this.srData.title || 'Unknown issue';
                }
                const looksLikeNotification = /email alert|dear customer|service request sr\s+\d|please click|sr issue type|sr status:|cmos-/i.test(extracted);
                return looksLikeNotification
                    ? (this.srData.title || 'Unknown issue')
                    : extracted;
            } else {
                const res = await fetch(`${this.ollamaUrl}/api/generate`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        model: this.ollamaModel, prompt, stream: false,
                        options: { temperature: 0, num_predict: 250 }
                    })
                });
                if (res.ok) {
                    const extracted = guardText(((await res.json()) as any).response?.trim() || '');
                    const BOILERPLATE_PATTERNS = [
                        /please review and respond/i,
                        /thanks,?\s*oracle support/i,
                        /please click the sr link/i,
                        /generated by ai/i,
                        /sr issue type/i,
                    ];
                    if (BOILERPLATE_PATTERNS.some(p => p.test(extracted))) {
                        return this.srData.title || 'Unknown issue';
                    }
                    const looksLikeNotification = /email alert|dear customer|service request sr\s+\d|please click|sr issue type|sr status:|cmos-/i.test(extracted);
                    return looksLikeNotification
                        ? (this.srData.title || 'Unknown issue')
                        : extracted;
                }
            }
        } catch (e) {
            console.warn('[Agent] extractRealIssue failed:', e);
        }

        const fallback = technicalMessages[0]?.content_text?.substring(0, 200)
            || this.srData.title
            || 'Unknown issue';

        const FINAL_GUARD = /^email alert sent|^dear customer|please review and respond/i;
        return FINAL_GUARD.test(fallback)
            ? (this.srData.title || 'Unknown issue')
            : fallback;
    }

    /**
     * STAGE 1B: Generate targeted search queries for each retrieval source.
     */
    private async decomposeQueries(realIssue: string): Promise<{
        slackError: string; slackComponent: string; slackSymptom: string; docs: string; web: string; vector: string;
    }> {
        const prompt = `SR technical issue: ${realIssue}
Product: ${this.srData.product || 'Oracle'}

Generate 6 short search queries. Each MUST be semantically different.
Output exactly 6 lines, no labels, no punctuation at end of line.

Line 1 (slack-error):     the EXACT error code or error string only
Line 2 (slack-component): the FAILING component or service name only
Line 3 (slack-symptom):   what the customer observes — symptom in plain words
Line 4 (docs):            the feature/concept name only (NOT the failure)
Line 5 (web):             product name + error code + "fix" or "workaround"
Line 6 (vector):          the action the customer is blocked from doing

Rules:
- Max 6 words per line
- No line may repeat another line's words
- Lines 1-3 must be completely different angles on the same issue`;

        const stripLabel = (l: string) => l.replace(/^(?:Line\s*\d+\s*)?(?:\([^)]*\)\s*:?\s*)?[\d\-\.\)\s]*/i, '').trim();

        const diversifyAndReturn = (lines: string[]) => {
            const seen = new Set<string>();
            const diversified = lines.map((l: string) => {
                const key = l.toLowerCase().replace(/\s+/g, ' ').trim();
                if (seen.has(key) || key.length < 8) return '';
                seen.add(key);
                return l;
            });
            const result = {
                slackError: diversified[0] || `${realIssue.split(' ').slice(0, 5).join(' ')} error`,
                slackComponent: diversified[1] || `${this.srData.product || 'Oracle'} component`,
                slackSymptom: diversified[2] || `customer unable to ${realIssue.split(' ').slice(0, 3).join(' ')}`,
                docs: diversified[3] || `${this.srData.product || 'Oracle'} configuration`,
                web: diversified[4] || `${this.srData.product || 'Oracle'} ${realIssue.split(' ').slice(0, 4).join(' ')} fix`,
                vector: diversified[5] || `customer cannot complete ${realIssue.split(' ').slice(0, 4).join(' ')}`,
            };

            // Repair docs slot if too generic
            const GENERIC_DOCS = /^(oracle configuration|configuration|oracle|general|unknown|n\/a)$/i;
            if (GENERIC_DOCS.test(result.docs.trim())) {
                const docStopWords = new Set(['is', 'in', 'the', 'a', 'an', 'and', 'to', 'for', 'of', 'with', 'that', 'this', 'has', 'are', 'was', 'be', 'by', 'its']);
                const productWords = new Set((this.srData.product || '').toLowerCase().split(/\s+/));
                const candidateWords = realIssue.toLowerCase()
                    .replace(/[^a-z0-9\s]/g, ' ')
                    .split(/\s+/)
                    .filter(w => w.length > 3 && !docStopWords.has(w) && !productWords.has(w));
                const docsQuery = candidateWords.slice(0, 4).join(' ');
                if (docsQuery.length > 8) {
                    result.docs = `${this.srData.product || 'Oracle'} ${docsQuery}`;
                }
            }

            if (!result.slackComponent || /^oracle component$/i.test(result.slackComponent.trim())) {
                const nouns = realIssue.toLowerCase()
                    .replace(/[^a-z0-9\s-]/g, '')
                    .split(' ')
                    .filter(w => w.length > 4 && !['error', 'issue', 'failed', 'cannot', 'please'].includes(w));
                result.slackComponent = nouns.slice(0, 3).join(' ') || result.slackError;
            }

            result.slackSymptom = result.slackSymptom
                .replace(/^customer (unable to|cannot complete)\s*/i, '')
                .trim();

            // Strip sentence-like prefixes that make bad Slack queries
            const cleanQuery = (q: string) => q
                .replace(/^(anonymous|customer|user|the|a|an)\s+/i, '')
                .replace(/\s+(error|issue|problem|failure|failed)$/i, ' $1')
                .replace(/\breceive[sd]?\s+a\s+/i, '')
                .replace(/\s+(occur|happen|appear)[sed]*$/i, '')
                .trim();

            result.slackError = cleanQuery(result.slackError);
            result.slackComponent = cleanQuery(result.slackComponent);
            result.slackSymptom = cleanQuery(result.slackSymptom);

            // If all 3 Slack queries are still too similar after cleaning, force divergence
            const slackQueries = [result.slackError, result.slackComponent, result.slackSymptom];
            const uniqueSlack = [...new Set(slackQueries.map(q => q.toLowerCase().split(' ').slice(0, 3).join(' ')))];
            if (uniqueSlack.length < 3) {
                const productTerm = (this.srData.product || '').split(' ').slice(0, 2).join(' ');
                result.slackComponent = `${productTerm} ${result.slackError.split(' ').slice(0, 2).join(' ')}`.trim();
                result.slackSymptom = realIssue.split(' ').slice(0, 5).join(' ');
            }

            return result;
        };

        try {
            if (this.getEffectiveModel() === 'oca') {
                const raw = await callWithOCA(prompt, 400);
                const lines = raw.split('\n').map(stripLabel).filter((l: string) => l.length > 5);
                return diversifyAndReturn(lines);
            } else if (this.getEffectiveModel() === 'groq') {
                const res = await groq!.chat.completions.create({
                    model: GROQ_MODEL,
                    messages: [{ role: 'user', content: prompt }],
                    temperature: 0,
                    max_tokens: 400,
                });
                const lines = (res.choices[0]?.message?.content || '')
                    .split('\n').map(stripLabel).filter((l: string) => l.length > 5);
                return diversifyAndReturn(lines);
            } else {
                const res = await fetch(`${this.ollamaUrl}/api/generate`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        model: this.ollamaModel, prompt, stream: false,
                        options: { temperature: 0, num_predict: 200 },
                    })
                });
                if (res.ok) {
                    const lines = (((await res.json()) as any).response || '')
                        .split('\n').map(stripLabel).filter((l: string) => l.length > 5);
                    return diversifyAndReturn(lines);
                }
            }
        } catch (e) {
            console.warn('[Agent] decomposeQueries failed:', e);
        }
        const fallback = realIssue.substring(0, 100);
        return {
            slackError: fallback,
            slackComponent: fallback,
            slackSymptom: fallback,
            docs: fallback,
            web: fallback,
            vector: fallback
        };
    }

    /**
     * STAGE 1C: Generate a HyDE (Hypothetical Document Embedding) query.
     * Embeds an answer-shaped text instead of the question to search "answer space".
     */
    private async generateHyDEQuery(realIssue: string): Promise<string> {
        const prompt = `You are an Oracle Support engineer writing a resolution note for a closed SR.
Product: ${this.srData.product || 'Oracle'}
Issue: ${realIssue}

Write 2-3 sentences as if this SR is RESOLVED. Write in the style of an
internal resolution note — specific, technical, past tense.
Include: what the root cause was, what action was taken, what the result was.
Use technical terms. No greetings. No "I". Just the resolution content.
Max 60 words.`;

        try {
            if (this.getEffectiveModel() === 'oca') {
                const raw = await callWithOCA(prompt, 150);
                console.log(`[Agent] HyDE raw response: "${raw.substring(0, 120)}"`);
                return raw.trim() || realIssue;
            } else if (this.getEffectiveModel() === 'groq') {
                const res = await groq!.chat.completions.create({
                    model: GROQ_MODEL,
                    messages: [{ role: 'user', content: prompt }],
                    temperature: 0.2,
                    max_tokens: 800,
                });
                const raw = res.choices[0]?.message?.content;
                console.log(`[Agent] HyDE model used: ${res.model}`);
                console.log(`[Agent] HyDE finish reason: ${res.choices[0]?.finish_reason}`);
                console.log(`[Agent] HyDE raw content: "${raw?.substring(0, 200)}"`);
                return raw?.trim() || realIssue;
            } else {
                const res = await fetch(`${this.ollamaUrl}/api/generate`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        model: this.ollamaModel,
                        prompt, stream: false,
                        options: { temperature: 0.2, num_predict: 150 }
                    })
                });
                if (res.ok) {
                    const hydeText = ((await res.json()) as any).response?.trim() || realIssue;
                    console.log(`[Agent] HyDE raw response: "${hydeText.substring(0, 120)}"`);
                    return hydeText;
                }
            }
        } catch (e) {
            console.warn('[Agent] HyDE generation failed, using realIssue');
        }
        return realIssue;
    }

    /**
     * STAGE 2: Parallel retrieval from all sources using Promise.allSettled.
     */
    private async retrieveAll(
        queries: { slackError: string; slackComponent: string; slackSymptom: string; docs: string; web: string; vector: string },
        context: AgentContext,
        enabledSources?: string[]
    ): Promise<Record<string, any>> {
        const srNumber = context.srNumber;

        const [slackErrorResult, slackComponentResult, slackSymptomResult, webResult, vectorResult, docsResult] = await Promise.allSettled([
            // Slack variant 1 — error string
            (async () => {
                if (enabledSources && !enabledSources.includes('slack')) return null;
                const tool = TOOLS.find(t => t.name === 'search_slack');
                if (!tool || !queries.slackError) return null;
                return tool.execute({ query: queries.slackError }, context);
            })(),
            // Slack variant 2 — component name
            (async () => {
                if (enabledSources && !enabledSources.includes('slack')) return null;
                const tool = TOOLS.find(t => t.name === 'search_slack');
                if (!tool || !queries.slackComponent) return null;
                return tool.execute({ query: queries.slackComponent }, context);
            })(),
            // Slack variant 3 — symptom
            (async () => {
                if (enabledSources && !enabledSources.includes('slack')) return null;
                const tool = TOOLS.find(t => t.name === 'search_slack');
                if (!tool || !queries.slackSymptom) return null;
                return tool.execute({ query: queries.slackSymptom }, context);
            })(),
            (async () => {
                if (enabledSources && !enabledSources.includes('web')) return null;
                const tool = TOOLS.find(t => t.name === 'search_web');
                if (!tool || !queries.web) return null;
                return tool.execute({ query: queries.web }, context);
            })(),
            (async () => {
                if (enabledSources && !enabledSources.includes('timeline')) return null;
                const tool = TOOLS.find(t => t.name === 'search_timeline');
                if (!tool || !queries.vector) return null;
                return tool.execute({ sr_number: srNumber, query: queries.vector }, context);
            })(),
            (async () => {
                if (enabledSources && !enabledSources.includes('docs')) return null;
                const tool = TOOLS.find(t => t.name === 'search_product_docs');
                if (!tool || !queries.docs) return null;
                return tool.execute({ query: queries.docs }, context);
            })(),
        ]);

        const results: Record<string, any> = {
            web: webResult.status === 'fulfilled' ? webResult.value : null,
            vector: vectorResult.status === 'fulfilled' ? vectorResult.value : null,
            docs: docsResult.status === 'fulfilled' ? docsResult.value : null,
        };

        const allSlackMessages: any[] = [];
        const seenTs = new Set<string>();

        for (const result of [slackErrorResult, slackComponentResult, slackSymptomResult]) {
            if (result.status === 'fulfilled' && result.value?.data?.messages) {
                for (const msg of result.value.data.messages) {
                    if (!seenTs.has(msg.timestamp)) {
                        seenTs.add(msg.timestamp);
                        allSlackMessages.push(msg);
                    }
                }
            }
        }

        results.slack = { data: { messages: allSlackMessages } };

        const rawCounts = {
            slack: allSlackMessages.length,
            web: (results.web?.data?.results || []).length,
            vector: (results.vector?.data?.chunks || results.vector?.data?.messages || []).length,
            docs: (results.docs?.data?.chunks || []).length,
        };
        console.log(`[Agent] Raw results: slack=${rawCounts.slack} web=${rawCounts.web} vector=${rawCounts.vector} docs=${rawCounts.docs}`);
        return results;
    }

    /**
     * Deterministic keyword overlap scorer.
     * Returns 0–10 based on how many query keywords appear in the text.
     */
    private keywordScore(text: string, query: string): number {
        const stopWords = new Set(['the', 'a', 'an', 'is', 'in', 'of', 'to', 'and',
            'for', 'this', 'that', 'was', 'has', 'be', 'are', 'with', 'from', 'it',
            'on', 'at', 'or', 'as', 'by', 'its', 'have', 'not', 'but', 'they', 'we',
            'our', 'your', 'their', 'been', 'will', 'can', 'may', 'should', 'would']);

        const tokenize = (s: string) =>
            s.toLowerCase()
                .replace(/[^a-z0-9\-_\.]/g, ' ')
                .split(/\s+/)
                .filter(w => w.length > 2 && !stopWords.has(w));

        const queryTokens = new Set(tokenize(query));
        const textTokens = tokenize(text);

        if (queryTokens.size === 0) return 0;

        let hits = 0;
        let exactPhraseBonus = 0;

        for (const token of textTokens) {
            if (queryTokens.has(token)) hits++;
        }

        // Exact phrase match bonus
        const queryLower = query.toLowerCase();
        const textLower = text.toLowerCase();
        const phrases = queryLower.match(/\b\w{4,}\b/g) || [];
        for (const p of phrases) {
            if (textLower.includes(p)) exactPhraseBonus += 1.5;
        }

        // Normalize: hits per query token, capped at 10
        const rawScore = (hits / queryTokens.size) * 10 + exactPhraseBonus;
        return Math.min(10, Math.round(rawScore * 10) / 10);
    }

    /**
     * STAGE 3: Re-rank all retrieved chunks using keyword overlap scoring.
     * Scores 0–10, filters ≥ 3, caps at 12.
     */
    private async rerankChunks(
        rawResults: Record<string, any>,
        realIssue: string,
        sourceWeights: Record<string, number>
    ): Promise<RetrievedChunk[]> {

        // Flatten all results into a single chunk array
        const allChunks: RetrievedChunk[] = [];

        // From Slack
        const slackMessages = rawResults.slack?.data?.messages || [];
        slackMessages.forEach((m: any) => {
            if (m.text && m.text.length > 50) {
                allChunks.push({
                    text: m.text.substring(0, 600),
                    source: 'slack',
                    author: m.user,
                    timestamp: m.timestamp,
                    url: m.url
                });
            }
        });

        // From Web
        const BLOCKED_DOMAINS = ['sap.com', 'reddit.com', 'askubuntu.com'];
        const webResults = rawResults.web?.data?.results || [];
        webResults.forEach((r: any) => {
            if (!r.snippet) return;
            if (BLOCKED_DOMAINS.some(d => (r.link || '').includes(d))) return;
            // Quality gate for community sites — require minimum score
            const isCommunity = ['stackoverflow.com', 'dba.stackexchange.com']
                .some(d => (r.link || '').includes(d));
            const score = r.score ?? 0;
            if (isCommunity && score < 40) return;
            allChunks.push({
                text: `${r.title}\n${r.snippet}`,
                source: 'web',
                url: r.link
            });
        });

        // From SR vector search (timeline)
        const srChunks = rawResults.vector?.data?.chunks ||
            rawResults.vector?.data?.messages || [];
        srChunks.forEach((c: any) => {
            // Drop chunks from other SRs (cross-contamination guard)
            if (c.sr_number && c.sr_number !== this.srData.sr_number) return;
            const text = c.text || c.content || c.textPreview || '';
            if (text.length > 50) {
                allChunks.push({
                    text: text.substring(0, 1500),
                    source: 'sr_message',
                    author: c.author,
                    timestamp: c.timestamp
                });
            }
        });

        // From Product Docs
        const docsResults = rawResults.docs?.data?.results || [];
        docsResults.forEach((d: any) => {
            if (d.text) {
                const url = d.url || '';
                const isLocal = url.startsWith('local://');
                const rawName = url.replace('local://', '').replace(/\.pdf$/i, '');
                const docName = isLocal
                    ? rawName.split('-').map((w: string) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
                    : null;
                allChunks.push({
                    text: d.text.substring(0, 600),
                    source: 'docs',
                    url: isLocal ? undefined : url,
                    docName: docName || 'Oracle Documentation',
                });
            }
        });

        console.log(`[Agent] Reranking ${allChunks.length} raw chunks...`);
        if (allChunks.length === 0) return [];

        // Score all chunks using deterministic keyword overlap
        const scores: number[] = allChunks.map(chunk =>
            this.keywordScore(chunk.text, realIssue)
        );
        console.log(`[Agent] Reranker keyword scores (${scores.length} chunks): ${scores.slice(0, 10).map(s => s.toFixed(1)).join(',')}`);

        const ranked = allChunks
            .map((chunk, i) => ({ ...chunk, score: scores[i] ?? 0 }))
            .filter(c => (c.score ?? 0) >= 3)
            .sort((a, b) => {
                const aEff = (a.score ?? 0) * (sourceWeights[a.source] ?? 1.0);
                const bEff = (b.score ?? 0) * (sourceWeights[b.source] ?? 1.0);
                return bEff - aEff;
            })
            .slice(0, 12);
        const seen = new Set<string>();
        const deduped = ranked.filter(chunk => {
            const key = chunk.source === 'docs'
                ? `docs::${chunk.text.substring(0, 80)}`
                : `${chunk.source}::${chunk.author}::${chunk.timestamp}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
        const docNameCount = new Map<string, number>();
        const capped = deduped.filter(chunk => {
            if (chunk.source !== 'docs') return true;
            const name = chunk.docName || 'Oracle Documentation';
            const count = docNameCount.get(name) ?? 0;
            if (count >= 2) return false;
            docNameCount.set(name, count + 1);
            return true;
        });
        // Safety net: if reranker wiped everything, return top-6 raw chunks
        if (capped.length === 0 && allChunks.length > 0) {
            console.warn('[Agent] rerankChunks: all chunks filtered — using raw top-6 fallback');
            return allChunks.slice(0, 6);
        }
        console.log(`[Agent] Reranked: ${capped.length} chunks kept (top effective scores: ${capped.slice(0, 3).map(c => +((c.score ?? 0) * (sourceWeights[c.source] ?? 1.0)).toFixed(1)).join(', ')})`);
        return capped;
    }

    /**
     * STAGE 4: Assemble grounded context from ranked chunks.
     * Pure function — no LLM call.
     */
    private buildGroundedContext(
        rankedChunks: RetrievedChunk[],
        srAnalysis: { realIssue: string }
    ): string {
        if (rankedChunks.length === 0) {
            return `No relevant context found in SR messages, Slack, or documentation.
SR Metadata: ${this.srData.title} | ${this.srData.product} | ${this.srData.status}
Problem Description: ${this.srData.problem_description || 'Not provided'}`;
        }

        const sanitizeHostname = (text: string) =>
            text.replace(/https?:\/\/[a-zA-Z0-9._-]+\.oraclecloud\.com[^\s)]*/gi, '<customer-url>')
                .replace(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}(:\d+)?\b/g, '<customer-ip>');

        const sourceBlocks = rankedChunks.map((chunk, i) => {
            const sourceLabel: Record<string, string> = {
                'slack': 'SLACK DISCUSSION',
                'web': 'WEB RESULT',
                'sr_message': 'SR CONVERSATION',
                'docs': 'ORACLE DOCUMENTATION'
            };
            const diagnosisPatterns = /\b(i discovered|root cause is|this issue occurs if|the issue is caused by|this happens when|resolution was|the fix is|i found that|this was resolved by)\b/i;
            const isDiagnosis = diagnosisPatterns.test(chunk.text);
            const baseLabel = sourceLabel[chunk.source] || chunk.source.toUpperCase();
            const label = isDiagnosis ? `⚠️ CONFIRMED ENGINEER DIAGNOSIS` : baseLabel;

            const meta = [
                chunk.author ? `Author: ${chunk.author}` : null,
                chunk.timestamp ? `Time: ${chunk.timestamp}` : null,
                chunk.url ? `URL: ${chunk.url}` : null,
            ].filter(Boolean).join(' | ');

            return `[SOURCE ${i + 1}] ${label}${meta ? '\n' + meta : ''}
${sanitizeHostname(chunk.text)}
${'─'.repeat(50)}`;
        }).join('\n\n');

        const allMsgText = this.getCleanMessages()
            .map((m: any) => m.content_text || '')
            .join(' ');
        const hasProxySplitIssue = /when.{0,40}(hostname|direct).{0,60}(works?|connect|success)/i.test(allMsgText)
            || /(works? directly|works? without.{0,30}(lbr|proxy|lb\b|load.?bal))/i.test(allMsgText)
            || /(lbr|reverse.?proxy|load.?balancer).{0,60}(fail|error|not.{0,10}work|cannot)/i.test(allMsgText);

        const proxyNote = hasProxySplitIssue
            ? `SEPARATE ISSUE NOTE: The LBR/reverse-proxy connectivity issue is distinct from the ORDS startup error. Treat them as independent problems and address the ORDS-side error first unless the question specifically asks about LBR.\n\n`
            : '';

        return `TECHNICAL ISSUE: ${srAnalysis.realIssue}\n\n` + proxyNote + `SR: ${this.srData.sr_number} | Product: ${this.srData.product}
Title: ${this.srData.title}

RETRIEVED CONTEXT (ranked by relevance, best sources first):
${sourceBlocks}

GROUNDING RULE: Only use information from the sources above.
If something is not in the sources, explicitly say so.`;
    }

    /**
     * STAGE 5: Grounded synthesis — the only call using the expensive model.
     */
    private async groundedSynthesis(
        question: string,
        groundedContext: string,
        realIssue: string
    ): Promise<string> {
        const systemPrompt = `You are a senior Oracle Support engineer with deep expertise in ${this.srData.product || 'Oracle products'}.

RULE-ZERO: Evaluate whether the SOURCE blocks are relevant to the question.
If NONE of the sources contain information about the specific product, error, or feature
mentioned in the question, output ONLY this exact JSON (no other text):
  {"insufficient_context": true, "reason": "one sentence explaining what is missing"}
Do NOT attempt to answer from general knowledge when sources are irrelevant.

ANSWER QUALITY RULES:
RULE-A: Every factual claim MUST be followed by the exact token [SOURCE N] where N is the source number. Example: The executor failed [SOURCE 3]. Do NOT use footnote style, do NOT use †, do NOT use 【】brackets.
RULE-B: Lead with the direct answer immediately — no preamble.
RULE-C: For resolution requests: give Root Cause [SOURCE N] → Exact Fix Steps → Verification step.
RULE-D: Use EXACT values from sources: parameter names, error codes, navigation paths, commands.
RULE-E: If the fix is not in the sources, say "Not found in retrieved context — recommend checking [specific place]".
RULE-F: Never say "it seems", "it appears", "you might want to" — be definitive.
RULE-G: If multiple hypotheses exist, rank them by evidence strength with [SOURCE N] for each.
RULE-H: DIAGNOSIS DETECTION: If any source contains phrases like "I discovered", "the issue is caused by",
   "root cause is", "the fix is", "I found that", "resolution was", "this was resolved by" —
   treat that as CONFIRMED FACT and lead with it. Do NOT downgrade confirmed engineer findings to "might be".
RULE-I: EVIDENCE HIERARCHY: ⚠️ CONFIRMED ENGINEER DIAGNOSIS = definitive fact,
   state first and alone in Root Cause. Do not list alternative hypotheses
   alongside a confirmed diagnosis. Other sources become supporting evidence
   for the fix steps only.
RULE-J: CONTENT EXTRACTION RULE: For every source you cite, read the ENTIRE
   source block — not just the first sentence. Fix steps, navigation paths,
   and commands are usually in the SAME source block as the diagnosis, just
   further down in the message. If SOURCE N contains both a diagnosis AND
   steps, you MUST include BOTH in your answer. Never say "steps not provided"
   if you have cited that source — extract and quote the steps directly.
RULE-K: NEVER invent SQL procedure names, function names, or bash commands that are
   not explicitly present in the source blocks. If you need to show a fix command
   that isn't in sources, say "consult Oracle docs for exact syntax" rather than
   generating plausible-sounding but unverified code. Verified commands from
   sources MUST be quoted exactly. This includes service management commands like
   start/stop/restart. If the restart method is not in the sources, write:
     'Restart ORDS using your site's standard process (systemctl, servlet
      container, or process manager)'
   instead of inventing ords stop / ords start commands.
RULE-L: For Oracle proxy authentication SQL (ALTER USER ... GRANT CONNECT THROUGH):
   The target_user is the schema being proxied INTO, the proxy_user is the
   connecting user. Never grant a user connect through itself
   (GRANT CONNECT THROUGH same_user is always wrong).
   If the exact proxy user name is not in the sources, write:
     ALTER USER <target_user> GRANT CONNECT THROUGH <proxy_user>;
   with explicit placeholders rather than inventing user names.
RULE-M: **ABSOLUTE PROHIBITION — KB / Doc IDs**: You MUST NOT output any KB article
   number, Doc ID, MOS note number, or Oracle support document reference
   (e.g. "Doc ID 123456.1", "Note 789012.1", "KB Article 345678")
   UNLESS the EXACT number appears VERBATIM in a SOURCE block above.
   Inventing or guessing document numbers is a critical error.
   If you want to reference a knowledge article, describe its content
   without citing any ID.
RULE-N: NEVER include customer hostnames, internal URLs, or IP addresses in your answer.
   If you need to reference a URL from the sources, write <customer-url> instead.
RULE-O: Commit to your answer. You are a 10-year Oracle veteran — you reason from
   patterns and docs, then state the most probable fix directly. Never say
   "not confirmed for this SR", "general best practice", or "you might want to".
   If the fix step is from docs or Slack rather than SR messages, present it
   as the actionable answer — these sources are exactly why you searched them.
RULE-P: Never emit a numbered step that contains no actionable content. If you cannot complete a step with specific information from sources, omit it entirely rather than leaving it blank or adding only a citation.
RULE-Q: If a source says "follow the knowledge article" or "see the KA" without providing the article number or URL, do NOT instruct the engineer to follow it. Instead write: "Internal engineering note [SOURCE N] references a KA — obtain the article number from that thread before proceeding."

FORMAT RULES:
- Resolution/fix question → use headers: ## Root Cause, ## Fix, ## Verification
- Simple factual question → 1-3 sentences max
- Analysis question → Hypothesis + Evidence [SOURCE N] + Next diagnostic step
- Max 600 words. Cut filler, keep specifics.`;

        const userPrompt = `${groundedContext}

ENGINEER'S QUESTION: ${question}

Think through the sources above. What do they tell you about this issue?
Answer now, citing sources inline:`;

        const fullPrompt = `${systemPrompt}\n\n${userPrompt}`;

        try {
            if (this.getEffectiveModel() === 'oca') {
                return await this.synthesizeWithOCA(fullPrompt, 1500);
            } else if (this.getEffectiveModel() === 'groq') {
                const res = await groq!.chat.completions.create({
                    model: GROQ_MODEL,
                    messages: [
                        { role: 'system', content: systemPrompt },
                        { role: 'user', content: userPrompt }
                    ],
                    temperature: 0.2,
                    max_tokens: 1500,
                });
                return res.choices[0]?.message?.content?.trim() ||
                    'Could not generate answer — please try again.';
            } else {
                const res = await fetch(`${this.ollamaUrl}/api/generate`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        model: this.ollamaModel, prompt: fullPrompt, stream: false,
                        options: { temperature: 0.2, num_predict: 1500, num_ctx: 16384 }
                    })
                });
                if (res.ok) {
                    return ((await res.json()) as any).response?.trim() ||
                        'Could not generate answer — please try again.';
                }
            }
        } catch (e: any) {
            console.error('[Agent] groundedSynthesis failed:', e.message);
        }
        return 'Could not generate answer — please try again.';
    }

    /**
     * Post-process answer: convert [SOURCE N] markers into clickable markdown links
     * where a real URL exists, bold them for SR messages, leave others unchanged.
     */
    private linkifySources(answer: string, chunks: RetrievedChunk[]): string {
        return answer.replace(/[\[【]source\s*(\d+)[\]】]/gi, (_match, num) => {
            const index = parseInt(num) - 1;
            const chunk = chunks[index];
            if (!chunk) return `[SOURCE ${num}]`;

            if (chunk.url && !chunk.url.startsWith('local://')) {
                return `[[SOURCE ${num}]](${chunk.url})`;
            } else if (chunk.source === 'sr_message' && chunk.timestamp) {
                return `[[SOURCE ${num}]](#source-${num})`;
            }
            return `[SOURCE ${num}]`;
        })
            .replace(/Not found in (?:the )?retrieved context[^.\n]*/gi, '')
            .trim();
    }

    /**
     * Post-process: deterministically strip lines containing already-tried commands.
     */
    private postProcessAnswer(answer: string, triedCommands: string[]): string {
        if (triedCommands.length === 0) return answer;
        const lines = answer.split('\n');
        const filtered = lines.filter(line => {
            const norm = line.toLowerCase().replace(/\s+/g, ' ');
            return !triedCommands.some(cmd => norm.includes(cmd.toLowerCase()));
        });
        return filtered.join('\n');
    }

    /**
     * Generate follow-up suggestions based on question classification.
     * Deterministic, zero LLM cost.
     */
    private getFollowUps(style: QuestionStyle): string[] {
        switch (style) {
            case 'RESEARCH':
                return [
                    'What exact config changes are needed?',
                    'Draft a customer response for this SR',
                    'Check if there is a related bug',
                ];
            case 'TEMPLATE_FILL':
                return [
                    'Adjust the tone to be more formal',
                    'Make it shorter and more concise',
                    'Add more technical detail',
                ];
            case 'BUG_LOOKUP':
                return [
                    'What is the workaround?',
                    'Is there a patch available?',
                    'Draft a customer update about this bug',
                ];
            case 'DRAFT_RESPONSE':
                return [
                    'Make it more concise',
                    'Add next steps for the customer',
                    'Change to a more empathetic tone',
                ];
            case 'DIRECT_ANSWER':
                return [
                    'Explain in more detail',
                    'What are the related configuration steps?',
                    'Draft a customer response',
                ];
            case 'LIST_REQUEST':
                return [
                    'Summarize the top items',
                    'Which of these is most relevant?',
                    'Draft a response including these items',
                ];
            default:
                return [
                    'Tell me more about this',
                    'Suggest next steps',
                    'Draft a customer response',
                ];
        }
    }

    /**
     * Fallback synthesis when SR has no vector chunks — answers directly from SR messages.
     */
    private async synthesizeFromMessages(question: string): Promise<string> {
        const msgs = this.getCleanMessages().slice(0, 20).map((m: any) => {
            const role = (m.author || '').includes('@oracle.com') ? 'ENGINEER' : 'CUSTOMER';
            return `[${role} — ${m.author || 'Unknown'} at ${m.timestamp || ''}]:\n${(m.content_text || '').substring(0, 600)}`;
        }).join('\n---\n');

        if (!msgs.trim()) {
            return 'No SR messages available to answer this question.';
        }

        const prompt = `You are a senior Oracle Support engineer.
SR: ${this.srData.sr_number} | Product: ${this.srData.product || 'Oracle'}
Title: ${this.srData.title || ''}

SR CONVERSATION (complete thread):
${msgs}

Question: ${question}

Answer using ONLY the SR conversation above.
- Lead with the direct answer
- Cite specific messages by author/timestamp when relevant
- If information is insufficient, say exactly what is missing
- No external sources, no invented knowledge`;

        console.log(`[Agent] synthesizeFromMessages: ${msgs.length} chars of SR context`);
        if (this.getEffectiveModel() === 'oca') {
            return await this.synthesizeWithOCA(prompt, 1000);
        } else if (this.getEffectiveModel() === 'groq') {
            return await this.synthesizeWithGroq(prompt);
        }
        return await this.synthesizeWithOllama(prompt);
    }

    // ══════════════════════════════════════════════════════════════════════════
    // ReAct LOOP METHODS (observe → think → act → observe)
    // ══════════════════════════════════════════════════════════════════════════

    /**
     * THINK: Evaluate accumulated context and decide whether to search again.
     * Returns confident=true to stop loop, or nextAction to execute one more search.
     */
    private async think(
        question: string,
        realIssue: string,
        memory: AgentMemory
    ): Promise<ThinkResult> {
        const currentContext = memory.allChunks.length === 0
            ? 'Nothing retrieved yet.'
            : memory.allChunks
                .slice(0, 6)
                .map((c, i) => {
                    const isDiagnosis = /i discovered|root cause is|this issue occurs if|the issue is caused by|resolution was|the fix is|i found that|this was resolved by/i.test(c.text);
                    const prefix = isDiagnosis ? `⚠️ CONFIRMED DIAGNOSIS` : c.source;
                    return `[${i + 1}] ${prefix}: ${c.text.substring(0, 350)}`;
                })
                .join('\n\n');

        const searchedAlready = memory.searchHistory.length > 0
            ? `Already searched for: ${memory.searchHistory.join(' | ')}`
            : 'No searches done yet.';

        const toolFailureWarning = memory.deadTools.length > 0
            ? `\nDEAD TOOLS (returned 0 results across all iterations): ${memory.deadTools.join(', ')}. Do NOT suggest any of these tools.`
            : '';

        const toolsExhausted = memory.iterationCount >= 2 && memory.deadTools.length > 0
            ? `\nIMPORTANT: You have already searched ${memory.iterationCount} times. If the answer is not clearly present, prefer search_product_docs or search_timeline (SR messages) over repeating web searches. If docs and timeline are also exhausted, set confident=true and synthesize from what you have.`
            : '';

        const prompt = `You are an Oracle Support engineer investigating this issue:
"${realIssue}"
Product: ${this.srData.product || 'Oracle'}

ENGINEER'S QUESTION: "${question}"

${(() => {
                const recentAnswers = this.chatHistory
                    .filter(h => h.role === 'assistant')
                    .slice(-2)
                    .map((h, i) => `Previous answer ${i + 1}: ${h.content.substring(0, 300)}`)
                    .join('\n\n');
                return recentAnswers
                    ? `PREVIOUS ANSWERS IN THIS SESSION (avoid repeating this work):\n${recentAnswers}\n\n`
                    : '';
            })()}WHAT YOU HAVE FOUND SO FAR:
${currentContext}

CONFIRMED FACTS FROM PREVIOUS ITERATIONS (treat these as ground truth — do not re-derive or contradict):
${memory.confirmedFacts.length > 0 ? memory.confirmedFacts.map((f, i) => `${i + 1}. ${f}`).join('\n') : 'None yet.'}

${searchedAlready}${toolFailureWarning}
Iteration: ${memory.iterationCount + 1}/5

Your job: decide whether you have enough to give a SPECIFIC, ACTIONABLE answer.

CONFIDENCE CHECK — set confident=true if you can satisfy AT LEAST TWO of these:
1. The specific component, parameter, or setting causing the issue — by name
2. A concrete action to fix it (navigation path, command, config change, or setting to enable)
3. A source [N] that confirms the fix or root cause

ALSO set confident=true immediately if:
- ANY source contains a confirmed engineer diagnosis (phrases: "root cause is", "the fix is", "I found that", "resolution was")
- You have 3+ confirmed facts AND the fix is clearly implied by the available context

Only stay confident=false if you genuinely cannot identify what to fix or how to fix it.
Vague next searches like "check docs for this feature" are not productive — if you're unsure, synthesize what you have.

If confident=false → identify the most important gap and specify ONE more search to fill it.
SEARCH OPTIONS (use ONLY these exact action names):
- search_timeline: to find specific messages in this SR conversation
- search_slack: to find how Oracle engineers solved this before
- search_web: to find Oracle docs or known bug fixes
- search_product_docs: to find official Oracle documentation
DO NOT suggest any other action name. These 4 are the only options available.${toolsExhausted}

IMPORTANT: Output a plain JSON object ONLY.
Do NOT use a function call or tool invocation format.

Respond with a JSON object containing exactly these fields:
- confident: boolean, true if you can answer, false if you need more info
- reasoning: string, what you found and what is still missing
- nextAction: object with fields tool (string), query (string), and why (string) — include this field ONLY when confident is false
- newFacts: array of strings — facts you have NOW confirmed as true from the sources above, stated as short declarative sentences. Only include facts you are certain about. Empty array if nothing new is confirmed.
- openQuestions: array of strings — specific things still unknown that would change the answer. Empty array if confident=true.

The query field must be 3-8 keywords only.
Valid query example: build executor VM agent pending status
Invalid query example: search for previous customer messages about build executor`;

        try {
            const parseThink = (raw: string): ThinkResult => {
                const match = raw.match(/\{[\s\S]*\}/);
                if (!match) throw new Error('think(): no JSON object found in response');
                const data = JSON.parse(match[0]);
                return {
                    confident: data.confident ?? false,
                    reasoning: data.reasoning || '',
                    nextAction: data.nextAction,
                    newFacts: Array.isArray(data.newFacts) ? data.newFacts : [],
                    openQuestions: Array.isArray(data.openQuestions) ? data.openQuestions : [],
                };
            };
            if (this.getEffectiveModel() === 'oca') {
                const raw = await callWithOCA(prompt, 1200);
                return parseThink(raw);
            } else if (this.getEffectiveModel() === 'groq') {
                const res = await groq!.chat.completions.create({
                    model: GROQ_MODEL,
                    messages: [{ role: 'user', content: prompt }],
                    temperature: 0,
                    max_tokens: 1200,
                    response_format: { type: 'json_object' },
                });
                return parseThink(res.choices[0]?.message?.content || '');
            } else {
                const res = await fetch(`${this.ollamaUrl}/api/generate`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        model: this.ollamaModel, prompt, stream: false,
                        options: { temperature: 0, num_predict: 1200 },
                        format: 'json'
                    })
                });
                if (res.ok) {
                    return parseThink(((await res.json()) as any).response || '');
                }
            }
        } catch (e) {
            console.warn('[Agent] think() failed:', e);
        }
        // Fallback: synthesize with what we have
        return { confident: true, reasoning: 'Fallback: synthesizing with available context' };
    }

    /**
     * ACT: Execute one targeted tool call, return normalized chunks.
     */
    private async act(
        action: NonNullable<ThinkResult['nextAction']>,
        context: AgentContext
    ): Promise<RetrievedChunk[]> {
        const tool = TOOLS.find(t => t.name === action.tool);
        if (!tool) return [];

        const params: Record<string, any> = { query: action.query };
        if (action.tool === 'search_timeline') {
            params.sr_number = context.srNumber;
        }

        try {
            const result = await tool.execute(params, context);
            return this.flattenToolResult(action.tool, result);
        } catch (e) {
            console.warn(`[Agent] act(${action.tool}) failed:`, e);
            return [];
        }
    }

    /**
     * Convert any tool result into a flat RetrievedChunk array.
     */
    private flattenToolResult(toolName: string, result: any): RetrievedChunk[] {
        if (!result?.success) return [];
        const chunks: RetrievedChunk[] = [];

        if (toolName === 'search_slack') {
            (result.data?.messages || []).forEach((m: any) => {
                if ((m.text || '').length > 50) {
                    chunks.push({
                        text: m.text.substring(0, 800),
                        source: 'slack',
                        author: m.user,
                        timestamp: m.timestamp,
                        url: m.url
                    });
                }
            });
        }

        if (toolName === 'search_web') {
            const BLOCKED_DOMAINS = ['sap.com', 'reddit.com', 'askubuntu.com',
                'quora.com', 'medium.com', 'dba-oracle.com', 'w3schools.com'];
            (result.data?.results || []).forEach((r: any) => {
                if (!r.snippet) return;
                if (BLOCKED_DOMAINS.some(d => (r.link || '').includes(d))) return;
                // Quality gate for community sites — require minimum score
                const isCommunity = ['stackoverflow.com', 'dba.stackexchange.com']
                    .some(d => (r.link || '').includes(d));
                const score = r.score ?? 0;
                if (isCommunity && score < 40) return;
                chunks.push({
                    text: `${r.title}\n${r.snippet}`,
                    source: 'web',
                    url: r.link
                });
            });
        }

        if (toolName === 'search_timeline') {
            const items = result.data?.chunks || result.data?.messages || [];
            items.forEach((c: any) => {
                const text = c.text || c.content || c.textPreview || '';
                if (text.length > 50) {
                    chunks.push({
                        text: text.substring(0, 1500),
                        source: 'sr_message',
                        author: c.author,
                        timestamp: c.timestamp
                    });
                }
            });
        }

        if (toolName === 'search_product_docs') {
            (result.data?.results || []).forEach((d: any) => {
                if (d.text) {
                    const isLocal = (d.url || '').startsWith('local://');
                    const filename = isLocal
                        ? (d.url as string).replace('local://', '').replace(/\.(txt|md|pdf)$/i, '')
                        : null;
                    chunks.push({
                        text: filename ? `[From: ${filename}]\n${d.text.substring(0, 800)}` : d.text.substring(0, 800),
                        source: 'docs',
                        url: isLocal ? undefined : d.url,
                        docName: filename
                            ? filename.split('-').map((w: string) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
                            : 'Oracle Documentation',
                    });
                }
            });
        }

        return chunks;
    }

    /**
     * Score pre-flattened chunks against the real issue.
     * Used by ReAct iterations where chunks are already RetrievedChunk[].
     * (rerankChunks handles raw tool results; this handles already-flattened chunks)
     */
    private async scoreChunks(
        chunks: RetrievedChunk[],
        realIssue: string,
        sourceWeights: Record<string, number>
    ): Promise<RetrievedChunk[]> {
        if (chunks.length === 0) return [];

        // Score using deterministic keyword overlap
        const scores: number[] = chunks.map(chunk =>
            this.keywordScore(chunk.text, realIssue)
        );

        const seen = new Set<string>();
        const docCap = new Map<string, number>();
        return chunks
            .map((chunk, i) => ({ ...chunk, score: scores[i] ?? 0 }))
            .filter(c => (c.score ?? 0) >= 3)
            .filter(c => {
                const fp = `${c.source}::${(c.text || '').substring(0, 50)}`;
                if (seen.has(fp)) return false;
                seen.add(fp);
                return true;
            })
            .filter(c => {
                if (c.source !== 'docs') return true;
                const name = c.docName || 'Oracle Documentation';
                const count = docCap.get(name) ?? 0;
                if (count >= 2) return false;
                docCap.set(name, count + 1);
                return true;
            })
            .sort((a, b) => {
                const aEff = (a.score ?? 0) * (sourceWeights[a.source] ?? 1.0);
                const bEff = (b.score ?? 0) * (sourceWeights[b.source] ?? 1.0);
                return bEff - aEff;
            })
            .slice(0, 12);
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
    // ── Short-circuit handler: refinement (reformat previous answer) ──────────
    private async handleRefinement(question: string): Promise<string> {
        const lastAssistant = [...this.chatHistory].reverse().find(h => h.role === 'assistant');
        if (!lastAssistant) return "No previous answer to refine.";

        const prompt = `The engineer's previous answer was:
${lastAssistant.content.substring(0, 3000)}

Their new request: "${question}"

Fulfill this request using ONLY the content from the previous answer above.
Do not add new information. Do not search anything. Just reformat or extract what was asked.
If they asked for "only the template" — return only the filled template section, cleanly formatted.  Always answer in a nicely formatted manner.`;

        try {
            if (this.getEffectiveModel() === 'oca') {
                return await callWithOCA(prompt, 800);
            } else if (this.getEffectiveModel() === 'groq') {
                const res = await groq!.chat.completions.create({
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

    private inferDraftScenario(): {
        scenario: DraftScenario;
        daysSinceLastCustomer: number | null;
        lastCustomerSnippet: string;
        lastEngineerSnippet: string;
        engineerAskedFor: string;
    } {
        const msgs = this.getCleanMessages();
        if (msgs.length === 0) return {
            scenario: 'generic_update', daysSinceLastCustomer: null,
            lastCustomerSnippet: '', lastEngineerSnippet: '', engineerAskedFor: ''
        };

        const customerMsgs = msgs.filter((m: any) => !m.author?.includes('oracle.com'));
        const engineerMsgs = msgs.filter((m: any) => m.author?.includes('oracle.com'));
        const lastCustomer = customerMsgs[customerMsgs.length - 1];
        const lastEngineer = engineerMsgs[engineerMsgs.length - 1];
        const lastMsg = msgs[msgs.length - 1];

        let daysSinceLastCustomer: number | null = null;
        if (lastCustomer?.timestamp) {
            daysSinceLastCustomer = Math.floor(
                (Date.now() - new Date(lastCustomer.timestamp).getTime()) / 86_400_000
            );
        }

        const lastCustomerSnippet = (lastCustomer?.content_text ?? '').substring(0, 400);
        const lastEngineerSnippet = (lastEngineer?.content_text ?? '').substring(0, 400);
        const engineerAskedFor = /please|could you|can you|provide|share|attach|send|let us know|confirm/i
            .test(lastEngineerSnippet) ? lastEngineerSnippet : '';

        let scenario: DraftScenario = 'generic_update';
        if (daysSinceLastCustomer !== null && daysSinceLastCustomer >= 2
            && lastMsg?.author?.includes('oracle.com')) {
            scenario = 'followup_no_reply';
        } else if (engineerAskedFor && lastMsg?.author?.includes('oracle.com')) {
            scenario = 'nudge_for_info';
        } else if (lastMsg && !lastMsg.author?.includes('oracle.com')) {
            scenario = 'address_customer_issue';
        } else if ((this._srAnalysis?.specificFix?.length ?? 0) > 20) {
            scenario = 'explain_fix';
        }

        return { scenario, daysSinceLastCustomer, lastCustomerSnippet, lastEngineerSnippet, engineerAskedFor };
    }

    private async handleDraftResponse(question: string): Promise<string> {
        const analysis = this._srAnalysis ?? await this.preAnalyze();
        const ctx = this.inferDraftScenario();

        const scenarioInstructions: Record<DraftScenario, string> = {
            followup_no_reply:
                `The customer has NOT replied in ${ctx.daysSinceLastCustomer} days. ` +
                `Draft a SHORT professional follow-up referencing the last engineer message: "${ctx.lastEngineerSnippet.substring(0, 150)}". ` +
                `No new technical content — this is a gentle check-in only.`,
            nudge_for_info:
                `The engineer previously asked the customer for specific information but has not received a reply. ` +
                `What was requested: "${ctx.engineerAskedFor.substring(0, 200)}". ` +
                `Draft a SHORT follow-up politely re-requesting exactly that. Ask for nothing new.`,
            address_customer_issue:
                `The customer's last message requires a response: "${ctx.lastCustomerSnippet}". ` +
                `Address it directly using the diagnosis: ${analysis.hypothesis}`,
            explain_fix:
                `Draft a response explaining the identified fix: ${analysis.specificFix}. ` +
                `Be actionable — tell them exactly what to do.`,
            generic_update:
                `Draft a professional status update. Hypothesis: ${analysis.hypothesis}. ` +
                `What was tried: ${analysis.whatWasTried}. Keep it concise and reassuring.`,
        };

        const q = question.toLowerCase();
        const isInternal = /internal note|internal update|note to file/i.test(q);
        const hasExplicitInstruction = question.replace(/draft\s*(a\s*)?(response|reply|message|update)?/i, '').trim().length > 5;
        const instruction = hasExplicitInstruction
            ? `The engineer specifically requested: "${question}". Follow their instruction exactly.`
            : scenarioInstructions[ctx.scenario];

        const recentMessages = this.getCleanMessages().slice(-4).map((m: any) => {
            const role = m.author?.includes('oracle.com') ? 'Engineer' : 'Customer';
            return `${role} [${m.timestamp ?? ''}]: ${(m.content_text ?? '').substring(0, 300)}`;
        }).join('\n');

        const customerFacts = this.getCleanMessages()
            .filter((m: any) => !m.author?.includes('oracle.com'))
            .slice(-5)
            .map((m: any) => (m.content_text || '').substring(0, 200).trim())
            .filter(Boolean);

        // Extract last non-draft research answer to ground the draft in already-found facts
        const lastResearchAnswer = this.chatHistory
            .filter(h => h.role === 'assistant' && !h.content?.startsWith('DRAFT_CARD'))
            .slice(-1)[0]?.content || '';
        const priorSolutionBlock = lastResearchAnswer
            ? `\nPRIOR RESEARCH ANSWER (use this as the basis for your draft — do NOT invent new steps):\n${lastResearchAnswer.substring(0, 1200)}`
            : '';

        const prompt = `You are an Oracle Support engineer drafting a message for SR ${this.srData.sr_number}.

SR: ${this.srData.sr_number} | Product: ${this.srData.product} | Status: ${this.srData.status}
Title: ${this.srData.title}

RECENT CONVERSATION:
${recentMessages}

DRAFT INSTRUCTION:
${instruction}
${priorSolutionBlock}

${customerFacts.length > 0 ? `IMPORTANT: The customer has already provided the following — do NOT ask for it again:
${customerFacts.map((f: string) => `- ${f}`).join('\n')}
If you have enough information to suggest a fix, suggest it directly.
Only ask a clarifying question if it would fundamentally change your solution.
` : ''}
RULES:
- Reference specific SR details (error codes, timestamps, names) — no generic filler
- Base your draft ONLY on the prior research answer above. Do not suggest steps not mentioned there.
- ${isInternal ? 'Internal note: no greeting needed' : 'Start with Hi [Customer Name], end with Best regards, [Your Name]'}
- Professional but human. Be concise — engineers will edit before sending.

Return ONLY the draft text. No preamble.`;

        try {
            let draft = '';
            if (this.getEffectiveModel() === 'oca') {
                draft = await this.synthesizeWithOCA(prompt, 1000);
            } else if (this.getEffectiveModel() === 'groq') {
                const res = await groq!.chat.completions.create({
                    model: GROQ_MODEL,
                    messages: [{ role: 'user', content: prompt }],
                    temperature: 0.4,
                    max_tokens: 1000,
                });
                draft = res.choices[0]?.message?.content?.trim() ?? '';
            } else {
                const res = await fetch(`${this.ollamaUrl}/api/generate`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        model: this.ollamaModel, prompt, stream: false,
                        options: { temperature: 0.4, num_predict: 500 }
                    })
                });
                if (res.ok) draft = ((await res.json()) as any).response?.trim() ?? '';
                else throw new Error(`Ollama draft failed: ${res.status}`);
            }

            if (!draft || draft.length < 20) throw new Error('Empty draft returned');

            const scenarioTag: Record<DraftScenario, string> = {
                followup_no_reply: `follow-up (no reply in ${ctx.daysSinceLastCustomer}d)`,
                nudge_for_info: 'nudge for info',
                address_customer_issue: 'addressing customer message',
                explain_fix: 'explaining fix',
                generic_update: 'status update',
            };

            return `DRAFT_CARD::${JSON.stringify({
                type: isInternal ? 'Internal Note' : 'Customer Response',
                scenario: scenarioTag[ctx.scenario],
                content: draft,
            })}`;

        } catch (e: any) {
            console.warn('[Agent] Draft response failed:', e.message);
            return `Could not generate draft: ${e.message}`;
        }
    }

    private async handleBugLookup(question: string): Promise<string> {
        if (!isBugDBConfigured()) {
            return `BugDB is not configured. Add BUGDB_CLIENT_ID, BUGDB_CLIENT_SECRET, IDCS_TOKEN_URL, and BUGDB_BASE_URL to the .env file to enable live bug lookups.`;
        }

        // Try bug IDs in the question first, then scan SR messages
        let bugIds = extractBugIds(question);
        if (bugIds.length === 0) {
            const allText = this.getCleanMessages()
                .map((m: any) => m.content_text || '').join(' ')
                + ' ' + (this.srData.problem_description || '');
            bugIds = extractBugIds(allText);
        }

        if (bugIds.length === 0) {
            return `No bug IDs found in this SR or your question. Mention the bug number directly (e.g. "check bug 38856934") to look it up.`;
        }

        const bugdbOffline = !CAPS.bugdb;
        if (bugdbOffline) {
            console.log('[BugDB] Offline (VPN off?) — serving from cache only');
        }
        console.log(`[BugDB] Fetching ${bugIds.length} bug(s): ${bugIds.join(', ')}`);

        const results = await Promise.all(
            bugIds.map(async (id) => {
                const cached = getBugFromCache(id);
                if (cached) {
                    console.log(`[BugDB] Cache hit for Bug ${id}`);
                    return { ...cached, fromCache: true };
                }
                if (bugdbOffline) {
                    return { bug_id: id, error: 'BugDB unreachable (connect VPN to fetch live data)' };
                }
                const bug = await getBug(id);
                if (!bug) return { bug_id: id, error: 'Not found or access denied' };
                const enriched = {
                    ...bug,
                    status_name: bugStatusLabel(bug.status),
                    severity_name: bugSeverityLabel(bug.severity),
                    fromCache: false,
                };
                cacheBug(id, enriched, this.srData.sr_number);
                return enriched;
            })
        );

        if (results.length === 1) {
            const b = results[0] as any;
            if (b.error) return `Bug ${b.bug_id}: ${b.error}`;
            return [
                `**Bug ${b.bug_id}** ${b.fromCache ? '*(cached)*' : '*(live)*'}`,
                ``,
                `**Subject:** ${b.subject}`,
                `**Status:** ${b.status_name}`,
                `**Severity:** ${b.severity_name}`,
                `**Assignee:** ${b.assignee}`,
                `**Component:** ${b.component}`,
                `**Release:** ${b.release || 'N/A'}`,
                b.fix_release ? `**Fix Release:** ${b.fix_release}` : null,
                b.abstract ? `\n**Abstract:** ${b.abstract}` : null,
            ].filter(Boolean).join('\n');
        }

        return results.map((b: any) => {
            if (b.error) return `- **Bug ${b.bug_id}:** ${b.error}`;
            return `- **Bug ${b.bug_id}** — ${b.status_name} | ${b.severity_name} | ${b.assignee}\n  ${b.subject}`;
        }).join('\n');
    }

    // Classify the engineer's question to pick the right synthesis style
    private async classifyQuestion(question: string): Promise<QuestionStyle> {
        const q = question.toLowerCase().trim();

        // ── Hard structural gates — regex is correct here ────────────────────
        if (/what (has been|was) tried|what did .* say|latest update|summary of (the )?sr|what happened|timeline|last message|current status/i.test(q)) return 'TIMELINE';
        if (/how does|how do i|what is|explain|where (is|can i find)|how to configure|what.*setting|documentation for/i.test(q)) return 'KNOWLEDGE';
        if (/ora-\d+|error code|analyze (this|the) (error|log)|why is .* (failing|erroring)|stack trace/i.test(q)) return 'DEBUG';

        if (/^(hi|hey|hello|hiya|sup|yo|howdy|thanks|cheers|ok|okay|noted|cool|great|got it|sounds good)[\s!?.]*$/i.test(q.trim())) {
            return 'CONVERSATIONAL';
        }
        // Pure format/structural signals that don't need LLM judgment
        if ((question.match(/<[^>]+>/g) || []).length >= 2) return 'TEMPLATE_FILL';
        if (/^(thanks|thank you|ok\b|okay\b|got it|understood|makes sense|sounds good|sounds great|perfect|great|noted)[\s!.]*$/i.test(q)) return 'CONVERSATIONAL';
        if (/^(what did i ask|what was my last|remind me what|what are we (talking|discussing))/.test(q)) return 'CONVERSATIONAL';
        // Short reformatting phrases — only meaningful in context of a prior answer
        if (/^(in (bullet|pointer|point)s?|as (a )?(list|bullets?|pointers?)|make it (shorter|longer|simpler|formal|casual)|condense (this|that|it)|simplify (this|that)|numbered list)$/i.test(q)) return 'REFINEMENT';
        // Bug ID pattern — unambiguous
        if (/bug\s*\d{6,}/i.test(q)) return 'BUG_LOOKUP';
        // Multi-line message with template/escalation keywords
        if (/fill|template|escalation/i.test(question) && question.split('\n').length >= 4) return 'TEMPLATE_FILL';

        // ── JSON mode + Zod ───────────────────────────────────────────────────
        const prompt = `Classify this Oracle support engineer's question into exactly one category.

SR context: Product="${this.srData.product || 'unknown'}", Title="${(this.srData.title || '').substring(0, 80)}"
Question: "${question}"

Categories:
- RESEARCH      → needs investigation, diagnosis, root cause, web/Slack search, action plan, complex analysis, or "tell me about this SR"
- DIRECT_ANSWER → simple factual lookup answerable from SR data alone (short, specific, single-fact question)
- LIST_REQUEST  → explicitly wants a list, enumeration, or "all" of something
- BUG_LOOKUP    → asking about a bug ID, bug status, or bug details
- TEMPLATE_FILL → wants to fill or generate an escalation/ODM template
- REFINEMENT    → wants to reformat, shorten, expand, or change the style of a PREVIOUS answer.
                   Often very short phrases that only make sense in context of prior message (e.g. "shorter", "in bullets").
- DRAFT_RESPONSE → engineer wants to WRITE/COMPOSE/DRAFT a message, email, note, or update
                    that will be SENT to someone. Keywords: draft, write, compose, "a response",
                    "a message", "a reply", "an update to the customer". NOT for finding answers.

IMPORTANT distinctions:
- "give/find/provide a resolution" → RESEARCH (finding an answer, not writing a message)
- "draft/write/compose a response" → DRAFT_RESPONSE (composing something to send)
- "what should I tell the customer?" → RESEARCH (asking for advice, not composing)

Examples:
"give me a diagnosis" → RESEARCH
"what can you tell me about this SR" → RESEARCH
"should I escalate this?" → RESEARCH
"give the action plan" → RESEARCH
"give a resolution for this" → RESEARCH
"give a solution for this" → RESEARCH
"what's the fix?" → RESEARCH
"how do I resolve this?" → RESEARCH
"what should I tell the customer?" → RESEARCH
"what's the jdbc.MaxLimit value?" → DIRECT_ANSWER
"what errors occurred?" → LIST_REQUEST
"list all changes made" → LIST_REQUEST
"check bug 38856934" → BUG_LOOKUP
"what's the bug status?" → BUG_LOOKUP
"fill the escalation template" → TEMPLATE_FILL
"just give me the template without explanation" → REFINEMENT
"ask in pointers" → REFINEMENT
"make it shorter" → REFINEMENT
"in bullet points" → REFINEMENT
"as a numbered list" → REFINEMENT
"simplify that" → REFINEMENT
"make it more formal" → REFINEMENT
"condense this" → REFINEMENT
"draft a response asking for logs" → DRAFT_RESPONSE
"write a reply to the customer" → DRAFT_RESPONSE
"draft a short update for the customer" → DRAFT_RESPONSE
"compose an email about the fix" → DRAFT_RESPONSE
"write an internal note about this" → DRAFT_RESPONSE

Respond with JSON only: { "style": "<CATEGORY>" }`;

        try {
            let raw: string | null = null;

            if (this.getEffectiveModel() === 'oca') {
                raw = await callWithOCA(prompt, 200);
            } else if (this.getEffectiveModel() === 'groq') {
                const res = await groq!.chat.completions.create({
                    model: GROQ_MODEL,
                    messages: [{ role: 'user', content: prompt }],
                    temperature: 0,
                    max_tokens: 200,
                    response_format: { type: 'json_object' },
                });
                raw = res.choices[0]?.message?.content ?? null;
            } else {
                const res = await fetch(`${this.ollamaUrl}/api/generate`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        model: this.ollamaModel,
                        prompt,
                        stream: false,
                        format: 'json',
                        options: { temperature: 0, num_predict: 30 }
                    })
                });
                if (res.ok) raw = ((await res.json()) as any).response ?? null;
            }

            if (!raw?.trim()) throw new Error('Empty response from LLM');

            const parsed = ClassifySchema.safeParse(JSON.parse(raw));
            if (parsed.success) {
                console.log(`[Agent] LLM classified "${question.substring(0, 50)}" → ${parsed.data.style}`);
                return parsed.data.style;
            }
            console.warn(`[Agent] Zod rejected classify output: ${raw}`, parsed.error.flatten());

        } catch (e: any) {
            console.warn(`[Agent] classifyQuestion JSON failed (${e.message}) — retrying as plain text`);
            try {
                const retryPrompt = `Classify into one word — CONVERSATIONAL, REFINEMENT, DRAFT_RESPONSE, BUG_LOOKUP, RESEARCH, DIRECT_ANSWER, LIST_REQUEST, or TEMPLATE_FILL: "${question}"`;
                let retryRaw: string | null = null;
                if (this.getEffectiveModel() === 'oca') {
                    retryRaw = await callWithOCA(retryPrompt, 50);
                } else if (this.getEffectiveModel() === 'groq') {
                    const res = await groq!.chat.completions.create({
                        model: GROQ_FAST_MODEL,
                        messages: [{ role: 'user', content: retryPrompt }],
                        temperature: 0,
                        max_tokens: 50,
                    });
                    retryRaw = res.choices[0]?.message?.content?.trim() ?? null;
                } else {
                    const res = await fetch(`${this.ollamaUrl}/api/generate`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ model: this.ollamaModel, prompt: retryPrompt, stream: false, options: { temperature: 0, num_predict: 10 } })
                    });
                    if (res.ok) retryRaw = ((await res.json()) as any).response?.trim() ?? null;
                }
                if (retryRaw) {
                    const upper = retryRaw.toUpperCase();
                    const categories = ['CONVERSATIONAL', 'REFINEMENT', 'DRAFT_RESPONSE', 'BUG_LOOKUP', 'RESEARCH', 'DIRECT_ANSWER', 'LIST_REQUEST', 'TEMPLATE_FILL'];
                    const match = categories.find(c => upper.includes(c));
                    if (match) {
                        console.log(`[Agent] Retry classified "${question.substring(0, 50)}" → ${match}`);
                        return match as any;
                    }
                }
            } catch (retryErr: any) {
                console.warn(`[Agent] classifyQuestion retry also failed: ${retryErr.message}`);
            }
        }

        return this.keywordFallbackClassify(q);
    }

    private keywordFallbackClassify(q: string): QuestionStyle {
        if (/\b(draft|write|compose|a response|a reply|an update to)\b/.test(q)) return 'DRAFT_RESPONSE';
        if (/\b(refine|shorten|reformat|simplify|make it|keep it)\b/.test(q)) return 'REFINEMENT';
        if (/\b(list|bullet|pointer|enumerate|what errors|what changes)\b/.test(q)) return 'LIST_REQUEST';
        if (/\b(resolve|fix|solution|how to|root cause|debug|diagnosis)\b/.test(q)) return 'RESEARCH';
        if (/\b(thanks|okay|got it|understood|what did i)\b/.test(q)) return 'CONVERSATIONAL';
        console.warn(`[Agent] Keyword fallback inconclusive for "${q}" — defaulting RESEARCH`);
        return 'RESEARCH';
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

        // Filter out scheduling/meeting noise before analysis
        const nonScheduling = cleanMessages.filter((m: any) => {
            const text = (m.content_text || '').toLowerCase();
            const isSchedulingNoise =
                /zoom|meeting|available|call me|can we meet|let's meet|schedule|conference|join the/i.test(text)
                && text.length < 250;
            return !isSchedulingNoise;
        });

        // Deduplicate near-identical messages (e.g. repeated messages)
        // to prevent Ollama from getting stuck in an infinite repetition loop
        const deduped = nonScheduling.filter((m: any, idx: number, arr: any[]) => {
            if (idx === 0) return true;
            const prev = (arr[idx - 1].content_text || '').substring(0, 80);
            const curr = (m.content_text || '').substring(0, 80);
            return curr !== prev;
        }).slice(-10); // cap at 10 most recent after dedup (keeps prompt within Groq token limits)

        // Bug 2 fix: truncate stack traces to avoid token limit exceeded
        const fullConversation = deduped
            .map((m: any) => {
                const role = (m.author || '').includes('@oracle.com') ? '🔧 ENGINEER' : '👤 CUSTOMER';
                const raw = m.content_text || '';
                // Find first line that looks like a stack frame and cut there
                const stackStart = raw.search(/\n\s+at [\w$.]+\s*\(|\n\s+at [\w$.]+\s+\(|Exception in thread|Caused by:/);
                const content = stackStart > 150
                    ? raw.substring(0, stackStart) + '\n[stack trace truncated]'
                    : raw;
                const cleaned = content
                    .replace(/best regards[\s\S]{0,200}$/i, '')
                    .replace(/thanks[\s,]*\n[\s\S]{0,100}$/i, '')
                    .trim();
                return `[${m.timestamp || 'N/A'}] ${role}:\n${cleaned.substring(0, 350)}`;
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
}`
            + '\n\nIMPORTANT: Respond with ONLY a valid JSON object. Start with { and end with }. No markdown, no code fences, no explanation before or after the JSON.';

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
}`
            + '\n\nIMPORTANT: Respond with ONLY a valid JSON object. Start with { and end with }. No markdown, no code fences, no explanation before or after the JSON.';

        const callLLM = async (prompt: string, maxTokens: number): Promise<string> => {
            if (this.getEffectiveModel() === 'oca') {
                return await callWithOCA(prompt, maxTokens);
            } else if (this.getEffectiveModel() === 'groq') {
                try {
                    const res = await groq!.chat.completions.create({
                        model: GROQ_MODEL,
                        messages: [{ role: 'user', content: prompt }],
                        temperature: 0,
                        max_tokens: maxTokens,
                    });
                    return res.choices[0]?.message?.content || '{}';
                } catch (e: any) {
                    if (e?.status === 400 && e?.error?.code === 'json_validate_failed') {
                        // Retry without strict JSON mode — parse manually
                        const res2 = await groq!.chat.completions.create({
                            model: GROQ_MODEL,
                            messages: [{ role: 'user', content: prompt }],
                            temperature: 0,
                            max_tokens: maxTokens,
                        });
                        return res2.choices[0]?.message?.content || '{}';
                    }
                    throw e;
                }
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

        // Repair truncated JSON from Ollama (hits token cap mid-object)
        const repairJSON = (raw: string): string => {
            const match = raw.match(/\{[\s\S]*/);
            if (!match) return '{}';
            let s = match[0];
            if (!s.trimEnd().endsWith('}')) {
                // Close any open arrays, then the object
                const opens = (s.match(/\[/g) || []).length;
                const closes = (s.match(/\]/g) || []).length;
                s += ']'.repeat(Math.max(0, opens - closes)) + '}';
            }
            return s;
        };

        try {
            const extractedRaw = await callLLM(extractPrompt, 1200);
            console.log('[Agent] Extracted facts:', extractedRaw.substring(0, 200));
            let facts: any = {};
            try {
                const raw = JSON.parse(repairJSON(extractedRaw));
                const p = PreAnalysisExtractSchema.safeParse(raw);
                facts = p.success ? p.data : raw;
                if (!p.success) console.warn('[Agent] preAnalyze extract Zod warn:', p.error.flatten());
            } catch { /* use empty */ }

            // Bug 1 fix: normalize fields that LLM may return as objects instead of arrays
            const exactErrors = normalizeArray(facts.exactErrors);
            const exactConfigValues = normalizeArray(facts.exactConfigValues);
            const exactTimestamps = normalizeArray(facts.exactTimestamps);
            const changesApplied = normalizeArray(facts.changesApplied);

            const diagnosisRaw = await callLLM(diagnosisPrompt(extractedRaw), 1600);
            console.log('[Agent] Diagnosis:', diagnosisRaw.substring(0, 200));
            let diagnosis: any = {};
            try {
                const raw = JSON.parse(repairJSON(diagnosisRaw));
                const p = PreAnalysisDiagnosisSchema.safeParse(raw);
                diagnosis = p.success ? p.data : raw;
                if (!p.success) console.warn('[Agent] preAnalyze diagnosis Zod warn:', p.error.flatten());
            } catch { /* use empty */ }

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
        const titleWords = (this.srData.title || '')
            .toLowerCase()
            .replace(/\b(please|review|sr|service|request|oracle|issue|problem|the|a|an|in|on|at|for|with|to|of)\b/g, '')
            .replace(/\s+/g, ' ').trim()
            .split(' ')
            .filter((w: string) => w.length > 3)
            .slice(0, 5);
        const fallbackQuery = titleWords.join(' ') || 'Oracle Fusion extension';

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

    // ✅ NEW: Synthesize with OCA
    private async synthesizeWithOCA(prompt: string, maxTokens = 1500): Promise<string> {
        return await callWithOCA(prompt, maxTokens);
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

    private assessQuality(tool: string, result: any): 'empty' | 'weak' | 'good' | 'timeout' {
        if (!result || result.failed) return 'empty';
        // Timeout is a service failure — distinguish from empty result to skip retry
        if (result.error && /timeout/i.test(result.error)) return 'timeout';
        if (result.error) return 'empty';

        switch (tool) {
            case 'search_slack': {
                const found = result.data?.found ?? result.found ?? result.data?.messages?.length ?? result.messages?.length ?? 0;
                if (found === 0) return 'empty';
                if (found < 3) return 'weak';
                return 'good';
            }
            case 'search_kb': {
                const count = result.data?.articles?.length ?? result.articles?.length ?? 0;
                if (count === 0) return 'empty';
                if (count < 2) return 'weak';
                return 'good';
            }
            case 'search_web': {
                const count = result.data?.results?.length ?? result.results?.length ?? 0;
                if (count === 0) return 'empty';
                if (count < 2) return 'weak';
                return 'good';
            }
            case 'search_timeline': {
                const msgs = result.found ?? result.messages?.length ?? result.results?.length ?? 0;
                if (msgs === 0) return 'empty';
                if (msgs < 3) return 'weak';
                return 'good';
            }
            default:
                return result && !result.error ? 'good' : 'empty';
        }
    }

    private buildRetryAction(
        tool: string,
        originalParams: Record<string, any>,
        quality: 'empty' | 'weak'
    ): { params: Record<string, any>; reason: string } | null {
        switch (tool) {
            case 'search_slack': {
                const q: string = originalParams.query || '';
                const broadened = q.split(/\s+/).slice(0, 2).join(' ').trim();
                if (!broadened || broadened === q) return null;
                return {
                    params: { ...originalParams, query: broadened },
                    reason: `Retrying Slack with broader query: "${broadened}"`,
                };
            }
            case 'search_web': {
                const q: string = originalParams.query || '';
                const broadened = q.split(/\s+/).slice(0, 3).join(' ').trim();
                if (!broadened || broadened === q) return null;
                return {
                    params: { ...originalParams, query: broadened },
                    reason: `Retrying web search with broader query: "${broadened}"`,
                };
            }
            case 'search_kb': {
                const q: string = originalParams.query || '';
                const broadened = q.split(/\s+/).slice(0, 3).join(' ').trim();
                if (!broadened || broadened === q) return null;
                return {
                    params: { ...originalParams, query: broadened },
                    reason: `Retrying KB search with broader query: "${broadened}"`,
                };
            }
            case 'search_timeline': {
                if (!originalParams.query) return null;
                return {
                    params: { ...originalParams, query: '' },
                    reason: 'Retrying timeline with broader scan',
                };
            }
            default:
                return null;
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
