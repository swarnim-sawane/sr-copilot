import { WifiOff, RefreshCw } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Button } from '@/components/ui/button';
import { useCapabilities } from '@/hooks/useCapabilities';
import { cn } from '@/lib/utils';

interface CapabilityBarProps {
  className?: string;
}

export function CapabilityBar({ className }: CapabilityBarProps) {
  const { caps, loading, refresh } = useCapabilities(60_000);

  if (loading || !caps) return null;

  const allOk = caps.groq && caps.bugdb && caps.ollama;

  // Don't render if everything is fine — only show when something is offline
  if (allOk) return null;

  return (
    <div className={cn(
      'flex items-center flex-wrap gap-x-3 gap-y-1 px-4 py-2 border-b border-border/40 bg-background/30 text-[11px]',
      className
    )}>
      <span className="text-muted-foreground flex items-center gap-1.5 font-medium tracking-wide uppercase">
        <WifiOff className="h-3 w-3 text-destructive/70" />
        Offline
      </span>

      <div className="flex items-center gap-2.5 font-medium">
        {!caps.groq && (
          <Tooltip>
            <TooltipTrigger><span className="text-destructive/80 hover:text-destructive transition-colors cursor-help decoration-dotted underline-offset-2 underline">Groq LLM</span></TooltipTrigger>
            <TooltipContent side="bottom">Groq API unreachable. Agent will fallback to local Ollama.</TooltipContent>
          </Tooltip>
        )}
        
        {!caps.ollama && (
          <Tooltip>
            <TooltipTrigger><span className="text-destructive/80 hover:text-destructive transition-colors cursor-help decoration-dotted underline-offset-2 underline">Ollama</span></TooltipTrigger>
            <TooltipContent side="bottom">Ollama not running locally. Agent will fallback to Groq.</TooltipContent>
          </Tooltip>
        )}

        {!caps.bugdb && (
          <Tooltip>
            <TooltipTrigger><span className="text-amber-500/80 hover:text-amber-400 transition-colors cursor-help decoration-dotted underline-offset-2 underline">BugDB</span></TooltipTrigger>
            <TooltipContent side="bottom">BugDB unreachable. Connect VPN for live telemetry (cached data still works).</TooltipContent>
          </Tooltip>
        )}
      </div>

      <Button
        variant="ghost"
        size="icon"
        className="ml-auto h-5 w-5 text-muted-foreground/60 hover:text-foreground hover:bg-muted"
        onClick={refresh}
        title="Re-check services"
      >
        <RefreshCw className="h-3 w-3" />
      </Button>
    </div>
  );
}
