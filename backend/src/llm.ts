// LLM query generation and SR summarization with ENHANCED CONTEXT HANDLING
import { searchSRChunks } from "./vector.js";
import { Groq } from 'groq-sdk';
import OpenAI from 'openai';

export const GROQ_API_KEY = process.env.GROQ_API_KEY;
export const GROQ_MODEL = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";
export const groq = GROQ_API_KEY ? new Groq({ apiKey: GROQ_API_KEY }) : null;

export const OCA_BASE_URL = process.env.OCA_BASE_URL;
export const OCA_TOKEN = process.env.OCA_TOKEN;
export const OCA_MODEL = process.env.OCA_MODEL ?? 'oca/gpt-5.4';

export const ocaClient = OCA_TOKEN && OCA_BASE_URL
  ? new OpenAI({ apiKey: OCA_TOKEN, baseURL: OCA_BASE_URL })
  : null;

export async function callWithOCA(
  prompt: string,
  maxTokens = 1500,
  onChunk?: (chunk: string) => void
): Promise<string> {
  if (!ocaClient) throw new Error('OCA not configured');
  const stream = await ocaClient.chat.completions.create({
    model: OCA_MODEL,
    messages: [
      { role: 'system', content: 'You are a helpful Oracle Support assistant.' },
      { role: 'user', content: prompt }
    ],
    stream: true,
    max_tokens: maxTokens,
    temperature: 0.2,
  });
  let out = '';
  for await (const chunk of stream) {
    if (chunk.choices[0]?.finish_reason === 'stop') break;
    const delta = chunk.choices[0]?.delta?.content ?? '';
    if (!delta) continue;
    out += delta;
    if (onChunk) onChunk(delta);
  }
  return out.trim();
}

interface OllamaGenerateRequest {
  model: string;
  prompt: string;
  stream: boolean;
  options?: {
    temperature?: number;
    num_predict?: number;
    top_p?: number;
    top_k?: number;
    num_ctx?: number; // ✅ NEW: Context window size
  };
}

// Add the missing interface definition
interface OllamaTagsResponse {
  models: Array<{
    name: string;
  }>;
}

interface OllamaGenerateResponse {
  model: string;
  created_at: string;
  response: string;
  done: boolean;
  context?: number[];
  total_duration?: number;
  load_duration?: number;
  prompt_eval_count?: number;
  prompt_eval_duration?: number;
  eval_count?: number;
  eval_duration?: number;
}

interface OllamaEmbedRequest {
  model: string;
  input: string[];
}

interface OllamaEmbedResponse {
  embeddings: number[][];
}

interface OllamaSingleEmbedRequest {
  model: string;
  prompt: string;
}

interface OllamaSingleEmbedResponse {
  embedding: number[];
}

// Add this constant with OLLAMA_URL and MODEL
const EMBED_MODEL = process.env.OLLAMA_EMBED_MODEL || "nomic-embed-text";
const OLLAMA_URL = process.env.OLLAMA_URL || "http://localhost:11434";
const MODEL = process.env.OLLAMA_MODEL || "gemma3:latest";

// ============================================
// STRATEGY 1: INTELLIGENT MESSAGE COMPRESSION
// Prioritize recent + important messages
// ============================================


export async function embedTexts(texts: string[]): Promise<number[][]> {
  try {
    const response = await fetch(`${OLLAMA_URL}/api/embed`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: EMBED_MODEL,
        input: texts,
      } as OllamaEmbedRequest),
    });

    if (!response.ok) {
      throw new Error(`Ollama embed API error: ${response.status}`);
    }

    const data = (await response.json()) as OllamaEmbedResponse;
    console.log(`[Embed] Generated ${data.embeddings.length} embeddings`);
    return data.embeddings;
  } catch (error) {
    console.error("[Embed] Batch embedding failed:", error);
    throw error;
  }
}

/**
 * Embed single text (for queries)
 */
