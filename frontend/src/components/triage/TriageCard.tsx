/**
 * TriageCard.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Displays the Triage Agent's structured first-read of an SR.
 * Shows a loading skeleton while the agent is running (< 30s expected).
 * Surfaces: error codes, affected component, hypothesis, confidence, severity.
 */

import { useEffect, useState } from 'react';
import { Sparkles, AlertCircle, CheckCircle2, Clock, ChevronDown, ChevronUp, Bug } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

// ── Types ─────────────────────────────────────────────────────────────────────
interface TriageResult {
  errorCodes: string[];
  affectedComponent: string;
  severityAssessment: 'P1' | 'P2' | 'P3' | 'P4';
  severityReason: string;
  hypothesis: string;
  confidence: number;
  researchQueries: { kb: string; slack: string; web: string };
  suggestedNextSteps: string[];
  customerEnvironment: { version?: string; platform?: string; cloudOrOnPrem: string };
}

interface BugResult {
  knownBugs: Array<{
    bugId: number; title: string; status: string; severity: string;
    fixRelease: string | null; confidence: number;
  }>;
  topRecommendation: string | null;
  bugDbAvailable: boolean;
}

interface TriageCardProps {
  srNumber: string;
}

// ── API helpers ───────────────────────────────────────────────────────────────
const API = import.meta.env.VITE_API_URL || 'http://localhost:3000';

async function fetchTriage(srNumber: string) {
  const r = await fetch(`${API}/api/sr/${srNumber}/triage`);
  return r.json();
}

async function fetchBugs(srNumber: string) {
  const r = await fetch(`${API}/api/sr/${srNumber}/bugs`);
  return r.json();
}

// ── Severity colours ──────────────────────────────────────────────────────────
const SEV_COLOR: Record<string, string> = {
  P1: 'bg-red-100 text-red-800 border-red-200',
  P2: 'bg-orange-100 text-orange-800 border-orange-200',
  P3: 'bg-yellow-100 text-yellow-800 border-yellow-200',
  P4: 'bg-green-100 text-green-800 border-green-200',
};

const CONF_COLOR = (c: number) => {
  if (c >= 0.75) return 'bg-green-500';
  if (c >= 0.5)  return 'bg-yellow-400';
  return 'bg-red-400';
};

