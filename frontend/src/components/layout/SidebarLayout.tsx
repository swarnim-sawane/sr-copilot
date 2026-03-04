import { useState, useEffect } from 'react';
import { useNavigate, useParams, Outlet } from 'react-router-dom';
import { listSRs, deleteSR } from '@/api/api';
import { Search, RefreshCw, BarChart3, Command, Trash2, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { ThemeToggle } from '@/components/ThemeToggle';
import { SRListSkeleton } from '@/components/SkeletonLoader';
import { formatDistanceToNow } from 'date-fns';
import { useToast } from '@/components/ui/use-toast';
import { useKeyboardShortcuts } from '@/hooks/useKeyboardShortcuts';
import { BookOpen } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

export function SidebarLayout() {
  const [srs, setSrs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [srToDelete, setSrToDelete] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const navigate = useNavigate();
  const { srNumber } = useParams();
  const { toast } = useToast();

  useKeyboardShortcuts([
    {
      key: '/',
      handler: () => document.getElementById('search-input')?.focus(),
      description: 'Focus search',
    },
    {
      key: 'a',
      ctrlKey: true,
      handler: () => navigate('/analytics'),
      description: 'Open analytics',
    },
  ]);

  useEffect(() => {
    loadSRs();
    const interval = setInterval(loadSRs, 30000);
    return () => clearInterval(interval);
  }, []);

  const loadSRs = async () => {
    try {
      const data = await listSRs();
      setSrs(data);

      if (!srNumber && data.length > 0 && window.location.pathname === '/') {
        const firstSR = data[0].sr_number || data[0].srNumber;
        navigate(`/sr/${firstSR}`, { replace: true });
      }
    } catch (error) {
      console.error('Failed to load SRs:', error);
      toast({
        variant: "destructive",
        title: "Error",
        description: "Failed to load service requests",
      });
    } finally {
      setLoading(false);
    }
  };

  const handleRefresh = async () => {
    setLoading(true);
    await loadSRs();
    toast({
      title: "Refreshed",
      description: "Service requests updated",
    });
  };

  const handleDeleteClick = (e: React.MouseEvent, srNum: string) => {
    e.stopPropagation();
    setSrToDelete(srNum);
    setDeleteDialogOpen(true);
  };

  const handleDeleteConfirm = async () => {
    if (!srToDelete) return;

    setDeleting(true);
    try {
      const success = await deleteSR(srToDelete);

      if (success) {
        // Remove from state
        setSrs(prev => prev.filter(sr => (sr.sr_number || sr.srNumber) !== srToDelete));

        // Navigate away if currently viewing deleted SR
        if (srNumber === srToDelete) {
          const remainingSRs = srs.filter(sr => (sr.sr_number || sr.srNumber) !== srToDelete);
          if (remainingSRs.length > 0) {
            const nextSR = remainingSRs[0].sr_number || remainingSRs[0].srNumber;
            navigate(`/sr/${nextSR}`, { replace: true });
          } else {
            navigate('/', { replace: true });
          }
        }

        toast({
          title: "SR Deleted",
          description: `${srToDelete} has been removed successfully.`,
        });
      }
    } catch (error) {
      console.error('Failed to delete SR:', error);
      toast({
        variant: "destructive",
        title: "Delete Failed",
        description: "Unable to delete the SR. Please try again.",
      });
    } finally {
      setDeleting(false);
      setDeleteDialogOpen(false);
      setSrToDelete(null);
    }
  };

  const filteredSRs = srs.filter(sr => {
    const srNum = sr.sr_number || sr.srNumber || '';
    const title = sr.title || sr.summary || '';
    return srNum.toLowerCase().includes(searchQuery.toLowerCase()) ||
      title.toLowerCase().includes(searchQuery.toLowerCase());
  });

  const getSeverityColor = (severity: string) => {
    const colors: Record<string, string> = {
      '1': '#DC2626',
      '2': '#EA580C',
      '3': '#CA8A04',
      '4': '#2563EB',
    };
    return colors[severity] || '#6B7280';
  };

  const getStatusClass = (status: string) => {
    const classes: Record<string, string> = {
      'Working': 'status-working',
      'Waiting': 'status-waiting',
      'Closed': 'status-closed',
      'Escalated': 'status-escalated',
    };
    return classes[status] || 'status-working';
  };

  return (
    <div className="sr-grid bg-background">
      {/* Left Sidebar */}
      <aside className="border-r border-border bg-card flex flex-col">
        {/* Header */}
        <div className="p-6 border-b border-border">
          <div className="flex items-center justify-between mb-6">
            <h1 className="text-xl font-semibold tracking-tight">Service Requests</h1>
            <div className="flex gap-1">
              <Button
                variant="ghost"
                size="icon"
                onClick={handleRefresh}
                className="h-9 w-9"
                title="Refresh (Ctrl+R)"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => navigate('/analytics')}
                className="h-9 w-9"
                title="Analytics (Ctrl+A)"
              >
                <BarChart3 className="h-4 w-4" />
              </Button>


              <Button
                variant="ghost"
                size="icon"
                onClick={() => navigate('/kb-search')}
                className="h-9 w-9"
                title="KB Search (Ctrl+K)"
              >
                <BookOpen className="h-4 w-4" />
              </Button>

              <ThemeToggle />
            </div>
          </div>

          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              id="search-input"
              placeholder="Search... (Press /)"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9 h-10"
            />
            {searchQuery && (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setSearchQuery('')}
                className="absolute right-1 top-1/2 -translate-y-1/2 h-7 w-7"
              >
                <X className="h-3 w-3" />
              </Button>
            )}
            {!searchQuery && (
              <kbd className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none inline-flex h-5 select-none items-center gap-1 rounded border bg-muted px-1.5 font-mono text-[10px] font-medium text-muted-foreground">
                /
              </kbd>
            )}
          </div>

          <div className="flex items-center gap-3 mt-3 text-xs text-muted-foreground">
            <span>{filteredSRs.length} total</span>
            <span>•</span>
            <span>{filteredSRs.filter(sr => sr.severity === '1' || sr.severity === '2').length} critical</span>
          </div>
        </div>

        {/* SR List */}
        <div className="flex-1 overflow-y-auto p-3">
          {loading ? (
            <SRListSkeleton />
          ) : filteredSRs.length === 0 ? (
            <div className="text-center py-12 px-6">
              <p className="text-sm text-muted-foreground">
                {searchQuery ? 'No matching service requests' : 'No service requests found'}
              </p>
              {searchQuery && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setSearchQuery('')}
                  className="mt-2 text-xs"
                >
                  Clear search
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-1">
              {filteredSRs.map((sr) => {
                const srNum = sr.sr_number || sr.srNumber;
                const isActive = srNumber === srNum;

                return (
                  <div
                    key={sr.id || srNum}
                    className={`
                      group relative text-left p-3 rounded-lg border transition-all
                      ${isActive
                        ? 'bg-secondary border-border shadow-sm'
                        : 'border-transparent hover:bg-secondary/50'
                      }
                    `}
                  >
                    {/* Delete Button */}
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={(e) => handleDeleteClick(e, srNum)}
                      className="absolute top-2 right-2 h-6 w-6 p-0 opacity-0 group-hover:opacity-100 transition-opacity hover:bg-destructive/20 hover:text-destructive z-10"
                      title="Delete SR"
                    >
                      <Trash2 className="h-3 w-3" />
                    </Button>

                    {/* SR Card Content */}
                    <button
                      onClick={() => navigate(`/sr/${srNum}`)}
                      className="w-full text-left"
                    >
                      <div
                        className="h-full border-l-2 pl-3"
                        style={{ borderColor: getSeverityColor(sr.severity || '4') }}
                      >
                        <div className="flex items-start justify-between gap-2 mb-2 pr-6">
                          <span className="font-mono text-xs font-medium text-foreground">
                            {srNum}
                          </span>
                          <span className={`text-[10px] px-2 py-0.5 rounded font-medium ${getStatusClass(sr.status || 'Working')}`}>
                            {sr.status || 'Working'}
                          </span>
                        </div>

                        <p className="text-sm text-foreground line-clamp-2 mb-2 leading-snug">
                          {sr.title || sr.summary || 'Service Request'}
                        </p>

                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                          {sr.product && (
                            <span className="truncate">{sr.product}</span>
                          )}
                          {sr.created || sr.createdAt ? (
                            <>
                              {sr.product && <span>•</span>}
                              <span>
                                {formatDistanceToNow(new Date(sr.created || sr.createdAt), { addSuffix: true })}
                              </span>
                            </>
                          ) : null}
                        </div>
                      </div>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer with keyboard shortcuts hint */}
        <div className="p-3 border-t border-border text-xs text-muted-foreground">
          <div className="flex items-center justify-center gap-2">
            <Command className="h-3 w-3" />
            <span>Press <kbd className="px-1 py-0.5 bg-muted rounded">Ctrl+K</kbd> for commands</span>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="overflow-hidden">
        <Outlet />
      </main>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Service Request</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete <strong className="text-foreground">{srToDelete}</strong>?
              This action cannot be undone and will remove all associated data.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteConfirm}
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting ? (
                <>
                  <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                  Deleting...
                </>
              ) : (
                <>
                  <Trash2 className="w-4 h-4 mr-2" />
                  Delete
                </>
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
