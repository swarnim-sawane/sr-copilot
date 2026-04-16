import { useEffect, useState, useRef } from 'react';
import { useParams } from 'react-router-dom';
import type { SRData, KBLink } from '@/types/sr.types';
import { fetchSRDetails, analyzeSR, searchKB, checkKBSearchStatus, generateKBQuery } from '@/api/api';
import {
  Loader2, Sparkles, AlertCircle, Package, Clock, User, FileText, BookOpen,
  Copy, Search, RefreshCw, Zap, FlaskConical, CheckCircle2, Circle,
  ChevronRight,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Card } from '@/components/ui/card';
import { ChatInterface } from '@/components/chat/ChatInterface';
import { KBResultsSection } from '@/components/sr/KBResultsSection';
import { useToast } from '@/components/ui/use-toast';
import ReactMarkdown from 'react-markdown';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark } from 'react-syntax-highlighter/dist/esm/styles/prism';
import FileUploadPanel from '@/components/FileUploadPanel';
import { TriageCard } from '@/components/triage/TriageCard';
import { ActionQueue } from '@/components/triage/ActionQueue';
import { ResearchPanel } from '@/components/triage/ResearchPanel';

// ── Lifecycle pipeline stages ─────────────────────────────────────────────────
const PIPELINE_STAGES = [
  { key: 'INTAKE',            label: 'Intake' },
  { key: 'TRIAGING',          label: 'Triage' },
  { key: 'RESEARCHING',       label: 'Research' },
  { key: 'SYNTHESIZING',      label: 'Synthesis' },
  { key: 'AWAITING_APPROVAL', label: 'Approval' },
  { key: 'RESPONDED',         label: 'Sent' },
] as const;

type LifecycleState = typeof PIPELINE_STAGES[number]['key'] | 'CLOSED' | 'ERROR' | 'NOT_ACTIVATED';

function stageIndex(state: LifecycleState): number {
  return PIPELINE_STAGES.findIndex(s => s.key === state);
}

function LifecyclePipeline({ state, pendingCount }: { state: LifecycleState; pendingCount: number }) {
  const current = stageIndex(state);
  const isError = state === 'ERROR';

  return (
    <div className="flex items-center gap-1 flex-wrap">
      {PIPELINE_STAGES.map((stage, i) => {
        const done    = i < current;
        const active  = i === current;
        const future  = i > current;
        const isApproval = stage.key === 'AWAITING_APPROVAL';

        return (
          <div key={stage.key} className="flex items-center gap-1">
            <div className={`
              flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium transition-all
              ${active && !isError ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300 ring-1 ring-blue-400' : ''}
              ${done ? 'bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-400' : ''}
              ${future ? 'text-muted-foreground' : ''}
              ${isError && active ? 'bg-red-100 text-red-700' : ''}
            `}>
              {done ? (
                <CheckCircle2 className="h-3 w-3 text-green-500" />
              ) : active && !isError ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Circle className="h-3 w-3 opacity-30" />
              )}
              {stage.label}
              {isApproval && pendingCount > 0 && (
                <span className="bg-amber-500 text-white rounded-full px-1 text-[10px] ml-0.5">
                  {pendingCount}
                </span>
              )}
            </div>
            {i < PIPELINE_STAGES.length - 1 && (
              <ChevronRight className="h-3 w-3 text-muted-foreground/40 shrink-0" />
            )}
          </div>
        );
      })}
    </div>
  );
}

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3000';