export async function embedText(text: string): Promise<number[]> {
  try {
    const response = await fetch(`${OLLAMA_URL}/api/embeddings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: EMBED_MODEL,
        prompt: text,
      } as OllamaSingleEmbedRequest),
    });

    if (!response.ok) {
      throw new Error(`Ollama embeddings API error: ${response.status}`);
    }

    const data = (await response.json()) as OllamaSingleEmbedResponse;
    console.log(`[Embed] Generated single embedding (${data.embedding.length}d)`);
    return data.embedding;
  } catch (error) {
    console.error("[Embed] Single embedding failed:", error);
    throw error;
  }
}


function formatMessage(msg: any): string {
  return `[${msg.timestamp || "Unknown time"}] ${msg.author || "Unknown"} (${msg.message_type || "Message"}):
${msg.content_text || "No content"}`;
}

// ============================================
// STRATEGY 2: HIERARCHICAL SUMMARIZATION
// Summarize in chunks, then summarize summaries
// ============================================

export function isSystemMessage(msg: any): boolean {
  const content = (msg.content_text || "").toLowerCase();
  const author = (msg.author || "").toLowerCase();
  const messageType = (msg.message_type || "").toLowerCase();

  // ========================================
  // 1. SYSTEM AUTOMATION PHRASES
  // ========================================
  const systemPhrases = [
    "automation performed",
    "sr was being monitored",
    "files have been requested",
    "email alert sent",
    "sr contact information",
    "upload has been initiated",
    "file was uploaded",
    "file.*ready for use",
    "generated by ai resolution",
    "displayed for debugging",
    "the customer has been asked to upload",
    "the customer just updated",
    "automation cancelled",
    "knowledge search using",
    "mosfs knowledge search",
    "provide feedback for this automation",
    "an upload has been initiated",
    "once received.*compliance verification",
    "middleware updates for internal testing",
    "automated troubleshooting",
    "automation activity",
    "cloud ruha details",  // 🔥 ADD THIS
  ];

  // Check if any system phrase matches
  if (systemPhrases.some(phrase => {
    const regex = new RegExp(phrase, "i");
    return regex.test(content);
  })) {
    return true;
  }

  // ========================================
  // 2. LINK-ONLY MESSAGES (No real content)
  // ========================================
  // Messages that are ONLY links with no technical explanation
  const urlPattern = /https?:\/\/[^\s]+/gi;
  const urls = content.match(urlPattern) || [];
  const contentWithoutUrls = content.replace(urlPattern, "").trim();

  // If message is just URLs + common filler words, it's system noise
  const fillerWords = ["cloud ruha details", "details:", "link:", "url:", "see:", "reference:"];
  const hasOnlyFiller = fillerWords.some(filler => contentWithoutUrls.toLowerCase().includes(filler));

  if (urls.length > 0 && contentWithoutUrls.length < 50 && hasOnlyFiller) {
    return true;
  }

  // ========================================
  // 3. UNKNOWN/AUTOMATION AUTHORS
  // ========================================
  if (author === "unknown" || author === "n/a" || author === "") {
    return true;
  }

  // ========================================
  // 4. VERY SHORT MESSAGES FROM UNKNOWN
  // ========================================
  if (content.length < 50 && (author === "unknown" || author === "")) {
    return true;
  }

  // ========================================
  // 5. KB SEARCH RESULT LISTINGS (No analysis)
  // ========================================
  // Messages that just list KB articles without engineer commentary
  const hasKBList = /kb\d+.*kb\d+.*kb\d+/i.test(content); // Multiple KB IDs
  const hasSearchResults = /search results|articles.*located|documents.*related/i.test(content);

  if (hasKBList && hasSearchResults && content.length < 500) {
    return true; // Automated KB search results
  }

  return false;
}


function formatMessageWithContext(msg: any, index: number, total: number): string {
  const content = msg.content_text || "No content";
  const author = msg.author || "Unknown";
  const timestamp = msg.timestamp || "Unknown time";
  const type = msg.message_type || "Message";

  // Add context markers for important messages
  let prefix = "";

  if (index === 0) {
    prefix = "**[INITIAL PROBLEM]** ";
  } else if (index >= total - 3) {
    prefix = "**[RECENT]** ";
  }

  // Check if message contains critical info
  const lowerContent = content.toLowerCase();
  if (lowerContent.includes("error") || lowerContent.includes("ora-") ||
    /\b\d{3}\b/.test(content)) { // HTTP error codes
    prefix = "**[ERROR INFO]** ";
  } else if (lowerContent.includes("solution") || lowerContent.includes("resolved") ||
    lowerContent.includes("fixed")) {
    prefix = "**[SOLUTION]** ";
  } else if (author.includes("@oracle.com") || type.includes("Response")) {
    prefix = "**[ORACLE ENGINEER]** ";
  } else if (type.includes("Customer")) {
    prefix = "**[CUSTOMER]** ";
  }

  return `${prefix}[${timestamp}] ${author} (${type}):
${content}`;
}


/**
 * Check if message has meaningful technical content
 * (Not just links, not just KB listings, actual technical discussion)
 */
function hasMeaningfulContent(msg: any): boolean {
  const content = (msg.content_text || "").toLowerCase();
  const messageType = (msg.message_type || "").toLowerCase();

  // Must have minimum length
  if (content.length < 80) {
    return false;
  }

  // Internal notes that are ONLY links = not meaningful
  if (messageType.includes("internal note")) {
    const urlPattern = /https?:\/\/[^\s]+/gi;
    const contentWithoutUrls = content.replace(urlPattern, "").trim();

    // If <30 chars left after removing URLs, it's just a link drop
    if (contentWithoutUrls.length < 30) {
      return false;
    }
  }

  // Check for technical indicators
  const technicalIndicators = [
    /error|exception|ora-\d+|http \d{3}|failed|timeout/i,
    /customer (reported|states|says|mentioned)/i,
    /solution|workaround|resolution|recommendation/i,
    /version|release|patch|configuration/i,
    /log|trace|screenshot|har file/i,
    /(please|can you|could you) (provide|check|verify|confirm)/i,
  ];

  return technicalIndicators.some(pattern => pattern.test(content));
}


async function hierarchicalSummarize(messages: any[]): Promise<string> {
  if (!messages || messages.length === 0) {
    return "No messages available";
  }

  // ✅ FILTER FIRST, then check length
  const technicalMessages = messages.filter(msg => !isSystemMessage(msg));

  console.log(`[LLM] Filtered ${messages.length} total messages → ${technicalMessages.length} technical messages`);

  // ✅ Use filtered count for decision
  if (technicalMessages.length === 0) {
    return "No technical messages found (all were system/automation messages)";
  }

  // For small SRs (< 30 technical messages), send FULL content
  if (technicalMessages.length <= 30) {
    console.log(`[LLM] Using full message content (${technicalMessages.length} technical messages)`);
    return technicalMessages
      .map((msg, idx) => formatMessageWithContext(msg, idx, technicalMessages.length))
      .join("\n\n");
  }

  // For larger SRs (30+ technical messages), use hierarchical summarization
  const chunkSize = 10;
  const chunks: any[][] = [];

  for (let i = 0; i < technicalMessages.length; i += chunkSize) {
    chunks.push(technicalMessages.slice(i, i + chunkSize));
  }

  console.log(`[LLM] Large SR: Using hierarchical summarization (${chunks.length} chunks from ${technicalMessages.length} messages)`);

  const chunkSummaries: string[] = [];
  for (const [idx, chunk] of chunks.entries()) {
    const chunkText = chunk.map((msg, i) => formatMessageWithContext(msg, i, chunk.length)).join("\n");
    const summary = await summarizeChunk(chunkText, idx);
    chunkSummaries.push(summary);
  }

  return chunkSummaries.join("\n\n---\n\n");
}



async function summarizeChunk(chunkText: string, chunkIndex: number): Promise<string> {
  const prompt = `Summarize this conversation chunk (messages ${chunkIndex * 10 + 1}-${(chunkIndex + 1) * 10}). Extract:
1. Key problems mentioned
2. Solutions proposed
3. Technical details (errors, versions, configs)
4. Action items

Conversation:
${chunkText}

Summary:`;

  try {
    const response = await fetch(`${OLLAMA_URL}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        prompt,
        stream: false,
        options: {
          temperature: 0.3,
          num_predict: 300,
          num_ctx: 8192 // Larger context window
        }
      })
    });

    if (response.ok) {
      const data = await response.json() as OllamaGenerateResponse;
      return data.response.trim();
    }
  } catch (error) {
    console.error(`[LLM] Chunk summarization failed:`, error);
  }

  // Fallback: just return first 500 chars
  return chunkText.substring(0, 500) + "...";
}

