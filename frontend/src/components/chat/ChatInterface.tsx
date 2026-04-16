import { useState, useRef, useEffect, useCallback } from 'react';
import { Send, Loader2, Copy, Check, Sparkles, Trash2, Download, RotateCcw, Brain, Package, Zap, ClipboardList, Square, ExternalLink, ChevronRight, CornerDownRight, Globe, FileText, MessageCircle, Hash, Link2, PenLine, Search, Crosshair, ArrowDownUp, BarChart3 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Card } from '@/components/ui/card';
import { useChat } from '@/contexts/ChatContext';
import { sendSRChatStreaming, getSRBugs, loadChatHistory, clearChatHistory } from '@/api/api';
import type { ChatMessage, SystemEventMessage, GeneratedTemplate, AgentExecutionState } from '@/types/sr.types';
import AgentTimeline from '@/components/chat/AgentTimeline';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark } from 'react-syntax-highlighter/dist/esm/styles/prism';
import { formatDistanceToNow } from 'date-fns';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { useTemplates } from '@/hooks/useTemplates';
import { SystemEventCard, TemplateGeneratedCard, BugStatusCard } from '@/components/chat/SystemEventCard';
import { DraftCard } from './DraftCard';
import { GeneratedTemplatesPanel } from '@/components/chat/GeneratedTemplatesPanel';
import { CapabilityBar } from '@/components/chat/CapabilityBar';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

interface ChatInterfaceProps {
  srNumber: string;
  srTitle?: string;
  srProduct?: string;
  srSeverity?: string;
  messageCount?: number;
  /** Called by parent when a file is uploaded — triggers file-uploaded system event in chat */
  fileUploadEvent?: { fileName: string; fileType: string; id: string } | null;
}

interface ComponentMessage extends ChatMessage {
  type: 'component';
  componentType: 'chart' | 'table' | 'card' | 'timeline' | 'comparison';
  componentData: any;
  componentTitle?: string;
}

const SUGGESTED_PROMPTS = [
  'Summarize the issue',
  'What are the troubleshooting steps?',
  'Find related KB articles',
  'Check for similar past issues in Slack',
  'Suggest a resolution',
];

