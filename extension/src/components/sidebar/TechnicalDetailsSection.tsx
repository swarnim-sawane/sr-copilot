import { useState } from "react";
import { ChevronDown, ChevronRight, Code, AlertCircle, Package, Calendar } from "lucide-react";
import { SRData } from "@/types/sr.types";

interface TechnicalDetailsSectionProps {
  srData: SRData | null;
  errorCodes?: string[];
}

export const TechnicalDetailsSection = ({ srData, errorCodes = [] }: TechnicalDetailsSectionProps) => {
  const [isExpanded, setIsExpanded] = useState(false);

  if (!srData) return null;

  // Extract error codes from problem description
  const extractedErrors = srData.problem_description?.match(/ORA-\d+|SP\d-\d+|BUG\d+|REG\d+/gi) || [];
  const allErrors = [...new Set([...errorCodes, ...extractedErrors])];

  return (
    <div className="section-card">
      <button
        onClick={() => setIsExpanded(!isExpanded)}
        className="w-full flex items-center justify-between p-3 hover:bg-secondary/50 transition-colors"
      >
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-md bg-warning/20 flex items-center justify-center">
            <Code className="w-3.5 h-3.5 text-warning" />
          </div>
          <span className="text-sm font-medium">Technical Details</span>
        </div>
        {isExpanded ? (
          <ChevronDown className="w-4 h-4 text-muted-foreground" />
        ) : (
          <ChevronRight className="w-4 h-4 text-muted-foreground" />
        )}
      </button>

      {isExpanded && (
        <div className="px-3 pb-3 animate-fade-in space-y-3">
          {/* Product & Category */}
          <div className="grid grid-cols-2 gap-2">
            {srData.product && (
              <div className="p-2 bg-secondary/30 rounded-md">
                <div className="flex items-center gap-1.5 text-muted-foreground mb-1">
                  <Package className="w-3 h-3" />
                  <span className="text-xs">Product</span>
                </div>
                <p className="text-sm font-mono text-foreground">{srData.product}</p>
              </div>
            )}
            {srData.category && (
              <div className="p-2 bg-secondary/30 rounded-md">
                <div className="text-xs text-muted-foreground mb-1">Category</div>
                <p className="text-sm text-foreground">{srData.category}</p>
              </div>
            )}
          </div>

          {/* Error Codes */}
          {allErrors.length > 0 && (
            <div className="p-2 bg-destructive/10 border border-destructive/20 rounded-md">
              <div className="flex items-center gap-1.5 text-destructive mb-2">
                <AlertCircle className="w-3.5 h-3.5" />
                <span className="text-xs font-medium">Error Codes</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {allErrors.map((code, i) => (
                  <span
                    key={i}
                    className="px-2 py-0.5 bg-destructive/20 text-destructive text-xs font-mono rounded"
                  >
                    {code}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Dates */}
          <div className="grid grid-cols-2 gap-2">
            {srData.created_date && (
              <div className="p-2 bg-secondary/30 rounded-md">
                <div className="flex items-center gap-1.5 text-muted-foreground mb-1">
                  <Calendar className="w-3 h-3" />
                  <span className="text-xs">Created</span>
                </div>
                <p className="text-xs font-mono text-foreground">
                  {new Date(srData.created_date).toLocaleString()}
                </p>
              </div>
            )}
            {srData.updated_date && (
              <div className="p-2 bg-secondary/30 rounded-md">
                <div className="text-xs text-muted-foreground mb-1">Last Updated</div>
                <p className="text-xs font-mono text-foreground">
                  {new Date(srData.updated_date).toLocaleString()}
                </p>
              </div>
            )}
          </div>

          {/* Owner & Contact */}
          {(srData.owner || srData.contact) && (
            <div className="grid grid-cols-2 gap-2">
              {srData.owner && (
                <div className="p-2 bg-secondary/30 rounded-md">
                  <div className="text-xs text-muted-foreground mb-1">Owner</div>
                  <p className="text-sm text-foreground truncate">{srData.owner}</p>
                </div>
              )}
              {srData.contact && (
                <div className="p-2 bg-secondary/30 rounded-md">
                  <div className="text-xs text-muted-foreground mb-1">Contact</div>
                  <p className="text-sm text-foreground truncate">{srData.contact}</p>
                </div>
              )}
            </div>
          )}

          {/* Problem Description Preview */}
          {srData.problem_description && (
            <div className="p-2 bg-secondary/30 rounded-md">
              <div className="text-xs text-muted-foreground mb-1">Problem Description</div>
              <p className="text-xs text-secondary-foreground line-clamp-4 whitespace-pre-wrap">
                {srData.problem_description}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
