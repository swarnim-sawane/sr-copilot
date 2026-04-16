// src/api/api.ts

import type { SRData, ChatMessage, AgentPlan, AgentStepEvent, AgentFinding } from '@/types/sr.types';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3000';
console.log('[API] API_BASE:', API_BASE);
// ==================== Existing Core SR Functions ====================

export async function listSRs(): Promise<any[]> {
  const res = await fetch(`${API_BASE}/srs`);
  if (!res.ok) throw new Error(`Failed to list SRs: ${res.statusText}`);
  return res.json();
}

export async function fetchSRDetails(srNumber: string): Promise<{
  sr: SRData;
  analysis?: any;
  kbLinks?: any[];
}> {
  const res = await fetch(`${API_BASE}/srs/${encodeURIComponent(srNumber)}`);
  if (!res.ok) throw new Error(`Failed to fetch SR: ${res.statusText}`);
  return res.json();
}

export async function fetchSRChat(srNumber: string): Promise<ChatMessage[]> {
  const res = await fetch(`${API_BASE}/srs/${encodeURIComponent(srNumber)}/chats`);
  if (!res.ok) throw new Error(`Failed to fetch chats: ${res.statusText}`);
  return res.json();
}

export async function loadChatHistory(srNumber: string): Promise<ChatMessage[]> {
  try {
    const res = await fetch(`${API_BASE}/srs/${encodeURIComponent(srNumber)}/chats`);
    if (!res.ok) return [];
    const rows = await res.json() as Array<{
      id?: number;
      role: string;
      content: string;
      created_at?: string;
    }>;
    return rows.map((r, i) => ({
      id: `db-${r.id ?? i}-${srNumber}`,
      role: r.role as 'user' | 'assistant',
      content: r.content,
      timestamp: r.created_at ?? new Date().toISOString(),
    }));
  } catch {
    return [];
  }
}

export async function clearChatHistory(srNumber: string): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE}/srs/${encodeURIComponent(srNumber)}/chats`, {
      method: 'DELETE',
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function sendSRChat(
  srNumber: string,
  question: string,
  history: ChatMessage[],
): Promise<{ answer: string }> {
  const res = await fetch(`${API_BASE}/sr/${encodeURIComponent(srNumber)}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question, history }),
  });
  if (!res.ok) throw new Error(`Chat failed: ${res.statusText}`);
  return res.json();
}

// 🔥 NEW: Streaming chat function
// In frontend/src/api/api.ts

// frontend/src/api/api.ts