// ============================================
// STRATEGY 3: SLIDING WINDOW FOR CHAT
// Keep recent context + key historical points
// ============================================

function buildSlidingWindowContext(
  messages: any[],
  question: string,
  maxMessages: number = 20
): string {
  if (!messages || messages.length === 0) return "No messages available";

  // Always include:
  // 1. First message (initial problem)
  // 2. Last N messages (recent context)
  // 3. Any messages with errors or solutions

  const firstMessage = messages[0];
  const recentMessages = messages.slice(-Math.min(maxMessages - 5, messages.length));

  // Find important middle messages
  const middleMessages = messages.slice(1, -recentMessages.length).filter(msg => {
    const content = (msg.content_text || "").toLowerCase();
    return (
      content.includes("error") ||
      content.includes("ora-") ||
      content.includes("solution") ||
      content.includes("resolved") ||
      content.includes("root cause") ||
      msg.message_type === "Response"
    );
  }).slice(0, 5); // Max 5 important middle messages

  // Combine
  const selectedMessages = [
    firstMessage,
    ...middleMessages,
    ...recentMessages
  ];

  // Deduplicate
  const uniqueMessages = Array.from(
    new Map(selectedMessages.map(m => [m.timestamp + m.content_text?.substring(0, 50), m])).values()
  );

  return uniqueMessages.map((msg, idx) => {
    if (idx === 0) return `**[INITIAL PROBLEM]**\n${formatMessage(msg)}`;
    if (idx < uniqueMessages.length - recentMessages.length) {
      return `**[IMPORTANT]**\n${formatMessage(msg)}`;
    }
    return formatMessage(msg);
  }).join("\n\n");
}

