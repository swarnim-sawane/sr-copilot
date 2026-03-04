import { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Command, Search, TrendingUp, FileText, Sparkles } from 'lucide-react';
import {
  Dialog,
  DialogContent,
} from "@/components/ui/dialog";
import { Input } from '@/components/ui/input';
import { listSRs } from '@/api/api';
import { useKeyboardShortcuts } from '@/hooks/useKeyboardShortcuts';

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [srs, setSrs] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  useKeyboardShortcuts([
    {
      key: 'k',
      ctrlKey: true,
      handler: () => setOpen(true),
      description: 'Open command palette',
    },
    {
      key: 'Escape',
      handler: () => setOpen(false),
    },
  ]);

  useEffect(() => {
    if (open && srs.length === 0) {
      loadSRs();
    }
  }, [open]);

  const loadSRs = async () => {
    setLoading(true);
    try {
      const data = await listSRs();
      setSrs(data);
    } catch (error) {
      console.error('Failed to load SRs:', error);
    } finally {
      setLoading(false);
    }
  };

  const filteredSRs = search
    ? srs.filter(sr => {
        const srNum = sr.sr_number || sr.srNumber || '';
        const title = sr.title || sr.summary || '';
        return srNum.toLowerCase().includes(search.toLowerCase()) ||
               title.toLowerCase().includes(search.toLowerCase());
      })
    : srs;

  const handleSelect = useCallback((path: string) => {
    setOpen(false);
    setSearch('');
    navigate(path);
  }, [navigate]);

  const quickActions = [
    { icon: TrendingUp, label: 'Analytics Dashboard', path: '/analytics' },
    { icon: FileText, label: 'All Service Requests', path: '/' },
  ];

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="p-0 gap-0 max-w-2xl">
        <div className="flex items-center border-b px-4 py-3">
          <Search className="h-4 w-4 text-muted-foreground mr-2" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search service requests or commands..."
            className="border-0 focus-visible:ring-0 focus-visible:ring-offset-0 h-9"
            autoFocus
          />
          <kbd className="pointer-events-none ml-2 inline-flex h-5 select-none items-center gap-1 rounded border bg-muted px-1.5 font-mono text-[10px] font-medium text-muted-foreground">
            ESC
          </kbd>
        </div>

        <div className="max-h-[400px] overflow-y-auto p-2">
          {!search && (
            <>
              <div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground">
                Quick Actions
              </div>
              {quickActions.map((action, idx) => (
                <button
                  key={idx}
                  onClick={() => handleSelect(action.path)}
                  className="w-full flex items-center gap-3 px-3 py-2 text-sm rounded-md hover:bg-secondary transition-colors"
                >
                  <action.icon className="h-4 w-4 text-muted-foreground" />
                  <span>{action.label}</span>
                </button>
              ))}
              <div className="h-px bg-border my-2" />
            </>
          )}

          <div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground">
            {search ? 'Search Results' : 'Recent Service Requests'}
          </div>

          {loading ? (
            <div className="px-3 py-8 text-center text-sm text-muted-foreground">
              Loading...
            </div>
          ) : filteredSRs.length === 0 ? (
            <div className="px-3 py-8 text-center text-sm text-muted-foreground">
              No service requests found
            </div>
          ) : (
            filteredSRs.slice(0, 10).map((sr) => {
              const srNum = sr.sr_number || sr.srNumber;
              return (
                <button
                  key={sr.id || srNum}
                  onClick={() => handleSelect(`/sr/${srNum}`)}
                  className="w-full flex items-start gap-3 px-3 py-2 text-sm rounded-md hover:bg-secondary transition-colors"
                >
                  <Sparkles className="h-4 w-4 text-muted-foreground mt-0.5 flex-shrink-0" />
                  <div className="flex-1 text-left">
                    <div className="font-mono text-xs text-muted-foreground mb-1">
                      {srNum}
                    </div>
                    <div className="line-clamp-1">
                      {sr.title || sr.summary || 'Service Request'}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="border-t px-4 py-2 text-xs text-muted-foreground flex items-center justify-between">
          <span>Press <kbd className="px-1.5 py-0.5 bg-muted rounded">Ctrl+K</kbd> to open</span>
          <span>Press <kbd className="px-1.5 py-0.5 bg-muted rounded">↑</kbd> <kbd className="px-1.5 py-0.5 bg-muted rounded">↓</kbd> to navigate</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
