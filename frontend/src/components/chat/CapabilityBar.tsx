import { Cpu, Database, Wifi, WifiOff, RefreshCw } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Button } from '@/components/ui/button';
import { useCapabilities } from '@/hooks/useCapabilities';
import { cn } from '@/lib/utils';

function Indicator({ ok, label, tooltip }: { ok: boolean; label: string; tooltip: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={cn(
          'flex items-center gap-1 text-xs px-1.5 py-0.5 rounded',
          ok
            ? 'text-green-700 dark:text-green-400 bg-green-50 dark:bg-green-950/40'
            : 'text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40'
        )}>
          {ok
            ? <Wifi className="h-3 w-3" />
            : <WifiOff className="h-3 w-3" />}
          {label}
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom">{tooltip}</TooltipContent>
    </Tooltip>
  );
}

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
      'flex items-center gap-2 px-3 py-1.5 border-b text-xs',
      'bg-amber-50/60 dark:bg-amber-950/20 border-amber-200 dark:border-amber-800/40',
      className
    )}>
      <span className="text-amber-700 dark:text-amber-400 font-medium">Services:</span>

      {!caps.groq && (
        <Indicator
          ok={false}
          label="Groq"
          tooltip="Groq API unreachable — VPN active? LLM will use Ollama."
        />
      )}
      {caps.groq && (
        <Indicator ok label="Groq" tooltip="Groq API available" />
      )}

      {!caps.ollama && (
        <Indicator
          ok={false}
          label="Ollama"
          tooltip="Ollama not running locally. Start Ollama or disable VPN to use Groq."
        />
      )}

      {!caps.bugdb && (
        <Indicator
          ok={false}
          label="BugDB"
          tooltip="BugDB unreachable — connect VPN for live bug data. Cached bugs still available."
        />
      )}

      {!caps.groq && !caps.ollama && (
        <span className="text-red-600 dark:text-red-400 font-medium ml-1">
          No LLM available — chat disabled
        </span>
      )}

      <Button
        variant="ghost"
        size="sm"
        className="ml-auto h-5 w-5 p-0 text-muted-foreground hover:text-foreground"
        onClick={refresh}
        title="Re-check services"
      >
        <RefreshCw className="h-3 w-3" />
      </Button>
    </div>
  );
}