export async function sendSRChatStreaming(
  srNumber: string,
  question: string,
  history: ChatMessage[],
  mode: 'quick' | 'deep',
  selectedProduct: string,
  useGroq: boolean,
  onChunk: (chunk: string) => void,
  onThought: (thought: string) => void,
  onComponent: (component: any) => void,
  onComplete: () => void,
  onError: (error: string) => void,
  onSources?: (sources: any[]) => void,
  onFollowUps?: (followUps: string[]) => void,
  onToolCount?: (count: number, sourceCount: number, confidence?: number) => void,
  signal?: AbortSignal,
  // New agentic SSE callbacks
  onAgentPlan?: (plan: AgentPlan) => void,
  onStepUpdate?: (step: AgentStepEvent) => void,
  onFinding?: (finding: AgentFinding) => void,
  onConfidence?: (score: number) => void,
): Promise<void> {
  console.log('[API] Sending chat with mode:', mode, 'product:', selectedProduct, 'useGroq:', useGroq);

  try {
    const response = await fetch(`${API_BASE}/sr/${srNumber}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question,
        history: history.slice(-10).map(m => ({ role: m.role, content: m.content })),
        mode,
        product: selectedProduct,
        useGroq
      }),
      signal,
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }

    const reader = response.body?.getReader();
    if (!reader) throw new Error('No response body');

    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;

        try {
          const jsonStr = line.replace('data: ', '').trim();
          if (!jsonStr) continue;

          const data = JSON.parse(jsonStr);

          // ✅ HANDLE ALL EVENT TYPES
          if (data.type === 'thought') {
            onThought(data.content);
          } else if (data.type === 'chunk') {
            onChunk(data.content);
          } else if (data.type === 'clear-thoughts') {
            console.log('[API] Clearing thoughts');
            onThought('');
          } else if (data.type === 'tool_use') {
            // Log tool usage (optional - could display in UI)
            console.log('[API] Tool used:', data.tool, data.input);
          } else if (data.type === 'component') {
            // Handle UI components
            console.log('[API] Component received:', data.data);
            onComponent(data.data);
          } else if (data.type === 'sources') {
            console.log('[API] Sources received:', data.sources?.length);
            onSources?.(data.sources ?? []);
          } else if (data.type === 'followups') {
            console.log('[API] Follow-ups received:', data.followUps?.length);
            onFollowUps?.(data.followUps ?? []);
          } else if (data.type === 'toolcount') {
            console.log('[API] Tool count:', data.count, 'sources:', data.sourceCount, 'confidence:', data.confidence);
            onToolCount?.(data.count, data.sourceCount, data.confidence);
          } else if (data.type === 'agent_plan') {
            console.log('[API] Agent plan:', data.steps?.length, 'steps');
            onAgentPlan?.({ steps: data.steps, totalSteps: data.totalSteps });
          } else if (data.type === 'step_start' || data.type === 'step_complete') {
            console.log(`[API] Step ${data.type}:`, data.name);
            onStepUpdate?.(data as AgentStepEvent);
          } else if (data.type === 'finding') {
            console.log('[API] Finding:', data.fact);
            onFinding?.({ fact: data.fact, confidence: data.confidence, sourceIndex: data.sourceIndex });
          } else if (data.type === 'confidence_update') {
            console.log('[API] Confidence:', data.score);
            onConfidence?.(data.score);
          } else if (data.type === 'done') {
            console.log('[API] Stream completed');
            onComplete();
            return;
          } else if (data.type === 'error') {
            console.error('[API] Server error:', data.content);
            onError(data.content || 'Unknown error');
            return;
          }

        } catch (parseError) {
          console.warn('[API] Failed to parse SSE line:', line, parseError);
        }
      }
    }

    console.log('[API] Stream ended naturally');
    onComplete();
  } catch (error: any) {
    if (error.name === 'AbortError') {
      console.log('[API] Chat stream aborted by user');
      onComplete();
      return;
    }
    console.error('[API] Chat streaming error:', error);
    onError(error.message || 'Connection failed');
  }
}






export async function analyzeSR(srNumber: string): Promise<any> {
  const res = await fetch(`${API_BASE}/sr/${encodeURIComponent(srNumber)}/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  if (!res.ok) throw new Error(`Analyze failed: ${res.statusText}`);
  return res.json();
}

export async function fetchSRData(srNumber: string): Promise<SRData> {
  const { sr } = await fetchSRDetails(srNumber);
  return sr;
}

export async function chatWithSR(
  srNumber: string,
  content: string,
  history: ChatMessage[]
): Promise<{ response: string; messageId: string }> {
  const { answer } = await sendSRChat(srNumber, content, history);
  return { response: answer, messageId: `msg-${Date.now()}` };
}

export async function regenerateSummary(srNumber: string): Promise<{ summary: string }> {
  const analysis = await analyzeSR(srNumber);
  return { summary: analysis.summary };
}

// src/api/api.ts

// Lightweight KB query generation (no summary)
export async function generateKBQuery(srNumber: string): Promise<{
  query: string;
  cached: boolean
}> {
  const res = await fetch(`${API_BASE}/sr/${encodeURIComponent(srNumber)}/kb-query`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });

  if (!res.ok) throw new Error(`KB query generation failed: ${res.statusText}`);
  return res.json();
}



// CORRECT: kb-search waits and returns results directly
export async function searchKB(query: string): Promise<{
  query: string;
  links: any[];
  jobId: string
}> {
  const res = await fetch(`${API_BASE}/kb-search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });

  if (!res.ok) {
    const error = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(error.error || 'KB search failed');
  }

  return res.json();
}

// REMOVE THIS - endpoint doesn't exist on server
// export async function checkKBSearchStatus(jobId: string) { ... }


export async function checkKBSearchStatus(jobId: string): Promise<{
  status: 'pending' | 'completed' | 'failed';
  results?: any[];
  error?: string;
}> {
  const res = await fetch(`${API_BASE}/kb-search/${jobId}/status`);
  if (!res.ok) {
    return { status: 'failed', error: 'Failed to check status' };
  }
  return res.json();
}

// ==================== New Export Functions ====================

export async function exportSRs(
  format: 'json' | 'csv' | 'pdf',
  srNumbers?: string[]
): Promise<Blob> {
  try {
    const params = new URLSearchParams({ format });
    if (srNumbers && srNumbers.length > 0) {
      params.append('srs', srNumbers.join(','));
    }
    const response = await fetch(`${API_BASE}/export?${params}`);
    if (!response.ok) {
      throw new Error(`Failed to export SRs: ${response.statusText}`);
    }
    return await response.blob();
  } catch (error) {
    console.error('Error exporting SRs:', error);
    throw error;
  }
}

// Client-side export helpers (fallback if server doesn't support)
export function exportToJSON(srs: any[]): string {
  return JSON.stringify(srs, null, 2);
}

export function exportToCSV(srs: any[]): string {
  if (srs.length === 0) return '';

  const headers = ['SR Number', 'Title', 'Severity', 'Status', 'Product', 'Engineer', 'Created At'];
  const rows = srs.map(sr => [
    sr.srNumber || sr.number,
    sr.title || sr.summary || '',
    sr.severity || '',
    sr.status || '',
    sr.product || '',
    sr.engineer || sr.assignee || '',
    sr.createdAt || sr.created || '',
  ]);

  const csvContent = [
    headers.join(','),
    ...rows.map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(',')),
  ].join('\n');

  return csvContent;
}

// Download helpers
export function downloadFile(blob: Blob, filename: string) {
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.URL.revokeObjectURL(url);
}

export function downloadJSON(srs: any[], filename = 'service-requests.json') {
  const json = exportToJSON(srs);
  const blob = new Blob([json], { type: 'application/json' });
  downloadFile(blob, filename);
}

export function downloadCSV(srs: any[], filename = 'service-requests.csv') {
  const csv = exportToCSV(srs);
  const blob = new Blob([csv], { type: 'text/csv' });
  downloadFile(blob, filename);
}

// ==================== Analytics & Stats Functions ====================

export async function getSRStats(): Promise<{
  total: number;
  bySeverity: Record<string, number>;
  byStatus: Record<string, number>;
  byProduct: Record<string, number>;
  recentActivity: Array<{ date: string; count: number }>;
}> {
  try {
    const res = await fetch(`${API_BASE}/stats`);
    if (!res.ok) {
      throw new Error(`Failed to fetch stats: ${res.statusText}`);
    }
    return await res.json();
  } catch (error) {
    console.error('Error fetching stats:', error);
    // Return fallback stats computed from SR list
    const srs = await listSRs();
    return computeStatsFromSRs(srs);
  }
}

// Compute stats client-side as fallback
function computeStatsFromSRs(srs: any[]): {
  total: number;
  bySeverity: Record<string, number>;
  byStatus: Record<string, number>;
  byProduct: Record<string, number>;
  recentActivity: Array<{ date: string; count: number }>;
} {
  const stats = {
    total: srs.length,
    bySeverity: {} as Record<string, number>,
    byStatus: {} as Record<string, number>,
    byProduct: {} as Record<string, number>,
    recentActivity: [] as Array<{ date: string; count: number }>,
  };

  srs.forEach(sr => {
    // Count by severity
    const severity = sr.severity || 'Unknown';
    stats.bySeverity[severity] = (stats.bySeverity[severity] || 0) + 1;

    // Count by status
    const status = sr.status || 'Unknown';
    stats.byStatus[status] = (stats.byStatus[status] || 0) + 1;

    // Count by product
    const product = sr.product || 'Unknown';
    stats.byProduct[product] = (stats.byProduct[product] || 0) + 1;
  });

  return stats;
}

// ==================== Real-time Updates (WebSocket) ====================

let websocket: WebSocket | null = null;
let reconnectTimer: NodeJS.Timeout | null = null;

export function connectWebSocket(onMessage: (data: any) => void): WebSocket | null {
  // Don't create multiple connections
  if (websocket && websocket.readyState === WebSocket.OPEN) {
    return websocket;
  }

  try {
    const wsUrl = API_BASE.replace('http', 'ws');
    websocket = new WebSocket(wsUrl);

    websocket.onopen = () => {
      console.log('WebSocket connected');
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    websocket.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        onMessage(data);
      } catch (error) {
        console.error('Error parsing WebSocket message:', error);
      }
    };

    websocket.onerror = (error) => {
      console.error('WebSocket error:', error);
    };

    websocket.onclose = () => {
      console.log('WebSocket connection closed');
      websocket = null;
      // Attempt to reconnect after 5 seconds
      if (!reconnectTimer) {
        reconnectTimer = setTimeout(() => {
          console.log('Attempting to reconnect WebSocket...');
          connectWebSocket(onMessage);
        }, 5000);
      }
    };

    return websocket;
  } catch (error) {
    console.error('Failed to create WebSocket connection:', error);
    return null;
  }
}

export function disconnectWebSocket() {
  if (websocket) {
    websocket.close();
    websocket = null;
  }
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

// ==================== Additional SR Operations ====================

export async function updateSRStatus(
  srNumber: string,
  status: string
): Promise<SRData> {
  const res = await fetch(`${API_BASE}/srs/${encodeURIComponent(srNumber)}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  });
  if (!res.ok) throw new Error(`Failed to update SR status: ${res.statusText}`);
  return res.json();
}

