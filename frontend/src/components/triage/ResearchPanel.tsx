/**
 * ResearchPanel.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Displays real-time research findings from the KB, Slack, and Web agents,
 * plus the synthesis summary once available.
 *
 * Polls GET /api/sr/:srNumber/research every 4s while research is in progress.
 * Stops polling once synthesis is available.
 */

import { useEffect, useState, useRef } from 'react';
import {
  Database, Hash, Globe, Sparkles, ChevronDown, ChevronUp,
  Clock, CheckCircle2, Loader2, BookOpen, MessageCircle, Search,
  AlertCircle, ExternalLink,
} from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

// ── Types ──────────────────────────────────────────────────────────────────────
interface KBFinding {
  text: string;
  sourceSR: string;
  source: string;
  score: number;
  author?: string;
}

interface SlackFinding {
  text: string;
  channel: string;
  user: string;
  url: string;
  timestamp: string;
  threadReplies: string[];
}

interface WebFinding {
  title: string;
  url: string;
  snippet: string;
  domain: string;
  isOracleDomain: boolean;
}

interface SynthesisResult {
  rootCause: string;
  confidence: number;
  solution: string;
  steps: string[];
  evidence: Array<{ title: string; source: string; url?: string; snippet: string }>;
  gaps: string[];
  readyForResponse: boolean;
  completedAt?: string;
}

interface ResearchData {
  kb:    { findings: KBFinding[];   query: string; total: number; qdrantAvailable: boolean; message: string } | null;
  slack: { findings: SlackFinding[]; query: string; total: number; slackAvailable: boolean; message: string } | null;
  web:   { findings: WebFinding[];   query: string; total: number; serpAvailable: boolean;  message: string } | null;
  completedAt?: string;
}

interface ResearchPanelProps {
  srNumber: string;
}

const API = import.meta.env.VITE_API_URL || 'http://localhost:3000';

// ── Fetch ──────────────────────────────────────────────────────────────────────
async function fetchResearch(srNumber: string) {
  const r = await fetch(`${API}/api/sr/${srNumber}/research`);
  return r.json();
}

// ── Confidence helper ──────────────────────────────────────────────────────────
const confColor = (c: number) => {
  if (c >= 0.75) return 'bg-green-500';
  if (c >= 0.5)  return 'bg-yellow-400';
  return 'bg-red-400';
};
const confLabel = (c: number) => {
  if (c >= 0.75) return { text: 'High', cls: 'text-green-600' };
  if (c >= 0.5)  return { text: 'Medium', cls: 'text-yellow-600' };
  return { text: 'Low', cls: 'text-red-500' };
};

// ── Sub-components ────────────────────────────────────────────────────────────

function SectionHeader({
  icon: Icon, label, count, color, expanded, onToggle, loading, available, unavailableReason,
}: {
  icon: any; label: string; count: number; color: string; expanded: boolean;
  onToggle: () => void; loading: boolean; available: boolean; unavailableReason?: string;
}) {
  return (
    <button
      onClick={onToggle}
      className="w-full flex items-center justify-between px-3 py-2 hover:bg-muted/40 rounded-md transition-colors"
    >
      <div className="flex items-center gap-2">
        <Icon className={`h-3.5 w-3.5 ${color}`} />
        <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{label}</span>
        {loading ? (
          <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />
        ) : available ? (
          <Badge variant="outline" className="text-xs px-1.5 py-0 h-4">{count}</Badge>
        ) : (
          <Badge variant="outline" className="text-xs px-1.5 py-0 h-4 text-muted-foreground">—</Badge>
        )}
      </div>
      {expanded ? (
        <ChevronUp className="h-3.5 w-3.5 text-muted-foreground" />
      ) : (
        <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
      )}
    </button>
  );
}

