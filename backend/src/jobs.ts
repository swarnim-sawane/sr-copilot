import { randomUUID } from 'crypto';

// Enhanced job queue with SR extraction, summarization and an SR data cache

export type JobStatus = "pending" | "in_progress" | "done" | "error";

// ============================================
// KB SEARCH TYPES (EXISTING)
// ============================================
export interface KBLink {
  title: string;
  url: string;
  type?: string;
  status?: string;
  description?: string;
  modifiedDate?: string;
  createdDate?: string;
}

export interface Job {
  error: string;
  id: string;
  query: string;
  status: JobStatus;
  result: KBLink[] | { error: string } | null;
  createdAt: Date;
}

// ============================================
// ARTICLE EXTRACTION TYPES (EXISTING)
// ============================================
export interface ArticleContent {
  url: string;
  title: string | null;
  type: string | null;
  problem: string | null;
  solution: string | null;
  cause: string | null;
  steps: string[];
  codeBlocks: string[];
  references: string[];
  lastModified: string | null;
  rawContent: string | null;
}

export interface ExtractionJob {
  id: string;
  url: string;
  status: JobStatus;
  result: ArticleContent | { error: string } | null;
  createdAt: Date;
}

// ============================================
// SR EXTRACTION TYPES (NEW)
// ============================================
export interface SRMessage {
  thread_subject: string;
  content_html: string;
  content_text: string;
  timestamp: string | null;
  author: string;
  message_type: string;
}

export interface SRAttachment {
  file_name: string;
  file_url: string | null;
  file_type?: string;
}

export interface SRData {
  // Core Identifiers
  sr_number: string;
  title: string;
  url: string;
  extracted_at: string;

  // Classification
  product: string | null;
  category: string | null;
  sub_category?: string | null;
  severity: string | null;
  status: string | null;
  substatus: string | null;

  // Parties
  owner: string | null;
  contact: string | null;
  account: string | null;
  account_classification?: string | null;

  // Dates
  created_date: string | null;
  updated_date: string | null;
  due_date?: string | null;

  // Problem Details
  problem_description: string | null;
  resolution_plan: string | null;
  resolution?: string | null;

  // Activities/Messages
  messages: SRMessage[];

  // Additional
  knowledge_articles: Array<{ title: string; url: string }>;
  attachments: SRAttachment[];

  // Metadata
  attention_score?: number | null;
  escalation_status?: string | null;
}

export interface SRExtractionJob {
  id: string;
  sr_url: string;
  sr_number: string;
  status: JobStatus;
  result: SRData | { error: string } | null;
  createdAt: Date;
}

// ============================================
// SR SUMMARIZATION TYPES (NEW)
// ============================================
export type SRSummaryFormat = "markdown" | "json" | "plain";

export interface SRSummary {
  sr_number: string;
  summary: string;
  format: SRSummaryFormat;
  generated_at: string;
  model_used?: string;
}

export interface SRSummarizationJob {
  id: string;
  sr_number: string;
  status: JobStatus;
  result: SRSummary | { error: string } | null;
  createdAt: Date;
}

// ============================================
// NEW: Stored SR Data with timestamp
// ============================================
export interface StoredSRData {
  sr_number: string;
  data: SRData;
  stored_at: Date;
}

// ============================================
// IN-MEMORY STORAGE
// ============================================
const jobs = new Map<string, Job>();
const extractionJobs = new Map<string, ExtractionJob>();
const srExtractionJobs = new Map<string, SRExtractionJob>();
const srSummarizationJobs = new Map<string, SRSummarizationJob>();

// CHANGED: In-memory SR data cache (with 1 hour expiry)
const srDataCache: Map<string, { data: SRData; stored_at: Date }> = new Map();

// ============================================
// KB SEARCH JOB FUNCTIONS (EXISTING)
// ============================================
export function createJob(query: string): Job {
  const id = randomUUID();
  const job: Job = {
    id,
    query,
    status: "pending",
    result: null,
    createdAt: new Date(),
    error: ''
  };
  jobs.set(id, job);
  return job;
}

export function getJob(id: string): Job | undefined {
  return jobs.get(id);
}

export function takeNextPendingJob(): Job | null {
  for (const job of jobs.values()) {
    if (job.status === "pending") {
      return job;
    }
  }
  return null;
}

export function completeJob(id: string, links: KBLink[]): boolean {
  const job = jobs.get(id);
  if (!job) return false;
  job.status = "done";
  job.result = links;
  return true;
}

export function failJob(id: string, error: string): boolean {
  const job = jobs.get(id);
  if (!job) return false;
  job.status = "error";
  job.result = { error };
  return true;
}

// ============================================
// ARTICLE EXTRACTION JOB FUNCTIONS (EXISTING)
// ============================================
export function createExtractionJob(url: string): ExtractionJob {
  const id = randomUUID();
  const job: ExtractionJob = {
    id,
    url,
    status: "pending",
    result: null,
    createdAt: new Date()
  };
  extractionJobs.set(id, job);
  console.log(`[Jobs] Created extraction job ${id} for ${url}`);
  return job;
}

