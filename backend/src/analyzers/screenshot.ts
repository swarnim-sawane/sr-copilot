import * as fs from 'fs';
import * as path from 'path';

const OLLAMA_URL = process.env.OLLAMA_URL || 'http://localhost:11434';
const VISION_MODEL = 'qwen3-vl:2b';

export interface ScreenshotAnalysis {
    rawAnalysis: string;
    summary: string;
}

export async function analyzeScreenshot(filePath: string): Promise<ScreenshotAnalysis> {
    try {
        // Validate Ollama URL
        if (!OLLAMA_URL || OLLAMA_URL === 'undefined') {
            throw new Error('OLLAMA_URL is not configured. Set it in .env file');
        }

        console.log(`[Screenshot] Using Ollama at: ${OLLAMA_URL}`);
        console.log(`[Screenshot] Analyzing image: ${path.basename(filePath)}`);

        // Read image as base64
        const imageBuffer = fs.readFileSync(filePath);
        const base64Image = imageBuffer.toString('base64');

        const prompt = `Analyze this screenshot in detail. Describe EVERYTHING you see:

1. **Text Content**: All visible text, labels, messages, error codes, URLs, headers, credentials
2. **UI Elements**: Buttons, fields, tabs, panels, menus, navigation items
3. **Technical Details**: Error messages, status codes, API endpoints, request/response data
4. **Application Context**: What application/tool is shown, what screen/page is it
5. **Data & Values**: Any configuration values, settings, parameters, variables shown
6. **Visual State**: Loading indicators, error states, success/failure indicators

Be comprehensive and technical. Extract ALL text and details you can see. Do not summarize - provide everything.`;

        const response = await fetch(`${OLLAMA_URL}/api/generate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: VISION_MODEL,
                prompt: prompt,
                images: [base64Image],
                stream: false,
                options: {
                    temperature: 0.1,  // Lower temperature for more factual analysis
                    num_predict: 1000,  // Increased for comprehensive analysis
                }
            })
        });

        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`Vision API error: ${response.status} - ${errorText}`);
        }

        const data = await response.json() as { response?: string; [key: string]: any };

        if (!data || typeof data.response !== 'string') {
            throw new Error('Invalid vision API response: missing "response" field');
        }

        const rawAnalysis = data.response;

        // Minimal processing - just store raw analysis
        const analysis: ScreenshotAnalysis = {
            rawAnalysis: rawAnalysis,
            summary: generateSummary(rawAnalysis)
        };

        console.log(`[Screenshot] Analysis complete (${rawAnalysis.length} chars)`);

        return analysis;
    } catch (error) {
        console.error('[Screenshot] Analysis failed:', error);
        throw new Error(`Failed to analyze screenshot: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
}

function generateSummary(rawAnalysis: string): string {
    // Just create a brief preview, agent will use full rawAnalysis
    const preview = rawAnalysis.substring(0, 300);
    const hasMore = rawAnalysis.length > 300;
    
    return `📸 **Screenshot Analysis:**\n\n${preview}${hasMore ? '...\n\n_Full details available in raw analysis_' : ''}`;
}