export function ChatInterface({ srNumber, srTitle, srProduct, srSeverity, messageCount, fileUploadEvent }: ChatInterfaceProps) {
  const { getSession, addMessage, setLoading, updateMessage, clearSession } = useChat();
  const session = getSession(srNumber);
  const [input, setInput] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [thoughts, setThoughts] = useState<string[]>([]);
  const [currentThought, setCurrentThought] = useState<string>('');
  const [isThinking, setIsThinking] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const userScrolledUpRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const [searchMode, setSearchMode] = useState<'quick' | 'deep'>('quick');
  const [streamingMessageId, setStreamingMessageId] = useState<string | null>(null);
  const [selectedProduct, setSelectedProduct] = useState<string>('auto');
  const [useGroq, setUseGroq] = useState(true);
  const [fileEvents, setFileEvents] = useState<SystemEventMessage[]>(() => {
    try {
      const saved = localStorage.getItem(`sr_file_events_${srNumber}`);
      return saved ? JSON.parse(saved) : [];
    } catch { return []; }
  });
  const [templatesPanelOpen, setTemplatesPanelOpen] = useState(false);
  const [bugCards, setBugCards] = useState<any[]>([]);
  const [proactiveSignals, setProactiveSignals] = useState<{ icon: string; text: string }[]>([]);
  const [clearDialogOpen, setClearDialogOpen] = useState(false);

  // Agent execution state for timeline visualization
  const [agentState, setAgentState] = useState<AgentExecutionState>({
    plan: null,
    steps: [],
    findings: [],
    confidence: 0,
    isRunning: false,
  });

  // Perplexity-style metadata per message
  interface MsgSource { n: number; url: string; title: string; domain: string; type: string; }
  interface MsgMeta { sources: MsgSource[]; followUps: string[]; toolCount?: number; sourceCount?: number; }
  const [msgMeta, setMsgMeta] = useState<Record<string, MsgMeta>>(() => {
    try {
      const saved = localStorage.getItem(`sr_meta_${srNumber}`);
      return saved ? JSON.parse(saved) : {};
    } catch { return {}; }
  });

  // Persist msgMeta to localStorage whenever it changes
  useEffect(() => {
    if (Object.keys(msgMeta).length > 0) {
      localStorage.setItem(`sr_meta_${srNumber}`, JSON.stringify(msgMeta));
    }
  }, [msgMeta, srNumber]);

  // Restore msgMeta when SR changes
  useEffect(() => {
    try {
      const saved = localStorage.getItem(`sr_meta_${srNumber}`);
      setMsgMeta(saved ? JSON.parse(saved) : {});
    } catch { setMsgMeta({}); }
  }, [srNumber]);

  const { templates, availableTemplates, loadingTemplateId, fillTemplate } = useTemplates(srNumber);

  // Smart scroll: only auto-scroll if user is near the bottom
  useEffect(() => {
    if (!userScrolledUpRef.current) scrollToBottom();
  }, [session.messages, currentThought]);

  // Detect manual scroll-up
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const onScroll = () => {
      const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      userScrolledUpRef.current = distFromBottom > 150;
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, []);

  // Restore from localStorage on mount; fall back to DB if localStorage is empty
  useEffect(() => {
    if (session.messages.length > 0) return;

    try {
      const saved = localStorage.getItem(`sr_chat_${srNumber}`);
      if (saved) {
        const msgs: ChatMessage[] = JSON.parse(saved).filter((m: any) => m.type !== 'component');
        if (msgs.length > 0) {
          msgs.forEach(m => addMessage(srNumber, m));
          return; // localStorage had content — skip DB
        }
      }
    } catch {}

    // localStorage empty — fall back to DB
    loadChatHistory(srNumber).then(history => {
      if (history.length > 0) {
        history.forEach(msg => addMessage(srNumber, msg));
        console.log(`[Chat] Loaded ${history.length} messages from DB for ${srNumber}`);
      }
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [srNumber]);

  // Persist to localStorage whenever messages change (exclude ephemeral component messages)
  useEffect(() => {
    if (session.messages.length > 1) {
      const persistable = session.messages.filter((m: any) => m.type !== 'component');
      localStorage.setItem(`sr_chat_${srNumber}`, JSON.stringify(persistable.slice(-50)));
    }
  }, [session.messages, srNumber]);

  // Persist file events to localStorage whenever they change
  useEffect(() => {
    localStorage.setItem(`sr_file_events_${srNumber}`, JSON.stringify(fileEvents));
  }, [fileEvents, srNumber]);

  // Reset file events when SR changes (reload from localStorage via state initializer)
  useEffect(() => {
    try {
      const saved = localStorage.getItem(`sr_file_events_${srNumber}`);
      setFileEvents(saved ? JSON.parse(saved) : []);
    } catch {
      setFileEvents([]);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [srNumber]);

  // Auto-fetch bugs mentioned in the SR and display as cards
  useEffect(() => {
    setBugCards([]);
    getSRBugs(srNumber)
      .then(data => {
        if (data.bugs?.length) setBugCards(data.bugs);
      })
      .catch(() => {}); // BugDB may not be configured — silently skip
  }, [srNumber]);

  // Fetch proactive signals (cache-only — no LLM call, silent if cold)
  useEffect(() => {
    setProactiveSignals([]);
    fetch(`http://localhost:3000/sr/${encodeURIComponent(srNumber)}/proactive-signals`)
      .then(r => r.json())
      .then(d => { if (d.signals?.length) setProactiveSignals(d.signals); })
      .catch(() => {});
  }, [srNumber]);

  // Add file-uploaded event when parent signals a new file upload
  useEffect(() => {
    if (!fileUploadEvent) return;
    const eventId = `file-${fileUploadEvent.id}`;
    setFileEvents((prev: SystemEventMessage[]) => {
      if (prev.find(e => e.id === eventId)) return prev; // dedup
      return [...prev, {
        id: eventId,
        role: 'system-event',
        timestamp: new Date().toISOString(),
        type: 'file-uploaded',
        metadata: { fileName: fileUploadEvent.fileName, fileType: fileUploadEvent.fileType },
      }];
    });
  }, [fileUploadEvent]);

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    userScrolledUpRef.current = false;
  }, []);

  const handleStop = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setThoughts([]);
    setCurrentThought('');
    setIsThinking(false);
    setStreamingMessageId(null);
    setLoading(srNumber, false);
  };

  const handleClearConfirm = async () => {
    await clearChatHistory(srNumber);
    localStorage.removeItem(`sr_chat_${srNumber}`);
    clearSession(srNumber);
    setClearDialogOpen(false);
  };

  const handleSend = async (text?: string, forceMode?: 'quick' | 'deep') => {
    const messageText = text || input.trim();
    if (!messageText) return;

    const effectiveMode = forceMode ?? searchMode;
    console.log('[Chat] Sending message with mode:', effectiveMode, 'model:', useGroq ? 'Groq' : 'Ollama', 'product:', selectedProduct);

    setInput('');
    setThoughts([]);
    setCurrentThought('');
    setIsThinking(false);

    // Reset agent state for new query
    if (effectiveMode === 'deep') {
      setAgentState({ plan: null, steps: [], findings: [], confidence: 0, isRunning: true });
    }

    const userMsg: ChatMessage = {
      id: Date.now().toString(),
      role: 'user',
      content: messageText,
      timestamp: new Date().toISOString(),
    };

    addMessage(srNumber, userMsg);
    setLoading(srNumber, true);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    const aiMsgId = (Date.now() + 1).toString();
    setStreamingMessageId(aiMsgId);

    try {
      const allMessages = [...session.messages, userMsg];
      let accumulatedContent = '';
      let hasStartedStreaming = false;

      await sendSRChatStreaming(
        srNumber,
        messageText,
        allMessages,
        effectiveMode,
        selectedProduct,
        useGroq,
        (chunk: string) => {
          if (!hasStartedStreaming) {
            accumulatedContent = chunk; // seed so subsequent chunks append correctly
            const aiMsg: ChatMessage = {
              id: aiMsgId,
              role: 'assistant',
              content: chunk,
              timestamp: new Date().toISOString(),
            };
            addMessage(srNumber, aiMsg);
            hasStartedStreaming = true;
            setIsThinking(false);
            setCurrentThought('');
          } else {
            accumulatedContent += chunk;
            updateMessage(srNumber, aiMsgId, accumulatedContent);
          }
        },
        (thought: string) => {
          if (thought === '') {
            setThoughts([]);
            setCurrentThought('');
            setIsThinking(false);
          } else {
            setThoughts((prev) => [...prev, thought]);
            setCurrentThought(thought);
            setIsThinking(true);
          }
        },
        (component: any) => {
          const compMsg: ComponentMessage = {
            id: `comp-${Date.now()}`,
            role: 'assistant',
            content: '',
            timestamp: new Date().toISOString(),
            type: 'component',
            componentType: component.component,
            componentData: component.data,
            componentTitle: component.title
          };
          addMessage(srNumber, compMsg as any);
        },
        () => {
          abortControllerRef.current = null;
          setThoughts([]);
          setCurrentThought('');
          setIsThinking(false);
          setStreamingMessageId(null);
          setLoading(srNumber, false);
          setAgentState(prev => ({ ...prev, isRunning: false }));
        },
        (error: string) => {
          abortControllerRef.current = null;
          if (!hasStartedStreaming) {
            const aiMsg: ChatMessage = {
              id: aiMsgId,
              role: 'assistant',
              content: `⚠️ Error: ${error}`,
              timestamp: new Date().toISOString(),
            };
            addMessage(srNumber, aiMsg);
          } else {
            updateMessage(srNumber, aiMsgId, `⚠️ Error: ${error}`);
          }
          setThoughts([]);
          setCurrentThought('');
          setIsThinking(false);
          setStreamingMessageId(null);
          setLoading(srNumber, false);
        },
        // ── Perplexity-style metadata callbacks ──
        (sources: any[]) => {
          setMsgMeta(prev => ({
            ...prev,
            [aiMsgId]: { ...prev[aiMsgId], sources: sources ?? [] },
          }));
        },
        (followUps: string[]) => {
          setMsgMeta(prev => ({
            ...prev,
            [aiMsgId]: { ...prev[aiMsgId], followUps: followUps ?? [] },
          }));
        },
        (count: number, sourceCount: number, confidence?: number) => {
          setMsgMeta(prev => ({
            ...prev,
            [aiMsgId]: {
              ...prev[aiMsgId],
              toolCount: count,
              sourceCount: sourceCount,
            },
          }));
          if (confidence !== undefined) {
            setAgentState(prev => ({ ...prev, confidence }));
          }
        },
        controller.signal,
        // ── Agentic SSE callbacks ──
        (plan) => {
          setAgentState(prev => ({ ...prev, plan }));
        },
        (step) => {
          setAgentState(prev => ({
            ...prev,
            steps: [...prev.steps.filter(s => !(s.type === 'step_start' && s.stepIndex === step.stepIndex && step.type === 'step_complete')), step],
          }));
        },
        (finding) => {
          setAgentState(prev => ({
            ...prev,
            findings: [...prev.findings, finding],
          }));
        },
        (score) => {
          setAgentState(prev => ({ ...prev, confidence: score }));
        }
      );

    } catch (e: any) {
      const aiMsg: ChatMessage = {
        id: aiMsgId,
        role: 'assistant',
        content: `⚠️ Error: ${e.message || 'Failed to get response'}`,
        timestamp: new Date().toISOString(),
      };
      addMessage(srNumber, aiMsg);
      setThoughts([]);
      setCurrentThought('');
      setIsThinking(false);
      setStreamingMessageId(null);
      setLoading(srNumber, false);
    }
  };

  const handleCopy = async (text: string, id: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleExport = () => {
    const chatText = session.messages
      .map(m => `[${m.role.toUpperCase()}] ${new Date(m.timestamp).toLocaleString()}\n${m.content}\n`)
      .join('\n---\n\n');

    const blob = new Blob([chatText], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `chat-${srNumber}-${Date.now()}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleFillTemplate = async (
    templateId: string,
    fileContext?: { name: string; type?: string }
  ): Promise<GeneratedTemplate | null> => {
    return await fillTemplate(templateId, { useGroq, fileContext });
  };

  return (
    <div className="flex flex-col h-full bg-background">
      <style>{`
        @keyframes slideInUp {
          from { opacity: 0; transform: translateY(8px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes fadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        @keyframes pulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.5; }
        }
        .thought-text { animation: fadeIn 0.3s ease-out; }
        .thought-container { animation: fadeIn 0.2s ease-out; }
        .thinking-dot {
          animation: pulse 1.4s ease-in-out infinite;
        }
        .thinking-dot:nth-child(2) { animation-delay: 0.2s; }
        .thinking-dot:nth-child(3) { animation-delay: 0.4s; }
        @keyframes shimmer {
          0% { background-position: -200% 0; }
          100% { background-position: 200% 0; }
        }
        .shimmer {
          background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.1), transparent);
          background-size: 200% 100%;
          animation: shimmer 2s infinite;
        }
      `}</style>

      {/* ✅ CLEANED UP: Minimal Header */}
      <div className="flex-shrink-0 px-4 py-3 border-b border-border">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <Sparkles className="h-4 w-4 text-primary flex-shrink-0" />
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold truncate">AI Assistant</h2>
              {srTitle && (
                <p className="text-xs text-muted-foreground truncate">{srTitle}</p>
              )}
            </div>
          </div>
          <div className="flex gap-1 flex-shrink-0">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setTemplatesPanelOpen(true)}
              className="h-8 w-8 relative"
              title="Templates"
            >
              <ClipboardList className="h-3.5 w-3.5" />
              {templates.length > 0 && (
                <Badge className="absolute -top-1 -right-1 h-4 min-w-4 px-1 text-[10px] leading-none flex items-center justify-center">
                  {templates.length}
                </Badge>
              )}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={handleExport}
              disabled={session.messages.length === 0}
              className="h-8 w-8"
              title="Export chat"
            >
              <Download className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setClearDialogOpen(true)}
              disabled={session.messages.length === 0}
              className="h-8 w-8"
              title="Clear chat history"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => window.location.reload()}
              className="h-8 w-8"
              title="Refresh page"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </div>

      {/* Capability status bar — only shown when something is offline */}
      <ErrorBoundary fallback={null}>
        <CapabilityBar />
      </ErrorBoundary>

      {/* Proactive signals strip — only shown when cache is warm and signals exist */}
      {proactiveSignals.length > 0 && (
        <div className="flex-shrink-0 px-4 py-1.5 border-b border-border/50 bg-muted/20">
          <div className="flex items-center gap-3 text-xs text-muted-foreground overflow-x-auto scrollbar-none">
            {proactiveSignals.map((signal, i) => (
              <span key={i} className="flex items-center gap-1 whitespace-nowrap">
                {i > 0 && <span className="text-border">·</span>}
                <span>{signal.icon}</span>
                <span>{signal.text}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Messages */}
      <div ref={scrollContainerRef} className="flex-1 overflow-y-auto overflow-x-hidden p-4 space-y-4 scroll-smooth">
        {session.messages.length === 0 && !session.isLoading && !isThinking && (
          <div className="flex flex-col items-center justify-center h-full text-center px-6">
            <div className="w-12 h-12 rounded-2xl bg-primary/10 flex items-center justify-center mb-4">
              <Sparkles className="h-6 w-6 text-primary" />
            </div>
            <h3 className="text-sm font-medium mb-2">Ask me anything</h3>
            <p className="text-xs text-muted-foreground mb-6">
              I can help you understand this service request, suggest solutions, and search for similar issues.
            </p>

            <div className="w-full max-w-sm space-y-2">
              {SUGGESTED_PROMPTS.map((prompt, idx) => (
                <button
                  key={idx}
                  onClick={() => handleSend(prompt)}
                  className="w-full text-left px-4 py-3 rounded-lg border border-border hover:bg-secondary/50 transition-colors text-xs group"
                >
                  <span className="text-muted-foreground group-hover:text-foreground transition-colors">
                    {prompt}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* SR loaded divider — always shown, not persisted */}
        <SystemEventCard
          message={{
            id: `sr-loaded-${srNumber}`,
            role: 'system-event',
            timestamp: new Date().toISOString(),
            type: 'sr-loaded',
            metadata: { srNumber, product: srProduct, severity: srSeverity, messageCount },
          }}
        />

        {/* Bug cards — auto-fetched from BugDB on SR load */}
        {bugCards.map(bug => (
          <BugStatusCard key={bug.bug_id} bug={bug} />
        ))}

        {/* All items merged and sorted by timestamp for correct chronological order */}
        {[
          ...session.messages.map(m => ({ key: m.id, ts: new Date(m.timestamp).getTime(), type: 'message' as const, data: m })),
          ...fileEvents.map(e => ({ key: e.id, ts: new Date(e.timestamp).getTime(), type: 'file-event' as const, data: e })),
          ...templates.map(t => ({ key: t.id, ts: new Date(t.generatedAt).getTime(), type: 'template' as const, data: t })),
        ]
          .sort((a, b) => a.ts - b.ts)
          .map(item => {
            if (item.type === 'message') return (
              <MessageBubble
                key={item.key}
                message={item.data}
                onCopy={handleCopy}
                copiedId={copiedId}
                srNumber={srNumber}
                useGroq={useGroq}
                meta={msgMeta[item.data.id]}
                onFollowUp={(q: string) => handleSend(q)}
                isStreaming={streamingMessageId === item.data.id}
              />
            );
            if (item.type === 'file-event') return (
              <SystemEventCard key={item.key} message={item.data as SystemEventMessage} onFillTemplate={handleFillTemplate} loadingTemplateId={loadingTemplateId} />
            );
            return <TemplateGeneratedCard key={item.key} template={item.data} />;
          })
        }

        {/* Agent Execution Timeline (deep mode) */}
        {(agentState.isRunning || agentState.plan) && searchMode === 'deep' && (
          <AgentTimeline state={agentState} />
        )}

        {isThinking && thoughts.length > 0 && (
          <div className="flex justify-start w-full px-2 mb-4">
            <div className="bg-muted/30 backdrop-blur-md border border-border/60 rounded-xl px-5 py-4 w-full max-w-2xl shadow-sm relative overflow-hidden group">
              {/* Subtle animated scanline */}
              <div className="absolute inset-0 bg-gradient-to-b from-transparent via-primary/5 to-transparent h-[200%] animate-[shimmer_3s_linear_infinite]" style={{ backgroundSize: '100% 50%' }} />
              
              <div className="relative z-10">
                <div className="flex items-center gap-3 mb-4 border-b border-border/30 pb-3">
                  <div className="relative flex items-center justify-center">
                    <div className="absolute inset-0 bg-primary/20 rounded-full blur-md animate-pulse"></div>
                    <Brain className="h-4 w-4 text-primary relative" />
                  </div>
                  <span className="text-xs font-bold text-foreground/80 tracking-widest uppercase flex items-center gap-2">
                    {searchMode === 'deep' ? 'Deep Search In Progress' : 'Analyzing'}
                    <span className="flex gap-1 ml-1">
                      <span className="thinking-dot w-1 h-1 bg-primary/60 rounded-full"></span>
                      <span className="thinking-dot w-1 h-1 bg-primary/60 rounded-full"></span>
                      <span className="thinking-dot w-1 h-1 bg-primary/60 rounded-full"></span>
                    </span>
                  </span>
                </div>
                
                <div className="flex flex-col gap-3 pl-1">
                  {thoughts.slice(-3).map((thought, idx, arr) => {
                    const isLast = idx === arr.length - 1;
                    return (
                      <div key={`${thought}-${idx}`} className={`flex items-start gap-3 transition-all duration-500 animate-in slide-in-from-bottom-2 fade-in-0 ${isLast ? 'opacity-100' : idx === arr.length - 2 ? 'opacity-50' : 'opacity-25'}`}>
                        <div className={`mt-0.5 ${isLast ? 'animate-pulse' : ''}`}>
                          <ThoughtIcon text={thought} />
                        </div>
                        <span className={`text-[13px] leading-snug font-mono tracking-tight break-words ${isLast ? 'text-foreground font-medium' : 'text-foreground/70'}`}>
                          {thought}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {session.isLoading && !isThinking && !currentThought && (
          <div className="flex justify-start">
            <div className="bg-muted rounded-2xl px-4 py-3 flex items-center gap-2.5 shadow-sm">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              <span className="text-xs text-muted-foreground">Thinking...</span>
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* ✅ UNIFIED COMPOSE BOX: Perplexity-Style */}
      <div className="flex-shrink-0 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60 p-4 pt-2">
        <div className="max-w-4xl mx-auto">
          {/* Main Input Container */}
          <div className="relative flex flex-col bg-muted/30 border border-border/60 rounded-2xl shadow-sm focus-within:ring-1 focus-within:border-primary/30 focus-within:ring-primary/20 transition-all">
            
            <Textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask anything..."
              className="min-h-[60px] max-h-[250px] resize-none !border-0 !bg-transparent !shadow-none focus-visible:!ring-0 focus-visible:!ring-offset-0 !rounded-none px-4 py-4 text-[15px] leading-relaxed"
              disabled={session.isLoading}
            />

            {/* Bottom Toolbar Inside Input */}
            <div className="flex items-end justify-between px-2 pb-2">
              <div className="flex items-center flex-wrap gap-1.5">
                
                {/* Search Mode Toggle */}
                <div className="flex items-center bg-background/50 border border-border/50 rounded-lg p-0.5">
                  <Button
                    variant={searchMode === 'quick' ? 'secondary' : 'ghost'}
                    size="sm"
                    onClick={() => setSearchMode('quick')}
                    className="h-7 text-xs px-2.5 rounded-md"
                  >
                    Quick
                  </Button>
                  <Button
                    variant={searchMode === 'deep' ? 'secondary' : 'ghost'}
                    size="sm"
                    onClick={() => setSearchMode('deep')}
                    className="h-7 text-xs px-2.5 rounded-md text-blue-600 dark:text-blue-400"
                  >
                    <Brain className="h-3 w-3 mr-1.5" />
                    Deep
                  </Button>
                </div>

                {/* Model Toggle */}
                <div className="flex items-center gap-1.5 px-2.5 h-8 bg-background/50 border border-border/50 rounded-lg">
                  <span className={`text-[11px] font-medium transition-colors ${!useGroq ? 'text-foreground' : 'text-muted-foreground'}`}>
                    Ollama
                  </span>
                  <Switch
                    checked={useGroq}
                    onCheckedChange={setUseGroq}
                    className="scale-75 data-[state=checked]:bg-amber-500"
                  />
                  <span className={`text-[11px] font-medium transition-colors flex items-center gap-1 ${useGroq ? 'text-foreground' : 'text-muted-foreground'}`}>
                    <Zap className="h-2.5 w-2.5 text-amber-500" />
                    Groq
                  </span>
                </div>

                {/* Draft Shortcut */}
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => handleSend('draft a response', 'deep')}
                  disabled={session.isLoading}
                  className="h-8 text-xs px-3 gap-1.5 hover:bg-muted text-muted-foreground hover:text-foreground"
                >
                  <PenLine className="h-3.5 w-3.5" />
                  Draft
                </Button>

                {/* Product Selector */}
                <div className="flex items-center">
                  <Select value={selectedProduct} onValueChange={setSelectedProduct}>
                    <SelectTrigger className="h-8 w-[130px] text-xs border-0 bg-transparent hover:bg-muted/50 focus:ring-0 text-muted-foreground hover:text-foreground rounded-lg">
                      <div className="flex items-center gap-2">
                        <Package className="h-3.5 w-3.5" />
                        <span className="truncate">
                          {selectedProduct === 'auto' ? 'Auto-detect' : 
                           selectedProduct === 'vbcs' ? 'VBCS' :
                           selectedProduct === 'jdbc' ? 'JDBC' :
                           selectedProduct === 'database' ? 'Database' :
                           selectedProduct === 'kubernetes' ? 'Kubernetes' : 'Oracle Cloud'}
                        </span>
                      </div>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="auto">Auto-detect</SelectItem>
                      <SelectItem value="vbcs">VBCS</SelectItem>
                      <SelectItem value="jdbc">JDBC</SelectItem>
                      <SelectItem value="database">Database</SelectItem>
                      <SelectItem value="kubernetes">Kubernetes</SelectItem>
                      <SelectItem value="oci">Oracle Cloud</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {/* Action Buttons (Right) */}
              <div className="flex items-center gap-2 pl-2">
                {session.isLoading ? (
                  <Button
                    onClick={handleStop}
                    className="h-8 w-8 rounded-full bg-foreground hover:bg-foreground/90 text-background shrink-0"
                    size="icon"
                    title="Stop response"
                  >
                    <Square className="h-3 w-3 fill-current" />
                  </Button>
                ) : (
                  <Button
                    onClick={() => handleSend()}
                    disabled={!input.trim()}
                    className="h-8 w-8 flex items-center justify-center rounded-full bg-foreground hover:bg-foreground/90 text-background shrink-0 transition-transform active:scale-95 disabled:opacity-30 disabled:hover:bg-foreground"
                    size="icon"
                  >
                    <Send className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            </div>
          </div>

          {/* Minimal Footer Footer */}
          <div className="flex items-center justify-center gap-4 mt-3 text-[11px] text-muted-foreground/70">
            <span>AI can make mistakes. Verify important information.</span>
            {session.messages.length > 0 && (
              <>
                <span>•</span>
                <button
                  onClick={() => {
                    localStorage.removeItem(`sr_chat_${srNumber}`);
                    clearSession(srNumber);
                  }}
                  className="hover:text-destructive transition-colors"
                >
                  Clear Chat
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      <ErrorBoundary>
        <GeneratedTemplatesPanel
          srNumber={srNumber}
          useGroq={useGroq}
          isOpen={templatesPanelOpen}
          onClose={() => setTemplatesPanelOpen(false)}
          templates={templates}
          availableTemplates={availableTemplates}
          loadingTemplateId={loadingTemplateId}
          onFillTemplate={handleFillTemplate}
        />
      </ErrorBoundary>

      <AlertDialog open={clearDialogOpen} onOpenChange={setClearDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Clear Chat History</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete all chat messages for this SR from both
              this session and the database. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleClearConfirm}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              <Trash2 className="w-4 h-4 mr-2" />
              Clear History
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// ── Thought step icon ──────────────────────────────────────────────────────────────
function ThoughtIcon({ text }: { text: string }) {
  const cls = "h-3.5 w-3.5 mt-0.5 flex-shrink-0 text-primary/60";
  const t = text.toLowerCase();
  if (t.includes('extracting') || t.includes('searching'))
    return <Search className={cls} />;
  if (t.includes('real issue'))
    return <Crosshair className={cls} />;
  if (t.includes('retrieval') || t.includes('chunks') || t.includes('found'))
    return <ArrowDownUp className={cls} />;
  if (t.includes('evaluating') || t.includes('iteration'))
    return <BarChart3 className={cls} />;
  if (t.includes('synthesizing') || t.includes('grounded'))
    return <Sparkles className={cls} />;
  if (t.includes('error') || t.includes('unavailable') || t.includes('irrelevant'))
    return <ExternalLink className={cls} />;
  if (t.includes('sufficient') || t.includes('gathered'))
    return <Check className={cls} />;
  return <Brain className={cls} />;
}


// ── Sources panel ─────────────────────────────────────────────────────────────
function SourcesPanel({ sources, toolCount, sourceCount }: {
  sources: Array<{ n: number; url: string; title: string; domain: string; type: string }>;
  toolCount?: number;
  sourceCount?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const count = sourceCount ?? sources.length;
  if (!count && !toolCount) return null;

  const TypeIcon = ({ type }: { type: string }) => {
    const cls = "h-3.5 w-3.5";
    switch (type) {
      case 'slack': return <Hash className={`${cls} text-purple-400`} />;
      case 'docs': return <FileText className={`${cls} text-blue-400`} />;
      case 'sr': return <MessageCircle className={`${cls} text-amber-400`} />;
      case 'web': return <Globe className={`${cls} text-emerald-400`} />;
      default: return <Link2 className={`${cls} text-muted-foreground`} />;
    }
  };

  return (
    <div className="mt-3 pt-3 border-t border-border/40">
      <button
        onClick={() => setExpanded(p => !p)}
        className="flex items-center gap-1.5 text-xs text-muted-foreground
                   hover:text-foreground transition-colors group">
        <ExternalLink className="h-3 w-3" />
        <span>
          {toolCount ? `Searched ${toolCount} iteration${toolCount !== 1 ? 's' : ''}` : ''}
          {toolCount && count ? ' \u00b7 ' : ''}
          {count ? `Reviewed ${count} source${count !== 1 ? 's' : ''}` : ''}
        </span>
        {sources.length > 0 && (
          <ChevronRight className={`h-3 w-3 transition-transform duration-200
                                    group-hover:text-foreground
                                    ${expanded ? 'rotate-90' : ''}`} />
        )}
      </button>

      {expanded && sources.length > 0 && (
        <div className="grid grid-cols-2 gap-1.5 mt-2">
          {sources.map(s => (
            s.url ? (
              <a key={s.n} href={s.url} target="_blank" rel="noopener noreferrer"
                className="flex items-center gap-2 px-2.5 py-2 rounded-lg
                           border border-border bg-muted/30
                           hover:bg-muted/60 transition-colors
                           text-xs text-foreground no-underline group min-w-0">
                <span className="w-[18px] h-[18px] rounded bg-primary/10 text-primary
                                 text-[10px] font-bold flex items-center justify-center
                                 flex-shrink-0">
                  {s.n}
                </span>
                <span className="flex-shrink-0"><TypeIcon type={s.type} /></span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-muted-foreground
                                  group-hover:text-foreground transition-colors">
                    {s.domain || s.title}
                  </div>
                </div>
              </a>
            ) : (
              <div key={s.n}
                className="flex items-center gap-2 px-2.5 py-2 rounded-lg
                           border border-border bg-muted/30
                           text-xs text-foreground min-w-0">
                <span className="w-[18px] h-[18px] rounded bg-primary/10 text-primary
                                 text-[10px] font-bold flex items-center justify-center
                                 flex-shrink-0">
                  {s.n}
                </span>
                <span className="flex-shrink-0"><TypeIcon type={s.type} /></span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-muted-foreground">{s.title}</div>
                </div>
              </div>
            )
          ))}
        </div>
      )}
    </div>
  );
}

// ── Follow-ups panel ──────────────────────────────────────────────────────────
function FollowUpsPanel({ followUps, onFollowUp }: {
  followUps: string[];
  onFollowUp: (q: string) => void;
}) {
  if (!followUps?.length) return null;
  return (
    <div className="mt-3 pt-3 border-t border-border/50">
      <p className="text-[10px] text-muted-foreground uppercase tracking-wide mb-1.5 px-1">
        Follow-ups
      </p>
      <div className="space-y-0.5">
        {followUps.map((q, i) => (
          <button key={i} onClick={() => onFollowUp(q)}
            className="w-full text-left flex items-center gap-2
                       px-2 py-1.5 rounded-md text-xs
                       text-muted-foreground hover:text-foreground
                       hover:bg-muted/50 transition-colors group">
            <CornerDownRight className="h-3 w-3 flex-shrink-0
                                        text-muted-foreground/50
                                        group-hover:text-muted-foreground" />
            {q}
          </button>
        ))}
      </div>
    </div>
  );
}

// ── Main MessageBubble ────────────────────────────────────────────────────────
interface MBSource { n: number; url: string; title: string; domain: string; type: string; }
interface MBMeta { sources: MBSource[]; followUps: string[]; toolCount?: number; sourceCount?: number; }
interface MessageBubbleProps {
  message: ChatMessage;
  onCopy: (text: string, id: string) => void;
  copiedId: string | null;
  srNumber: string;
  useGroq: boolean;
  meta?: MBMeta;
  onFollowUp?: (q: string) => void;
  isStreaming?: boolean;
}

function MessageBubble({ message, onCopy, copiedId, srNumber, useGroq, meta, onFollowUp }: MessageBubbleProps) {
  const isUser = message.role === 'user';
  const isCopied = copiedId === message.id;
  const isComponent = (message as any).type === 'component';
  const sources = meta?.sources ?? [];
  const followUps = meta?.followUps ?? [];

  if (isComponent) {
    return <DynamicComponent message={message as ComponentMessage} />;
  }

  // DRAFT_CARD:: protocol — render interactive DraftCard
  if (!isUser && message.content.startsWith('DRAFT_CARD::')) {
    try {
      const payload = JSON.parse(message.content.replace('DRAFT_CARD::', ''));
      return (
        <div className="flex justify-start my-1">
          <DraftCard
            srNumber={srNumber}
            draftType={payload.type}
            scenario={payload.scenario}
            initialContent={payload.content}
            useGroq={useGroq}
          />
        </div>
      );
    } catch {
      return (
        <div className="flex justify-start">
          <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200
                          dark:border-amber-800 rounded-2xl px-4 py-3
                          flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin text-amber-600" />
            <span className="text-xs text-amber-700 dark:text-amber-300">Drafting...</span>
          </div>
        </div>
      );
    }
  }

  let cleanContent = !isUser
    ? message.content
        .replace(/<a[^>]*><\/a>/g, '')
        .replace(/\n\n---\n\*\*Sources:\*\*[\s\S]*$/, '')
        .trim()
    : message.content;

  if (!isUser) {
    // Replace [SOURCE X] or [[SOURCE X]](href) with clean citation links.
    // The (?:\([^)]+\))? part ensures we consume any trailing URL the backend might have added,
    // thereby preventing literal `(#source-5)` or `(https://...)` from bleeding into the UI text.
    cleanContent = cleanContent.replace(/\[\[?SOURCE\s*(\d+)\]\]?(?:\([^)]+\))?/gi, '[cite_$1](#cite-$1)');
  }

  // Basic renderers for paragraphs and lists
  const pRenderer = ({ children, ...props }: any) => (
    <p className="text-[15px] leading-relaxed mb-3 last:mb-0 break-words text-foreground/95" {...props}>{children}</p>
  );

  const liRenderer = ({ children, ...props }: any) => (
    <li className="text-[15px] leading-relaxed mb-1 break-words text-foreground/95" {...props}>{children}</li>
  );


  return (
    <div className={`flex ${isUser ? 'justify-end' : 'justify-start'} group`}>
      <div className={`max-w-[85%] min-w-0 ${isUser ? 'order-2' : 'order-1'}`}>
        <div
          className={`rounded-2xl px-4 py-3 break-words ${
            isUser
              ? 'bg-primary text-primary-foreground'
              : 'bg-muted border border-border'
          }`}
        >
          {isUser ? (
            <p className="text-sm whitespace-pre-wrap break-words">{cleanContent}</p>
          ) : (
            <div className="prose prose-sm dark:prose-invert max-w-none break-words">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                  code({ className, children, ...props }: React.ComponentPropsWithoutRef<'code'>) {
                    const match = /language-(\w+)/.exec(className || '');
                    return !match ? (
                      <code className="bg-secondary px-1 py-0.5 rounded text-xs break-all" {...props}>
                        {children}
                      </code>
                    ) : (
                      <div className="overflow-x-auto max-w-full">
                        <SyntaxHighlighter
                          language={match[1]}
                          PreTag="div"
                          className="rounded-lg text-xs"
                          style={oneDark as any}
                          {...props}
                        >
                          {String(children).replace(/\n$/, '')}
                        </SyntaxHighlighter>
                      </div>
                    );
                  },
                  p: pRenderer,
                  li: liRenderer,
                  ul: ({ children, ...props }) => (
                    <ul className="text-sm space-y-1 ml-4 break-words" {...props}>{children}</ul>
                  ),
                  ol: ({ children, ...props }) => (
                    <ol className="text-sm space-y-1 ml-4 break-words" {...props}>{children}</ol>
                  ),
                  h1: ({ children, ...props }) => (
                    <h1 className="text-base font-semibold mb-2 break-words" {...props}>{children}</h1>
                  ),
                  h2: ({ children, ...props }) => (
                    <h2 className="text-sm font-semibold mb-2 break-words" {...props}>{children}</h2>
                  ),
                  h3: ({ children, ...props }) => (
                    <h3 className="text-sm font-medium mb-1 break-words" {...props}>{children}</h3>
                  ),
                  a: ({ children, href, ...props }) => {
                    if (href?.startsWith('#cite-')) {
                      const n = parseInt(href.split('-')[1]);
                      const src = sources?.find((s: any) => s.n === n);
                      if (!src) return <span className="text-muted-foreground mx-0.5">[{n}]</span>;

                      const display = src.domain ? src.domain.replace(/^www\./i, '') : String(n);
                      const isNumber = display === String(n);

                      return (
                        <a
                          href={src.url || '#'}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={src.title || src.domain}
                          className={`inline-flex items-center justify-center font-medium
                                     bg-[#e8e8e6] dark:bg-[#202222] text-[#3e3e3c] dark:text-[#c4c4c4]
                                     hover:bg-[#d8d8d6] dark:hover:bg-[#303232]
                                     no-underline transition-colors align-baseline
                                     ${isNumber ? 'w-4 h-4 rounded-full text-[10px] mx-0.5' : 'px-1.5 py-[1px] rounded-md text-[10px] mx-1'}`}
                          {...props}
                        >
                          {display}
                        </a>
                      );
                    }
                    return (
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-primary hover:underline break-all"
                        {...props}
                      >
                        {children}
                      </a>
                    );
                  },
                  pre: ({ children, ...props }) => (
                    <pre className="overflow-x-auto max-w-full" {...props}>{children}</pre>
                  ),
                  blockquote: ({ children }) => (
                    <blockquote className="border-l-4 border-blue-400 pl-3 my-2 text-muted-foreground italic bg-blue-50 dark:bg-blue-950/30 py-1 pr-2 rounded-r">
                      {children}
                    </blockquote>
                  ),
                  table: ({ children }) => (
                    <div className="overflow-x-auto my-3">
                      <table className="min-w-full border-collapse border border-border text-sm">
                        {children}
                      </table>
                    </div>
                  ),
                  th: ({ children }) => (
                    <th className="border border-border bg-muted px-3 py-2 text-left font-semibold text-xs">
                      {children}
                    </th>
                  ),
                  td: ({ children }) => (
                    <td className="border border-border px-3 py-2 text-xs">{children}</td>
                  ),
                }}
              >
                {cleanContent}
              </ReactMarkdown>

              {/* Sources + Follow-ups — always visible */}
              <SourcesPanel
                sources={sources}
                toolCount={meta?.toolCount}
                sourceCount={meta?.sourceCount}
              />
              {onFollowUp && (
                <FollowUpsPanel
                  followUps={followUps}
                  onFollowUp={onFollowUp}
                />
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 mt-1 px-2">
          <span className="text-xs text-muted-foreground">
            {formatDistanceToNow(new Date(message.timestamp), { addSuffix: true })}
          </span>
          {!isUser && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => onCopy(message.content, message.id)}
              className="h-6 w-6 opacity-0 group-hover:opacity-100 transition-opacity"
            >
              {isCopied ? (
                <Check className="h-3 w-3 text-green-500" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function DynamicComponent({ message }: { message: ComponentMessage }) {
  const { componentType, componentData, componentTitle } = message;

  return (
    <div className="flex justify-start mb-4">
      <div className="max-w-[85%] min-w-0">
        <Card className="border-2 shadow-md overflow-hidden">
          <div className="p-4 overflow-x-auto">
            {componentTitle && (
              <h3 className="font-semibold mb-3 text-sm flex items-center gap-2 break-words">
                <Sparkles className="h-4 w-4 text-primary flex-shrink-0" />
                <span className="break-words">{componentTitle}</span>
              </h3>
            )}

            {componentType === 'table' && Array.isArray(componentData) && componentData.length > 0 && (
              <div className="overflow-x-auto -mx-4 px-4">
                <table className="w-full text-xs border-collapse min-w-full">
                  <thead>
                    <tr className="border-b">
                      {Object.keys(componentData[0] || {}).map(key => (
                        <th key={key} className="text-left p-2 font-semibold bg-muted whitespace-nowrap">
                          {key}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {componentData.map((row: any, idx: number) => (
                      <tr key={idx} className="border-b hover:bg-muted/50">
                        {Object.values(row).map((val: any, i: number) => (
                          <td key={i} className="p-2 break-words max-w-xs">{String(val)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {componentType === 'card' && (
              <div className="space-y-2">
                {Object.entries(componentData).map(([key, value]) => (
                  <div key={key} className="text-sm break-words">
                    <span className="font-medium">{key}: </span>
                    <span className="text-muted-foreground break-all">{String(value)}</span>
                  </div>
                ))}
              </div>
            )}

            {componentType === 'timeline' && Array.isArray(componentData) && (
              <div className="space-y-3">
                {componentData.map((item: any, idx: number) => (
                  <div key={idx} className="flex gap-3">
                    <div className="w-2 h-2 rounded-full bg-primary mt-1.5 flex-shrink-0" />
                    <div className="flex-1 text-sm min-w-0">
                      <div className="font-medium break-words">{item.title || item.label || item.timestamp}</div>
                      <div className="text-muted-foreground text-xs break-words">
                        {item.description || item.value || item.content}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {componentType === 'comparison' && (
              <div className="grid grid-cols-2 gap-4">
                {Object.entries(componentData).map(([key, value]: [string, any]) => (
                  <div key={key} className="p-3 bg-muted rounded-lg min-w-0">
                    <div className="font-medium text-sm mb-1 break-words">{key}</div>
                    <div className="text-xs text-muted-foreground break-all">
                      {typeof value === 'object' ? JSON.stringify(value) : String(value)}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {!['table', 'card', 'timeline', 'comparison'].includes(componentType) && (
              <pre className="text-xs bg-muted p-2 rounded overflow-x-auto max-w-full">
                {JSON.stringify(componentData, null, 2)}
              </pre>
            )}
          </div>
        </Card>

        <div className="flex items-center gap-2 mt-1 px-2">
          <span className="text-xs text-muted-foreground">
            {formatDistanceToNow(new Date(message.timestamp), { addSuffix: true })}
          </span>
        </div>
      </div>
    </div>
  );
}
