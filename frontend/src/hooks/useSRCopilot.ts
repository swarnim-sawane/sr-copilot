import { useState, useCallback, useEffect } from 'react';
import { SRData, SRAnalysis, ChatMessage, KBLink } from '@/types/sr.types';
import { 
  fetchSRData, 
  analyzeSR, 
  chatWithSR,
  regenerateSummary as apiRegenerateSummary,
  searchKB,
  checkKBSearchStatus
} from '@/api/api';

export interface UseSRCopilotOptions {
  autoAnalyze?: boolean;
  pollInterval?: number;
}

export interface UseSRCopilotReturn {
  // SR Data
  srData: SRData | null;
  srNumber: string | null;
  isLoadingSR: boolean;
  srError: string | null;
  
  // Analysis
  analysis: SRAnalysis | null;
  isAnalyzing: boolean;
  analysisError: string | null;
  
  // Chat
  messages: ChatMessage[];
  isTyping: boolean;
  chatError: string | null;
  
  // KB
  kbArticles: KBLink[];
  isSearchingKB: boolean;
  
  // Actions
  loadSR: (srNumber: string) => Promise<void>;
  setSRData: (data: SRData) => void;
  analyze: () => Promise<void>;
  sendMessage: (content: string) => Promise<void>;
  regenerateSummary: () => Promise<void>;
  searchKnowledgeBase: (query: string) => Promise<void>;
  clearChat: () => void;
  reset: () => void;
}

export function useSRCopilot(options: UseSRCopilotOptions = {}): UseSRCopilotReturn {
  const { autoAnalyze = false, pollInterval = 2000 } = options;

  // SR State
  const [srData, setSRDataState] = useState<SRData | null>(null);
  const [srNumber, setSRNumber] = useState<string | null>(null);
  const [isLoadingSR, setIsLoadingSR] = useState(false);
  const [srError, setSRError] = useState<string | null>(null);

  // Analysis State
  const [analysis, setAnalysis] = useState<SRAnalysis | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);

  // Chat State
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isTyping, setIsTyping] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  // KB State
  const [kbArticles, setKBArticles] = useState<KBLink[]>([]);
  const [isSearchingKB, setIsSearchingKB] = useState(false);

  // Load SR from backend cache
  const loadSR = useCallback(async (number: string) => {
    setIsLoadingSR(true);
    setSRError(null);
    setSRNumber(number);

    try {
      const data = await fetchSRData(number);
      setSRDataState(data);
    } catch (error) {
      setSRError(error instanceof Error ? error.message : 'Failed to load SR');
    } finally {
      setIsLoadingSR(false);
    }
  }, []);

  // Set SR data directly (from extension)
  const setSRData = useCallback((data: SRData) => {
    setSRDataState(data);
    setSRNumber(data.sr_number);
    setSRError(null);
  }, []);

  // Analyze SR
  const analyze = useCallback(async () => {
    if (!srNumber) return;

    setIsAnalyzing(true);
    setAnalysisError(null);

    try {
      const result = await analyzeSR(srNumber);
      setAnalysis(result);
      setKBArticles(result.kbLinks || []);
    } catch (error) {
      setAnalysisError(error instanceof Error ? error.message : 'Analysis failed');
    } finally {
      setIsAnalyzing(false);
    }
  }, [srNumber]);

  // Send chat message
  const sendMessage = useCallback(async (content: string) => {
    if (!srNumber || !content.trim()) return;

    const userMessage: ChatMessage = {
      id: `msg-${Date.now()}`,
      role: 'user',
      content: content.trim(),
      timestamp: new Date().toISOString(),
    };

    setMessages(prev => [...prev, userMessage]);
    setIsTyping(true);
    setChatError(null);

    try {
      const { response, messageId } = await chatWithSR(srNumber, content, messages);
      
      const assistantMessage: ChatMessage = {
        id: messageId,
        role: 'assistant',
        content: response,
        timestamp: new Date().toISOString(),
      };

      setMessages(prev => [...prev, assistantMessage]);
    } catch (error) {
      setChatError(error instanceof Error ? error.message : 'Chat failed');
      // Remove the user message on error
      setMessages(prev => prev.filter(m => m.id !== userMessage.id));
    } finally {
      setIsTyping(false);
    }
  }, [srNumber, messages]);

  // Regenerate summary
  const regenerateSummary = useCallback(async () => {
    if (!srNumber) return;

    setIsAnalyzing(true);
    setAnalysisError(null);

    try {
      const { summary } = await apiRegenerateSummary(srNumber);
      setAnalysis(prev => prev ? { ...prev, summary } : null);
    } catch (error) {
      setAnalysisError(error instanceof Error ? error.message : 'Regeneration failed');
    } finally {
      setIsAnalyzing(false);
    }
  }, [srNumber]);

  // Search KB
  const searchKnowledgeBase = useCallback(async (query: string) => {
    setIsSearchingKB(true);

    try {
      const { jobId } = await searchKB(query);
      
      // Poll for results
      const poll = async () => {
        const status = await checkKBSearchStatus(jobId);
        
        if (status.status === 'completed' && status.results) {
          setKBArticles(status.results);
          setIsSearchingKB(false);
        } else if (status.status === 'failed') {
          throw new Error(status.error || 'KB search failed');
        } else {
          setTimeout(poll, pollInterval);
        }
      };

      poll();
    } catch (error) {
      console.error('KB search error:', error);
      setIsSearchingKB(false);
    }
  }, [pollInterval]);

  // Clear chat
  const clearChat = useCallback(() => {
    setMessages([]);
    setChatError(null);
  }, []);

  // Reset everything
  const reset = useCallback(() => {
    setSRDataState(null);
    setSRNumber(null);
    setSRError(null);
    setAnalysis(null);
    setAnalysisError(null);
    setMessages([]);
    setChatError(null);
    setKBArticles([]);
  }, []);

  // Auto-analyze when SR is loaded
  useEffect(() => {
    if (autoAnalyze && srData && !analysis && !isAnalyzing) {
      analyze();
    }
  }, [autoAnalyze, srData, analysis, isAnalyzing, analyze]);

  return {
    srData,
    srNumber,
    isLoadingSR,
    srError,
    analysis,
    isAnalyzing,
    analysisError,
    messages,
    isTyping,
    chatError,
    kbArticles,
    isSearchingKB,
    loadSR,
    setSRData,
    analyze,
    sendMessage,
    regenerateSummary,
    searchKnowledgeBase,
    clearChat,
    reset,
  };
}