export async function addSRNote(
  srNumber: string,
  note: string
): Promise<SRData> {
  const res = await fetch(`${API_BASE}/srs/${encodeURIComponent(srNumber)}/notes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ note }),
  });
  if (!res.ok) throw new Error(`Failed to add note: ${res.statusText}`);
  return res.json();
}

export async function deleteSR(srNumber: string): Promise<boolean> {
  const res = await fetch(`${API_BASE}/srs/${encodeURIComponent(srNumber)}`, {
    method: 'DELETE',
  });
  return res.ok;
}




// ==================== Extension Integration ====================

export async function triggerExtraction(srNumber: string): Promise<any> {
  const res = await fetch(`${API_BASE}/extract`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ srNumber }),
  });
  if (!res.ok) throw new Error(`Failed to trigger extraction: ${res.statusText}`);
  return res.json();
}

// ==================== Type Exports for backwards compatibility ====================

export type ServiceRequest = SRData;
export type { ChatMessage };


// ==================== File Upload Functions ====================

export interface SRFile {
  id: number;
  sr_number: string;
  filename: string;
  file_type: 'har' | 'screenshot' | 'log' | 'other';
  file_size: number;
  uploaded_at: string;
  analyzed: boolean;
  analysis_result?: string;
}

// Upload file in chat
export async function uploadChatFile(
  srNumber: string,
  file: File
): Promise<{
  success: boolean;
  file: { filename: string; type: string; size: number; path: string };
  analysis: any;
}> {
  const formData = new FormData();
  formData.append('file', file);

  const response = await fetch(`${API_BASE}/sr/${srNumber}/upload-chat-file`, {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    throw new Error(`Upload failed: ${response.statusText}`);
  }

  return response.json();
}


export async function uploadSRFile(
  srNumber: string,
  file: File
): Promise<{
  success: boolean;
  fileId: number;
  filename: string;
  fileType: string;
  message: string;
}> {
  console.log('[API] uploadSRFile called', { srNumber, filename: file.name, API_BASE }); // ✅ ADD THIS

  const formData = new FormData();
  formData.append('file', file);

  console.log('[API] Sending POST to:', `${API_BASE}/srs/${encodeURIComponent(srNumber)}/files`); // ✅ ADD THIS

  const res = await fetch(`${API_BASE}/srs/${encodeURIComponent(srNumber)}/files`, {
    method: 'POST',
    body: formData,
  });

  console.log('[API] Response status:', res.status, res.statusText); // ✅ ADD THIS

  if (!res.ok) {
    const error = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(error.error || 'File upload failed');
  }

  return res.json();
}


export const getSRFiles = async (srNumber: string): Promise<SRFile[]> => {
  const response = await fetch(`${API_BASE}/srs/${srNumber}/files`);
  if (!response.ok) {
    throw new Error('Failed to fetch files');
  }
  return response.json();
};


export const deleteSRFile = async (fileId: number): Promise<boolean> => {
  try {
    const response = await fetch(`${API_BASE}/files/${fileId}`, {
      method: 'DELETE',
    });

    if (!response.ok) {
      throw new Error('Failed to delete file');
    }

    const data = await response.json();
    return data.success;
  } catch (error) {
    console.error('Delete file error:', error);
    throw error;
  }
};


// ==================== Action Panel Functions ====================

export interface SuggestedAction {
  id: string;
  type: string;
  priority: 'high' | 'medium' | 'low';
  title: string;
  description: string;
  reason: string;
  automatable: boolean;
  estimatedImpact: string;
}

export async function getSRActions(srNumber: string): Promise<{
  sr_number: string;
  actions: SuggestedAction[];
  analyzedAt: string;
}> {
  const res = await fetch(`${API_BASE}/srs/${encodeURIComponent(srNumber)}/actions`);
  if (!res.ok) throw new Error(`Failed to get actions: ${res.statusText}`);
  return res.json();
}

export async function executeSRAction(srNumber: string, actionId: string): Promise<{
  success: boolean;
  action: string;
  result: any;
}> {
  const res = await fetch(
    `${API_BASE}/srs/${encodeURIComponent(srNumber)}/actions/${actionId}/execute`,
    { method: 'POST' }
  );
  if (!res.ok) throw new Error(`Failed to execute action: ${res.statusText}`);
  return res.json();
}

// ==================== Template Functions ====================

export async function getTemplates(product?: string): Promise<{
  success: boolean;
  templates: any[];
  grouped: Record<string, any[]>;
}> {
  const url = product
    ? `${API_BASE}/api/templates?product=${encodeURIComponent(product)}`
    : `${API_BASE}/api/templates`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch templates: ${res.statusText}`);
  return res.json();
}

