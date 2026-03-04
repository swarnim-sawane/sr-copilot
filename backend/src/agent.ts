// backend/agent.ts
import { searchSRChunks } from './vector.js';
import { embedText } from './llm.js'; // ✅ ADDED

interface QuestionAnalysis {
    needsMessages: boolean;
    needsFiles: boolean;
    needsKB: boolean;
    needsToCheck: string[];
    kbQuery?: string;
}

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export async function agenticSearch(
    srData: any,
    question: string,
    onThought: (thought: string) => void
): Promise<string> {

    console.log('[Agent] Starting agentic search...');

    // STEP 1: Analyze the question
    onThought("🤔 Understanding your question...");
    await delay(300); // ✅ ADD DELAY
    const analysis = await analyzeQuestion(question, srData);

    // STEP 2: Determine what info is needed
    onThought(`🔍 I need to check: ${analysis.needsToCheck.join(", ")}`);
    await delay(400); // ✅ ADD DELAY

    // STEP 3: Search relevant sources
    const sources: any[] = [];

    if (analysis.needsMessages) {
        onThought("📨 Searching message timeline...");
        await delay(200); // ✅ ADD DELAY BEFORE SEARCH
        try {
            // ✅ FIXED: Embed question first, then search
            const queryVector = await embedText(question);
            const msgs = await searchSRChunks(srData.sr_number, queryVector, 5);

            sources.push(...msgs.map((m: any) => ({
                type: 'message',
                content: m.payload.textPreview,
                id: m.id
            })));
            onThought(`✅ Found ${msgs.length} relevant messages`);
            await delay(300); // ✅ ADD DELAY AFTER
        } catch (error) {
            console.warn('[Agent] Message search failed:', error);
            onThought('⚠️ Message search failed, continuing...');
        }
    }

    if (analysis.needsFiles && srData.files?.length > 0) {
        onThought("📎 Checking uploaded files...");
        await delay(200)
        const fileContext = getFileContext(srData.files);
        sources.push(...fileContext);
        onThought(`✅ Found ${fileContext.length} analyzed files`);
        await delay(300);
    }

    if (analysis.needsKB) {
        onThought("📚 Searching knowledge base...");
        await delay(200);
        // TODO: Implement KB search integration
        onThought("⚠️ KB search not yet implemented");
        await delay(300);
    }

    // STEP 4: Return summary
    onThought(`✨ Analysis complete - found ${sources.length} sources`);

    return `Analyzed ${sources.length} sources`;
}

async function analyzeQuestion(q: string, sr: any): Promise<QuestionAnalysis> {
    const lowerQ = q.toLowerCase();

    const needsMessages =
        lowerQ.includes('message') ||
        lowerQ.includes('timeline') ||
        lowerQ.includes('said') ||
        lowerQ.includes('what happened') ||
        lowerQ.includes('troubleshoot') ||
        lowerQ.includes('steps') ||
        lowerQ.includes('issue') ||
        lowerQ.includes('problem');

    const needsFiles =
        lowerQ.includes('file') ||
        lowerQ.includes('screenshot') ||
        lowerQ.includes('har') ||
        lowerQ.includes('log');

    const needsKB =
        lowerQ.includes('documentation') ||
        lowerQ.includes('kb') ||
        lowerQ.includes('article');

    const needsToCheck: string[] = [];
    if (needsMessages || (!needsFiles && !needsKB)) needsToCheck.push('messages');
    if (needsFiles) needsToCheck.push('files');
    if (needsKB) needsToCheck.push('KB articles');

    return {
        needsMessages: needsMessages || (!needsFiles && !needsKB),
        needsFiles,
        needsKB,
        needsToCheck,
        kbQuery: needsKB ? q : undefined
    };
}

function getFileContext(files: any[]): Array<{ type: string, content: string, id: string }> {
    return files
        .filter(f => f.analyzed && f.analysis_result)
        .map(f => ({
            type: `file:${f.file_type}`,
            content: typeof f.analysis_result === 'string'
                ? f.analysis_result
                : JSON.stringify(f.analysis_result),
            id: f.id.toString()
        }));
}
