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
  deleteSRChats,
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
  deleteFileByNumber,
  getAllTemplates,
  getTemplateById,
  saveGeneratedTemplate,
  getGeneratedTemplatesForSR,
  deleteGeneratedTemplate,
  updateGeneratedTemplate,
  upsertTemplate,
} from './db.js';
import { seedTemplates } from './seed-templates.js';
import { getBug, createBug, extractBugIds, bugStatusLabel, bugSeverityLabel } from './bugdb.js';
import { detectCapabilities, CAPS } from './capabilities.js';
import { getBugFromCache, cacheBug } from './db.js';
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
import { generateKbQuery, generateSRSummary, generateChatResponseWithModel, groq, GROQ_MODEL } from './llm.js';

import { indexSR, searchSRChunks } from './vector.js';
import { Agent, getSRAnalysisFromCache } from './agent-v2.js';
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

function postProcessTemplate(filled: string): string {
  return filled
    // Strip parenthetical hints from field labels: "Owner (Who):" → "Owner:"
    .replace(/^(\w[\w\s\/]+)\s*\([^)]+\)\s*:/gm, '$1:')
    // Strip angle-bracket placeholders the LLM missed
    .replace(/<[^>]{3,60}>/g, '')
    // Collapse 3+ blank lines to 2
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function normalizeAssignedTo(srData: any): any {
  srData.assigned_to =
    srData.assigned_to ||
    srData.assigned_engineer ||
    srData.owner ||
    null;

  // If still null, extract from the first non-automated oracle.com message author
  if (!srData.assigned_to) {
    const messages: any[] = srData.messages || [];
    const firstOracleMsg = messages.find((m: any) => {
      const author = (m.author || '').toLowerCase();
      return author.includes('@oracle.com')
        && !author.includes('cmos-')
        && !author.includes('notification')
        && !author.includes('automation')
        && !author.includes('file-management')
        && !author.includes('setup@');
    });
    if (firstOracleMsg) {
      const emailUser = firstOracleMsg.author.split('@')[0];
      srData.assigned_to = emailUser
        .split('.')
        .map((w: string) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ');
    }
  }

  srData.assigned_to = srData.assigned_to || 'Oracle Support';
  return srData;
}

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
// Seed default templates (idempotent — skips if already seeded)
seedTemplates();
// Upsert any new/updated templates (runs on every startup, safe to re-run)
upsertTemplate({
  id: 'escalation-update',
  name: 'Escalation Update',
  category: 'Non-ODM',
  trigger: 'manual',
  sort_order: 9,
  structure: `ESCALATION UPDATE: <Date & Time>

CUSTOMER NAME:
TEMPERATURE: <Hot / Warm / Cold>

PRODUCT(S):

SERVICE REQUEST: <SR Number>
SR SUB-STATUS: <CUS, DEV, SUP, OPS>
SEVERITY:
SR Escalation Level: <L1, L2, Non-Esc>
BUG/JIRA:

ISSUE SUMMARY:


CURRENT STATUS:


NEXT ACTION(s):
- Who:
- What:
- When:

RELATED SR(s) (If any):

HISTORY:`,
  fill_prompt: `Fill this Escalation Update template using the rules below for each field:

ESCALATION UPDATE date/time: today's date and current time in format "YYYY-MM-DD HH:MM UTC"
CUSTOMER NAME: primary customer contact's full name from SR metadata or messages
TEMPERATURE: infer from customer tone and urgency —
  Hot = customer mentioned business impact, go-live risk, repeated outages, escalated language, or explicit frustration
  Warm = customer is engaged, following up regularly, mild urgency
  Cold = routine SR, no urgency signals
PRODUCT(S): exact Oracle product name from SR metadata
SR Number: exact SR number
SR SUB-STATUS: pick ONE based on current state —
  CUS = waiting for customer to provide info, test a fix, or confirm
  DEV = bug filed, waiting on dev team or engineering
  SUP = oracle support actively investigating, customer is responsive
  OPS = waiting on OPS or infrastructure team action
SEVERITY: exact severity from SR metadata
SR Escalation Level: infer from SR metadata escalation field —
  L1 = executive escalation
  L2 = manager escalation
  Non-Esc = not escalated
BUG/JIRA: any bug ID or Jira ticket mentioned in SR messages or Slack threads, or "None" if absent
ISSUE SUMMARY: 2-3 sentences — what the customer is experiencing, which product/component, business impact
CURRENT STATUS: 2-3 sentences — what has been investigated so far, current state, what is blocking resolution
NEXT ACTION(s): most important next step only —
  Who: specific person or team (engineer name, dev team, customer name)
  What: exact action in one sentence
  When: specific timeframe (today, within 24hrs, by YYYY-MM-DD)
RELATED SR(s): any related SR numbers mentioned in messages, or "None"
HISTORY: chronological bullet list using exact timestamps from SR —
  format each as "YYYY-MM-DD: <what happened>"
  include: first customer report, key engineer actions, customer responses, fixes tried, escalations
  minimum 3 bullets, maximum 8 bullets`,
});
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

    // Fire-and-forget: auto-fill ODM Data Collection template for uploaded files
    const dataTpl = getTemplateById('odm-data-collection');
    if (dataTpl) {
      const inferredType =
        fileType === 'har' ? 'HAR' :
        fileType === 'screenshot' ? 'screenshot' :
        fileType === 'log' ? 'log' : 'file';
      new Agent(sr as any).fillTemplate(dataTpl, true, { name: file.originalname, type: inferredType })
        .then(content => {
          saveGeneratedTemplate({
            id: crypto.randomUUID(),
            srNumber,
            templateId: 'odm-data-collection',
            content,
            triggeredBy: 'file-upload',
            fileName: file.originalname,
          });
          console.log(`[Templates] Auto-filled ODM Data Collection for ${file.originalname}`);
        })
        .catch((e: any) => console.error('[Templates] Auto-fill failed:', e.message));
    }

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

app.delete('/srs/:srNumber/chats', (req, res) => {
  const { srNumber } = req.params;
  try {
    const sr = getSRByNumber(srNumber);
    if (!sr) return res.status(404).json({ error: 'SR not found' });
    deleteSRChats((sr as SRData).id);
    res.json({ success: true });
  } catch (error: any) {
    console.error('[SR Chats] Delete error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ============================================
// PROACTIVE SIGNALS ENDPOINT
// ============================================
app.get('/sr/:srNumber/proactive-signals', (req, res) => {
  const { srNumber } = req.params;
  const sr = getSRByNumber(srNumber) as any;
  if (!sr) return res.json({ signals: [] });

  const signals: { icon: string; text: string }[] = [];

  // Status-based: waiting on customer with days elapsed
  if (sr.status?.toLowerCase().includes('wait')) {
    const lastUpdate = sr.updated_date ? new Date(sr.updated_date) : null;
    if (lastUpdate && !isNaN(lastUpdate.getTime())) {
      const days = Math.floor((Date.now() - lastUpdate.getTime()) / 86_400_000);
      signals.push({ icon: '⏳', text: `Waiting on customer · ${days}d` });
    } else {
      signals.push({ icon: '⏳', text: 'Waiting on customer' });
    }
  }

  // From preAnalysis cache (warm after first chat message)
  const analysis = getSRAnalysisFromCache(srNumber);
  if (analysis?.keyFacts?.length) {
    const interesting = analysis.keyFacts
      .filter(f => /\d|→|changed|limit|error|ORA-|bug|fail/i.test(f))
      .slice(0, 2);
    for (const fact of interesting) {
      signals.push({ icon: '⚠️', text: fact.length > 60 ? fact.substring(0, 57) + '…' : fact });
    }
    // Fallback: show root cause hint if no key facts matched
    if (signals.length === 0 && analysis.hypothesis) {
      signals.push({ icon: '💡', text: analysis.hypothesis.substring(0, 60) });
    }
  }

  res.json({ signals });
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
// DRAFT REVISION ENDPOINT
// ============================================

app.post('/srs/:srNumber/draft/revise', async (req, res) => {
  const { srNumber } = req.params;
  const { currentDraft, instruction, useGroq: preferGroq } = req.body;
  if (!currentDraft || !instruction)
    return res.status(400).json({ error: 'currentDraft and instruction required' });
  if (!getSRByNumber(srNumber))
    return res.status(404).json({ error: 'SR not found' });

  const prompt = `You are revising a draft customer response for Oracle SR ${srNumber}.

CURRENT DRAFT:
${currentDraft}

REVISION INSTRUCTION: ${instruction}

Rules:
- Apply ONLY the requested change
- Preserve tone and structure of the original unless asked to change it
- Return ONLY the revised draft, nothing else`;

  try {
    let revised = '';
    if (preferGroq && CAPS.groq && groq) {
      const r = await groq.chat.completions.create({
        model: GROQ_MODEL,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.3, max_tokens: 500,
      });
      revised = r.choices[0]?.message?.content?.trim() ?? '';
    } else {
      const ollamaRes = await fetch(
        `${process.env.OLLAMA_URL ?? 'http://localhost:11434'}/api/generate`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: process.env.OLLAMA_MODEL ?? 'gemma3:latest',
            prompt, stream: false,
            options: { temperature: 0.3, num_predict: 500 }
          })
        }
      );
      if (ollamaRes.ok) revised = ((await ollamaRes.json()) as any).response?.trim() ?? '';
    }
    if (!revised) return res.status(500).json({ error: 'Revision failed' });
    res.json({ draft: revised });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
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

    // Merge DB history (base) with session history from frontend (extends/overrides)
    const dbChats = getSRChats(srId);
    const dbHistory = dbChats
      .slice(-20)
      .map((c: any) => ({ role: c.role as 'user' | 'assistant', content: c.content }));
    const sessionHistory: Array<{ role: string; content: string }> = history ?? [];
    const mergedHistory = [
      ...dbHistory,
      ...sessionHistory.filter(h => !dbHistory.some(d => d.content === h.content)),
    ];
    console.log(`[SR Chat] Merged ${dbHistory.length} DB messages with ${sessionHistory.length} session messages`);

    const srData: SRData = { ...(sr as SRData), messages, files };
    normalizeAssignedTo(srData);

    // ✅ FIXED
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    req.on('close', () => { /* SSE close — may fire early on header flush; handled via res.writableEnded */ });

    let fullAnswer = '';



    if (mode === 'deep') {
      try {
        console.log(`[SR Chat] Starting deep mode with ${useGroq ? 'Groq' : 'Ollama'}...`);

        const agent = new Agent(srData);

        const agentResult = await agent.run(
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
          useGroq || false,
          mergedHistory
        );

        fullAnswer = agentResult.answer;

        // Clear thoughts before streaming answer
        res.write(`data: ${JSON.stringify({ type: 'thought', content: '' })}\n\n`);

        // Stream the answer character by character
        for (const char of fullAnswer) {
          if (res.writableEnded || res.destroyed) break;
          res.write(`data: ${JSON.stringify({
            type: 'chunk',
            content: char
          })}\n\n`);
          await new Promise(r => setTimeout(r, 15));
        }

        // ── Perplexity-style metadata SSE events ──────────────────────
        // Send sources (structured from agent, zero parsing latency)
        if (agentResult.sources.length > 0) {
          res.write(`data: ${JSON.stringify({
            type: 'sources',
            sources: agentResult.sources,
          })}\n\n`);
        }

        // Send follow-ups (deterministic from question classification)
        if (agentResult.followUps.length > 0) {
          res.write(`data: ${JSON.stringify({
            type: 'followups',
            followUps: agentResult.followUps,
          })}\n\n`);
        }

        // Send tool count for the "Reviewed N sources" indicator
        res.write(`data: ${JSON.stringify({
          type: 'toolcount',
          count: agentResult.toolsUsed,
          sourceCount: agentResult.sources.length,
        })}\n\n`);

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
          mergedHistory,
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

    // NOTE: better-sqlite3 is synchronous — safe to run after res.end().
    // If migrating to async DB, move these before res.end().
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
// TEMPLATE ROUTES
// ============================================

// GET /api/templates — list all available templates grouped by category
app.get('/api/templates', (_req, res) => {
  try {
    const product = _req.query.product as string | undefined;
    const templates = getAllTemplates(product);
    const grouped = templates.reduce((acc: Record<string, any[]>, t: any) => {
      if (!acc[t.category]) acc[t.category] = [];
      acc[t.category].push(t);
      return acc;
    }, {});
    res.json({ success: true, templates, grouped });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/sr/:srNumber/template — fill a specific template with LLM
app.post('/api/sr/:srNumber/template', async (req, res) => {
  const { srNumber } = req.params;
  const { templateId, triggeredBy = 'manual', fileContext, additionalContext, useGroq = false } = req.body;

  try {
    const sr = getSRByNumber(srNumber);
    if (!sr) return res.status(404).json({ error: 'SR not found' });

    const template = getTemplateById(templateId);
    if (!template) return res.status(404).json({ error: `Template '${templateId}' not found` });

    const srMessages = getSRMessages((sr as any).id);
    const srData = { ...(sr as any), messages: srMessages, files: [] };
    normalizeAssignedTo(srData);

    const agent = new Agent(srData);
    const content: string = await agent.fillTemplate(template, true, fileContext, additionalContext);
    const processed = postProcessTemplate(content);

    if (!content || content.trim().length < 20) {
      return res.status(500).json({
        error: 'Template fill returned empty content',
        hint: 'Groq API key may not be configured, or SR has insufficient message data',
      });
    }

    const id = crypto.randomUUID();
    saveGeneratedTemplate({ id, srNumber, templateId, content, triggeredBy, fileName: fileContext?.name });

    res.json({
      success: true,
      id,
      templateId,
      templateName: template.name,
      category: template.category,
      content: processed,
      triggeredBy,
      fileContext: fileContext || null,
      generatedAt: new Date().toISOString(),
    });
  } catch (e: any) {
    console.error('[Template Fill] Error:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// GET /api/sr/:srNumber/generated-templates — fetch all filled templates for an SR
app.get('/api/sr/:srNumber/generated-templates', (req, res) => {
  try {
    const templates = getGeneratedTemplatesForSR(req.params.srNumber);
    res.json({ success: true, templates });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// DELETE /api/sr/:srNumber/generated-templates/:id — delete a generated template
app.delete('/api/sr/:srNumber/generated-templates/:id', (req, res) => {
  const { id } = req.params;
  try {
    const deleted = deleteGeneratedTemplate(id);
    if (deleted) {
      res.json({ success: true });
    } else {
      res.status(404).json({ error: 'Template not found' });
    }
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// PATCH /api/sr/:srNumber/generated-templates/:id — update content of a generated template
app.patch('/api/sr/:srNumber/generated-templates/:id', (req, res) => {
  const { id } = req.params;
  const { content } = req.body;
  if (!content || typeof content !== 'string') {
    return res.status(400).json({ error: 'content is required' });
  }
  try {
    const updated = updateGeneratedTemplate(id, content.trim());
    if (updated) {
      res.json({ success: true, id });
    } else {
      res.status(404).json({ error: 'Template not found' });
    }
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// ============================================
// BUG DB ROUTES
// ============================================

// In server-4.ts — temporary debug route:
app.get('/api/bugdb-test', async (req, res) => {
    const { getAccessToken, getBug, isBugDBConfigured } = await import('./bugdb.js');

    if (!isBugDBConfigured()) {
        return res.json({ status: 'not_configured' });
    }

    const steps: any[] = [];

    // Step 1: Token
    try {
        const token = await getAccessToken();
        steps.push({ step: 'token', status: '✅', length: token.length });
    } catch (e: any) {
        steps.push({ step: 'token', status: '❌', error: e.message, code: e.code });
        return res.json({ steps });
    }

    // Step 2: Fetch a known bug
    try {
        const bug = await getBug(38856934);
        steps.push({ 
            step: 'getBug(38856934)', 
            status: bug ? '✅' : '⚠️ null returned',
            data: bug ? { subject: bug.subject, status: bug.status } : null
        });
    } catch (e: any) {
        steps.push({ step: 'getBug', status: '❌', error: e.message, code: e.code });
    }

    res.json({ steps });
});


// GET /api/bug/:bugId — fetch a single bug (with 30-min cache)
app.get('/api/bug/:bugId', async (req, res) => {
  const bugId = parseInt(req.params.bugId);
  if (isNaN(bugId)) return res.status(400).json({ error: 'Invalid bug ID' });

  try {
    const cached = getBugFromCache(bugId);
    if (cached) return res.json({ success: true, bug: cached, fromCache: true });

    const bug = await getBug(bugId);
    if (!bug) return res.status(404).json({ error: `Bug ${bugId} not found` });

    const enriched = {
      ...bug,
      status_name: bugStatusLabel(bug.status),
      severity_name: bugSeverityLabel(bug.severity),
    };
    cacheBug(bugId, enriched, req.query.srNumber as string | undefined);
    res.json({ success: true, bug: enriched, fromCache: false });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/sr/:srNumber/bugs — extract bug IDs from SR messages and fetch all
app.get('/api/sr/:srNumber/bugs', async (req, res) => {
  const { srNumber } = req.params;
  try {
    const sr = getSRByNumber(srNumber) as any;
    if (!sr) return res.status(404).json({ error: 'SR not found' });

    const messages = getSRMessages(sr.id) as any[];
    const allText = messages.map((m: any) => m.content_text || '').join(' ');
    // Also scan problem_description
    const fullText = `${sr.problem_description || ''} ${allText}`;
    const bugIds = extractBugIds(fullText);

    if (bugIds.length === 0) return res.json({ success: true, bugs: [] });

    const bugs = await Promise.all(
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
        cacheBug(id, enriched, srNumber);
        return enriched;
      })
    );

    res.json({ success: true, bugs: bugs.filter(Boolean) });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/sr/:srNumber/bug — create a new bug from SR context
app.post('/api/sr/:srNumber/bug', async (req, res) => {
  const { srNumber } = req.params;
  const { payload } = req.body;
  if (!payload) return res.status(400).json({ error: 'Missing payload' });

  try {
    const result = await createBug(payload);
    if (!result) return res.status(500).json({ error: 'Bug creation failed' });

    console.log(`[BugDB] Created Bug ${result.bug_id} for SR ${srNumber}`);
    res.json({ success: true, bugId: result.bug_id, ...result });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/capabilities — frontend polls to show VPN / model availability
app.get('/api/capabilities', (_req, res) => {
  res.json({
    groq: CAPS.groq,
    bugdb: CAPS.bugdb,
    ollama: CAPS.ollama,
    checkedAt: CAPS.checkedAt,
  });
});

// ============================================
// START SERVER (after capability detection)
// ============================================
detectCapabilities().then(() => {
  app.listen(PORT, () => {
    console.log(`\n🚀 Server running on http://localhost:${PORT}`);
    console.log(`📊 Stats: http://localhost:${PORT}/stats\n`);
  });
});