export async function fillTemplateAPI(
  srNumber: string,
  templateId: string,
  options?: {
    triggeredBy?: string;
    fileContext?: { name: string; type?: string };
    additionalContext?: string;
    useGroq?: boolean;
  }
): Promise<any> {
  const res = await fetch(`${API_BASE}/api/sr/${encodeURIComponent(srNumber)}/template`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ templateId, ...options }),
  });
  if (!res.ok) throw new Error(`Failed to fill template: ${res.statusText}`);
  return res.json();
}

export async function getGeneratedTemplates(srNumber: string): Promise<{
  success: boolean;
  templates: any[];
}> {
  const res = await fetch(`${API_BASE}/api/sr/${encodeURIComponent(srNumber)}/generated-templates`);
  if (!res.ok) throw new Error(`Failed to fetch generated templates: ${res.statusText}`);
  return res.json();
}

export async function deleteGeneratedTemplate(srNumber: string, id: string): Promise<boolean> {
  const res = await fetch(
    `${API_BASE}/api/sr/${encodeURIComponent(srNumber)}/generated-templates/${id}`,
    { method: 'DELETE' }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error ?? 'Delete failed');
  }
  const data = await res.json();
  return data.success as boolean;
}

export async function updateGeneratedTemplate(
  srNumber: string,
  id: string,
  content: string
): Promise<boolean> {
  const res = await fetch(
    `${API_BASE}/api/sr/${encodeURIComponent(srNumber)}/generated-templates/${id}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content }),
    }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error ?? 'Update failed');
  }
  const data = await res.json();
  return data.success as boolean;
}

export async function getSRBugs(srNumber: string): Promise<{ success: boolean; bugs: any[] }> {
  const res = await fetch(`${API_BASE}/api/sr/${encodeURIComponent(srNumber)}/bugs`);
  if (!res.ok) throw new Error(`Failed to fetch SR bugs: ${res.statusText}`);
  return res.json();
}

export async function getCapabilities(): Promise<{
  groq: boolean;
  bugdb: boolean;
  ollama: boolean;
  checkedAt: string | null;
}> {
  const res = await fetch(`${API_BASE}/api/capabilities`);
  if (!res.ok) throw new Error(`Failed to fetch capabilities: ${res.statusText}`);
  return res.json();
}

export async function reviseDraft(
  srNumber: string,
  currentDraft: string,
  instruction: string,
  useGroq: boolean
): Promise<string> {
  const res = await fetch(`${API_BASE}/srs/${srNumber}/draft/revise`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ currentDraft, instruction, useGroq }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error ?? 'Revision failed');
  }
  const data = await res.json();
  return data.draft as string;
}