// ── Main Component ─────────────────────────────────────────────────────────────
export function ResearchPanel({ srNumber }: ResearchPanelProps) {
  const [available,  setAvailable]  = useState(false);
  const [inProgress, setInProgress] = useState(false);
  const [research,   setResearch]   = useState<ResearchData | null>(null);
  const [synthesis,  setSynthesis]  = useState<SynthesisResult | null>(null);
  const [pollCount,  setPollCount]  = useState(0);
  const [synthExpanded, setSynthExpanded] = useState(true);
  const [kbExpanded,    setKbExpanded]    = useState(true);
  const [slackExpanded, setSlackExpanded] = useState(false);
  const [webExpanded,   setWebExpanded]   = useState(false);

  const cancelRef = useRef(false);

  useEffect(() => {
    cancelRef.current = false;
    let attempts = 0;
    const MAX = 40; // 40 × 4s = 160s total

    const poll = async () => {
      if (cancelRef.current) return;
      try {
        const data = await fetchResearch(srNumber);
        setAvailable(data.available);
        setInProgress(data.inProgress);

        if (data.research) setResearch(data.research);
        if (data.synthesis) {
          setSynthesis(data.synthesis);
          return; // stop polling — synthesis is final
        }

        attempts++;
        setPollCount(attempts);

        // Keep polling while agents are running or result not yet in
        if (attempts < MAX && (data.inProgress || !data.available)) {
          setTimeout(poll, 4000);
        }
      } catch {
        attempts++;
        if (attempts < MAX) setTimeout(poll, 5000);
      }
    };

    poll();
    return () => { cancelRef.current = true; };
  }, [srNumber]);

  // ── Loading state (triage complete, research not started yet) ──────────────
  if (!available && !inProgress && pollCount === 0) return null; // too early

  if (!available && inProgress && !research) {
    return (
      <Card className="p-3 border-blue-200 bg-blue-50 dark:bg-blue-950/20 mt-3">
        <div className="flex items-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin text-blue-500" />
          <div>
            <p className="text-xs font-semibold text-blue-700 dark:text-blue-300">Research Squad working…</p>
            <p className="text-xs text-blue-500 mt-0.5">
              Searching KB, Slack, and web in parallel
              {pollCount > 0 && ` (${pollCount * 4}s)`}
            </p>
          </div>
        </div>
      </Card>
    );
  }

  if (!available && !inProgress && pollCount > 0) return null; // triage not complete yet

  const kb    = research?.kb;
  const slack = research?.slack;
  const web   = research?.web;

  const totalFindings = (kb?.total || 0) + (slack?.total || 0) + (web?.total || 0);

  return (
    <Card className="border-indigo-200 dark:border-indigo-800 overflow-hidden mt-3">
      {/* Header */}
      <div className="px-4 py-2.5 bg-gradient-to-r from-indigo-50 to-violet-50 dark:from-indigo-950/40 dark:to-violet-950/40 border-b">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Search className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
            <span className="font-semibold text-sm text-indigo-800 dark:text-indigo-200">
              Research Squad
            </span>
            {synthesis ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-green-500" />
            ) : inProgress ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400" />
            ) : null}
          </div>
          <span className="text-xs text-muted-foreground">
            {totalFindings} finding{totalFindings !== 1 ? 's' : ''}
          </span>
        </div>
      </div>

      <div className="px-3 py-2 space-y-1">

        {/* ── Synthesis Summary ───────────────────────────────────────────── */}
        {synthesis ? (
          <div>
            <SectionHeader
              icon={Sparkles}
              label="Synthesis"
              count={synthesis.steps?.length || 0}
              color="text-violet-600"
              expanded={synthExpanded}
              onToggle={() => setSynthExpanded(e => !e)}
              loading={false}
              available={true}
            />
            {synthExpanded && (
              <div className="mx-3 mb-2 space-y-2">
                {/* Root cause */}
                <div className="bg-violet-50 dark:bg-violet-950/30 border border-violet-200 dark:border-violet-800 rounded-md px-3 py-2">
                  <p className="text-xs font-semibold text-violet-700 dark:text-violet-300 uppercase tracking-wide mb-1">Root Cause</p>
                  <p className="text-sm leading-relaxed">{synthesis.rootCause}</p>
                </div>

                {/* Confidence + ready indicator */}
                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs text-muted-foreground">Confidence</span>
                    <div className="w-20 h-2 rounded-full bg-gray-200 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${confColor(synthesis.confidence)}`}
                        style={{ width: `${Math.round(synthesis.confidence * 100)}%` }}
                      />
                    </div>
                    <span className={`text-xs font-mono font-semibold ${confLabel(synthesis.confidence).cls}`}>
                      {Math.round(synthesis.confidence * 100)}%
                    </span>
                  </div>
                  {synthesis.readyForResponse && (
                    <Badge variant="outline" className="text-xs text-green-700 bg-green-50 border-green-200 gap-1">
                      <CheckCircle2 className="h-3 w-3" />
                      Ready for response
                    </Badge>
                  )}
                </div>

                {/* Solution steps */}
                {synthesis.steps?.length > 0 && (
                  <div>
                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1">Resolution Steps</p>
                    <ol className="space-y-1">
                      {synthesis.steps.map((step, i) => (
                        <li key={i} className="flex items-start gap-2 text-sm">
                          <span className="text-xs font-mono text-muted-foreground mt-0.5 shrink-0">{i + 1}.</span>
                          <span>{step}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}

                {/* Gaps */}
                {synthesis.gaps?.length > 0 && synthesis.gaps[0] !== 'Synthesis model unavailable — using triage hypothesis only' && (
                  <div className="flex items-start gap-2 text-xs text-muted-foreground bg-muted/50 rounded-md px-2.5 py-1.5">
                    <AlertCircle className="h-3 w-3 mt-0.5 shrink-0 text-yellow-500" />
                    <span>Gaps: {synthesis.gaps.join('; ')}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : inProgress ? (
          <div className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Synthesising research findings…
          </div>
        ) : null}

        {/* ── KB Findings ─────────────────────────────────────────────────── */}
        {kb && (
          <div>
            <SectionHeader
              icon={Database}
              label="Knowledge Base"
              count={kb.total}
              color="text-blue-600"
              expanded={kbExpanded}
              onToggle={() => setKbExpanded(e => !e)}
              loading={false}
              available={kb.qdrantAvailable}
              unavailableReason={kb.message}
            />
            {kbExpanded && (
              <div className="mx-3 mb-1.5 space-y-1.5">
                {!kb.qdrantAvailable && (
                  <p className="text-xs text-muted-foreground italic px-1">{kb.message}</p>
                )}
                {kb.findings.length === 0 && kb.qdrantAvailable && (
                  <p className="text-xs text-muted-foreground italic px-1">{kb.message}</p>
                )}
                {kb.findings.slice(0, 4).map((f, i) => (
                  <div key={i} className="border rounded-md px-2.5 py-2 text-xs bg-muted/20">
                    <div className="flex items-center justify-between mb-0.5">
                      <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">SR {f.sourceSR}</span>
                      <div className="flex items-center gap-1.5">
                        <span className="text-muted-foreground">{f.source}</span>
                        <Badge variant="outline" className="text-xs px-1 py-0 h-4 font-mono">
                          {(f.score * 100).toFixed(0)}%
                        </Badge>
                      </div>
                    </div>
                    <p className="text-muted-foreground leading-relaxed line-clamp-3">{f.text}</p>
                    {f.author && <span className="text-muted-foreground/60 mt-0.5 block">— {f.author}</span>}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── Slack Findings ───────────────────────────────────────────────── */}
        {slack && (
          <div>
            <SectionHeader
              icon={MessageCircle}
              label="Slack"
              count={slack.total}
              color="text-purple-600"
              expanded={slackExpanded}
              onToggle={() => setSlackExpanded(e => !e)}
              loading={false}
              available={slack.slackAvailable}
            />
            {slackExpanded && (
              <div className="mx-3 mb-1.5 space-y-1.5">
                {!slack.slackAvailable && (
                  <p className="text-xs text-muted-foreground italic px-1">{slack.message}</p>
                )}
                {slack.findings.length === 0 && slack.slackAvailable && (
                  <p className="text-xs text-muted-foreground italic px-1">{slack.message}</p>
                )}
                {slack.findings.slice(0, 4).map((f, i) => (
                  <div key={i} className="border rounded-md px-2.5 py-2 text-xs bg-muted/20">
                    <div className="flex items-center justify-between mb-0.5">
                      <span className="font-semibold text-purple-700 dark:text-purple-400">#{f.channel}</span>
                      <div className="flex items-center gap-1.5">
                        <span className="text-muted-foreground">@{f.user}</span>
                        {f.url && (
                          <a href={f.url} target="_blank" rel="noreferrer" className="text-muted-foreground hover:text-primary">
                            <ExternalLink className="h-2.5 w-2.5" />
                          </a>
                        )}
                      </div>
                    </div>
                    <p className="text-muted-foreground leading-relaxed line-clamp-3">{f.text}</p>
                    {f.threadReplies.length > 0 && (
                      <div className="mt-1 pl-2 border-l-2 border-purple-200 dark:border-purple-700 space-y-0.5">
                        {f.threadReplies.slice(0, 2).map((r, j) => (
                          <p key={j} className="text-muted-foreground/70 line-clamp-2">↳ {r}</p>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── Web Findings ─────────────────────────────────────────────────── */}
        {web && (
          <div>
            <SectionHeader
              icon={Globe}
              label="Web"
              count={web.total}
              color="text-emerald-600"
              expanded={webExpanded}
              onToggle={() => setWebExpanded(e => !e)}
              loading={false}
              available={web.serpAvailable || web.total > 0}
            />
            {webExpanded && (
              <div className="mx-3 mb-1.5 space-y-1.5">
                {web.findings.length === 0 && (
                  <p className="text-xs text-muted-foreground italic px-1">{web.message}</p>
                )}
                {web.findings.slice(0, 5).map((f, i) => (
                  <div key={i} className="border rounded-md px-2.5 py-2 text-xs bg-muted/20">
                    <div className="flex items-start justify-between gap-2 mb-0.5">
                      <a
                        href={f.url}
                        target="_blank"
                        rel="noreferrer"
                        className="font-medium text-blue-600 hover:underline leading-tight line-clamp-1 flex-1"
                      >
                        {f.title}
                      </a>
                      {f.isOracleDomain && (
                        <Badge variant="outline" className="text-xs px-1 py-0 h-4 text-orange-700 border-orange-300 bg-orange-50 shrink-0">
                          oracle.com
                        </Badge>
                      )}
                    </div>
                    <p className="text-muted-foreground leading-relaxed line-clamp-2">{f.snippet}</p>
                    <span className="text-muted-foreground/50 mt-0.5 block">{f.domain}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

      </div>
    </Card>
  );
}
