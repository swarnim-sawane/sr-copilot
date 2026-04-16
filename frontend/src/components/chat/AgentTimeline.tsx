import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  CheckCircle2, Circle, Loader2, ChevronDown,
  Search, Brain, Zap, AlertCircle, Lightbulb
} from 'lucide-react';
import { useState } from 'react';
import type { AgentExecutionState, AgentStepEvent } from '@/types/sr.types';

interface AgentTimelineProps {
  state: AgentExecutionState;
}

function StepIcon({ step }: { step: AgentStepEvent }) {
  if (step.type === 'step_complete') {
    return <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />;
  }
  return <Loader2 className="h-4 w-4 text-blue-500 animate-spin shrink-0" />;
}

function PendingIcon() {
  return <Circle className="h-4 w-4 text-muted-foreground/40 shrink-0" />;
}

function getToolIcon(tool?: string) {
  if (!tool) return <Brain className="h-3.5 w-3.5" />;
  if (tool.includes('search') || tool.includes('retrieve')) return <Search className="h-3.5 w-3.5" />;
  if (tool.includes('analyze')) return <Zap className="h-3.5 w-3.5" />;
  return <Brain className="h-3.5 w-3.5" />;
}

export default function AgentTimeline({ state }: AgentTimelineProps) {
  const [expanded, setExpanded] = useState(true);
  const { plan, steps, findings, confidence, isRunning } = state;

  if (!plan && steps.length === 0) return null;

  // Build step display list: merge plan steps with actual step events
  const planSteps = plan?.steps ?? [];
  const completedIndices = new Set(
    steps.filter(s => s.type === 'step_complete').map(s => s.stepIndex)
  );
  const activeStep = steps.find(s => s.type === 'step_start' && !completedIndices.has(s.stepIndex));

  const confidencePercent = Math.round(confidence * 100);
  const confidenceColor = confidence >= 0.7 ? 'text-emerald-500' : confidence >= 0.4 ? 'text-amber-500' : 'text-red-400';

  return (
    <div className="mx-2 mb-3">
      <Collapsible open={expanded} onOpenChange={setExpanded}>
        <CollapsibleTrigger className="flex items-center gap-2 w-full py-2 px-3 rounded-lg bg-muted/50 hover:bg-muted/80 transition-colors">
          <div className="flex items-center gap-2 flex-1 min-w-0">
            {isRunning ? (
              <Loader2 className="h-4 w-4 text-blue-500 animate-spin shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
            )}
            <span className="text-sm font-medium truncate">
              {isRunning ? 'Agent working...' : 'Agent complete'}
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {/* Confidence badge */}
            <Badge
              variant="outline"
              className={cn('text-xs font-mono', confidenceColor)}
            >
              {confidencePercent}% confident
            </Badge>

            {/* Findings count */}
            {findings.length > 0 && (
              <Badge variant="secondary" className="text-xs">
                {findings.length} finding{findings.length !== 1 ? 's' : ''}
              </Badge>
            )}

            {/* Steps progress */}
            <span className="text-xs text-muted-foreground">
              {completedIndices.size}/{planSteps.length || steps.length} steps
            </span>

            <ChevronDown className={cn(
              'h-4 w-4 text-muted-foreground transition-transform',
              expanded && 'rotate-180'
            )} />
          </div>
        </CollapsibleTrigger>

        <CollapsibleContent>
          <div className="mt-2 space-y-1 pl-2">
            {/* Confidence bar */}
            <div className="flex items-center gap-2 px-2 py-1">
              <span className="text-xs text-muted-foreground w-20">Confidence</span>
              <Progress value={confidencePercent} className="h-1.5 flex-1" />
              <span className={cn('text-xs font-mono w-8 text-right', confidenceColor)}>
                {confidencePercent}%
              </span>
            </div>

            {/* Step timeline */}
            <div className="space-y-0.5">
              {planSteps.map((stepName, idx) => {
                const completedStep = steps.find(
                  s => s.type === 'step_complete' && s.stepIndex === idx
                );
                const isActive = activeStep?.stepIndex === idx;
                const isPending = !completedStep && !isActive;

                return (
                  <div
                    key={idx}
                    className={cn(
                      'flex items-center gap-2 px-2 py-1.5 rounded-md text-sm',
                      isActive && 'bg-blue-500/10',
                      completedStep && 'opacity-70'
                    )}
                  >
                    {completedStep ? (
                      <StepIcon step={completedStep} />
                    ) : isActive ? (
                      <StepIcon step={activeStep} />
                    ) : (
                      <PendingIcon />
                    )}

                    <div className="flex items-center gap-1.5 flex-1 min-w-0">
                      {(completedStep?.tool || activeStep?.tool) && (
                        <span className="text-muted-foreground">
                          {getToolIcon(completedStep?.tool || activeStep?.tool)}
                        </span>
                      )}
                      <span className={cn(
                        'truncate',
                        isPending && 'text-muted-foreground'
                      )}>
                        {isActive ? (activeStep.name || stepName) : stepName}
                      </span>
                    </div>

                    {completedStep?.duration && (
                      <span className="text-xs text-muted-foreground shrink-0">
                        {completedStep.duration > 1000
                          ? `${(completedStep.duration / 1000).toFixed(1)}s`
                          : `${completedStep.duration}ms`}
                      </span>
                    )}

                    {completedStep?.resultSummary && (
                      <span className="text-xs text-muted-foreground truncate max-w-[200px] shrink-0">
                        {completedStep.resultSummary}
                      </span>
                    )}
                  </div>
                );
              })}

              {/* Show extra steps beyond plan (dynamic ReAct iterations) */}
              {steps
                .filter(s => s.stepIndex >= planSteps.length)
                .filter(s => s.type === 'step_start')
                .map((step) => {
                  const completed = steps.find(
                    s => s.type === 'step_complete' && s.stepIndex === step.stepIndex
                  );
                  return (
                    <div
                      key={`extra-${step.stepIndex}`}
                      className={cn(
                        'flex items-center gap-2 px-2 py-1.5 rounded-md text-sm',
                        !completed && 'bg-blue-500/10'
                      )}
                    >
                      {completed ? (
                        <StepIcon step={completed} />
                      ) : (
                        <StepIcon step={step} />
                      )}
                      <span className="text-muted-foreground">
                        {getToolIcon(step.tool)}
                      </span>
                      <span className="truncate flex-1">{step.name}</span>
                      {completed?.duration && (
                        <span className="text-xs text-muted-foreground">
                          {completed.duration > 1000
                            ? `${(completed.duration / 1000).toFixed(1)}s`
                            : `${completed.duration}ms`}
                        </span>
                      )}
                    </div>
                  );
                })}
            </div>

            {/* Findings */}
            {findings.length > 0 && (
              <div className="mt-2 space-y-1 border-t pt-2">
                <div className="flex items-center gap-1.5 px-2">
                  <Lightbulb className="h-3.5 w-3.5 text-amber-500" />
                  <span className="text-xs font-medium text-muted-foreground">Key Findings</span>
                </div>
                {findings.map((finding, i) => (
                  <div
                    key={i}
                    className="flex items-start gap-2 px-2 py-1 text-xs"
                  >
                    <AlertCircle className="h-3 w-3 text-blue-400 mt-0.5 shrink-0" />
                    <span className="text-foreground/80">{finding.fact}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}
