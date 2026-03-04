import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, Grid3x3, List, Download, RefreshCw, TrendingUp, Trash2 } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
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
import { listSRs, downloadJSON, downloadCSV, exportSRs, downloadFile, deleteSR } from '@/api/api';
import { formatDistanceToNow } from 'date-fns';
import { useToast } from '@/components/ui/use-toast';

export function SRList() {
  const [srs, setSRs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('list');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterSeverity, setFilterSeverity] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [srToDelete, setSrToDelete] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const navigate = useNavigate();
  const { toast } = useToast();

  useEffect(() => {
    loadSRs();
    const interval = setInterval(loadSRs, 30000);
    return () => clearInterval(interval);
  }, []);

  const loadSRs = async () => {
    try {
      const data = await listSRs();
      setSRs(data);
    } catch (error) {
      console.error('Failed to load SRs:', error);
    } finally {
      setLoading(false);
    }
  };

  const filteredSRs = srs.filter(sr => {
    const srNumber = sr.srNumber || sr.sr_number || '';
    const title = sr.title || sr.summary || '';
    const matchesSearch = srNumber.toLowerCase().includes(searchQuery.toLowerCase()) ||
      title.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesSeverity = filterSeverity === 'all' || sr.severity === filterSeverity;
    const matchesStatus = filterStatus === 'all' || sr.status === filterStatus;
    return matchesSearch && matchesSeverity && matchesStatus;
  });

  const getSeverityColor = (severity: string) => {
    const colors: Record<string, string> = {
      '1': 'bg-red-500/10 text-red-500 border-red-500/20',
      '2': 'bg-orange-500/10 text-orange-500 border-orange-500/20',
      '3': 'bg-yellow-500/10 text-yellow-500 border-yellow-500/20',
      '4': 'bg-blue-500/10 text-blue-500 border-blue-500/20',
    };
    return colors[severity] || 'bg-gray-500/10 text-gray-500 border-gray-500/20';
  };

  const getStatusColor = (status: string) => {
    const colors: Record<string, string> = {
      'Working': 'bg-blue-500/10 text-blue-400 border-blue-500/20',
      'Waiting': 'bg-yellow-500/10 text-yellow-400 border-yellow-500/20',
      'Closed': 'bg-green-500/10 text-green-400 border-green-500/20',
      'Escalated': 'bg-red-500/10 text-red-400 border-red-500/20',
    };
    return colors[status] || 'bg-gray-500/10 text-gray-400 border-gray-500/20';
  };

  const handleExport = async (format: 'json' | 'csv' | 'pdf') => {
    try {
      if (format === 'json') {
        downloadJSON(filteredSRs);
      } else if (format === 'csv') {
        downloadCSV(filteredSRs);
      } else if (format === 'pdf') {
        const blob = await exportSRs('pdf', filteredSRs.map(sr => sr.srNumber || sr.sr_number));
        downloadFile(blob, 'service-requests.pdf');
      }
    } catch (error) {
      console.error(`Failed to export as ${format}:`, error);
    }
  };

  const handleDeleteClick = (e: React.MouseEvent, srNumber: string) => {
    e.stopPropagation();
    setSrToDelete(srNumber);
    setDeleteDialogOpen(true);
  };

  const handleDeleteConfirm = async () => {
    if (!srToDelete) return;

    setDeleting(true);
    try {
      await deleteSR(srToDelete);
      setSRs(prev => prev.filter(sr => (sr.srNumber || sr.sr_number) !== srToDelete));

      if (window.location.pathname === `/sr/${srToDelete}`) {
        navigate('/');
      }

      toast({
        title: 'SR Deleted',
        description: `${srToDelete} has been removed.`,
      });
    } catch (error) {
      console.error('Failed to delete SR:', error);
      toast({
        title: 'Delete Failed',
        description: 'Unable to delete. Please try again.',
        variant: 'destructive',
      });
    } finally {
      setDeleting(false);
      setDeleteDialogOpen(false);
      setSrToDelete(null);
    }
  };

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="flex-shrink-0 border-b backdrop-blur-xl px-4 py-3">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h1 className="text-lg font-bold">Service Requests</h1>
            <p className="text-xs text-muted-foreground mt-1">
              {filteredSRs.length} {filteredSRs.length === 1 ? 'request' : 'requests'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={loadSRs} className="h-8 w-8 p-0" disabled={loading}>
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </Button>
            <Button variant="ghost" size="sm" onClick={() => navigate('/analytics')} className="h-8 w-8 p-0">
              <TrendingUp className="w-4 h-4" />
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="h-8 w-8 p-0">
                  <Download className="w-4 h-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => handleExport('json')}>Export as JSON</DropdownMenuItem>
                <DropdownMenuItem onClick={() => handleExport('csv')}>Export as CSV</DropdownMenuItem>
                <DropdownMenuItem onClick={() => handleExport('pdf')}>Export as PDF</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        <div className="relative mb-3">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            placeholder="Search SRs..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-10 h-9 text-sm"
          />
        </div>

        <div className="flex items-center gap-2 mb-3">
          <Select value={filterSeverity} onValueChange={setFilterSeverity}>
            <SelectTrigger className="flex-1 h-8 text-xs">
              <SelectValue placeholder="Severity" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Severities</SelectItem>
              <SelectItem value="1">Severity 1</SelectItem>
              <SelectItem value="2">Severity 2</SelectItem>
              <SelectItem value="3">Severity 3</SelectItem>
              <SelectItem value="4">Severity 4</SelectItem>
            </SelectContent>
          </Select>

          <Select value={filterStatus} onValueChange={setFilterStatus}>
            <SelectTrigger className="flex-1 h-8 text-xs">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Status</SelectItem>
              <SelectItem value="Working">Working</SelectItem>
              <SelectItem value="Waiting">Waiting</SelectItem>
              <SelectItem value="Closed">Closed</SelectItem>
              <SelectItem value="Escalated">Escalated</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="flex justify-center">
          <div className="inline-flex border rounded-lg overflow-hidden">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setViewMode('list')}
              className={`h-7 px-3 rounded-none ${viewMode === 'list' ? 'bg-accent' : ''}`}
            >
              <List className="w-3.5 h-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setViewMode('grid')}
              className={`h-7 px-3 rounded-none ${viewMode === 'grid' ? 'bg-accent' : ''}`}
            >
              <Grid3x3 className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>
      </div>

      {/* SR List */}
      <div className="flex-1 overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center h-32">
            <RefreshCw className="w-6 h-6 animate-spin text-muted-foreground" />
          </div>
        ) : filteredSRs.length === 0 ? (
          <div className="text-center py-12 px-4">
            <p className="text-sm text-muted-foreground">No service requests found</p>
          </div>
        ) : (
          <div className={`p-3 ${viewMode === 'grid' ? 'grid grid-cols-1 gap-3' : 'space-y-2'}`}>
            {filteredSRs.map((sr) => {
              const srNumber = sr.srNumber || sr.sr_number;
              return (
                <div
                  key={sr.id || srNumber}
                  onClick={() => navigate(`/sr/${srNumber}`)}
                  className="group cursor-pointer border rounded-lg p-3 transition-all relative hover:border-primary/50 hover:bg-accent/50"
                >
                  {/* DELETE BUTTON */}
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={(e) => handleDeleteClick(e, srNumber)}
                    className="absolute top-2 right-2 h-6 w-6 p-0 opacity-0 group-hover:opacity-100 transition-opacity hover:bg-destructive/20 hover:text-destructive z-10"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>

                  <div className="flex items-start justify-between mb-2 pr-8">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="font-mono font-semibold text-sm truncate">{srNumber}</span>
                        <Badge className={`${getSeverityColor(sr.severity || '4')} text-xs px-1.5 py-0`}>
                          Sev {sr.severity || 'N/A'}
                        </Badge>
                      </div>
                      <h3 className="text-xs font-medium text-muted-foreground line-clamp-2 mb-2">
                        {sr.title || sr.summary || 'Extracted Service Request'}
                      </h3>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-xs">
                    <Badge className={getStatusColor(sr.status || 'Working')}>
                      {sr.status || 'Working'}
                    </Badge>
                    <span className="text-muted-foreground text-[10px]">
                      {sr.createdAt || sr.created ?
                        formatDistanceToNow(new Date(sr.createdAt || sr.created), { addSuffix: true }) :
                        'Just now'}
                    </span>
                  </div>

                  {sr.product && (
                    <div className="mt-2 pt-2 border-t">
                      <p className="text-xs text-muted-foreground truncate">{sr.product}</p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Service Request</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete <strong>{srToDelete}</strong>?
              This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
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
