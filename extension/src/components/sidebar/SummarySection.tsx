import { useState } from "react";
import { ChevronDown, ChevronRight, Sparkles, RefreshCw, Copy, Check } from "lucide-react";
import { Button } from "@/components/ui/button";

interface SummarySectionProps {
  summary: string | null;
  isLoading?: boolean;
  onRegenerate?: () => void;
}

export const SummarySection = ({ summary, isLoading, onRegenerate }: SummarySectionProps) => {
  const [isExpanded, setIsExpanded] = useState(true);
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (summary) {
      await navigator.clipboard.writeText(summary);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className="section-card">
      <button
        onClick={() => setIsExpanded(!isExpanded)}
        className="w-full flex items-center justify-between p-3 hover:bg-secondary/50 transition-colors"
      >
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-md bg-accent/20 flex items-center justify-center">
            <Sparkles className="w-3.5 h-3.5 text-accent" />
          </div>
          <span className="text-sm font-medium">AI Summary</span>
          {isLoading && (
            <span className="text-xs text-muted-foreground animate-pulse">
              Analyzing...
            </span>
          )}
        </div>
        {isExpanded ? (
          <ChevronDown className="w-4 h-4 text-muted-foreground" />
        ) : (
          <ChevronRight className="w-4 h-4 text-muted-foreground" />
        )}
      </button>

      {isExpanded && (
        <div className="px-3 pb-3 animate-fade-in">
          {isLoading ? (
            <div className="space-y-2">
              <div className="h-4 bg-muted animate-shimmer rounded" />
              <div className="h-4 bg-muted animate-shimmer rounded w-5/6" />
              <div className="h-4 bg-muted animate-shimmer rounded w-4/6" />
              <div className="h-4 bg-muted animate-shimmer rounded w-5/6" />
            </div>
          ) : summary ? (
            <div className="space-y-3">
              <div className="text-sm text-secondary-foreground leading-relaxed whitespace-pre-wrap bg-secondary/50 rounded-lg p-3">
                {summary}
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleCopy}
                  className="h-7 text-xs text-muted-foreground hover:text-foreground"
                >
                  {copied ? (
                    <Check className="w-3 h-3 mr-1 text-success" />
                  ) : (
                    <Copy className="w-3 h-3 mr-1" />
                  )}
                  {copied ? 'Copied' : 'Copy'}
                </Button>
                {onRegenerate && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={onRegenerate}
                    className="h-7 text-xs text-muted-foreground hover:text-foreground"
                  >
                    <RefreshCw className="w-3 h-3 mr-1" />
                    Regenerate
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground italic">
              No summary available. Extract an SR to generate analysis.
            </p>
          )}
        </div>
      )}
    </div>
  );
};
