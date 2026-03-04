// backend/agent-v2.ts
import { TOOLS, Tool } from './tools.js';
import { embedText } from './llm.js';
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
    private useGroq: boolean = false; // ✅ ADD THIS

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

            // Step 2: Execute tools in sequence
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
                    onThought(`⚠️ ${action.tool} failed: ${error.message}`);
                    // Continue with other tools
                }
            }

            // Step 3: Synthesize final answer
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

    private async planActions(question: string, userSelectedProduct?: string): Promise<AgentPlan> {
        const toolDescriptions = TOOLS.map(t =>
            `- ${t.name}: ${t.description}`
        ).join('\n');

        const productInfo = userSelectedProduct && userSelectedProduct !== 'auto'
            ? `\n**User Selected Product:** ${userSelectedProduct}`
            : '';

        // ✅ NEW: Pre-calculate the smart search query
        const issue = extractIssueFromSR(this.srData, userSelectedProduct);
        const suggestedQuery = buildSlackQuery(issue);

        // ✅ NEW: Add this section to the prompt
        const analysisContext = `
**Technical Context (Auto-Detected):**
- Technology: ${issue.technology}
- Error Codes: ${issue.errorCodes.join(', ') || 'None'}
- Key Terms: ${issue.keywords.join(', ')}
- SUGGESTED SEARCH QUERY: "${suggestedQuery}"
(Strongly recommended: use "${suggestedQuery}" for Slack/Web searches instead of generic terms or file names)`;

        const planningPrompt = `You are an AI agent helping with Oracle Support ticket analysis.

**Available Tools:**
${toolDescriptions}

**SR Context:**
- SR Number: ${this.srData.sr_number}
- Title: ${this.srData.title || 'Unknown'}
- Product: ${this.srData.product || 'Unknown'}${productInfo}${analysisContext} 
- Status: ${this.srData.status || 'Unknown'}

**User Question:** ${question}

**IMPORTANT:**
1. If the "SUGGESTED SEARCH QUERY" above looks relevant, USE IT for 'search_slack' and 'search_web'.
2. Do NOT search for file names (e.g., "file.har") unless explicitly asked.
3. Search for the ACTUAL ERROR (e.g., "Share dialog loading indefinitely").

**Instructions:**
Create a step-by-step plan of which tools to use and in what order to answer the question.
Keep the plan simple and focused - typically 1-3 tools maximum.
Only use tools that are absolutely necessary.

Output valid JSON only (no markdown, no explanations):
{
  "summary": "Brief 1-sentence plan description",
  "actions": [
    { "tool": "tool_name", "parameters": {...}, "reason": "why this tool" }
  ]
}`;

        try {
            // ✅ ROUTE TO GROQ OR OLLAMA
            if (this.useGroq && groq) {
                console.log('[Agent] Using Groq for planning');
                return await this.planWithGroq(planningPrompt);
            } else {
                console.log('[Agent] Using Ollama for planning');
                return await this.planWithOllama(planningPrompt);
            }
        } catch (error: any) {
            console.warn('[Agent] Planning failed, using fallback:', error.message);
            return this.fallbackPlan(question, userSelectedProduct);
        }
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
        // Filter out empty or error-only results
        const validGathered = Object.entries(context.gathered)
            .filter(([_, result]) => result && !result.error)
            .map(([tool, result]) => {
                // Simplify result for better context
                const simplified = this.simplifyResult(result);
                return `**${tool}:**\n${JSON.stringify(simplified, null, 2)}`;
            })
            .join('\n\n');

        // If no data was gathered, provide a simple response
        if (!validGathered) {
            return `I searched for information about your question but didn't find relevant details in the current SR data. Could you rephrase or ask something more specific?`;
        }

        const synthesisPrompt = `You are a helpful AI assistant analyzing an Oracle Support ticket.

**User Question:** ${question}

**Information Gathered from Tools:**
${validGathered}

**SR Context:**
- Title: ${context.title}
- Product: ${context.product}
- Status: ${context.status || 'Unknown'}
- Total Messages: ${context.messages.length}
- Total Files: ${context.files.length}

**Special Instructions for Slack Results:**
If the gathered information includes Slack search results:
1. Format them as a clear list with channel names
2. Include clickable links to the discussions
3. Summarize the key points from the discussions
4. Suggest which discussions seem most relevant

**Instructions:**
Provide a clear, concise and structured answer that:
1. Directly addresses the user's question
2. References specific data from the gathered information
3. Uses markdown formatting for better readability
4. Uses a helpful, conversational tone
5. Mentions if you need more information to fully answer

Answer:`;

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
