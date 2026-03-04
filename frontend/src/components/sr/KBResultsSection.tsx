import { BookOpen, ExternalLink, FileText, Clock, Sparkles, AlertCircle, RefreshCw, Search } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { KBLink } from "@/types/sr.types";

interface KBResultsSectionProps {
  kbLinks: KBLink[];
  isLoading?: boolean;
  searchQuery?: string;
  onRefresh?: () => void;
  onSearch?: () => void; // ✅ NEW: Manual search trigger
}

export const KBResultsSection = ({ 
  kbLinks, 
  isLoading, 
  searchQuery, 
  onRefresh,
  onSearch 
}: KBResultsSectionProps) => {
  const getTypeIcon = (type?: string) => {
    if (!type) return <FileText className="w-4 h-4" />;
    const lowerType = type.toLowerCase();
    if (lowerType.includes('article')) return <FileText className="w-4 h-4" />;
    if (lowerType.includes('doc')) return <BookOpen className="w-4 h-4" />;
    return <FileText className="w-4 h-4" />;
  };

  if (isLoading) {
    return (
      <div className="space-y-4 p-6">
        <div className="flex items-center justify-center py-12">
          <div className="text-center">
            <RefreshCw className="w-12 h-12 animate-spin text-primary mx-auto mb-4" />
            <p className="text-sm font-medium">Searching Knowledge Base...</p>
            <p className="text-xs text-muted-foreground mt-2">
              AI is analyzing the SR and finding relevant articles
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (!kbLinks || kbLinks.length === 0) {
    return (
      <div className="space-y-4 p-6">
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center py-12">
            <Search className="w-16 h-16 text-muted-foreground/50 mb-4" />
            <h3 className="text-lg font-semibold mb-2">No KB Articles Yet</h3>
            <p className="text-sm text-muted-foreground text-center mb-6 max-w-md">
              Search the knowledge base for relevant articles related to this service request. 
              AI will analyze the SR content and find matching solutions.
            </p>
            <div className="flex gap-3">
              {onSearch && (
                <Button onClick={onSearch} size="lg">
                  <Search className="w-4 h-4 mr-2" />
                  Search Knowledge Base
                </Button>
              )}
              {onRefresh && kbLinks.length === 0 && (
                <Button onClick={onRefresh} variant="outline" size="lg">
                  <RefreshCw className="w-4 h-4 mr-2" />
                  Retry Search
                </Button>
              )}
            </div>
            <div className="mt-6 p-4 bg-muted/50 rounded-lg max-w-md">
              <p className="text-xs text-muted-foreground text-center">
                💡 <strong>Tip:</strong> KB search uses AI to generate relevant queries 
                based on the SR's problem description, product, and error details.
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-4 p-6">
      {/* Header with search query */}
      <div className="flex items-start justify-between gap-4 pb-4 border-b">
        <div className="flex-1">
          <div className="flex items-center gap-2 mb-2">
            <Sparkles className="w-5 h-5 text-primary" />
            <h3 className="text-lg font-semibold">
              AI-Suggested Articles
            </h3>
            <Badge variant="secondary" className="ml-auto">
              {kbLinks.length} {kbLinks.length === 1 ? 'article' : 'articles'}
            </Badge>
          </div>
          {searchQuery && (
            <div className="flex items-start gap-2 text-xs text-muted-foreground bg-muted/50 rounded-lg p-3 mt-2">
              <BookOpen className="w-4 h-4 mt-0.5 flex-shrink-0" />
              <div>
                <p className="font-medium mb-1">AI Generated Query:</p>
                <p className="italic">"{searchQuery}"</p>
              </div>
            </div>
          )}
        </div>
        <div className="flex gap-2">
          {onSearch && (
            <Button variant="outline" size="icon" onClick={onSearch} title="New Search">
              <Search className="w-4 h-4" />
            </Button>
          )}
          {onRefresh && (
            <Button variant="ghost" size="icon" onClick={onRefresh} title="Refresh Results">
              <RefreshCw className="w-4 h-4" />
            </Button>
          )}
        </div>
      </div>

      {/* Results */}
      <div className="space-y-3">
        {kbLinks.map((link, index) => (
          <Card 
            key={index} 
            className="hover:border-primary/50 transition-all hover:shadow-md group"
          >
            <CardHeader className="pb-3">
              <div className="flex items-start justify-between gap-4">
                <div className="flex-1 min-w-0">
                  <CardTitle className="text-base flex items-start gap-2 group-hover:text-primary transition-colors">
                    {getTypeIcon(link.type)}
                    <span className="flex-1">{link.title}</span>
                  </CardTitle>
                  {link.description && (
                    <CardDescription className="mt-2 text-sm leading-relaxed">
                      {link.description}
                    </CardDescription>
                  )}
                </div>
                {link.url && (
                  <Button
                    variant="ghost"
                    size="icon"
                    asChild
                    className="flex-shrink-0 opacity-0 group-hover:opacity-100 transition-opacity"
                  >
                    <a 
                      href={link.url} 
                      target="_blank" 
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      title="Open in new tab"
                    >
                      <ExternalLink className="w-4 h-4" />
                    </a>
                  </Button>
                )}
              </div>
            </CardHeader>
            
            {(link.type || link.status || link.modifiedDate) && (
              <CardContent className="pt-0">
                <div className="flex flex-wrap gap-2 text-xs">
                  {link.type && (
                    <Badge variant="secondary" className="text-xs">
                      {link.type}
                    </Badge>
                  )}
                  {link.status && (
                    <Badge variant="outline" className="text-xs">
                      {link.status}
                    </Badge>
                  )}
                  {link.modifiedDate && (
                    <span className="flex items-center gap-1 text-muted-foreground">
                      <Clock className="w-3 h-3" />
                      {new Date(link.modifiedDate).toLocaleDateString()}
                    </span>
                  )}
                </div>
              </CardContent>
            )}
          </Card>
        ))}
      </div>

      {/* Footer hint */}
      <div className="pt-4 border-t">
        <p className="text-xs text-muted-foreground text-center">
          These articles were automatically suggested by AI based on the SR content
        </p>
      </div>
    </div>
  );
};
