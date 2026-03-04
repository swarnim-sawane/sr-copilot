import { FileText, ExternalLink, Clock } from "lucide-react";
import { SRData } from "@/types/sr.types";

interface SRBadgeProps {
  srData: SRData | null;
  isLoading?: boolean;
}

const getSeverityColor = (severity: string | null) => {
  if (!severity) return 'bg-muted text-muted-foreground';
  const level = severity.charAt(0);
  switch (level) {
    case '1': return 'bg-destructive/20 text-destructive border-destructive/30';
    case '2': return 'bg-warning/20 text-warning border-warning/30';
    case '3': return 'bg-info/20 text-info border-info/30';
    case '4': return 'bg-success/20 text-success border-success/30';
    default: return 'bg-muted text-muted-foreground';
  }
};

const getStatusColor = (status: string | null) => {
  if (!status) return 'bg-muted text-muted-foreground';
  const lower = status.toLowerCase();
  if (lower.includes('resolved') || lower.includes('closed')) {
    return 'bg-success/20 text-success border-success/30';
  }
  if (lower.includes('progress') || lower.includes('working')) {
    return 'bg-info/20 text-info border-info/30';
  }
  if (lower.includes('pending') || lower.includes('waiting')) {
    return 'bg-warning/20 text-warning border-warning/30';
  }
  return 'bg-muted text-muted-foreground border-border';
};

export const SRBadge = ({ srData, isLoading }: SRBadgeProps) => {
  if (isLoading) {
    return (
      <div className="p-4 border-b border-border">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-muted animate-pulse" />
          <div className="flex-1 space-y-2">
            <div className="h-4 w-32 bg-muted animate-pulse rounded" />
            <div className="h-3 w-48 bg-muted animate-pulse rounded" />
          </div>
        </div>
      </div>
    );
  }

  if (!srData) {
    return (
      <div className="p-4 border-b border-border">
        <div className="flex items-center gap-3 text-muted-foreground">
          <div className="w-10 h-10 rounded-lg bg-secondary flex items-center justify-center">
            <FileText className="w-5 h-5" />
          </div>
          <div>
            <p className="text-sm font-medium">No SR Detected</p>
            <p className="text-xs">Navigate to an Oracle SR page</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 border-b border-border animate-fade-in">
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-lg bg-primary/20 border border-primary/30 flex items-center justify-center flex-shrink-0">
          <FileText className="w-5 h-5 text-primary" />
        </div>
        
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="font-mono text-sm font-semibold text-foreground truncate">
              {srData.sr_number}
            </h2>
            <a 
              href={srData.url} 
              target="_blank" 
              rel="noopener noreferrer"
              className="text-muted-foreground hover:text-accent transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
          
          <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">
            {srData.title || 'No title available'}
          </p>
          
          <div className="flex items-center gap-2 mt-2 flex-wrap">
            {srData.severity && (
              <span className={`status-badge border ${getSeverityColor(srData.severity)}`}>
                SEV-{srData.severity.charAt(0)}
              </span>
            )}
            
            {srData.status && (
              <span className={`status-badge border ${getStatusColor(srData.status)}`}>
                {srData.status}
              </span>
            )}
            
            {srData.updated_date && (
              <span className="status-badge bg-secondary text-muted-foreground">
                <Clock className="w-3 h-3" />
                {new Date(srData.updated_date).toLocaleDateString()}
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
