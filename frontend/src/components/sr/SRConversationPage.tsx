import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import type { SRData, KBLink } from '@/types/sr.types';
import { fetchSRDetails, analyzeSR, searchKB, checkKBSearchStatus, generateKBQuery } from '@/api/api';
import { Loader2, Sparkles, AlertCircle, Package, Clock, User, FileText, BookOpen, Copy, Search, RefreshCw } from 'lucide-react';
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

  useEffect(() => {
    if (!srNumber) return;
    loadSR();
  }, [srNumber]);

  useEffect(() => {
    import('@/utils/extensionHealth').then(({ checkExtensionHealth }) => {
      checkExtensionHealth().then(setExtensionHealthy);
    });
  }, []);

  async function loadSR() {
    setLoading(true);
    setError(null);

    try {
      const { sr: srData, analysis: analysisData, kbLinks: links } = await fetchSRDetails(srNumber!);
      setSr(srData as SRData);
      setAnalysis(analysisData || null);
      setKbLinks(links || []);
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
          </div>
        </div>

        {/* Tabs - Full width with better styling */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="flex-1 flex flex-col overflow-hidden">
          <TabsList className="w-full justify-start border-b rounded-none px-6 bg-card/50 backdrop-blur-sm h-12 gap-1">
            <TabsTrigger value="summary" className="gap-2 data-[state=active]:shadow-sm">
              <Sparkles className="h-4 w-4" />
              Summary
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

          {/* Summary Tab - Full width content */}
          <TabsContent value="summary" className="flex-1 overflow-y-auto m-0 p-0 tab-content-enter">
            <div className="max-w-5xl mx-auto p-6 space-y-6">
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

      {/* Chat Sidebar - Improved border */}
      <aside className="w-[420px] flex-shrink-0 h-full border-l-2 border-border bg-card shadow-lg overflow-hidden">
        <ChatInterface
          srNumber={srNumber!}
          srTitle={sr.title}
          srProduct={sr.product ?? undefined}
          srSeverity={sr.severity ?? undefined}
          messageCount={sr.messages.length}
          fileUploadEvent={fileUploadEvent}
        />
      </aside>
    </div>
  );
}