export function getExtractionJob(id: string): ExtractionJob | undefined {
  return extractionJobs.get(id);
}

export function takeNextPendingExtractionJob(): ExtractionJob | null {
  for (const job of extractionJobs.values()) {
    if (job.status === "pending") {
      return job;
    }
  }
  return null;
}

export function completeExtractionJob(id: string, content: ArticleContent): boolean {
  const job = extractionJobs.get(id);
  if (!job) return false;
  job.status = "done";
  job.result = content;
  console.log(`[Jobs] Extraction job ${id} completed`);
  return true;
}

export function failExtractionJob(id: string, error: string): boolean {
  const job = extractionJobs.get(id);
  if (!job) return false;
  job.status = "error";
  job.result = { error };
  console.log(`[Jobs] Extraction job ${id} failed: ${error}`);
  return true;
}

// ============================================
// SR EXTRACTION JOB FUNCTIONS (NEW)
// ============================================
export function createSRExtractionJob(sr_url: string, sr_number?: string): SRExtractionJob {
  const id = randomUUID();
  const job: SRExtractionJob = {
    id,
    sr_url,
    sr_number: sr_number || '',
    status: "pending",
    result: null,
    createdAt: new Date()
  };
  srExtractionJobs.set(id, job);
  console.log(`[Jobs] Created SR extraction job ${id} for ${sr_url}`);
  return job;
}

export function getSRExtractionJob(id: string): SRExtractionJob | undefined {
  return srExtractionJobs.get(id);
}

export function takeNextPendingSRExtractionJob(): SRExtractionJob | null {
  for (const job of srExtractionJobs.values()) {
    if (job.status === "pending") {
      return job;
    }
  }
  return null;
}

export function completeSRExtractionJob(id: string, srData: SRData): boolean {
  const job = srExtractionJobs.get(id);
  if (!job) return false;
  job.status = "done";
  job.result = srData;
  job.sr_number = srData.sr_number;
  console.log(`[Jobs] SR extraction job ${id} completed for SR ${srData.sr_number}`);
  return true;
}

export function failSRExtractionJob(id: string, error: string): boolean {
  const job = srExtractionJobs.get(id);
  if (!job) return false;
  job.status = "error";
  job.result = { error };
  console.log(`[Jobs] SR extraction job ${id} failed: ${error}`);
  return true;
}

// ============================================
// SR SUMMARIZATION JOB FUNCTIONS (NEW)
// ============================================
export function createSRSummarizationJob(
  sr_data: SRData,
  format: SRSummaryFormat = "markdown"
): SRSummarizationJob {
  const id = randomUUID();
  const job: SRSummarizationJob = {
    id,
    sr_number: sr_data.sr_number,
    status: "pending",
    result: null,
    createdAt: new Date()
  };
  // Cache SR data so worker can retrieve it by SR number
  cacheSRData(sr_data.sr_number, sr_data);

  srSummarizationJobs.set(id, job);
  console.log(`[Jobs] Created SR summarization job ${id} for SR ${sr_data.sr_number}`);
  return job;
}

export function getSRSummarizationJob(id: string): SRSummarizationJob | undefined {
  return srSummarizationJobs.get(id);
}

export function takeNextPendingSRSummarizationJob(): SRSummarizationJob | null {
  for (const job of srSummarizationJobs.values()) {
    if (job.status === "pending") {
      return job;
    }
  }
  return null;
}

export function completeSRSummarizationJob(id: string, summary: SRSummary): boolean {
  const job = srSummarizationJobs.get(id);
  if (!job) return false;
  job.status = "done";
  job.result = summary;
  console.log(`[Jobs] SR summarization job ${id} completed for SR ${summary.sr_number}`);
  return true;
}

export function failSRSummarizationJob(id: string, error: string): boolean {
  const job = srSummarizationJobs.get(id);
  if (!job) return false;
  job.status = "error";
  job.result = { error };
  console.log(`[Jobs] SR summarization job ${id} failed: ${error}`);
  return true;
}

// ============================================
// SR DATA CACHE FUNCTIONS (NEW)
// ============================================
export function cacheSRData(srNumber: string, data: SRData): void {
  srDataCache.set(srNumber, {
    data,
    stored_at: new Date()
  });

  // Auto-cleanup old entries (older than 1 hour)
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
  for (const [key, value] of srDataCache.entries()) {
    if (value.stored_at < oneHourAgo) {
      srDataCache.delete(key);
    }
  }

  console.log(`[Jobs] Cached SR data for ${srNumber}`);
}

