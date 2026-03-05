import 'dotenv/config';

import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import {
  initializeDatabase,
  getSRByNumber,
  insertOrUpdateSR,
  insertSRMessages,
  getSRMessages,
  insertChatMessage,
  getSRChats,
  saveAnalysis,
  getAnalysis,
  saveKBLinks,
  getKBLinks,
  deleteSRByNumber,
  getAllSRs,
  insertSRFile,
  getSRFiles,
  getFileById,
  updateFileAnalysis,
  deleteFileByNumber
} from './db.js';
import {
  createJob,
  getJob,
  takeNextPendingJob,
  completeJob,
  failJob,
  createExtractionJob,
  getExtractionJob,
  takeNextPendingExtractionJob,
  completeExtractionJob,
  failExtractionJob,
  getJobStats,
  type KBLink,
} from './jobs.js';
import { generateKbQuery, generateSRSummary, generateChatResponse, generateChatResponseWithVectorSearch, generateChatResponseWithModel } from './llm.js';

import { indexSR, searchSRChunks } from './vector.js';
import { Agent } from './agent-v2.js';
import { embedText } from './llm.js';
import { testSlackConnection } from './slack.js';
import multer from 'multer';
import path from 'path';
import * as fs from 'fs';
import { analyzeHARFile } from './analyzers/har.js';
import { analyzeScreenshot } from './analyzers/screenshot.js';
import { analyzeLogFile } from './analyzers/log.js';

interface SRData {
  id: number;
  sr_number: string;
  title: string;
  product: string;
  problem_description: string;
  messages: any[];
  files: any[];
}

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' }));

const PORT = process.env.PORT || 3000;

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = path.join(process.cwd(), 'uploads');
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, uniqueSuffix + '-' + file.originalname);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB limit
  fileFilter: (req, file, cb) => {
    const allowedTypes = [
      'image/png', 'image/jpeg', 'image/jpg',
      'application/json', // HAR files
      'text/plain', // Log files
      'application/pdf',
      'application/octet-stream'
    ];

    if (allowedTypes.includes(file.mimetype) ||
      file.originalname.match(/\.(har|log|txt|json|png|jpg|jpeg|pdf)$/)) {
      cb(null, true);
    } else {
      cb(new Error('Invalid file type'));
    }
  }
});

