import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, ExternalLink, BookOpen, FileText, Clock, Loader2, ArrowLeft, Sparkles, AlertCircle } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { searchKB, checkKBSearchStatus } from '@/api/api';
import { useToast } from '@/components/ui/use-toast';
import type { KBLink } from '@/types/sr.types';

export function KBSearch() {
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<KBLink[]>([]);
  const [error, setError] = useState('');
  const [jobId, setJobId] = useState<string | null>(null);
  const navigate = useNavigate();
  const { toast } = useToast();
  const pollingInterval = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    return () => {
      if (pollingInterval.current) {
        clearInterval(pollingInterval.current);
      }
    };
  }, []);

  const pollResults = async (id: string) => {
    try {
      const status = await checkKBSearchStatus(id);
      
      if (status.status === 'completed' && status.results) {
        setResults(status.results);
        setSearching(false);
        if (pollingInterval.current) {
          clearInterval(pollingInterval.current);
          pollingInterval.current = null;
        }
        toast({
          title: "Search Complete",
          description: `Found ${status.results.length} KB articles`,
        });
      } else if (status.status === 'failed') {
        setError(status.error || 'Search failed');
        setSearching(false);
        if (pollingInterval.current) {
          clearInterval(pollingInterval.current);
          pollingInterval.current = null;
        }
      }
      // If pending, keep polling
    } catch (err: any) {
      console.error('Polling error:', err);
      setError(err.message);
      setSearching(false);
      if (pollingInterval.current) {
        clearInterval(pollingInterval.current);
        pollingInterval.current = null;
      }
    }
  };

  const handleSearch = async () => {
    if (!query.trim()) {
      toast({
        variant: "destructive",
        title: "Empty Query",
        description: "Please enter a search query",
      });
      return;
    }

    setSearching(true);
    setError('');
    setResults([]);
    
    try {
      const { jobId: newJobId } = await searchKB(query);
      setJobId(newJobId);
      
      // Start polling
      pollingInterval.current = setInterval(() => {
        pollResults(newJobId);
      }, 2000); // Poll every 2 seconds
      
    } catch (err: any) {
      setError(err.message);
      setSearching(false);
      toast({
        variant: "destructive",
        title: "Search Failed",
        description: err.message,
      });
    }
  };

  const getTypeIcon = (type?: string) => {
    if (type?.toLowerCase().includes('article')) return <FileText className="w-4 h-4" />;
    if (type?.toLowerCase().includes('doc')) return <BookOpen className="w-4 h-4" />;
    return <FileText className="w-4 h-4" />;
  };

  return (
    <div className="h-full flex flex-col bg-background">
      {/* Header */}
      <div className="border-b bg-card/50 backdrop-blur-sm">
        <div className="max-w-5xl mx-auto px-6 py-4">
          <div className="flex items-center gap-4 mb-4">
            <Button 
              variant="ghost" 
              size="icon"
              onClick={() => navigate('/')}
              className="h-9 w-9"
            >
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <div className="flex-1">
              <h1 className="text-2xl font-bold flex items-center gap-2">
                <BookOpen className="w-6 h-6 text-primary" />
                Knowledge Base Search
              </h1>
              <p className="text-sm text-muted-foreground mt-1">
                Search internal KB articles with natural language queries
              </p>
            </div>
          </div>

          {/* Search Bar */}
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="e.g., WebLogic deployment issues, SSL certificate errors..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyPress={(e) => e.key === 'Enter' && !searching && handleSearch()}
                className="pl-10 h-12 text-base"
                disabled={searching}
              />
            </div>
            <Button 
              onClick={handleSearch} 
              disabled={searching || !query.trim()}
              size="lg"
              className="px-6"
            >
              {searching ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Searching...
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4 mr-2" />
                  Search
                </>
              )}
            </Button>
          </div>

          {/* Info Banner */}
          <div className="mt-3 flex items-start gap-2 text-xs text-muted-foreground bg-muted/50 rounded-lg p-3">
            <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
            <div>
              <p className="font-medium mb-1">Tips for better results:</p>
              <ul className="space-y-0.5 ml-4 list-disc">
                <li>Use specific product names (e.g., "WebLogic", "Oracle Database")</li>
                <li>Include error codes or messages</li>
                <li>Describe the issue in natural language</li>
              </ul>
            </div>
          </div>
        </div>
      </div>

      {/* Results Area */}
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-5xl mx-auto px-6 py-6">
          {error && (
            <Card className="border-destructive">
              <CardHeader>
                <CardTitle className="text-destructive flex items-center gap-2">
                  <AlertCircle className="w-5 h-5" />
                  Search Error
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">{error}</p>
                <Button 
                  variant="outline" 
                  size="sm" 
                  onClick={() => setError('')}
                  className="mt-3"
                >
                  Dismiss
                </Button>
              </CardContent>
            </Card>
          )}

          {searching && (
            <div className="flex flex-col items-center justify-center py-12">
              <Loader2 className="w-12 h-12 animate-spin text-primary mb-4" />
              <p className="text-lg font-medium">Searching Knowledge Base...</p>
              <p className="text-sm text-muted-foreground mt-2">
                This may take a few moments
              </p>
            </div>
          )}

          {!searching && !error && results.length === 0 && (
            <div className="text-center py-16">
              <BookOpen className="w-16 h-16 mx-auto text-muted-foreground/50 mb-4" />
              <h3 className="text-lg font-medium mb-2">No search performed yet</h3>
              <p className="text-sm text-muted-foreground">
                Enter a query above to search the knowledge base
              </p>
            </div>
          )}

          {results.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-semibold">
                  Found {results.length} {results.length === 1 ? 'article' : 'articles'}
                </h2>
                <Badge variant="outline" className="text-xs">
                  Query: {query}
                </Badge>
              </div>

              {results.map((result, idx) => (
                <Card key={idx} className="hover:border-primary/50 transition-colors group">
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex-1 min-w-0">
                        <CardTitle className="text-base flex items-center gap-2 group-hover:text-primary transition-colors">
                          {getTypeIcon(result.type)}
                          <span className="line-clamp-2">{result.title}</span>
                        </CardTitle>
                        {result.description && (
                          <CardDescription className="mt-2 line-clamp-3">
                            {result.description}
                          </CardDescription>
                        )}
                      </div>
                      {result.url && (
                        <Button
                          variant="ghost"
                          size="icon"
                          asChild
                          className="flex-shrink-0"
                        >
                          <a 
                            href={result.url} 
                            target="_blank" 
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <ExternalLink className="w-4 h-4" />
                          </a>
                        </Button>
                      )}
                    </div>
                  </CardHeader>
                  
                  <CardContent className="pt-0">
                    <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                      {result.type && (
                        <Badge variant="secondary" className="text-xs">
                          {result.type}
                        </Badge>
                      )}
                      {result.status && (
                        <Badge variant="outline" className="text-xs">
                          {result.status}
                        </Badge>
                      )}
                      {result.modifiedDate && (
                        <span className="flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          Updated: {new Date(result.modifiedDate).toLocaleDateString()}
                        </span>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