function safeNumber(value: any): number {
  if (typeof value === 'number' && !isNaN(value)) {
    return value;
  }
  return 0;
}

// ============================================
// IMPROVED SR SUMMARIZATION
// ============================================


export async function generateSRSummary(
  srData: any,
  format: "markdown" | "json" | "plain" = "markdown"
): Promise<string> {
  try {
    // PRE-CHECK: Count technical vs system messages

    const totalMessages = srData.messages?.length || 0;
    const technicalMessages = (srData.messages || []).filter(
      (msg: any) => !isSystemMessage(msg) && hasMeaningfulContent(msg)
    );
    const systemMessages = totalMessages - technicalMessages.length;

    console.log(`[LLM] Message analysis: ${totalMessages} total, ${technicalMessages.length} technical, ${systemMessages} system (filtered)`);

    // ========================================
    // CASE 1: NO TECHNICAL CONTENT AT ALL
    // ========================================
    if (technicalMessages.length === 0) {
      const kbArticles = extractKBArticles(srData.messages || []);

      if (format === "json") {
        return JSON.stringify({
          sr_number: srData.sr_number,
          status: "no_technical_content",
          summary: "Only system automation messages so far",
          total_messages: totalMessages,
          technical_messages: 0,
          kb_articles_found: kbArticles,
          next_action: "Wait for customer's first technical message or engineer response"
        }, null, 2);
      }

      return `## SR ${srData.sr_number} - No Technical Discussion Yet

**Status:** Only system automation messages so far.

**Context:**
- Title: ${srData.title}
- Product: ${srData.product || "Unknown"}
- Messages: ${totalMessages} (all system notifications)

**KB Articles Found:** ${kbArticles}

**Next:** Waiting for customer's first technical message or engineer response.`;
    }

    // ========================================
    // CASE 2: VERY FEW TECHNICAL MESSAGES (<3)
    // ========================================
    if (technicalMessages.length < 3) {
      console.log(`[LLM] Using minimal summary (${technicalMessages.length} technical messages)`);
      return generateMinimalSummary(srData, technicalMessages);
    }

    // ========================================
    // CASE 3: ENOUGH CONTENT FOR DEEP ANALYSIS
    // ========================================
    console.log(`[LLM] Generating deep analysis (${technicalMessages.length} technical messages)`);

    // Use hierarchical summarization for messages
    const messagesSummary = await hierarchicalSummarize(srData.messages);

    // Extract technical context
    const technicalContext = extractTechnicalContext(srData);

    // Build comprehensive prompt
    const prompt = buildComprehensivePrompt(srData, messagesSummary, technicalContext, format);

    const requestBody: OllamaGenerateRequest = {
      model: MODEL,
      prompt: prompt,
      stream: false,
      options: {
        temperature: 0.3,
        num_predict: 2000, // Reduced from 3000 for more concise output
        top_p: 0.85,
        top_k: 40,
        num_ctx: 16384,
      },
    };

    console.log(`[LLM] Generating ${format} summary for SR ${srData.sr_number} with ${technicalMessages.length} technical messages...`);

    const response = await fetch(`${OLLAMA_URL}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody),
    });

    if (!response.ok) {
      throw new Error(`Ollama API error: ${response.status} ${response.statusText}`);
    }

    const data = (await response.json()) as OllamaGenerateResponse;
    const summary = data.response.trim();

    console.log(`[LLM] Generated summary: ${summary.length} chars, ${data.prompt_eval_count || 0} tokens processed`);

    return summary;
  } catch (error) {
    console.error('[LLM] Error generating SR summary:', error);
    return generateFallbackSummary(srData, format);
  }
}



/**
 * Extract KB article IDs from messages
 */
function extractKBArticles(messages: any[]): string {
  if (!messages || messages.length === 0) return "None found";

  const kbPattern = /KB\d+/gi;
  const allText = messages.map(m => m.content_text || "").join(" ");
  const kbArticles = [...new Set(allText.match(kbPattern) || [])];

  return kbArticles.length > 0 ? kbArticles.join(", ") : "None found";
}

/**
 * Generate minimal summary for SRs with very few technical messages
 */
function generateMinimalSummary(srData: any, technicalMessages: any[]): string {
  const kbArticles = extractKBArticles(srData.messages || []);

  let summary = `## SR ${srData.sr_number} - Early Stage\n\n`;
  summary += `**Status:** ${srData.status || "Unknown"}\n`;
  summary += `**Technical Messages:** ${technicalMessages.length}\n\n`;

  // Show the actual technical messages
  if (technicalMessages.length > 0) {
    summary += `**Recent Activity:**\n`;
    technicalMessages.slice(-3).forEach((msg: any, idx: number) => {
      const author = msg.author || "Unknown";
      const timestamp = msg.timestamp || "N/A";
      const content = (msg.content_text || "").substring(0, 200);
      summary += `\n${idx + 1}. **[${timestamp}] ${author}:**\n   ${content}${content.length >= 200 ? '...' : ''}\n`;
    });
  }

  summary += `\n**KB Articles:** ${kbArticles}\n\n`;
  summary += `**Note:** Not enough technical content yet for deep analysis. Wait for more customer-engineer interaction.\n`;

  return summary;
}

function buildComprehensivePrompt(
  srData: any,
  messagesSummary: string,
  technicalContext: any,
  format: string
): string {
  const baseContext = `You are analyzing Oracle Service Request ${srData.sr_number} for an experienced support engineer.

**SR Context:**
- Title: ${srData.title}
- Product: ${srData.product || "Unknown"}
- Status: ${srData.status || "Unknown"}
- Severity: ${srData.severity || "Unknown"}
- Created: ${srData.created_date || "Unknown"}
- Messages: ${srData.messages?.length || 0}

**Problem Statement:**
${srData.problem_description || "No description provided"}

**Technical Indicators:**
- Errors Found: ${technicalContext.errors.join(", ") || "None"}
- Products: ${technicalContext.products.join(", ") || "None"}
- Versions: ${technicalContext.versions.join(", ") || "None"}
- Technical Terms: ${technicalContext.technicalTerms.join(", ") || "None"}

**Timeline (System messages filtered):**
${messagesSummary}

**Resolution:**
${srData.resolution || srData.resolution_plan || "Pending resolution"}

---`;

  if (format === "markdown") {
    return baseContext + `

**Instructions for Analysis:**

You are helping an EXPERIENCED Oracle Support Engineer. They need ACCURATE, CONTEXTUAL analysis that captures the FULL STORY.

**CRITICAL RULES:**
1. ✅ Capture the **flow of conversation** - who asked what, who responded how
2. ✅ Distinguish between customer statements and Oracle guidance **accurately**
3. ✅ Note **repeated requests** (e.g., customer asking for call multiple times)
4. ✅ Identify **communication gaps** (e.g., engineer asking for browser logs when customer uses Postman)
5. ✅ Read timestamps carefully - don't confuse what Oracle recommended vs what customer is doing

**Response Structure:**

## Technical Summary (3-4 sentences)
[What's broken? What does customer want? What's the communication issue?]

## Timeline Context
**Initial Problem:**
- [What customer originally reported]

**What Works vs Doesn't Work:**
- ✅ Works: [What customer confirmed is working]
- ❌ Doesn't Work: [What's failing]

**Key Customer Statements:**
- [Quote important customer messages with timestamps - especially repeated requests, clarifications, frustrations]

**Oracle Engineer Guidance:**
- [What engineer recommended - quote accurately]

**Communication Issues:**
- [Any mismatches between what engineer asked vs customer's tooling/environment]
- [Any repeated customer requests that weren't addressed]

## Errors/Symptoms
[List actual error codes if any. If none, describe the functional problem clearly]

## KB Articles
[List KB IDs from automation. Note if engineer referenced any.]

## Diagnostic Status
**Provided:** [What customer uploaded/shared]
**Still Needed:** [What's missing]
**Blockers:** [Why customer can't provide certain diagnostics]

## Root Cause Assessment
**Analysis:**
[Based on the timeline, what's most likely wrong? Consider:
- Technical issues (auth config, credentials, roles)
- Communication issues (tooling mismatch, repeated asks)
- Environment differences (why it works in one place but not another)]

**Confidence:** [Low/Medium/High]
**Evidence:** [Quote specific messages supporting this]

## Recommended Next Steps
**Urgent Communication:**
- [Any repeated customer requests that need immediate response]

**For Support Engineer:**
1. [Specific technical investigation]
2. [Clarifications needed]
3. [Next troubleshooting step]

**For Customer (to communicate):**
1. [What to provide]
2. [What to test]

---

**CRITICAL:** Read messages carefully. Don't confuse what Oracle RECOMMENDED vs what customer IS DOING.

Generate analysis now:`;
  } else if (format === "json") {
    return baseContext + `

Generate ANALYTICAL JSON with HONEST assessments. Output ONLY valid JSON.

Structure:
{
  "sr_number": "string",
  "technical_summary": "2-3 sentences about the actual issue",
  "has_sufficient_data": boolean,
  "customer_reports": ["Actual customer messages with timestamps"],
  "errors_found": ["Actual error codes/messages - empty array if none"],
  "oracle_guidance": ["What engineers/KB recommended - empty if none"],
  "kb_articles": [
    {
      "kb_id": "KB123",
      "title": "...",
      "source": "automation|engineer|customer",
      "relevance": "high|medium|low|unknown"
    }
  ],
  "diagnostics": {
    "available": ["What customer provided"],
    "missing": ["What's needed"],
    "blockers": ["Technical limitations"]
  },
  "next_steps": {
    "for_engineer": ["Max 3 specific actions"],
    "for_customer": ["Max 3 things to provide/test"]
  },
  "root_cause": {
    "can_assess": boolean,
    "most_likely": "string or null",
    "confidence": "low|medium|high|none",
    "evidence": ["Supporting facts from timeline"]
  },
  "metrics": {
    "total_messages": number,
    "technical_messages": number,
    "distinct_errors": number
  }
}

**BE HONEST: Use empty arrays, null, and "unknown" when data is insufficient. Do NOT fabricate.**

Generate JSON now:`;
  } else {
    // Plain text format
    return baseContext + `

Generate a CONCISE technical analysis (4-6 paragraphs max) for an experienced engineer.

**CRITICAL:** Be honest. If there's insufficient data, say so. Do NOT fabricate problems.

**Structure:**
1. **Executive Summary** (2-3 sentences): What's the actual technical issue based on timeline?

2. **Technical Details** (1-2 paragraphs): 
   - What customer reported
   - What errors occurred (or "No errors in timeline")
   - What Oracle advised (or "Awaiting engineer response")

3. **Diagnostic Status** (1 paragraph):
   - What info is available vs. missing
   - Any blockers preventing data collection

4. **KB Articles** (if any): List with relevance assessment

5. **Recommended Actions** (bullet points):
   - For engineer (max 3 items)
   - For customer (max 3 items)

6. **Root Cause** (only if you have evidence):
   - Assessment based on actual timeline data
   - Confidence level: Low/Medium/High

**Keep total response under 400 words. Be direct and actionable.**

Generate analysis now:`;
  }
}

// ============================================================
// UPDATED FALLBACK SUMMARY
// ============================================================

function generateFallbackSummary(srData: any, format: string): string {
  const kbArticles = extractKBArticles(srData.messages || []);

  if (format === "json") {
    return JSON.stringify({
      sr_number: srData.sr_number,
      title: srData.title,
      status: srData.status || "Unknown",
      error: "AI summarization unavailable",
      fallback_info: {
        problem: srData.problem_description?.substring(0, 300) || "No description",
        message_count: srData.messages?.length || 0,
        kb_articles: kbArticles
      },
      note: "Basic extraction only - AI analysis failed"
    }, null, 2);
  }

  return `## SR ${srData.sr_number} - AI Unavailable

**Status:** ${srData.status || "Unknown"}
**Messages:** ${srData.messages?.length || 0}

**Problem:** ${srData.problem_description?.substring(0, 300) || "No description"}

**KB Articles:** ${kbArticles}

**Note:** AI summarization unavailable. Review timeline manually.`;
}


export const generateChatResponseWithVectorSearch = generateChatResponseWithModel;

// ============================================
// TECHNICAL CONTEXT EXTRACTION
// ============================================

function extractTechnicalContext(srData: any) {
  const allText = [
    srData.problem_description || "",
    srData.resolution || "",
    srData.resolution_plan || "",
    ...(srData.messages || []).map((m: any) => m.content_text || "")
  ].join(" ");

  // Extract error codes/messages
  const errors = [
    ...allText.matchAll(/ORA-\d{5}/g),
    ...allText.matchAll(/Error:?\s*([A-Z]+-\d+)/gi),
    ...allText.matchAll(/Exception:?\s*([A-Za-z]+Exception)/gi)
  ].map(m => m[0]).filter((v, i, a) => a.indexOf(v) === i);

  // Extract version numbers
  const versions = [
    ...allText.matchAll(/\b\d+\.\d+(\.\d+)?(\.\d+)?\b/g),
    ...allText.matchAll(/version\s+(\d+[.\d]*)/gi),
    ...allText.matchAll(/release\s+(\d+[.\d]*)/gi)
  ].map(m => m[0]).filter((v, i, a) => a.indexOf(v) === i).slice(0, 10);

  // Extract product names
  const productKeywords = ["Oracle", "Database", "Fusion", "Cloud", "ERP", "HCM", "SCM", "WebLogic"];
  const products = productKeywords.filter(p =>
    allText.toLowerCase().includes(p.toLowerCase())
  );

  // Extract technical terms
  const technicalPatterns = [
    /\b(performance|degradation|latency|timeout|crash|hang|deadlock|corruption)\b/gi,
    /\b(SQL|query|index|table|schema|tablespace)\b/gi,
    /\b(CPU|memory|disk|network|I\/O)\b/gi
  ];

  const technicalTerms = technicalPatterns
    .flatMap(pattern => [...allText.matchAll(pattern)])
    .map(m => m[0].toLowerCase())
    .filter((v, i, a) => a.indexOf(v) === i)
    .slice(0, 15);

  return { errors, versions, products, technicalTerms };
}

// ============================================
// KB QUERY & FALLBACK (Unchanged but improved)
// ============================================

export async function generateKbQuery(srSummary: string): Promise<string> {
  // ... (keep existing implementation)
  const prompt = `Generate a focused KB search query (4-8 words) for: ${srSummary}

Output:`;

  try {
    const response = await fetch(`${OLLAMA_URL}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        prompt,
        stream: false,
        options: { temperature: 0.2, num_predict: 50 }
      })
    });

    if (response.ok) {
      const data = await response.json() as OllamaGenerateResponse;
      return data.response.trim().replace(/^[\"']|[\"']$/g, "");
    }
  } catch (error) {
    console.error("[LLM] KB query generation failed:", error);
  }

  return srSummary;
}

export async function testOllamaConnection(): Promise<boolean> {
  try {
    const response = await fetch(`${OLLAMA_URL}/api/tags`);
    if (response.ok) {
      const data = await response.json() as OllamaTagsResponse;
      console.log("[LLM] ✅ Ollama connected. Models:", data.models.map(m => m.name));
      return true;
    }
    return false;
  } catch (error) {
    console.error("[LLM] ❌ Ollama connection failed:", error);
    return false;
  }
}

// Simple text generation helper for action explanations
export async function generateText(prompt: string, maxTokens: number = 200): Promise<string> {
  try {
    const response = await fetch(`${OLLAMA_URL}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: MODEL,
        prompt: prompt,
        stream: false,
        options: {
          temperature: 0.3,
          num_predict: maxTokens,
          num_ctx: 4096
        }
      })
    });

    if (!response.ok) {
      throw new Error(`Ollama API error: ${response.status}`);
    }

    const data = await response.json() as OllamaGenerateResponse;
    return data.response.trim();
  } catch (error) {
    console.error('[LLM] generateText failed:', error);
    return 'Unable to generate explanation';
  }
}


