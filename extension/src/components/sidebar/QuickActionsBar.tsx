import { RefreshCw, Download, Share2, FileText, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

interface QuickActionsBarProps {
  onRefresh?: () => void;
  onExport?: () => void;
  onShare?: () => void;
  onGenerateRunbook?: () => void;
  isLoading?: boolean;
  disabled?: boolean;
}

export const QuickActionsBar = ({
  onRefresh,
  onExport,
  onShare,
  onGenerateRunbook,
  isLoading,
  disabled,
}: QuickActionsBarProps) => {
  const actions = [
    {
      icon: RefreshCw,
      label: "Re-analyze SR",
      onClick: onRefresh,
      className: isLoading ? "animate-spin" : "",
    },
    {
      icon: Download,
      label: "Export Analysis",
      onClick: onExport,
    },
    {
      icon: FileText,
      label: "Generate Runbook",
      onClick: onGenerateRunbook,
    },
    {
      icon: Share2,
      label: "Share",
      onClick: onShare,
    },
  ];

  return (
    <div className="flex items-center justify-center gap-1 p-2 border-t border-border bg-card/50">
      {actions.map((action, i) => (
        <Tooltip key={i}>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              onClick={action.onClick}
              disabled={disabled || isLoading}
              className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground hover:bg-secondary"
            >
              <action.icon className={`w-4 h-4 ${action.className || ""}`} />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" className="text-xs">
            {action.label}
          </TooltipContent>
        </Tooltip>
      ))}
    </div>
  );
};
