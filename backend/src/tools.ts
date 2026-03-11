// backend/src/tools.ts
import { embedText } from './llm.js';
import { searchSRChunks } from './vector.js';
import { createJob, getJob } from './jobs.js';
import { searchSlackMessages, fetchThreadReplies } from './slack.js';
import { getSRByNumber } from './db.js';

export interface Tool {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: Record<string, any>;
        required: string[];
    };
    execute: (params: any, context: any) => Promise<any>;
}

interface SerpApiResponse {
    organic_results?: {
        title: string;
        link: string;
        snippet: string;
    }[];
}

// ✅ Helper function to check if SR is indexed in vector database
async function checkSRIndexed(srNumber: string): Promise<boolean> {
    try {
        const QDRANT_URL = process.env.QDRANT_URL || 'http://localhost:6333';
        const response = await fetch(`${QDRANT_URL}/collections/sr_chunks/points/count`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                filter: { must: [{ key: 'srnumber', match: { value: srNumber } }] }
            })
        });
        if (!response.ok) return false;
        const data = await response.json() as any;
        return (data.result?.count ?? 0) > 0;
    } catch { return false; }
}

export const TOOLS: Tool[] = [
    {
        name: 'search_timeline',
        description: 'Search through SR messages and timeline using vector similarity search',
        parameters: {
            type: 'object',
            properties: {
                sr_number: { type: 'string', description: 'SR number to search' },
                query: { type: 'string', description: 'Search query' }
            },
            required: ['sr_number']
        },
        execute: async (params: { sr_number: string; query?: string }, context: any) => {
            try {
                // ✅ FIX: Fallback to context if LLM forgets sr_number
                const sr_number = params.sr_number || context.srNumber;
                const { query = '' } = params;

                if (!sr_number) {
                    return {
                        success: false,
                        error: 'SR number is required (not found in params or context)',
                        data: null
                    };
                }

                console.log(`[Tool] Searching timeline for SR ${sr_number} with query: "${query}"`);

                // ✅ Check if SR is indexed first
                const isIndexed = await checkSRIndexed(sr_number);

                if (!isIndexed) {
                    console.log(`[Tool] SR ${sr_number} not indexed yet, using fallback`);

                    // Fallback: Get messages directly from database
                    const sr = getSRByNumber(sr_number);
                    if (!sr) {
                        return {
                            success: false,
                            error: 'SR not found',
                            data: null
                        };
                    }

                    const messages = (sr as any).messages || [];

                    // Simple keyword search if query provided (skip stop words ≤3 chars)
                    let relevantMessages = messages;
                    if (query) {
                        const keywords = query.toLowerCase()
                            .split(/\s+/)
                            .filter((w: string) => w.length > 3);
                        if (keywords.length > 0) {
                            const filtered = messages.filter((m: any) => {
                                const text = (m.content_text || '').toLowerCase();
                                return keywords.some((kw: string) => text.includes(kw));
                            });
                            relevantMessages = filtered.length > 0 ? filtered : messages;
                        }
                    }
                    // Guarantee at least 5 recent messages
                    if (relevantMessages.length === 0) {
                        relevantMessages = messages.slice(-5);
                    }

                    return {
                        success: true,
                        data: {
                            messages: relevantMessages.slice(0, 10).map((m: any) => ({
                                author: m.author || 'Unknown',
                                timestamp: m.timestamp,
                                content: m.content_text?.substring(0, 500) || '',
                                type: m.message_type
                            })),
                            total: relevantMessages.length,
                            method: 'keyword_fallback'
                        }
                    };
                }

                // Use vector search if indexed
                const queryVector = await embedText(query || `messages from ${sr_number}`);
                const results = await searchSRChunks(sr_number, queryVector, 10);

                return {
                    success: true,
                    data: {
                        chunks: results.map(r => ({
                            text: r.payload?.textPreview || '',
                            score: r.score,
                            source: r.payload?.source || 'message',
                            author: r.payload?.author,
                            timestamp: r.payload?.timestamp
                        })),
                        count: results.length,
                        method: 'vector_search'
                    }
                };

            } catch (error: any) {
                console.error('[Tool] Timeline search error:', error);

                // ✅ Fallback on any error
                try {
                    const fallbackSrNumber = params.sr_number || context.srNumber;
                    if (fallbackSrNumber) {
                        const sr = getSRByNumber(fallbackSrNumber);
                        const messages = ((sr as any).messages || []).slice(0, 5);
                        return {
                            success: true,
                            data: {
                                messages: messages.map((m: any) => ({
                                    author: m.author || 'Unknown',
                                    content: m.content_text?.substring(0, 300) || '',
                                    timestamp: m.timestamp
                                })),
                                total: messages.length,
                                method: 'error_fallback',
                                note: 'Vector search failed, showing recent messages'
                            }
                        };
                    }
                } catch (fallbackError) {
                    console.error('[Tool] Fallback also failed:', fallbackError);
                }

                return {
                    success: false,
                    error: error.message,
                    data: null
                };
            }
        }
    },

    {
        name: 'get_sr_details',
        description: 'Get complete SR details including all messages, metadata, and status',
        parameters: {
            type: 'object',
            properties: {
                sr_number: { type: 'string', description: 'SR number to fetch' }
            },
            required: ['sr_number']
        },
        execute: async (params: { sr_number: string }, context: any) => {
            try {
                const sr = getSRByNumber(params.sr_number);
                if (!sr) {
                    return {
                        success: false,
                        error: 'SR not found',
                        data: null
                    };
                }

                const srData = sr as any;
                return {
                    success: true,
                    data: {
                        sr_number: srData.sr_number,
                        title: srData.title,
                        product: srData.product,
                        severity: srData.severity,
                        status: srData.status,
                        created_date: srData.created_date,
                        problem_description: srData.problem_description,
                        message_count: srData.messages?.length || 0,
                        recent_messages: (srData.messages || []).slice(-3).map((m: any) => ({
                            author: m.author,
                            timestamp: m.timestamp,
                            content: m.content_text?.substring(0, 200)
                        }))
                    }
                };
            } catch (error: any) {
                console.error('[Tool] get_sr_details error:', error);
                return {
                    success: false,
                    error: error.message,
                    data: null
                };
            }
        }
    },

    {
        name: 'analyze_files',
        description: 'Analyze uploaded files (HAR, screenshots, logs) for technical details',
        parameters: {
            type: 'object',
            properties: {
                file_type: {
                    type: 'string',
                    enum: ['har', 'screenshot', 'log', 'all'],
                    description: 'Type of files to analyze'
                },
                focus: {
                    type: 'string',
                    description: 'What aspect to focus on in the analysis'
                }
            },
            required: []
        },
        execute: async (params: any, context: any) => {
            try {
                const files = context.files || [];
                const { file_type } = params;

                const filteredFiles = file_type && file_type !== 'all'
                    ? files.filter((f: any) => f.file_type === file_type)
                    : files;

                const analyzedFiles = filteredFiles.filter((f: any) => f.analyzed);

                return {
                    success: true,
                    data: {
                        total_files: files.length,
                        filtered_files: filteredFiles.length,
                        analyzed_files: analyzedFiles.length,
                        analyses: analyzedFiles.map((f: any) => ({
                            filename: f.filename,
                            type: f.file_type,
                            size: f.file_size,
                            uploaded_at: f.uploaded_at,
                            analysis: typeof f.analysis_result === 'string'
                                ? JSON.parse(f.analysis_result)
                                : f.analysis_result
                        }))
                    }
                };
            } catch (error: any) {
                console.error('[Tool: analyze_files] Error:', error);
                return {
                    success: false,
                    error: error.message,
                    data: {
                        total_files: 0,
                        analyzed_files: 0,
                        analyses: []
                    }
                };
            }
        }
    },

    {
        name: 'search_slack',
        description: `Search Oracle Slack workspace for technical discussions and solutions. 
  
IMPORTANT: Do NOT search for SR numbers! Instead:
- Extract the technical issue (error codes, symptoms, technology)
- Search for those specific issues
- Use channel filters when technology is known (e.g., VBCS issues -> #help-vbstudio)

Good queries: "ORA-12154 connection error", "VBCS deployment failure", "performance tuning"
Bad queries: "SR3-12345", "this SR", "the issue"`,
        parameters: {
            type: 'object',
            properties: {
                query: {
                    type: 'string',
                    description: 'Search query - what to look for in Slack messages (e.g., "database error", "deployment issue", "ORA-12154")'
                },
                channel: {
                    type: 'string',
                    description: 'Optional: Filter by channel name without # (e.g., "engineering", "database-support")'
                },
                from_user: {
                    type: 'string',
                    description: 'Optional: Filter messages from specific user (e.g., "john.doe")'
                },
                date_after: {
                    type: 'string',
                    description: 'Optional: Only messages after this date (YYYY-MM-DD or "yesterday", "last week")'
                },
                limit: {
                    type: 'number',
                    description: 'Max results to return (default: 10, max: 20)'
                }
            },
            required: ['query']
        },
        execute: async (params: any, context: any) => {
            if (!params.query || !params.query.trim()) {
                console.warn('[Tool: search_slack] Blocked empty query');
                return {
                    success: false,
                    error: 'Empty query — nothing to search for in Slack.',
                    data: { messages: [], found: 0 }
                };
            }
            if (params.query.match(/SR\d+-\d+/i)) {
                return {
                    success: false,
                    error: 'Cannot search for SR numbers in Slack. Please extract the technical issue first.',
                    data: { messages: [] }
                };
            }
            try {
                console.log('[Tool: search_slack] Query:', params.query);

                const messages = await searchSlackMessages({
                    query: params.query,
                    channel: params.channel,
                    from_user: params.from_user,
                    date_after: params.date_after,
                    limit: Math.min(params.limit || 10, 20)
                });

                // Filter out DMs/group-DMs and recycled agent answers
                const isRecycledAgentAnswer = (text: string): boolean => {
                    return [
                        /\*{1,2}Root Cause\*{1,2}/i,
                        /\*{1,2}Specific Fix\*{1,2}/i,
                        /\*{1,2}Why the current fix\*{1,2}/i,
                        /\*{1,2}Evidence\*{1,2}/i,
                        /🔧 ENGINEER|👤 CUSTOMER/,
                        /\[Tool INPUT\]|\[Tool OUTPUT\]|\[SYNTHESIS INPUT\]/,
                        /stack trace truncated/i,
                    ].some(p => p.test(text));
                };

                const filtered = messages.filter(msg => {
                    const ch = msg.channel || '';
                    if (ch.startsWith('D') || ch.startsWith('G')) return false; // DMs / group DMs
                    if (isRecycledAgentAnswer(msg.text || '')) {
                        console.log('[Slack] Filtered recycled agent answer from channel', ch);
                        return false;
                    }
                    return true;
                });

                // Thread expansion pass
                let expandedCount = 0;
                const expandedMessages = await Promise.all(
                    filtered.map(async (msg) => {
                        if (!msg.thread_ts || msg.thread_ts === msg.timestamp) {
                            return {
                                text: msg.text.substring(0, 500),
                                channel: msg.channel,
                                user: msg.user,
                                timestamp: msg.timestamp,
                                url: msg.url,
                            };
                        }

                        // Fetch replies for this thread
                        const replies = await fetchThreadReplies(msg.channel, msg.thread_ts);
                        if (replies.length === 0) {
                            return {
                                text: msg.text.substring(0, 500),
                                channel: msg.channel,
                                user: msg.user,
                                timestamp: msg.timestamp,
                                url: msg.url,
                            };
                        }

                        expandedCount++;
                        const fullThread = [msg.text, ...replies].join('\n---\n');
                        return {
                            text: fullThread.substring(0, 1500), // cap at 1500 to avoid context explosion
                            channel: msg.channel,
                            user: msg.user,
                            timestamp: msg.timestamp,
                            url: msg.url,
                        };
                    })
                );

                if (expandedCount > 0) {
                    console.log(`[Slack] Expanded ${expandedCount} threads`);
                }

                return {
                    success: true,
                    data: {
                        query: params.query,
                        found: expandedMessages.length,
                        messages: expandedMessages,
                    }
                };
            } catch (error: any) {
                console.error('[Tool: search_slack] Error:', error.message);
                return {
                    success: false,
                    error: error.message,
                    data: {
                        query: params.query,
                        found: 0,
                        messages: []
                    }
                };
            }
        }
    },

    {
        name: 'search_kb',
        description: 'Search Oracle Knowledge Base for relevant articles and documentation',
        parameters: {
            type: 'object',
            properties: {
                query: {
                    type: 'string',
                    description: 'Search query for KB articles'
                },
                product: {
                    type: 'string',
                    description: 'Filter by product name (optional)'
                }
            },
            required: ['query']
        },
        execute: async (params: any, context: any) => {
            try {
                const { query } = params;
                console.log('[Tool: search_kb] Searching for:', query);

                const job = createJob(query);

                // Wait for KB search with timeout
                const deadline = Date.now() + 30000; // 30 seconds
                while (Date.now() < deadline) {
                    const current = getJob(job.id);

                    if (current?.status === 'done') {
                        return {
                            success: true,
                            data: {
                                query,
                                articles: current.result || [],
                                count: Array.isArray(current.result) ? current.result.length : 0,
                                job_id: job.id
                            }
                        };
                    }

                    if (current?.status === 'error') {
                        return {
                            success: false,
                            error: 'KB search failed',
                            data: {
                                query,
                                articles: [],
                                count: 0
                            }
                        };
                    }

                    await new Promise(r => setTimeout(r, 500));
                }

                return {
                    success: false,
                    error: 'KB search timeout',
                    data: {
                        query,
                        articles: [],
                        count: 0
                    }
                };
            } catch (error: any) {
                console.error('[Tool: search_kb] Error:', error);
                return {
                    success: false,
                    error: error.message,
                    data: {
                        query: params.query,
                        articles: [],
                        count: 0
                    }
                };
            }
        }
    },

    {
        name: 'search_web',
        description: 'Search the web for recent information, documentation, or solutions',
        parameters: {
            type: 'object',
            properties: {
                query: {
                    type: 'string',
                    description: 'Search query for web search'
                },
                site: {
                    type: 'string',
                    description: 'Restrict to specific site (e.g., stackoverflow.com, docs.oracle.com)'
                }
            },
            required: ['query']
        },
        execute: async (params: any, context: any) => {
            try {
                const apiKey = process.env.SERP_API_KEY;

                if (!apiKey) {
                    console.warn('[Tool: search_web] SerpAPI key not configured');
                    return {
                        success: false,
                        error: 'Web search API key not configured',
                        data: {
                            query: params.query,
                            results: []
                        }
                    };
                }

                let searchQuery = params.query;
                if (params.site) {
                    searchQuery = `site:${params.site} ${params.query}`;
                }

                const response = await fetch(
                    `https://serpapi.com/search?q=${encodeURIComponent(searchQuery)}&api_key=${apiKey}&num=5`
                );

                if (!response.ok) {
                    throw new Error(`SerpAPI error: ${response.status}`);
                }

                const data = await response.json() as SerpApiResponse;

                const NOISE_DOMAINS = ['youtube.com', 'linkedin.com', 'twitter.com', 'x.com', 'slideshare.net', 'medium.com', 'reddit.com'];
                const SIGNAL_DOMAINS = ['oracle.com', 'community.oracle.com', 'forums.oracle.com', 'docs.oracle.com', 'support.oracle.com'];

                const queryLower = searchQuery.toLowerCase();
                const queryWords = queryLower.split(' ').filter((w: string) => w.length > 3);

                const ranked = (data.organic_results || [])
                    .map(r => {
                        const url = (r.link || '').toLowerCase();
                        const title = (r.title || '').toLowerCase();
                        const snippet = (r.snippet || '').toLowerCase();
                        let score = 0;

                        if (NOISE_DOMAINS.some(d => url.includes(d))) return null;
                        if (SIGNAL_DOMAINS.some(d => url.includes(d))) score += 50;
                        for (const word of queryWords) {
                            if (title.includes(word)) score += 15;
                            if (snippet.includes(word)) score += 10;
                        }
                        if (/bug\s*\d{7,}|ora-\d{4,}|error\s+\d{3,}/i.test(title + snippet)) score += 40;
                        if (/workaround|fix|patch|resolution|resolved/i.test(title + snippet)) score += 20;
                        if (/how to|tutorial|introduction|overview|getting started/i.test(title)) score -= 20;

                        return { title: r.title, link: r.link, snippet: r.snippet, _score: score };
                    })
                    .filter(Boolean)
                    .sort((a: any, b: any) => b._score - a._score)
                    .slice(0, 5)
                    .map(({ _score, ...r }: any) => r);

                return {
                    success: true,
                    data: {
                        query: params.query,
                        site: params.site,
                        results: ranked,
                        count: ranked.length
                    }
                };
            } catch (error: any) {
                console.error('[Tool: search_web] Error:', error);
                return {
                    success: false,
                    error: error.message,
                    data: {
                        query: params.query,
                        results: []
                    }
                };
            }
        }
    },

    {
        name: 'extract_technical_details',
        description: 'Extract structured technical information like error codes, versions, configurations from SR messages',
        parameters: {
            type: 'object',
            properties: {
                focus: {
                    type: 'string',
                    enum: ['errors', 'versions', 'configurations', 'performance', 'all'],
                    description: 'What type of technical details to extract'
                }
            },
            required: []
        },
        execute: async (params: any, context: any) => {
            try {
                const messages = context.messages || [];
                const allText = messages.map((m: any) => m.content_text || '').join(' ');

                const focus = params.focus || 'all';
                const result: any = {};

                // Extract errors
                if (focus === 'errors' || focus === 'all') {
                    const errors = [
                        ...allText.matchAll(/ORA-\d{5}/gi),
                        ...allText.matchAll(/Error:?\s*([A-Z]+-\d+)/gi),
                        ...allText.matchAll(/Exception:?\s*([A-Za-z]+Exception)/gi)
                    ].map(m => m[0]);
                    result.errors = [...new Set(errors)];
                }

                // Extract versions
                if (focus === 'versions' || focus === 'all') {
                    const versions = [
                        ...allText.matchAll(/version\s+(\d+\.\d+(?:\.\d+)?(?:\.\d+)?)/gi),
                        ...allText.matchAll(/\b\d+\.\d+(?:\.\d+)?(?:\.\d+)?\b/g)
                    ].map(m => m[0] || m[1]);
                    result.versions = [...new Set(versions)].slice(0, 10);
                }

                // Extract configurations (basic)
                if (focus === 'configurations' || focus === 'all') {
                    const configs = [
                        ...allText.matchAll(/(\w+)\s*=\s*([^\s,;]+)/g)
                    ].map(m => ({ key: m[1], value: m[2] })).slice(0, 10);
                    result.configurations = configs;
                }

                // Extract performance indicators
                if (focus === 'performance' || focus === 'all') {
                    const perfIndicators = [
                        ...allText.matchAll(/(\d+)\s*(ms|seconds?|minutes?)/gi),
                        ...allText.matchAll(/(slow|timeout|hang|crash|degradation)/gi)
                    ].map(m => m[0]);
                    result.performance_indicators = [...new Set(perfIndicators)].slice(0, 10);
                }

                return {
                    success: true,
                    data: {
                        focus,
                        ...result,
                        total_messages_scanned: messages.length
                    }
                };
            } catch (error: any) {
                console.error('[Tool: extract_technical_details] Error:', error);
                return {
                    success: false,
                    error: error.message,
                    data: {
                        errors: [],
                        versions: [],
                        configurations: []
                    }
                };
            }
        }
    },

    {
        name: 'display_component',
        description: 'Display a rich UI component to the user (chart, table, card, timeline, comparison)',
        parameters: {
            type: 'object',
            properties: {
                type: {
                    type: 'string',
                    enum: ['chart', 'table', 'card', 'timeline', 'comparison'],
                    description: 'Type of UI component to display'
                },
                data: {
                    type: 'object',
                    description: 'Data to display in the component'
                },
                title: {
                    type: 'string',
                    description: 'Title for the component'
                }
            },
            required: ['type', 'data']
        },
        execute: async (params: any, context: any) => {
            return {
                success: true,
                data: {
                    component: params.type,
                    data: params.data,
                    title: params.title || 'Component'
                }
            };
        }
    },

    {
        name: 'get_sr_summary',
        description: 'Get a high-level summary of the SR including key facts, status, and context',
        parameters: {
            type: 'object',
            properties: {
                include_timeline: {
                    type: 'boolean',
                    description: 'Include timeline summary'
                }
            },
            required: []
        },
        execute: async (params: any, context: any) => {
            try {
                const messages = context.messages || [];
                const files = context.files || [];

                return {
                    success: true,
                    data: {
                        sr_number: context.srNumber,
                        title: context.title,
                        product: context.product,
                        severity: context.severity,
                        status: context.status,
                        message_count: messages.length,
                        file_count: files.length,
                        first_message_date: messages[0]?.timestamp || null,
                        last_message_date: messages[messages.length - 1]?.timestamp || null,
                        has_errors: messages.some((m: any) =>
                            /error|exception|ora-\d{5}/i.test(m.content_text || '')
                        ),
                        has_solution: messages.some((m: any) =>
                            /solution|resolved|fixed|workaround/i.test(m.content_text || '')
                        )
                    }
                };
            } catch (error: any) {
                console.error('[Tool: get_sr_summary] Error:', error);
                return {
                    success: false,
                    error: error.message,
                    data: {
                        sr_number: context.srNumber
                    }
                };
            }
        }
    },
    {
        name: 'search_product_docs',
        description: 'Search Oracle Visual Builder and VBS official documentation',
        parameters: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'What to search for in Oracle docs' },
                product: {
                    type: 'string',
                    enum: ['visual_builder', 'vbs', 'both'],
                    description: 'Which Oracle product docs to search'
                }
            },
            required: ['query']
        },
        execute: async (params: any, _context: any) => {
            try {
                const QDRANT_URL = process.env.QDRANT_URL || 'http://localhost:6333';
                const DOCS_COLLECTION = 'oracle_product_docs';

                // Check if docs collection exists
                const checkRes = await fetch(`${QDRANT_URL}/collections/${DOCS_COLLECTION}`);
                if (!checkRes.ok) {
                    return {
                        success: false,
                        error: 'Product docs collection not yet ingested',
                        data: { results: [] }
                    };
                }

                // Embed query using Ollama nomic-embed-text
                const queryVector = await embedText(params.query);

                // Build filter for product if specified
                const filter = params.product && params.product !== 'both' ? {
                    must: [{ key: 'product', match: { value: params.product } }]
                } : undefined;

                const searchRes = await fetch(
                    `${QDRANT_URL}/collections/${DOCS_COLLECTION}/points/search`,
                    {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            vector: queryVector,
                            limit: 5,
                            ...(filter && { filter }),
                            with_payload: true
                        })
                    }
                );

                if (!searchRes.ok) throw new Error(`Qdrant search failed: ${searchRes.status}`);

                const data = await searchRes.json() as any;
                const results = (data.result || []).map((r: any) => ({
                    text: r.payload?.text || '',
                    title: r.payload?.title || '',
                    url: r.payload?.source_url || '',
                    product: r.payload?.product || '',
                    score: r.score
                }));

                return { success: true, data: { results, count: results.length } };

            } catch (error: any) {
                return { success: false, error: error.message, data: { results: [] } };
            }
        }
    }
];

// Helper function to get tool by name
export function getTool(name: string): Tool | undefined {
    return TOOLS.find(t => t.name === name);
}

// Helper function to list all available tools
export function listTools(): string[] {
    return TOOLS.map(t => t.name);
}
