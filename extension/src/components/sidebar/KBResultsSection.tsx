import { useState } from "react";
import { ChevronDown, ChevronRight, BookOpen, ExternalLink, FileText, Clock } from "lucide-react";
import { KBLink } from "@/types/sr.types";

interface KBResultsSectionProps {
  kbLinks: KBLink[];
  isLoading?: boolean;
  searchQuery?: string;
  onSearch?: (query: string) => Promise<void>; // add
}

export const KBResultsSection = ({ kbLinks, isLoading, searchQuery }: KBResultsSectionProps) => {
  const [isExpanded, setIsExpanded] = useState(true);

  const getTypeIcon = (type?: string) => {
    if (!type) return <FileText className="w-3.5 h-3.5" />;
    const lower = type.toLowerCase();
    if (lower.includes('article')) return <FileText className="w-3.5 h-3.5" />;
    if (lower.includes('doc')) return <BookOpen className="w-3.5 h-3.5" />;
    return <FileText className="w-3.5 h-3.5" />;
  };

  return (
    <div className="section-card">
      <button
        onClick={() => setIsExpanded(!isExpanded)}
        className="w-full flex items-center justify-between p-3 hover:bg-secondary/50 transition-colors"
      >
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-md bg-info/20 flex items-center justify-center">
            <BookOpen className="w-3.5 h-3.5 text-info" />
          </div>
          <span className="text-sm font-medium">KB Articles</span>
          {kbLinks.length > 0 && (
            <span className="text-xs text-muted-foreground bg-secondary px-1.5 py-0.5 rounded">
              {kbLinks.length}
            </span>
          )}
          {isLoading && (
            <span className="text-xs text-muted-foreground animate-pulse">
              Searching...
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
          {searchQuery && (
            <div className="mb-3 p-2 bg-secondary/50 rounded-md">
              <p className="text-xs text-muted-foreground">
                <span className="font-medium">Query:</span> {searchQuery}
              </p>
            </div>
          )}

          {isLoading ? (
            <div className="space-y-2">
              {[1, 2, 3].map((i) => (
                <div key={i} className="p-2 rounded-md bg-secondary/30">
                  <div className="h-4 bg-muted animate-shimmer rounded w-3/4 mb-2" />
                  <div className="h-3 bg-muted animate-shimmer rounded w-1/2" />
                </div>
              ))}
            </div>
          ) : kbLinks.length > 0 ? (
            <div className="space-y-2 max-h-64 overflow-y-auto scrollbar-thin">
              {kbLinks.map((link, index) => (
                <a
                  key={index}
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block p-2 rounded-md bg-secondary/30 hover:bg-secondary/60 transition-colors group"
                >
                  <div className="flex items-start gap-2">
                    <div className="w-5 h-5 rounded bg-secondary flex items-center justify-center flex-shrink-0 mt-0.5 text-muted-foreground group-hover:text-info transition-colors">
                      {getTypeIcon(link.type)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <p className="text-sm font-medium text-foreground truncate group-hover:text-info transition-colors">
                          {link.title}
                        </p>
                        <ExternalLink className="w-3 h-3 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0" />
                      </div>
                      {link.description && (
                        <p className="text-xs text-muted-foreground line-clamp-2 mt-0.5">
                          {link.description}
                        </p>
                      )}
                      <div className="flex items-center gap-2 mt-1">
                        {link.type && (
                          <span className="text-xs text-muted-foreground bg-secondary px-1.5 py-0.5 rounded">
                            {link.type}
                          </span>
                        )}
                        {link.modifiedDate && (
                          <span className="text-xs text-muted-foreground flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            {link.modifiedDate}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </a>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground italic">
              No KB articles found. Analysis will search for relevant articles.
            </p>
          )}
        </div>
      )}
    </div>
  );
};
