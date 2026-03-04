import { useState } from "react";
import { FileText, Loader2, AlertCircle, CheckCircle2, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SRData } from "@/types/sr.types";
import { cn } from "@/lib/utils";

interface SRBadgeProps {
  srData: SRData | null;
  isLoading?: boolean;
  onExtract?: () => void;
  extracting?: boolean;
}

export const SRBadge = ({ srData, isLoading, onExtract, extracting }: SRBadgeProps) => {
  if (!srData && !isLoading && !extracting) {
    return (
      <div className="m-4 p-4 border-2 border-dashed border-border rounded-lg bg-secondary/30">
        <div className="flex flex-col items-center justify-center text-center gap-3">
          <FileText className="w-8 h-8 text-muted-foreground" />
          <div>
            <p className="text-sm font-medium text-foreground">No SR Loaded</p>
            <p className="text-xs text-muted-foreground mt-1">
              Navigate to an SR page and click extract
            </p>
          </div>
          {onExtract && (
            <Button 
              onClick={onExtract}
              className="w-full bg-oracle hover:bg-oracle/90"
              size="sm"
            >
              <Download className="w-4 h-4 mr-2" />
              Extract SR from Page
            </Button>
          )}
        </div>
      </div>
    );
  }

  if (extracting) {
    return (
      <div className="m-4 p-3 bg-oracle/10 border border-oracle/30 rounded-lg">
        <div className="flex items-center gap-3">
          <Loader2 className="w-5 h-5 text-oracle animate-spin" />
          <div className="flex-1">
            <p className="text-sm font-medium text-foreground">Extracting SR Data...</p>
            <p className="text-xs text-muted-foreground">Reading page content</p>
          </div>
        </div>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="m-4 p-3 bg-secondary/50 border border-border rounded-lg">
        <div className="flex items-center gap-3">
          <Loader2 className="w-5 h-5 text-muted-foreground animate-spin" />
          <div className="flex-1">
            <p className="text-sm font-medium text-foreground">Loading SR...</p>
          </div>
        </div>
      </div>
    );
  }

  if (!srData) return null;

  const getSeverityColor = (severity?: string) => {
    const sev = severity?.toLowerCase();
    if (sev?.includes("1") || sev?.includes("critical")) return "text-red-500 bg-red-500/10 border-red-500/30";
    if (sev?.includes("2") || sev?.includes("high")) return "text-orange-500 bg-orange-500/10 border-orange-500/30";
    if (sev?.includes("3") || sev?.includes("medium")) return "text-yellow-500 bg-yellow-500/10 border-yellow-500/30";
    return "text-blue-500 bg-blue-500/10 border-blue-500/30";
  };

  const getStatusColor = (status?: string) => {
    const stat = status?.toLowerCase();
    if (stat?.includes("closed") || stat?.includes("resolved")) return "text-green-500 bg-green-500/10 border-green-500/30";
    if (stat?.includes("open") || stat?.includes("active")) return "text-oracle bg-oracle/10 border-oracle/30";
    if (stat?.includes("pending")) return "text-yellow-500 bg-yellow-500/10 border-yellow-500/30";
    return "text-muted-foreground bg-secondary border-border";
  };

  return (
    <div className="m-4 p-4 bg-gradient-to-r from-oracle/5 to-accent/5 border border-oracle/20 rounded-lg">
      {/* SR Number */}
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <CheckCircle2 className="w-5 h-5 text-oracle" />
          <h3 className="font-semibold text-lg text-foreground">{srData.sr_number}</h3>
        </div>
        {onExtract && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onExtract}
            className="h-7 text-xs"
          >
            <Download className="w-3 h-3 mr-1" />
            Re-extract
          </Button>
        )}
      </div>

      {/* Status Row */}
      <div className="flex flex-wrap gap-2 mb-2">
        {srData.severity && (
          <span className={cn("text-xs px-2 py-1 rounded border font-medium", getSeverityColor(srData.severity))}>
            {srData.severity}
          </span>
        )}
        {srData.status && (
          <span className={cn("text-xs px-2 py-1 rounded border font-medium", getStatusColor(srData.status))}>
            {srData.status}
          </span>
        )}
      </div>

      {/* Title */}
      {srData.title && (
        <p className="text-sm text-foreground font-medium line-clamp-2 mb-2">
          {srData.title}
        </p>
      )}

      {/* Metadata Grid */}
      <div className="grid grid-cols-2 gap-2 text-xs">
        {srData.product && (
          <div>
            <span className="text-muted-foreground">Product:</span>
            <span className="ml-1 text-foreground font-medium">{srData.product}</span>
          </div>
        )}
        {srData.created_date && (
          <div>
            <span className="text-muted-foreground">Created:</span>
            <span className="ml-1 text-foreground font-medium">
              {new Date(srData.created_date).toLocaleDateString()}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