// ── Component ─────────────────────────────────────────────────────────────────
export function TriageCard({ srNumber }: TriageCardProps) {
  const [triage, setTriage]       = useState<TriageResult | null>(null);
  const [bugs, setBugs]           = useState<BugResult | null>(null);
  const [loading, setLoading]     = useState(true);
  const [expanded, setExpanded]   = useState(true);
  const [pollCount, setPollCount] = useState(0);

  // Poll every 3s for up to 60s waiting for triage to complete
  useEffect(() => {
    let cancelled = false;
    let attempts = 0;
    const MAX_ATTEMPTS = 20;

    const poll = async () => {
      if (cancelled) return;
      try {
        const [triageRes, bugsRes] = await Promise.all([
          fetchTriage(srNumber),
          fetchBugs(srNumber),
        ]);

        if (triageRes.available) {
          setTriage(triageRes.triage);
          setLoading(false);
        }
        if (bugsRes.available) setBugs(bugsRes.bugs);

        attempts++;
        setPollCount(attempts);

        if (!triageRes.available && attempts < MAX_ATTEMPTS) {
          setTimeout(poll, 3000);
        } else if (attempts >= MAX_ATTEMPTS) {
          setLoading(false); // give up — show "still working" state
        }
      } catch {
        attempts++;
        if (attempts < MAX_ATTEMPTS) setTimeout(poll, 3000);
        else setLoading(false);
      }
    };

    poll();
    return () => { cancelled = true; };
  }, [srNumber]);

  // ── Loading state ──────────────────────────────────────────────────────────
  if (loading && !triage) {
    return (
      <Card className="p-4 border-blue-200 bg-blue-50 dark:bg-blue-950/30">
        <div className="flex items-center gap-3">
          <div className="animate-spin rounded-full h-5 w-5 border-2 border-blue-500 border-t-transparent" />
          <div>
            <p className="text-sm font-semibold text-blue-700 dark:text-blue-300">
              Triage Agent working…
            </p>
            <p className="text-xs text-blue-500 mt-0.5">
              Analysing SR, extracting error codes, building hypothesis
              {pollCount > 0 && ` (${pollCount * 3}s elapsed)`}
            </p>
          </div>
        </div>
      </Card>
    );
  }

  // ── No result after timeout ────────────────────────────────────────────────
  if (!triage) {
    return (
      <Card className="p-4 border-yellow-200 bg-yellow-50 dark:bg-yellow-950/30">
        <div className="flex items-center gap-2 text-yellow-700 dark:text-yellow-300">
          <Clock className="h-4 w-4" />
          <p className="text-sm font-medium">Triage still in progress — check back shortly</p>
        </div>
      </Card>
    );
  }

  // ── Full triage card ───────────────────────────────────────────────────────
  const confPct = Math.round(triage.confidence * 100);

  return (
    <Card className="border-purple-200 dark:border-purple-800 overflow-hidden">
      {/* Header */}
      <div
        className="flex items-center justify-between px-4 py-3 bg-gradient-to-r from-purple-50 to-blue-50 dark:from-purple-950/40 dark:to-blue-950/40 cursor-pointer"
        onClick={() => setExpanded(e => !e)}
      >
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-purple-600 dark:text-purple-400" />
          <span className="font-semibold text-sm text-purple-800 dark:text-purple-200">
            Triage Agent — First Read
          </span>
          <Badge
            variant="outline"
            className={`text-xs font-mono ${SEV_COLOR[triage.severityAssessment] || ''}`}
          >
            {triage.severityAssessment}
          </Badge>
        </div>
        <div className="flex items-center gap-3">
          {/* Confidence bar */}
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-muted-foreground">Confidence</span>
            <div className="w-16 h-2 rounded-full bg-gray-200 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${CONF_COLOR(triage.confidence)}`}
                style={{ width: `${confPct}%` }}
              />
            </div>
            <span className="text-xs font-mono font-semibold">{confPct}%</span>
          </div>
          {expanded ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
        </div>
      </div>

      {expanded && (
        <div className="px-4 py-3 space-y-3">

          {/* Hypothesis */}
          <div>
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1">
              Root-cause hypothesis
            </p>
            <p className="text-sm leading-relaxed">{triage.hypothesis}</p>
          </div>

          {/* Error codes */}
          {triage.errorCodes.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1">
                Error codes detected
              </p>
              <div className="flex flex-wrap gap-1.5">
                {triage.errorCodes.map(code => (
                  <Badge key={code} variant="outline" className="text-xs font-mono bg-red-50 text-red-700 border-red-200">
                    {code}
                  </Badge>
                ))}
              </div>
            </div>
          )}

          {/* Affected component + environment */}
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-0.5">
                Affected component
              </p>
              <p className="font-medium">{triage.affectedComponent}</p>
            </div>
            {triage.customerEnvironment.version && (
              <div>
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-0.5">
                  Customer version
                </p>
                <p className="font-medium font-mono">{triage.customerEnvironment.version}</p>
              </div>
            )}
          </div>

          {/* Severity reason */}
          {triage.severityReason && (
            <div className="flex items-start gap-2 text-xs text-muted-foreground bg-muted/50 rounded-md px-3 py-2">
              <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
              <span>{triage.severityReason}</span>
            </div>
          )}

          {/* Suggested next steps */}
          {triage.suggestedNextSteps.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1">
                Suggested next steps
              </p>
              <ul className="space-y-1">
                {triage.suggestedNextSteps.map((step, i) => (
                  <li key={i} className="flex items-start gap-2 text-sm">
                    <CheckCircle2 className="h-3.5 w-3.5 text-green-500 mt-0.5 shrink-0" />
                    <span>{step}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Bug correlation results */}
          {bugs && bugs.knownBugs.length > 0 && (
            <div className="border-t pt-3">
              <div className="flex items-center gap-1.5 mb-2">
                <Bug className="h-4 w-4 text-orange-500" />
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                  Bug Correlation — {bugs.knownBugs.length} match{bugs.knownBugs.length !== 1 ? 'es' : ''}
                </p>
              </div>

              {bugs.topRecommendation && (
                <div className="text-sm bg-orange-50 dark:bg-orange-950/30 border border-orange-200 rounded-md px-3 py-2 mb-2">
                  {bugs.topRecommendation}
                </div>
              )}

              <div className="space-y-1.5">
                {bugs.knownBugs.slice(0, 3).map(bug => (
                  <div key={bug.bugId} className="flex items-center justify-between text-xs bg-muted/40 rounded px-2.5 py-1.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono font-semibold text-orange-700 dark:text-orange-400 shrink-0">
                        #{bug.bugId}
                      </span>
                      <span className="truncate text-muted-foreground">{bug.title}</span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 ml-2">
                      <Badge variant="outline" className="text-xs">{bug.status}</Badge>
                      {bug.fixRelease && (
                        <Badge variant="outline" className="text-xs text-green-700 border-green-300 bg-green-50">
                          Fixed in {bug.fixRelease}
                        </Badge>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