export function getCachedSRData(srNumber: string): SRData | null {
  const cached = srDataCache.get(srNumber);
  if (!cached) {
    console.log(`[Jobs] No cached data for ${srNumber}`);
    return null;
  }

  // Check if expired (1 hour)
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
  if (cached.stored_at < oneHourAgo) {
    srDataCache.delete(srNumber);
    console.log(`[Jobs] Cached data for ${srNumber} expired`);
    return null;
  }

  console.log(`[Jobs] Retrieved cached data for ${srNumber}`);
  return cached.data;
}

// ============================================
// CONVENIENCE FUNCTIONS (NEW)
// ============================================

// Store SR data directly (when extension sends extracted data)
export function storeSRData(srData: SRData): string {
  const job = createSRExtractionJob(srData.url, srData.sr_number);
  completeSRExtractionJob(job.id, srData);
  // cache it for summarization/workers
  cacheSRData(srData.sr_number, srData);
  return job.id;
}

// Get latest SR extraction job by SR number
export function getLatestSRBySRNumber(sr_number: string): SRExtractionJob | null {
  const matchingJobs = Array.from(srExtractionJobs.values())
    .filter(job =>
      job.status === "done" &&
        job.result &&
        typeof job.result !== 'object' ? false :
        ('sr_number' in (job.result as SRData) ? (job.result as SRData).sr_number === sr_number : job.sr_number === sr_number)
    )
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

  return matchingJobs[0] || null;
}

// ============================================
// CLEANUP & UTILITIES
// ============================================

// Cleanup old jobs periodically
setInterval(() => {
  const now = Date.now();
  const TTL = 5 * 60 * 1000; // 5 minutes

  // Clean KB search jobs
  for (const [id, job] of jobs.entries()) {
    if (now - job.createdAt.getTime() > TTL) {
      jobs.delete(id);
      console.log(`[Jobs] Cleaned up old search job: ${id}`);
    }
  }

  // Clean article extraction jobs
  for (const [id, job] of extractionJobs.entries()) {
    if (now - job.createdAt.getTime() > TTL) {
      extractionJobs.delete(id);
      console.log(`[Jobs] Cleaned up old extraction job: ${id}`);
    }
  }

  // Clean SR extraction jobs (keep longer - 30 minutes)
  const SR_TTL = 30 * 60 * 1000;
  for (const [id, job] of srExtractionJobs.entries()) {
    if (now - job.createdAt.getTime() > SR_TTL) {
      srExtractionJobs.delete(id);
      console.log(`[Jobs] Cleaned up old SR extraction job: ${id}`);
    }
  }

  // Clean SR summarization jobs
  for (const [id, job] of srSummarizationJobs.entries()) {
    if (now - job.createdAt.getTime() > TTL) {
      srSummarizationJobs.delete(id);
      console.log(`[Jobs] Cleaned up old SR summarization job: ${id}`);
    }
  }

  // Clean SR data cache entries older than 1 hour
  const cacheCutoff = Date.now() - 60 * 60 * 1000;
  for (const [key, value] of srDataCache.entries()) {
    if (value.stored_at.getTime() < cacheCutoff) {
      srDataCache.delete(key);
      console.log(`[Jobs] Cleaned up cached SR data: ${key}`);
    }
  }
}, 60_000);

// Export for testing/debugging
export function getAllJobs(): Job[] {
  return Array.from(jobs.values());
}

export function getAllExtractionJobs(): ExtractionJob[] {
  return Array.from(extractionJobs.values());
}

export function getAllSRExtractionJobs(): SRExtractionJob[] {
  return Array.from(srExtractionJobs.values());
}

export function getAllSRSummarizationJobs(): SRSummarizationJob[] {
  return Array.from(srSummarizationJobs.values());
}

export function clearAllJobs(): void {
  jobs.clear();
  extractionJobs.clear();
  srExtractionJobs.clear();
  srSummarizationJobs.clear();
  srDataCache.clear();
  console.log("[Jobs] Cleared all jobs and cached SR data");
}

// Get job statistics
export interface JobStats {
  kb_search: { pending: number; done: number; error: number; in_progress: number };
  article_extraction: { pending: number; done: number; error: number; in_progress: number };
  sr_extraction: { pending: number; done: number; error: number; in_progress: number };
  sr_summarization: { pending: number; done: number; error: number; in_progress: number };
}

export function getJobStats(): JobStats {
  const countByStatus = (map: Map<string, any>) => {
    let pending = 0, done = 0, error = 0, in_progress = 0;
    for (const job of map.values()) {
      if (job.status === "pending") pending++;
      else if (job.status === "done") done++;
      else if (job.status === "error") error++;
      else if (job.status === "in_progress") in_progress++;
    }
    return { pending, done, error, in_progress };
  };

  return {
    kb_search: countByStatus(jobs),
    article_extraction: countByStatus(extractionJobs),
    sr_extraction: countByStatus(srExtractionJobs),
    sr_summarization: countByStatus(srSummarizationJobs)
  };
}