// ============================================
// NEW: GROQ STREAMING RESPONSE
// ============================================

async function generateGroqStreamingResponse(
  prompt: string,
  onChunk?: (chunk: string) => void
): Promise<string> {
  if (!groq) {
    throw new Error('Groq API not configured. Set GROQ_API_KEY in .env');
  }

  try {
    console.log(`[Groq] Generating response with ${GROQ_MODEL}...`);

    const stream = await groq.chat.completions.create({
      model: GROQ_MODEL,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.7,
      max_tokens: 1000,
      top_p: 0.9,
      stream: true,
    });

    let fullResponse = '';

    for await (const chunk of stream) {
      const content = chunk.choices[0]?.delta?.content || '';
      if (content) {
        fullResponse += content;
        if (onChunk) {
          onChunk(content);
        }
      }
    }

    console.log(`[Groq] ✅ Generated ${fullResponse.length} chars`);
    return fullResponse.trim();
  } catch (error: any) {
    console.error('[Groq] ❌ Error:', error.message);
    throw new Error(`Groq API error: ${error.message}`);
  }
}


// ============================================
// NEW: CHAT RESPONSE WITH MODEL SELECTION
// ============================================

export async function generateChatResponseWithModel(
  srData: any,
  question: string,
  history: Array<{ role: string; content: string }>,
  onChunk?: (chunk: string) => void
): Promise<string> {
  try {
    // Build context (same for both models)
    let messageContext = '';
    console.log('[Chat] generateChatResponseWithModel called');
    console.log('[Chat] groq instance exists:', !!groq);
    console.log('[Chat] GROQ_API_KEY exists:', !!GROQ_API_KEY);
    console.log('[Chat] ocaClient exists:', !!ocaClient);

    try {
      console.log(`[Chat] Using vector search for question: "${question}"`);
      const queryVector = await embedText(question);
      const relevantChunks = await searchSRChunks(srData.sr_number, queryVector, 10);

      if (relevantChunks.length > 0) {
        messageContext = relevantChunks
          .map((chunk) => {
            const source = chunk.payload.source;
            if (source === "message") {
              return `[${chunk.payload.timestamp || "N/A"}] ${chunk.payload.author || "Unknown"}:\n${chunk.payload.textPreview}`;
            } else {
              return `[${source.toUpperCase()}]:\n${chunk.payload.textPreview}`;
            }
          })
          .join("\n\n---\n\n");
        console.log(`[Chat] ✅ Found ${relevantChunks.length} relevant chunks`);
      } else {
        messageContext = buildSlidingWindowContext(srData.messages || [], question, 20);
        console.log(`[Chat] ⚠️ Vector search returned 0 results, using sliding window`);
      }
    } catch (vectorError) {
      console.warn(`[Chat] Vector search failed:`, vectorError);
      messageContext = buildSlidingWindowContext(srData.messages || [], question, 20);
    }

    // Build files context
    let filesContext = '';
    if (srData.files && srData.files.length > 0) {
      filesContext = '\n\n📎 **Uploaded Files:**\n';
      srData.files.forEach((file: any) => {
        filesContext += `- **${file.filename}** (${file.file_type.toUpperCase()})`;
        if (file.analyzed && file.analysis_result) {
          const analysis = typeof file.analysis_result === 'string'
            ? file.analysis_result
            : JSON.stringify(file.analysis_result);
          filesContext += `\n  Analysis: ${analysis.substring(0, 300)}${analysis.length > 300 ? '...' : ''}`;
        }
        filesContext += '\n';
      });
    }

    // Determine tone
    const lastUserMessages = history
      .filter(h => h.role === 'user')
      .slice(-3)
      .map(h => h.content.toLowerCase())
      .join(' ');

    const isFormalRequested = lastUserMessages.includes('formal') || 
                              lastUserMessages.includes('professional');

    const toneInstructions = isFormalRequested
      ? `- Use a professional, analytical tone\n- Provide structured recommendations`
      : `- Be conversational and friendly\n- Keep it SHORT (2-4 sentences)\n- Reference specific details when relevant`;

    // Build prompt
    const prompt = `You are a helpful AI assistant chatting with an Oracle Support Engineer about Service Request ${srData.sr_number}.

**SR Context:**
- Title: ${srData.title}
- Status: ${srData.status}
- Product: ${srData.product}
- Issue: ${srData.problem_description || 'No description'}

**Timeline & Messages:**
${messageContext}

${history.length > 0 ? `**Previous Chat:**
${history.slice(-6).map((h) => `${h.role === 'user' ? '👤 Engineer' : '🤖 You'}: ${h.content}`).join('\n')}
` : ''}

**Files attached:**
${filesContext}

**Engineer's Question:** ${question}

**Instructions:**
${toneInstructions}

**Your Response:**`;
    const maxTokens = isFormalRequested ? 1200 : 800;
    // ✅ ROUTE TO OCA OR GROQ OR OLLAMA
    if (ocaClient) {
      console.log(`[Chat] 🚀 Using OCA (${OCA_MODEL})`);
      const stream = await ocaClient.chat.completions.create({
        model: OCA_MODEL,
        messages: [
          { role: 'system', content: 'You are a helpful Oracle Support assistant.' },
          { role: 'user', content: prompt }
        ],
        stream: true,
        max_tokens: maxTokens,
        temperature: 0.2,
      });

      let fullResponse = '';
      for await (const chunk of stream) {
        if (chunk.choices[0]?.finish_reason === 'stop') break;
        const delta = chunk.choices[0]?.delta?.content ?? '';
        if (!delta) continue;
        fullResponse += delta;
        if (onChunk) onChunk(delta);
      }
      return fullResponse.trim();
    } else if (groq) {
      console.log(`[Chat] 🚀 Using Groq (${GROQ_MODEL})`);
      return await generateGroqStreamingResponse(prompt, onChunk);
    } else {
      console.log(`[Chat] 🏠 Using Ollama (${MODEL})`);
      return await generateOllamaStreamingResponse(prompt, isFormalRequested, onChunk);
    }

  } catch (error) {
    console.error('[LLM] Error generating chat response:', error);
    throw error;
  }
}



// ============================================
// OLLAMA STREAMING HELPER
// ============================================

async function generateOllamaStreamingResponse(
  prompt: string,
  isFormal: boolean,
  onChunk?: (chunk: string) => void
): Promise<string> {
  const requestBody: OllamaGenerateRequest = {
    model: MODEL,
    prompt: prompt,
    stream: true,
    options: {
      temperature: isFormal ? 0.3 : 0.7,
      num_predict: isFormal ? 1200 : 800,
      top_p: 0.9,
      top_k: 40,
      num_ctx: 12288,
    },
  };

  const response = await fetch(`${OLLAMA_URL}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) {
    throw new Error(`Ollama API error: ${response.status}`);
  }

  const reader = response.body?.getReader();
  const decoder = new TextDecoder();
  let fullResponse = '';

  if (reader) {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      const chunk = decoder.decode(value, { stream: true });
      const lines = chunk.split('\n').filter(line => line.trim());

      for (const line of lines) {
        try {
          const json = JSON.parse(line) as OllamaGenerateResponse;
          if (json.response) {
            fullResponse += json.response;
            if (onChunk) {
              onChunk(json.response);
            }
          }
        } catch (e) {
          // Skip invalid JSON
        }
      }
    }
  }

  return fullResponse.trim();
}