function fixMojibake(str: string): string {
  if (!str) return str;
  return str
    .replace(/â€¢/g, '•')
    .replace(/â€"/g, '–')
    .replace(/â€"/g, '—')
    .replace(/â€˜/g, '\u2018')
    .replace(/â€™/g, '\u2019')
    .replace(/â€œ/g, '\u201C')
    .replace(/Â /g, ' ');
}

function sanitizeMessages(messages: any[]): any[] {
  return messages.map(m => ({
    ...m,
    content_text: fixMojibake(m.content_text || ''),
    author: fixMojibake(m.author || ''),
  }));
}

// Helper function to analyze files asynchronously
async function analyzeFileAsync(
  fileId: number,
  filePath: string,
  fileType: string,
  filename: string
) {
  try {
    console.log(`[File Analysis] Starting analysis for ${filename} (${fileType})`);

    let analysisResult: any;

    switch (fileType) {
      case 'har':
        analysisResult = analyzeHARFile(filePath);
        break;
      case 'screenshot':
        analysisResult = await analyzeScreenshot(filePath);
        break;
      case 'log':
        analysisResult = analyzeLogFile(filePath);
        break;
      default:
        analysisResult = { summary: 'Unsupported file type' };
    }

    updateFileAnalysis(fileId, JSON.stringify(analysisResult));
    console.log(`[File Analysis] Completed analysis for ${filename}`);
  } catch (error) {
    console.error(`[File Analysis] Failed for ${filename}:`, error);
    updateFileAnalysis(fileId, JSON.stringify({
      error: 'Analysis failed',
      summary: '⚠️ Failed to analyze this file'
    }));
  }
}

// Initialize database
initializeDatabase();
// Test Slack connection
testSlackConnection();

// ============================================
// HEALTH CHECK
// ============================================
app.get('/', (req, res) => {
  res.json({
    status: 'ok',
    service: 'SR Copilot Backend with Database',
    version: '4.0.0',
  });
});

app.get('/stats', (req, res) => {
  res.json(getJobStats());
});

// ============================================
// FILE UPLOAD & MANAGEMENT
// ============================================

// ✅ Chat file upload endpoint (for inline chat uploads)
app.post('/sr/:srNumber/upload-chat-file', upload.single('file'), async (req, res) => {
  try {
    const { srNumber } = req.params;
    const file = req.file;

    if (!file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    console.log('[Chat Upload] File received:', file.originalname, 'for SR:', srNumber);

    const sr = getSRByNumber(srNumber);
    if (!sr) {
      return res.status(404).json({ error: 'SR not found' });
    }

    const srId = (sr as SRData).id;
    const filePath = file.path;
    const fileName = file.originalname;
    const fileType = path.extname(fileName).toLowerCase();

    let analysis: any = {
      filename: fileName,
      type: fileType,
      size: file.size,
      uploadedAt: new Date().toISOString()
    };

    try {
      // ✅ Fixed function names
      if (fileType === '.har' || fileName.endsWith('.har')) {
        console.log('[Chat Upload] Analyzing HAR file...');
        analysis.harAnalysis = analyzeHARFile(filePath);
        analysis.fileType = 'HAR';
      }
      else if (fileType === '.log' || fileType === '.txt' || fileName.endsWith('.log')) {
        console.log('[Chat Upload] Analyzing log file...');
        analysis.logAnalysis = analyzeLogFile(filePath);
        analysis.fileType = 'LOG';
      }
      else if (['.png', '.jpg', '.jpeg'].includes(fileType)) {
        console.log('[Chat Upload] Analyzing screenshot...');
        analysis.screenshotAnalysis = await analyzeScreenshot(filePath);
        analysis.fileType = 'SCREENSHOT';
      }
      else if (fileType === '.json') {
        console.log('[Chat Upload] Parsing JSON file...');
        const jsonContent = await fs.promises.readFile(filePath, 'utf-8');
        analysis.jsonData = JSON.parse(jsonContent);
        analysis.fileType = 'JSON';
      }
      else {
        analysis.fileType = 'OTHER';
        analysis.note = 'File uploaded but not automatically analyzed';
      }

      // ✅ Fixed: Use consistent parameter structure
      // Normalize file_type to match DB expectations and persist the analysis without sending the
      // unsupported 'analyzed' flag directly (we'll mark it analyzed via updateFileAnalysis).
      const dbFileType: 'har' | 'screenshot' | 'log' | 'other' = (() => {
        const ext = path.extname(fileName).toLowerCase();
        if (ext === '.har') return 'har';
        if (['.png', '.jpg', '.jpeg', '.gif', '.bmp'].includes(ext)) return 'screenshot';
        if (['.log', '.txt'].includes(ext)) return 'log';
        return 'other';
      })();

      const fileId = insertSRFile({
        sr_id: srId,
        sr_number: srNumber,
        filename: fileName,
        file_type: dbFileType,
        file_path: filePath,
        file_size: file.size,
        analysis_result: JSON.stringify(analysis)
      });

      // Mark file as analyzed in DB using helper (insertSRFile's input type does not accept 'analyzed')
      try {
        if (fileId) {
          updateFileAnalysis(fileId as number, JSON.stringify(analysis));
        }
      } catch (e) {
        console.warn('[Chat Upload] Failed to update analysis status in DB:', e);
      }

      console.log('[Chat Upload] ✅ File processed successfully');

      res.json({
        success: true,
        file: {
          filename: fileName,
          type: analysis.fileType,
          size: file.size,
          path: filePath
        },
        analysis
      });

    } catch (analysisError: any) {
      console.error('[Chat Upload] Analysis error:', analysisError);
      res.json({
        success: true,
        file: {
          filename: fileName,
          type: fileType,
          size: file.size,
          path: filePath
        },
        analysis: {
          ...analysis,
          error: `Could not analyze: ${analysisError.message}`
        }
      });
    }

  } catch (error: any) {
    console.error('[Chat Upload] Error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ✅ Regular file upload endpoint (from file panel)
app.post('/srs/:srNumber/files', upload.single('file'), async (req, res) => {
  const { srNumber } = req.params;
  const file = req.file;

  if (!file) {
    return res.status(400).json({ error: 'No file uploaded' });
  }

  try {
    const sr = getSRByNumber(srNumber);
    if (!sr) {
      return res.status(404).json({ error: 'SR not found' });
    }

    let fileType: 'har' | 'screenshot' | 'log' | 'other' = 'other';
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext === '.har') fileType = 'har';
    else if (['.png', '.jpg', '.jpeg', '.gif', '.bmp'].includes(ext)) fileType = 'screenshot';
    else if (['.log', '.txt'].includes(ext)) fileType = 'log';

    const fileId = insertSRFile({
      sr_id: (sr as any).id,
      sr_number: srNumber,
      filename: file.originalname,
      file_type: fileType,
      file_path: file.path,
      file_size: file.size,
    });

    console.log(`[File Upload] Uploaded ${file.originalname} for SR ${srNumber}, ID: ${fileId}`);

    // Start analysis asynchronously
    analyzeFileAsync(fileId as number, file.path, fileType, file.originalname);

    res.json({
      success: true,
      fileId,
      filename: file.originalname,
      fileType,
      message: 'File uploaded, analysis in progress',
    });
  } catch (error: any) {
    console.error('[File Upload] Error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ✅ Get all files for an SR
app.get('/srs/:srNumber/files', (req, res) => {
  const { srNumber } = req.params;
  try {
    const sr = getSRByNumber(srNumber);
    if (!sr) {
      return res.status(404).json({ error: 'SR not found' });
    }

    const files = getSRFiles(srNumber);
    console.log('[Get SR Files] Found files:', files.length);
    res.json(files);
  } catch (error: any) {
    console.error('[Get SR Files] Error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ✅ Get analysis status for a specific file
app.get('/files/:fileId/status', (req, res) => {
  const { fileId } = req.params;

  try {
    const file = getFileById(parseInt(fileId));

    if (!file) {
      return res.status(404).json({ error: 'File not found' });
    }

    res.json({
      id: file.id,
      filename: file.filename,
      analyzed: file.analyzed,
      analyzing: !file.analyzed && file.analysis_result === null,
      failed: file.analyzed && !file.analysis_result,
      analysis: file.analysis_result ? JSON.parse(file.analysis_result) : null,
    });
  } catch (error: any) {
    console.error('[File Status] Error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ✅ Delete file (single definition)
app.delete('/files/:fileId', (req, res) => {
  const { fileId } = req.params;

  try {
    const deleted = deleteFileByNumber(parseInt(fileId));
    if (deleted) {
      res.json({ success: true, message: 'File deleted' });
    } else {
      res.status(404).json({ error: 'File not found' });
    }
  } catch (error: any) {
    console.error('[File Delete] Error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ============================================
// KB SEARCH ENDPOINTS
// ============================================
app.get('/kb-job/next', (req, res) => {
  const job = takeNextPendingJob();
  if (!job) return res.status(204).end();
  res.json({ id: job.id, query: job.query });
});

app.post('/kb-job/:id/result', (req, res) => {
  const { id } = req.params;
  const { links, error } = req.body;
  if (error) {
    failJob(id, error);
  } else {
    completeJob(id, links || []);
  }
  res.json({ ok: true });
});

app.post('/kb-search', async (req, res) => {
  const { srSummary, query: queryOverride } = req.body;
  if (!srSummary && !queryOverride) {
    return res.status(400).json({ error: 'srSummary or query required' });
  }

  try {
    const query = queryOverride || (await generateKbQuery(srSummary));
    console.log(`[KB Search] Query: "${query}"`);

    const job = createJob(query);
    console.log(`[KB Search] Created job ${job.id}`);

    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      const current = getJob(job.id);
      if (!current) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        continue;
      }

      if (current.status === 'done') {
        const links = current.result ?? [];
        const linkCount = Array.isArray(links) ? links.length : 0;
        console.log(`[KB Search] Job ${job.id} completed with ${linkCount} links`);
        return res.json({ query, links, jobId: job.id });
      }

      if (current.status === 'error') {
        console.log(`[KB Search] Job ${job.id} failed`);
        return res.status(500).json({ query, error: 'KB search failed', jobId: job.id });
      }

      await new Promise((resolve) => setTimeout(resolve, 500));
    }

    console.log(`[KB Search] Job ${job.id} timed out`);
    return res.status(504).json({
      query,
      error: 'Extension did not respond in time',
      jobId: job.id,
    });
  } catch (error: any) {
    console.error('[KB Search] Error:', error);
    return res.status(500).json({ error: error.message });
  }
});

// ============================================
// ARTICLE EXTRACTION ENDPOINTS
// ============================================
app.get('/kb-extract-job/next', (req, res) => {
  const job = takeNextPendingExtractionJob();
  if (!job) return res.status(204).end();
  console.log(`[KB Extract] Dispatching job ${job.id} for ${job.url}`);
  res.json({ id: job.id, url: job.url });
});

app.post('/kb-extract-job/:id/result', (req, res) => {
  const { id } = req.params;
  const { content, error } = req.body;
  if (error) {
    failExtractionJob(id, error);
  } else {
    completeExtractionJob(id, content);
  }
  res.json({ ok: true });
});

app.post('/kb-extract', async (req, res) => {
  const { url } = req.body;
  if (!url) return res.status(400).json({ error: 'url parameter is required' });

  try {
    console.log(`[KB Extract] Extracting content from: ${url}`);
    const job = createExtractionJob(url);
    console.log(`[KB Extract] Created extraction job ${job.id}`);

    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      const current = getExtractionJob(job.id);
      if (!current) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        continue;
      }

      if (current.status === 'done') {
        console.log(`[KB Extract] Job ${job.id} completed successfully`);
        return res.json({ url, content: current.result, jobId: job.id });
      }

      if (current.status === 'error') {
        console.log(`[KB Extract] Job ${job.id} failed`);
        return res.status(500).json({ url, error: 'Extraction failed', jobId: job.id });
      }

      await new Promise((resolve) => setTimeout(resolve, 500));
    }

    console.log(`[KB Extract] Job ${job.id} timed out`);
    return res.status(504).json({ url, error: 'Extraction timed out', jobId: job.id });
  } catch (error: any) {
    console.error('[KB Extract] Error:', error);
    return res.status(500).json({ error: error.message });
  }
});

// ============================================
// SR DATA ENDPOINTS (DB-BACKED)
// ============================================

app.post('/sr-data', async (req, res) => {
  const srData = req.body;
  if (!srData.sr_number) {
    return res.status(400).json({ error: 'sr_number is required' });
  }

  try {
    console.log(`[SR Data] Received SR data for ${srData.sr_number}`);

    const srId = insertOrUpdateSR(srData);
    insertSRMessages(srId as number, srData.messages || []);

    console.log(`[SR Data] ✅ Stored SR ${srData.sr_number} in database (ID: ${srId})`);

    // Index in vector database (async)
    indexSR({ ...srData, srnumber: srData.sr_number })
      .then((count) => console.log(`[SR Data] ✅ Indexed ${count} chunks for ${srData.sr_number}`))
      .catch((err) => console.warn(`[SR Data] ⚠️ Vector indexing skipped: ${err.message}`));

    res.json({
      success: true,
      sr_number: srData.sr_number,
      sr_id: srId,
      message: `SR ${srData.sr_number} stored successfully`,
    });
  } catch (error: any) {
    console.error('[SR Data] Error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Get all SRs
app.get('/srs', (req, res) => {
  try {
    const srs = getAllSRs();
    res.json(srs);
  } catch (error: any) {
    console.error('[SRs List] Error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Get single SR with full details
app.get('/srs/:srNumber', (req, res) => {
  const { srNumber } = req.params;
  try {
    const sr = getSRByNumber(srNumber);
    if (!sr) {
      return res.status(404).json({ error: 'SR not found' });
    }

    const srId = (sr as SRData).id;
    const messages = sanitizeMessages(getSRMessages(srId));
    const analysis = getAnalysis(srId);
    const kbLinks = getKBLinks(srId);

    res.json({
      sr: { ...sr, messages },
      analysis: analysis || null,
      kbLinks: kbLinks || [],
    });
  } catch (error: any) {
    console.error('[SR Details] Error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Get chat history for an SR
app.get('/srs/:srNumber/chats', (req, res) => {
  const { srNumber } = req.params;
  try {
    const sr = getSRByNumber(srNumber);
    if (!sr) {
      return res.status(404).json({ error: 'SR not found' });
    }

    const chats = getSRChats((sr as SRData).id);
    res.json(chats);
  } catch (error: any) {
    console.error('[SR Chats] Error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ============================================
// SR ANALYSIS ENDPOINT
// ============================================
app.post('/sr/:srNumber/analyze', async (req, res) => {
  const { srNumber } = req.params;
  try {
    console.log(`[SR Analyze] Starting analysis for ${srNumber}...`);

    const sr = getSRByNumber(srNumber);
    if (!sr) {
      return res.status(404).json({ error: 'SR data not found' });
    }

    const srId = (sr as SRData).id;
    const messages = getSRMessages(srId);
    const srData: SRData = { ...(sr as SRData), messages };

    const [summary, kbQuery] = await Promise.all([
      generateSRSummary(srData, 'markdown'),
      generateKbQuery(
        JSON.stringify({
          title: srData.title,
          product: srData.product,
          problem: srData.problem_description,
        }),
      ),
    ]);

    console.log(`[SR Analyze] Generated summary and KB query for ${srNumber}`);

    let kbLinks: KBLink[] = [];
    try {
      const kbJob = createJob(kbQuery);
      const deadline = Date.now() + 30_000;
      while (Date.now() < deadline) {
        const current = getJob(kbJob.id);
        if (current?.status === 'done') {
          kbLinks = Array.isArray(current.result) ? current.result : [];
          break;
        }
        if (current?.status === 'error') {
          console.warn(`[SR Analyze] KB search failed`);
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    } catch (kbError) {
      console.warn(`[SR Analyze] KB search error:`, kbError);
    }

    saveAnalysis(srId, summary, kbQuery);
    saveKBLinks(srId, kbLinks.slice(0, 5));

    console.log(`[SR Analyze] ✅ Analysis complete for ${srNumber}`);

    res.json({
      sr_number: srNumber,
      summary,
      kbQuery,
      kbLinks: kbLinks.slice(0, 5),
      analyzedAt: new Date().toISOString(),
    });
  } catch (error: any) {
    console.error(`[SR Analyze] Error for ${srNumber}:`, error);
    res.status(500).json({ error: error.message });
  }
});

// ============================================
// LIGHTWEIGHT KB QUERY GENERATION
// ============================================
app.post('/sr/:srNumber/kb-query', async (req, res) => {
  const { srNumber } = req.params;

  try {
    console.log(`[KB Query] Generating query for ${srNumber}...`);

    const sr = getSRByNumber(srNumber);
    if (!sr) {
      return res.status(404).json({ error: 'SR data not found' });
    }
    const srData = sr as SRData;
    const srId = srData.id;

    const existingAnalysis = getAnalysis(srId) as any;
    if (existingAnalysis?.kb_query) {
      console.log(`[KB Query] Using cached query for ${srNumber}`);
      return res.json({
        query: existingAnalysis.kb_query,
        cached: true,
      });
    }

    const kbQuery = await generateKbQuery(
      JSON.stringify({
        title: srData.title,
        product: srData.product,
        problem: srData.problem_description,
      })
    );

    console.log(`[KB Query] Generated query for ${srNumber}: "${kbQuery}"`);

    res.json({
      query: kbQuery,
      cached: false,
    });

  } catch (error: any) {
    console.error(`[KB Query] Error for ${srNumber}:`, error);
    res.status(500).json({ error: error.message });
  }
});

app.get('/kb-search/:jobId/status', (req, res) => {
  const { jobId } = req.params;
  const job = getJob(jobId);

  if (!job) {
    return res.status(404).json({
      status: 'failed',
      error: 'Job not found'
    });
  }

  if (job.status === 'done') {
    return res.json({
      status: 'completed',
      results: job.result || []
    });
  }

  if (job.status === 'error') {
    return res.json({
      status: 'failed',
      error: job.error || 'Search failed'
    });
  }

  res.json({ status: 'pending' });
});

// ============================================
// SR CHAT ENDPOINT (with persistence)
// ============================================

app.post('/sr/:srNumber/chat', async (req, res) => {
  const { srNumber } = req.params;
  const { question, history, mode, product, useGroq } = req.body;

  if (!question) {
    return res.status(400).json({ error: 'question is required' });
  }

  try {
    console.log('[SR Chat] Question for', srNumber, ':', question, 'Mode:', mode, 'Model:', useGroq ? 'Groq' : 'Ollama', 'Product:', product);

    const sr = getSRByNumber(srNumber);
    if (!sr) {
      return res.status(404).json({ error: 'SR data not found' });
    }

    const files = getSRFiles(srNumber);
    const srId = (sr as SRData).id;
    const messages = getSRMessages(srId);
    const srData: SRData = { ...(sr as SRData), messages, files };

    // ✅ FIXED
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();


    let fullAnswer = '';



    if (mode === 'deep') {
      try {
        console.log(`[SR Chat] Starting deep mode with ${useGroq ? 'Groq' : 'Ollama'}...`); // ✅ Better log

        const agent = new Agent(srData);

        fullAnswer = await agent.run(
          question,
          (thought: string) => {
            res.write(`data: ${JSON.stringify({
              type: 'thought',
              content: thought
            })}\n\n`);
          },
          (tool: string, input: any) => {
            console.log(`[Agent] Using tool: ${tool}`, input);
            res.write(`data: ${JSON.stringify({
              type: 'tool_use',
              tool,
              input
            })}\n\n`);
          },
          (result: any) => {
            res.write(`data: ${JSON.stringify({
              type: 'component',
              data: result
            })}\n\n`);
          },
          product || 'auto',
          useGroq || false  // ✅ ADD THIS - Pass useGroq to agent
        );

        // Clear thoughts before streaming answer
        res.write(`data: ${JSON.stringify({ type: 'thought', content: '' })}\n\n`);

        // Stream the answer character by character
        for (const char of fullAnswer) {
          res.write(`data: ${JSON.stringify({
            type: 'chunk',
            content: char
          })}\n\n`);
          await new Promise(r => setTimeout(r, 15));
        }

      } catch (agentError: any) {
        console.error('[SR Chat] Agent error:', agentError);
        res.write(`data: ${JSON.stringify({
          type: 'error',
          content: agentError.message || 'Agent failed'
        })}\n\n`);
        res.write(`data: ${JSON.stringify({ type: 'done' })}\n\n`);
        res.end();
        return;
      }
    } else {
      // Quick mode
      try {
        console.log(`[SR Chat] Starting quick mode with ${useGroq ? 'Groq' : 'Ollama'}...`); // ✅ Better log

        // ✅ Use new function with model selection
        await generateChatResponseWithModel(
          srData,
          question,
          history || [],
          useGroq || false,  // ✅ Pass model preference
          (chunk: string) => {
            fullAnswer += chunk;
            res.write(`data: ${JSON.stringify({
              type: 'chunk',
              content: chunk
            })}\n\n`);
          }
        );

      } catch (vectorError: any) {
        console.error('[SR Chat] Vector search error:', vectorError);
        res.write(`data: ${JSON.stringify({
          type: 'error',
          content: vectorError.message || 'Chat failed'
        })}\n\n`);
        res.write(`data: ${JSON.stringify({ type: 'done' })}\n\n`);
        res.end();
        return;
      }
    }

    // Send done signal
    res.write(`data: ${JSON.stringify({ type: 'done' })}\n\n`);
    res.end();

    // Save to database
    insertChatMessage(srId, 'user', question);
    insertChatMessage(srId, 'assistant', fullAnswer);

    console.log('[SR Chat] ✅ Complete for', srNumber);

  } catch (error: any) {
    console.error('[SR Chat] Error:', error);
    res.write(`data: ${JSON.stringify({
      type: 'error',
      content: error.message
    })}\n\n`);
    res.write(`data: ${JSON.stringify({ type: 'done' })}\n\n`);
    res.end();
  }
});

// Delete SR
app.delete('/srs/:srNumber', (req, res) => {
  const { srNumber } = req.params;
  try {
    console.log(`[SR Delete] Attempting to delete ${srNumber}`);

    const sr = getSRByNumber(srNumber);
    if (!sr) {
      return res.status(404).json({ error: 'SR not found' });
    }

    const deleted = deleteSRByNumber(srNumber);
    if (deleted) {
      console.log(`[SR Delete] ✅ Successfully deleted ${srNumber}`);
      res.json({
        success: true,
        message: `SR ${srNumber} deleted successfully`
      });
    } else {
      res.status(500).json({ error: 'Failed to delete SR' });
    }
  } catch (error: any) {
    console.error('[SR Delete] Error:', error);
    res.status(500).json({ error: error.message });
  }
});






// ============================================
// START SERVER
// ============================================
app.listen(PORT, () => {
  console.log(`\n🚀 Server running on http://localhost:${PORT}`);
  console.log(`📊 Stats: http://localhost:${PORT}/stats\n`);
});
