// API client for SR Copilot backend
import { SRData, SRAnalysis, ChatMessage, KBLink } from '@/types/sr.types';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3000';

export type { SRData, SRAnalysis, ChatMessage, KBLink };

// Fetch cached SR data
export async function fetchSRData(srNumber: string): Promise<SRData> {
  const response = await fetch(`${API_BASE}/sr-data/${srNumber}`);
  if (!response.ok) {
    throw new Error(`Failed to fetch SR data: ${response.statusText}`);
  }
  return response.json();
}

// Submit SR data from extension
export async function submitSRData(data: SRData): Promise<{ success: boolean }> {
  const response = await fetch(`${API_BASE}/sr-data`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!response.ok) {
    throw new Error(`Failed to submit SR data: ${response.statusText}`);
  }
  return response.json();
}

// Analyze SR (summary + KB search)
export async function analyzeSR(srNumber: string): Promise<SRAnalysis> {
  const response = await fetch(`${API_BASE}/sr/${srNumber}/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`Failed to analyze SR: ${response.statusText}`);
  }
  return response.json();
}

// Chat with AI about SR
export async function chatWithSR(
  srNumber: string, 
  message: string, 
  history: ChatMessage[]
): Promise<{ response: string; messageId: string }> {
  const response = await fetch(`${API_BASE}/sr/${srNumber}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, history }),
  });
  if (!response.ok) {
    throw new Error(`Failed to chat: ${response.statusText}`);
  }
  return response.json();
}

// Search KB directly
export async function searchKB(query: string): Promise<{ jobId: string }> {
  const response = await fetch(`${API_BASE}/kb-search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  if (!response.ok) {
    throw new Error(`Failed to start KB search: ${response.statusText}`);
  }
  return response.json();
}

// Check KB search status
export async function checkKBSearchStatus(jobId: string): Promise<{
  status: 'pending' | 'completed' | 'failed';
  results?: KBLink[];
  error?: string;
}> {
  const response = await fetch(`${API_BASE}/kb-search/status/${jobId}`);
  if (!response.ok) {
    throw new Error(`Failed to check KB search status: ${response.statusText}`);
  }
  return response.json();
}

// Regenerate summary
export async function regenerateSummary(srNumber: string): Promise<{ summary: string }> {
  const response = await fetch(`${API_BASE}/sr/${srNumber}/regenerate-summary`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`Failed to regenerate summary: ${response.statusText}`);
  }
  return response.json();
}
