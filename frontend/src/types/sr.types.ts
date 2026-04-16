export interface SRMessage {
  thread_subject?: string;
  content_html?: string;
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

export interface KBLink {
  title: string;
  url: string;
  type?: string;
  status?: string;
  description?: string;
  modifiedDate?: string;
}

export interface SRData {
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
  assigned_to?: string | null;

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

  // Attachments
  attachments?: SRAttachment[];

  // Additional sections (tables, etc.)
  additional_sections?: Record<string, {
    title: string;
    headers: string[];
    rows: Array<Record<string, any>>;
  }>;
}

export interface SRAnalysis {
  sr_number: string;
  summary: string;
  summaryJson?: any;
  kbQuery: string;
  kbLinks: KBLink[];
  errorCode?: string;
  component?: string;
  severity?: string;
  analyzedAt: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: string;

  type?: 'text' | 'component'; // ✅ NEW
  componentType?: 'chart' | 'table' | 'card' | 'timeline' | 'comparison'; // ✅ NEW
  componentData?: any; // ✅ NEW
  componentTitle?: string; // ✅ NEW
}

export type SRStatus = 'pending' | 'in_progress' | 'resolved' | 'closed';
export type SeverityLevel = '1' | '2' | '3' | '4';

export interface GeneratedTemplate {
  id: string;
  templateId: string;
  templateName: string;
  category: string;
  content: string;
  triggeredBy: 'file-upload' | 'chat' | 'manual' | 'auto';
  fileContext?: { name: string; type?: string };
  generatedAt: string;
  srNumber: string;
}

export interface BugSummary {
  bug_id: number;
  subject: string;
  status: number;
  status_name: string;
  severity: number;
  severity_name: string;
  assignee: string;
  component: string;
  release: string;
  bug_type: string;
  fix_release?: string;
}

export interface SystemEventMessage {
  id: string;
  role: 'system-event';
  timestamp: string;
  type: 'sr-loaded' | 'file-uploaded' | 'template-generated' | 'bug-found';
  metadata: any;
}

// ── Agentic UI Types ──────────────────────────────────────────────────────

export interface AgentStepEvent {
  type: 'step_start' | 'step_complete';
  stepIndex: number;
  name: string;
  tool?: string;
  duration?: number;
  resultSummary?: string;
}

export interface AgentFinding {
  fact: string;
  confidence: number;
  sourceIndex?: number;
}

export interface AgentPlan {
  steps: string[];
  totalSteps: number;
}

export interface AgentExecutionState {
  plan: AgentPlan | null;
  steps: AgentStepEvent[];
  findings: AgentFinding[];
  confidence: number;
  isRunning: boolean;
}