export function SRConversationPage() {
  const { srNumber } = useParams();
  const { toast } = useToast();

  const [sr, setSr] = useState<SRData | null>(null);
  const [analysis, setAnalysis] = useState<any>(null);
  const [kbLinks, setKbLinks] = useState<KBLink[]>([]);
  const [loading, setLoading] = useState(true);
  const [analyzing, setAnalyzing] = useState(false);
  const [searchingKB, setSearchingKB] = useState(false);
  const [isRefreshingKB, setIsRefreshingKB] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState('summary');
  const [extensionHealthy, setExtensionHealthy] = useState<boolean | null>(null);
  const [fileUploadEvent, setFileUploadEvent] = useState<{ fileName: string; fileType: string; id: string } | null>(null);
  // Orchestrator state
  const [pendingActionsCount, setPendingActionsCount] = useState(0);
  const [actionsExpanded, setActionsExpanded] = useState(false);
  const [lifecycleState, setLifecycleState] = useState<LifecycleState>('NOT_ACTIVATED');
  const lifecyclePollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (!srNumber) return;
    loadSR();
  }, [srNumber]);

  useEffect(() => {
    import('@/utils/extensionHealth').then(({ checkExtensionHealth }) => {
      checkExtensionHealth().then(setExtensionHealthy);
    });
  }, []);

  // ── Lifecycle state polling ────────────────────────────────────────────────
  useEffect(() => {
    if (!srNumber) return;

    const poll = async () => {
      try {
        const res  = await fetch(`${API_BASE}/api/sr/${srNumber}/state`);
        const data = await res.json();
        const s: LifecycleState = data.state || 'NOT_ACTIVATED';
        setLifecycleState(s);
        setPendingActionsCount(data.pendingActionsCount || 0);

        // Stop polling once we reach a terminal / stable state
        const terminal: LifecycleState[] = ['AWAITING_APPROVAL', 'RESPONDED', 'CLOSED', 'ERROR'];
        if (terminal.includes(s) && lifecyclePollRef.current) {
          clearInterval(lifecyclePollRef.current);
          lifecyclePollRef.current = null;
        }
      } catch {/* non-critical */}
    };

    poll();
    lifecyclePollRef.current = setInterval(poll, 5000);

    return () => {
      if (lifecyclePollRef.current) clearInterval(lifecyclePollRef.current);
    };
  }, [srNumber]);

  async function loadSR() {
    setLoading(true);
    setError(null);

    try {
      const { sr: srData, analysis: analysisData, kbLinks: links } = await fetchSRDetails(srNumber!);
      setSr(srData as SRData);
      setAnalysis(analysisData || null);
      setKbLinks(links || []);

      // ── Kick off proactive orchestrator — fire-and-forget ───────────────
      fetch(`${API_BASE}/api/sr/${srNumber}/activate`, { method: 'POST' })
        .catch(() => {/* non-critical */});
    } catch (e: any) {
      console.error('[SR Load] Error:', e);
      setError(e.message || 'Failed to load SR');

      toast({
        variant: "destructive",
        title: "Failed to Load SR",
        description: e.message || 'Please try refreshing the page',
      });
    } finally {
      setLoading(false);
    }
  }

  async function handleAnalyze() {
    if (!sr) return;
    setAnalyzing(true);
    try {
      const res = await analyzeSR(srNumber!);
      setAnalysis(res);
      setKbLinks(res.kbLinks || []);

      toast({
        title: "Analysis Complete",
        description: "AI has analyzed the service request",
      });
    } catch (e: any) {
      setError(e.message || 'Analyze failed');
      toast({
        variant: "destructive",
        title: "Analysis Failed",
        description: e.message || 'Unable to analyze SR',
      });
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleKBSearch() {
    if (!sr || !srNumber) return;

    setSearchingKB(true);
    setError(null);

    try {
      let kbQuery: string;

      if (analysis?.kbQuery) {
        console.log('[KB Search] Using cached query:', analysis.kbQuery);
        kbQuery = analysis.kbQuery;
      } else {
        console.log('[KB Search] Generating KB query...');

        const { query, cached } = await generateKBQuery(srNumber);
        kbQuery = query;

        console.log(`[KB Search] ${cached ? 'Cached' : 'Generated'} query:`, kbQuery);
      }

      const searchPromise = searchKB(kbQuery);
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Extension not responding')), 65000)
      );

      const { links } = await Promise.race([searchPromise, timeoutPromise]) as any;

      setKbLinks(links || []);

      toast({
        title: "Search Complete",
        description: `Found ${links?.length || 0} KB articles`,
      });

      if (links && links.length > 0) {
        setActiveTab('kb');
      }

    } catch (e: any) {
      console.error('[KB Search] Error:', e);

      const isExtensionError = e.message?.includes('not responding') ||
        e.message?.includes('timed out') ||
        e.message?.includes('Extension did not respond');

      toast({
        variant: "destructive",
        title: isExtensionError ? "Extension Not Ready" : "Search Failed",
        description: isExtensionError
          ? 'Please refresh the Oracle page and try again'
          : e.message || 'Unable to search knowledge base',
      });

      setKbLinks([]);

    } finally {
      setSearchingKB(false);
    }
  }

  async function handleRefreshKB() {
    if (!srNumber) return;

    setIsRefreshingKB(true);

    try {
      const newAnalysis = await analyzeSR(srNumber);
      const details = await fetchSRDetails(srNumber);

      setAnalysis(newAnalysis);
      setKbLinks(details.kbLinks || []);

      toast({
        title: "Refreshed",
        description: "KB articles updated",
      });

    } catch (error: any) {
      console.error('[KB Refresh] Error:', error);

      toast({
        variant: "destructive",
        title: "Refresh Failed",
        description: error.message || 'Unable to refresh KB articles',
      });

    } finally {
      setIsRefreshingKB(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="text-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary mx-auto mb-3" />
          <p className="text-sm text-muted-foreground">Loading SR details...</p>
        </div>
      </div>
    );
  }

  if (error || !sr) {
    return (
      <div className="flex items-center justify-center h-full p-8">
        <div className="text-center max-w-md">
          <div className="w-16 h-16 rounded-full bg-destructive/10 flex items-center justify-center mx-auto mb-4">
            <AlertCircle className="h-8 w-8 text-destructive" />
          </div>
          <h3 className="text-lg font-semibold mb-2">Failed to Load SR</h3>
          <p className="text-sm text-muted-foreground mb-4">{error || `SR ${srNumber} not found`}</p>
          <Button onClick={loadSR} variant="outline" size="sm">
            <RefreshCw className="h-4 w-4 mr-2" />
            Retry
          </Button>
        </div>
      </div>
    );
  }

  async function handleCopyTimeline() {
    if (!sr?.messages || sr.messages.length === 0) {
      toast({
        variant: "destructive",
        title: "No Messages",
        description: "No timeline messages to copy",
      });
      return;
    }

    try {
      const timelineText = [...sr.messages]
        .sort((a: any, b: any) => {
          const ta = a.timestamp ? new Date(a.timestamp).getTime() : 0;
          const tb = b.timestamp ? new Date(b.timestamp).getTime() : 0;
          if (ta === 0 && tb === 0) return 0;
          return tb - ta;
        })
        .map((msg: any, index: number) => {
          const timestamp = msg.timestamp
            ? new Date(msg.timestamp).toLocaleString()
            : 'N/A';
          const author = msg.author || 'Unknown';
          const content = msg.content_text || msg.content || '';

          return `[${index + 1}] ${timestamp} - ${author}\n${content}\n`;
        })
        .join('\n---\n\n');

      const fullText = `SR ${sr.sr_number} - Timeline Messages\n` +
        `Total Messages: ${sr.messages.length}\n` +
        `Exported: ${new Date().toLocaleString()}\n\n` +
        `${'='.repeat(60)}\n\n${timelineText}`;

      await navigator.clipboard.writeText(fullText);

      toast({
        title: "Timeline Copied",
        description: `Copied ${sr.messages.length} messages to clipboard`,
      });
    } catch (error) {
      console.error('Failed to copy timeline:', error);
      toast({
        variant: "destructive",
        title: "Copy Failed",
        description: "Unable to copy timeline to clipboard",
      });
    }
  }

  const getSeverityColor = (sev: string) => {
    const colors: Record<string, string> = {
      '1': '#DC2626',
      '2': '#EA580C',
      '3': '#CA8A04',
      '4': '#2563EB',
    };
    return colors[sev] || '#6B7280';
  };

  return (
    <div className="h-full flex overflow-hidden bg-background">
      {/* Add smooth transitions */}
      <style>{`
        .tab-content-enter {
          animation: slideInUp 0.2s ease-out;
        }
        
        @keyframes slideInUp {
          from {
            opacity: 0;
            transform: translateY(8px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }
      `}</style>

      {/* Main Content */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Header - Improved styling */}
        <div className="flex-shrink-0 bg-gradient-to-br from-background via-background to-muted/20 border-b border-border">
          <div className="p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div className="flex-1 min-w-0">
                <h1 className="text-2xl font-bold tracking-tight mb-2 truncate">{sr.sr_number}</h1>
                <p className="text-sm text-muted-foreground line-clamp-2 leading-relaxed">
                  {sr.title || 'No title available'}
                </p>
              </div>

              <Button
                onClick={handleAnalyze}
                disabled={analyzing}
                size="sm"
                className="shrink-0 shadow-sm"
              >
                {analyzing ? (
                  <>
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    Analyzing
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4 mr-2" />
                    Analyze
                  </>
                )}
              </Button>
            </div>

            <div className="flex flex-wrap gap-2">
              <Badge
                variant="outline"
                className="font-medium shadow-sm"
                style={{
                  borderLeftColor: getSeverityColor(sr.severity || '4'),
                  borderLeftWidth: '3px',
                  paddingLeft: '12px'
                }}
              >
                Severity {sr.severity || 'N/A'}
              </Badge>
              {sr.product && (
                <Badge variant="secondary" className="font-normal shadow-sm">
                  <Package className="h-3 w-3 mr-1.5" />
                  {sr.product}
                </Badge>
              )}
              <Badge variant="secondary" className="font-normal shadow-sm">
                <Clock className="h-3 w-3 mr-1.5" />
                {sr.status || 'Working'}
              </Badge>
            </div>

            {/* ── Agent pipeline status ── */}
            {lifecycleState !== 'NOT_ACTIVATED' && (
              <div className="pt-1">
                <LifecyclePipeline state={lifecycleState} pendingCount={pendingActionsCount} />
              </div>
            )}
          </div>
        </div>

        {/* Tabs - Full width with better styling */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="flex-1 flex flex-col overflow-hidden">
          <TabsList className="w-full justify-start border-b rounded-none px-6 bg-card/50 backdrop-blur-sm h-12 gap-1">
            <TabsTrigger value="summary" className="gap-2 data-[state=active]:shadow-sm">
              <Sparkles className="h-4 w-4" />
              Summary
            </TabsTrigger>
            <TabsTrigger value="research" className="gap-2 data-[state=active]:shadow-sm relative">
              <FlaskConical className="h-4 w-4" />
              Research
              {(lifecycleState === 'RESEARCHING' || lifecycleState === 'SYNTHESIZING') && (
                <span className="flex h-2 w-2 ml-0.5">
                  <span className="animate-ping absolute inline-flex h-2 w-2 rounded-full bg-blue-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-blue-500" />
                </span>
              )}
              {lifecycleState === 'AWAITING_APPROVAL' && (
                <Badge className="ml-1 px-1.5 py-0 h-4 text-[10px] bg-green-500 text-white">
                  Ready
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="kb" className="gap-2 data-[state=active]:shadow-sm">
              <BookOpen className="h-4 w-4" />
              KB Articles
              {kbLinks && kbLinks.length > 0 && (
                <Badge variant="secondary" className="ml-1 px-1.5 py-0.5 text-xs h-5">
                  {kbLinks.length}
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="files" className="gap-2 data-[state=active]:shadow-sm">
              <FileText className="h-4 w-4" />
              Files
            </TabsTrigger>
            <TabsTrigger value="timeline" className="gap-2 data-[state=active]:shadow-sm">
              <Clock className="h-4 w-4" />
              Timeline
              {sr.messages.length > 0 && (
                <Badge variant="secondary" className="ml-1 px-1.5 py-0.5 text-xs h-5">
                  {sr.messages.length}
                </Badge>
              )}
            </TabsTrigger>
          </TabsList>

          {/* Summary Tab */}
          <TabsContent value="summary" className="flex-1 overflow-y-auto m-0 p-0 tab-content-enter">
            <div className="max-w-5xl mx-auto p-6 space-y-6">
              {/* ── Triage Card (always shown at top, auto-refreshes) ── */}
              <TriageCard srNumber={srNumber!} />

              {/* ── Research shortcut when research is ready ── */}
              {(lifecycleState === 'AWAITING_APPROVAL' || lifecycleState === 'RESPONDED') && (
                <button
                  onClick={() => setActiveTab('research')}
                  className="w-full flex items-center justify-between px-4 py-3 bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-800 rounded-lg hover:bg-green-100 dark:hover:bg-green-950/50 transition-colors"
                >
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-green-600" />
                    <span className="text-sm font-medium text-green-800 dark:text-green-300">
                      Research complete — synthesis and draft response ready
                    </span>
                  </div>
                  <span className="text-xs text-green-600 dark:text-green-400 font-medium">
                    View Research →
                  </span>
                </button>
              )}
              {(lifecycleState === 'RESEARCHING' || lifecycleState === 'SYNTHESIZING') && (
                <button
                  onClick={() => setActiveTab('research')}
                  className="w-full flex items-center justify-between px-4 py-3 bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 rounded-lg hover:bg-blue-100 dark:hover:bg-blue-950/50 transition-colors"
                >
                  <div className="flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin text-blue-500" />
                    <span className="text-sm font-medium text-blue-800 dark:text-blue-300">
                      Research squad working — KB, Slack, and web search in progress
                    </span>
                  </div>
                  <span className="text-xs text-blue-600 dark:text-blue-400 font-medium">
                    Watch live →
                  </span>
                </button>
              )}

              {analysis?.summary ? (
                <section className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center">
                        <Sparkles className="h-4 w-4 text-primary" />
                      </div>
                      <h3 className="text-lg font-semibold">AI Summary</h3>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          const plainText = analysis.summary
                            .replace(/#{1,6}\s/g, '')
                            .replace(/\*\*/g, '')
                            .replace(/\*/g, '')
                            .replace(/`/g, '')
                            .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
                          navigator.clipboard.writeText(plainText);
                          toast({
                            title: "Copied!",
                            description: "Summary copied as plain text",
                          });
                        }}
                        className="h-8 gap-2"
                      >
                        <Copy className="h-3.5 w-3.5" />
                        Copy Text
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          navigator.clipboard.writeText(analysis.summary);
                          toast({
                            title: "Copied!",
                            description: "Summary copied as Markdown",
                          });
                        }}
                        className="h-8 gap-2"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        Copy Markdown
                      </Button>
                    </div>
                  </div>

                  <Card className="border-2 shadow-sm">
                    <div className="p-6">
                      <div className="prose prose-sm dark:prose-invert max-w-none">
                        <ReactMarkdown
                          components={{
                            code({ children, className, node, ref, ...rest }: any) {
                              const match = /language-(\w+)/.exec(className || '')
                              return match ? (
                                <SyntaxHighlighter
                                  {...rest}
                                  PreTag="div"
                                  children={String(children).replace(/\n$/, '')}
                                  language={match[1]}
                                  style={oneDark as any}
                                  className="rounded-lg my-4"
                                />
                              ) : (
                                <code {...rest} className="bg-muted px-1.5 py-0.5 rounded text-xs font-mono">
                                  {children}
                                </code>
                              )
                            },
                            p: ({ children }) => <p className="text-sm mb-3 last:mb-0 leading-relaxed text-foreground/90">{children}</p>,
                            ul: ({ children }) => <ul className="text-sm space-y-1.5 ml-5 my-3 list-disc">{children}</ul>,
                            ol: ({ children }) => <ol className="text-sm space-y-1.5 ml-5 my-3 list-decimal">{children}</ol>,
                            li: ({ children }) => <li className="text-sm leading-relaxed">{children}</li>,
                            h1: ({ children }) => <h1 className="text-xl font-bold mb-3 mt-6 first:mt-0 text-foreground">{children}</h1>,
                            h2: ({ children }) => <h2 className="text-lg font-semibold mb-2.5 mt-5 first:mt-0 text-foreground">{children}</h2>,
                            h3: ({ children }) => <h3 className="text-base font-semibold mb-2 mt-4 first:mt-0 text-foreground">{children}</h3>,
                            strong: ({ children }) => <strong className="font-semibold text-foreground">{children}</strong>,
                            em: ({ children }) => <em className="italic text-foreground/90">{children}</em>,
                            blockquote: ({ children }) => (
                              <blockquote className="border-l-4 border-primary/40 pl-4 py-2 italic text-muted-foreground my-4 bg-muted/30 rounded-r">
                                {children}
                              </blockquote>
                            ),
                            a: ({ children, href }) => (
                              <a
                                href={href}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-primary hover:underline font-medium"
                              >
                                {children}
                              </a>
                            ),
                            hr: () => <hr className="my-6 border-border" />,
                            table: ({ children }) => (
                              <div className="overflow-x-auto my-4 rounded-lg border border-border">
                                <table className="min-w-full border-collapse text-sm">
                                  {children}
                                </table>
                              </div>
                            ),
                            thead: ({ children }) => <thead className="bg-muted/50">{children}</thead>,
                            tbody: ({ children }) => <tbody className="divide-y divide-border">{children}</tbody>,
                            tr: ({ children }) => <tr className="hover:bg-muted/30 transition-colors">{children}</tr>,
                            th: ({ children }) => (
                              <th className="px-4 py-3 text-left font-semibold text-foreground">{children}</th>
                            ),
                            td: ({ children }) => (
                              <td className="px-4 py-3 text-foreground/80">{children}</td>
                            ),
                          }}
                        >
                          {analysis.summary}
                        </ReactMarkdown>
                      </div>
                    </div>
                  </Card>
                </section>
              ) : (
                <Card className="border-2 border-dashed shadow-sm">
                  <div className="p-16 text-center">
                    <div className="w-16 h-16 rounded-2xl bg-primary/10 flex items-center justify-center mx-auto mb-4">
                      <Sparkles className="h-8 w-8 text-primary" />
                    </div>
                    <h3 className="text-lg font-semibold mb-2">No Analysis Yet</h3>
                    <p className="text-sm text-muted-foreground mb-6 max-w-sm mx-auto">
                      Run AI analysis to get a detailed summary and insights about this service request
                    </p>
                    <Button onClick={handleAnalyze} disabled={analyzing} size="lg" className="shadow-sm">
                      {analyzing ? (
                        <>
                          <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                          Analyzing...
                        </>
                      ) : (
                        <>
                          <Sparkles className="h-4 w-4 mr-2" />
                          Run Analysis
                        </>
                      )}
                    </Button>
                  </div>
                </Card>
              )}
            </div>
          </TabsContent>

          {/* Research Tab */}
          <TabsContent value="research" className="flex-1 overflow-y-auto m-0 p-0 tab-content-enter">
            <div className="max-w-5xl mx-auto p-6">
              {lifecycleState === 'NOT_ACTIVATED' ? (
                <Card className="border-2 border-dashed">
                  <div className="p-16 text-center">
                    <div className="w-16 h-16 rounded-2xl bg-muted flex items-center justify-center mx-auto mb-4">
                      <FlaskConical className="h-8 w-8 text-muted-foreground" />
                    </div>
                    <h3 className="text-lg font-semibold mb-2">Research Not Started</h3>
                    <p className="text-sm text-muted-foreground mb-4">
                      Open this SR — the agent pipeline starts automatically when you visit the page.
                    </p>
                  </div>
                </Card>
              ) : (
                <ResearchPanel srNumber={srNumber!} />
              )}
            </div>
          </TabsContent>

          {/* KB Articles Tab - Full height */}
          <TabsContent value="kb" className="flex-1 m-0 p-0 overflow-hidden tab-content-enter">
            <KBResultsSection
              kbLinks={kbLinks || []}
              isLoading={loading || isRefreshingKB || searchingKB}
              searchQuery={analysis?.kbQuery}
              onRefresh={handleRefreshKB}
              onSearch={handleKBSearch}
            />
          </TabsContent>

          {/* Files Tab */}
          <TabsContent value="files" className="flex-1 overflow-y-auto m-0 p-0 tab-content-enter">
            <div className="max-w-5xl mx-auto p-6">
              <FileUploadPanel srNumber={srNumber!} onUploadSuccess={setFileUploadEvent} />
            </div>
          </TabsContent>

          {/* Timeline Tab - Improved styling */}
          <TabsContent value="timeline" className="flex-1 overflow-y-auto m-0 p-0 tab-content-enter">
            <div className="max-w-5xl mx-auto p-6 space-y-6">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center">
                    <Clock className="h-4 w-4 text-primary" />
                  </div>
                  <div>
                    <h3 className="text-lg font-semibold">Message Timeline</h3>
                    <p className="text-xs text-muted-foreground">{sr.messages.length} messages</p>
                  </div>
                </div>
                <Button
                  onClick={handleCopyTimeline}
                  variant="outline"
                  size="sm"
                  disabled={!sr?.messages || sr.messages.length === 0}
                  className="shadow-sm"
                >
                  <Copy className="mr-2 h-3.5 w-3.5" />
                  Copy Timeline
                </Button>
              </div>

              {sr.messages.length === 0 ? (
                <Card className="border-2 border-dashed shadow-sm">
                  <div className="p-16 text-center">
                    <div className="w-16 h-16 rounded-2xl bg-muted flex items-center justify-center mx-auto mb-4">
                      <Clock className="h-8 w-8 text-muted-foreground" />
                    </div>
                    <h3 className="text-lg font-semibold mb-2">No Messages</h3>
                    <p className="text-sm text-muted-foreground">
                      No timeline messages available for this SR
                    </p>
                  </div>
                </Card>
              ) : (
                <div className="space-y-3">
                  {[...sr.messages]
                  .sort((a: any, b: any) => {
                    const ta = a.timestamp ? new Date(a.timestamp).getTime() : 0;
                    const tb = b.timestamp ? new Date(b.timestamp).getTime() : 0;
                    if (ta === 0 && tb === 0) return 0;
                    return tb - ta;
                  })
                  .map((m: any, i: number) => (
                    <div key={i} className="relative pl-8 pb-3 last:pb-0 group">
                      <div className="absolute left-0 top-2 w-3 h-3 rounded-full bg-primary ring-4 ring-background shadow-sm" />
                      {i < sr.messages.length - 1 && (
                        <div className="absolute left-[5px] top-5 bottom-0 w-0.5 bg-gradient-to-b from-border to-transparent" />
                      )}
                      <Card className="border shadow-sm hover:shadow-md transition-all duration-200 group-hover:border-primary/30">
                        <div className="p-4 space-y-2">
                          <div className="flex items-center gap-2 flex-wrap">
                            <div className="flex items-center gap-1.5">
                              <User className="h-3.5 w-3.5 text-muted-foreground" />
                              <span className="text-xs font-medium">{m.author || 'Unknown'}</span>
                            </div>
                            {m.timestamp && (
                              <>
                                <span className="text-xs text-muted-foreground">â€¢</span>
                                <span className="text-xs text-muted-foreground">
                                  {new Date(m.timestamp).toLocaleString()}
                                </span>
                              </>
                            )}
                          </div>
                          <p className="text-sm text-foreground/90 whitespace-pre-wrap leading-relaxed">
                            {m.content_text}
                          </p>
                        </div>
                      </Card>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </TabsContent>
        </Tabs>
      </div>

      {/* Right Sidebar — Action Queue + Chat */}
      <aside className="w-[420px] flex-shrink-0 h-full border-l-2 border-border bg-card shadow-lg overflow-hidden flex flex-col">

        {/* ── Pending Actions Banner (collapses to strip when no actions) ── */}
        {pendingActionsCount > 0 && !actionsExpanded && (
          <button
            onClick={() => setActionsExpanded(true)}
            className="flex items-center justify-between w-full px-4 py-2.5 bg-amber-500/10 border-b border-amber-400/30 hover:bg-amber-500/20 transition-colors shrink-0"
          >
            <div className="flex items-center gap-2">
              <Zap className="h-3.5 w-3.5 text-amber-500 shrink-0" />
              <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                {pendingActionsCount} action{pendingActionsCount !== 1 ? 's' : ''} awaiting approval
              </span>
            </div>
            <span className="text-xs text-amber-600 dark:text-amber-500">Review →</span>
          </button>
        )}

        {/* ── Expanded Action Queue Panel ── */}
        {actionsExpanded && (
          <div className="flex flex-col shrink-0 max-h-[55%] border-b border-border">
            <div className="flex items-center justify-between px-4 py-2.5 border-b bg-muted/30 shrink-0">
              <div className="flex items-center gap-2">
                <Zap className="h-4 w-4 text-amber-500" />
                <span className="text-sm font-semibold">Action Queue</span>
                {pendingActionsCount > 0 && (
                  <Badge className="bg-amber-500 text-white text-xs px-1.5 py-0">{pendingActionsCount}</Badge>
                )}
              </div>
              <button
                onClick={() => setActionsExpanded(false)}
                className="text-xs text-muted-foreground hover:text-foreground"
              >
                ✕ close
              </button>
            </div>
            <div className="overflow-y-auto p-3">
              <ActionQueue srNumber={srNumber!} onQueueChange={setPendingActionsCount} />
            </div>
          </div>
        )}

        {/* ── Chat Interface (fills remaining height) ── */}
        <div className="flex-1 overflow-hidden">
          <ChatInterface
            srNumber={srNumber!}
            srTitle={sr.title}
            srProduct={sr.product ?? undefined}
            srSeverity={sr.severity ?? undefined}
            messageCount={sr.messages.length}
            fileUploadEvent={fileUploadEvent}
          />
        </div>
      </aside>
    </div>
  );
}
