import React, { useState, useCallback, useEffect } from 'react';
import { Upload, FileText, Image, Code, Trash2, AlertCircle, CheckCircle, Loader2, Download, RefreshCw, ChevronDown, ChevronRight, Eye } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { uploadSRFile, getSRFiles, deleteSRFile, type SRFile } from '@/api/api';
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
import {
    Collapsible,
    CollapsibleContent,
    CollapsibleTrigger,
} from '@/components/ui/collapsible';

interface FileUploadPanelProps {
    srNumber: string;
    onUploadSuccess?: (info: { fileName: string; fileType: string; id: string }) => void;
}

const FileUploadPanel: React.FC<FileUploadPanelProps> = ({ srNumber, onUploadSuccess }) => {
    const [files, setFiles] = useState<SRFile[]>([]);
    const [uploading, setUploading] = useState(false);
    const [loading, setLoading] = useState(true);
    const [dragActive, setDragActive] = useState(false);
    const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
    const [fileToDelete, setFileToDelete] = useState<{ id: number; name: string } | null>(null);
    const [deleting, setDeleting] = useState(false);
    const [expandedFiles, setExpandedFiles] = useState<Set<number>>(new Set());
    const [imagePreview, setImagePreview] = useState<{ url: string; name: string } | null>(null);
    const { toast } = useToast();

    useEffect(() => {
        loadFiles();
    }, [srNumber]);

    const loadFiles = async () => {
        try {
            setLoading(true);
            const fetchedFiles = await getSRFiles(srNumber);
            setFiles(fetchedFiles);
        } catch (error) {
            console.error('Failed to load files:', error);
            toast({
                title: 'Failed to load files',
                description: error instanceof Error ? error.message : 'Unknown error',
                variant: 'destructive',
            });
        } finally {
            setLoading(false);
        }
    };

    const handleFileUpload = async (fileList: FileList | null) => {
        if (!fileList || fileList.length === 0) return;

        const file = fileList[0];

        if (file.size > 50 * 1024 * 1024) {
            toast({
                title: 'File too large',
                description: 'Maximum file size is 50MB',
                variant: 'destructive',
            });
            return;
        }

        const allowedExtensions = ['.har', '.png', '.jpg', '.jpeg', '.gif', '.bmp', '.log', '.txt', '.json', '.pdf'];
        const fileExtension = file.name.toLowerCase().match(/\.[^.]+$/)?.[0];

        if (!fileExtension || !allowedExtensions.includes(fileExtension)) {
            toast({
                title: 'Invalid file type',
                description: 'Supported: HAR, screenshots (PNG/JPG), logs (TXT/LOG), JSON, PDF',
                variant: 'destructive',
            });
            return;
        }

        setUploading(true);
        try {
            const result = await uploadSRFile(srNumber, file);

            toast({
                title: 'Upload successful',
                description: `${result.filename} uploaded and queued for analysis`,
            });

            onUploadSuccess?.({
                fileName: result.filename,
                fileType: result.fileType || file.name.split('.').pop() || 'file',
                id: String(result.fileId || Date.now()),
            });

            await loadFiles();
        } catch (error) {
            console.error('Upload failed:', error);
            toast({
                title: 'Upload failed',
                description: error instanceof Error ? error.message : 'Unknown error',
                variant: 'destructive',
            });
        } finally {
            setUploading(false);
        }
    };

    const handleDeleteClick = (fileId: number, filename: string) => {
        setFileToDelete({ id: fileId, name: filename });
        setDeleteDialogOpen(true);
    };

    const handleDeleteConfirm = async () => {
        if (!fileToDelete) return;

        setDeleting(true);
        try {
            await deleteSRFile(fileToDelete.id);
            setFiles(files.filter(f => f.id !== fileToDelete.id));

            toast({
                title: 'File deleted',
                description: `${fileToDelete.name} removed successfully`,
            });
        } catch (error) {
            toast({
                title: 'Delete failed',
                description: 'Could not delete file',
                variant: 'destructive',
            });
        } finally {
            setDeleting(false);
            setDeleteDialogOpen(false);
            setFileToDelete(null);
        }
    };

    const handleDeleteCancel = () => {
        setDeleteDialogOpen(false);
        setFileToDelete(null);
    };

    const handleDrag = useCallback((e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();

        if (e.type === 'dragenter' || e.type === 'dragover') {
            setDragActive(true);
        } else if (e.type === 'dragleave') {
            setDragActive(false);
        }
    }, []);

    const handleDrop = useCallback((e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setDragActive(false);

        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            handleFileUpload(e.dataTransfer.files);
        }
    }, [srNumber]);

    // ✅ NEW: Toggle file details
    const toggleFileExpanded = (fileId: number) => {
        const newExpanded = new Set(expandedFiles);
        if (newExpanded.has(fileId)) {
            newExpanded.delete(fileId);
        } else {
            newExpanded.add(fileId);
        }
        setExpandedFiles(newExpanded);
    };

    // ✅ NEW: Format file size better
    const formatFileSize = (bytes: number): string => {
        if (bytes < 1024) return `${bytes} B`;
        if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
        return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    };

    // ✅ NEW: Format analysis result
    const formatAnalysis = (analysisJson: string) => {
        try {
            const analysis = JSON.parse(analysisJson);
            
            // HAR file analysis
            if (analysis.totalRequests !== undefined) {
                return {
                    type: 'HAR',
                    summary: `${analysis.totalRequests} requests, ${analysis.failedRequests || 0} failed`,
                    details: analysis.errors?.slice(0, 3).map((e: any) => `${e.status} ${e.statusText} - ${e.url}`),
                    hasMore: analysis.errors?.length > 3
                };
            }
            
            // Log file analysis
            if (analysis.totalLines !== undefined) {
                return {
                    type: 'LOG',
                    summary: `${analysis.totalLines} lines, ${analysis.errorCount || 0} errors, ${analysis.warningCount || 0} warnings`,
                    details: analysis.errors?.slice(0, 3),
                    hasMore: analysis.errors?.length > 3
                };
            }
            
            // Screenshot analysis
            if (analysis.description) {
                return {
                    type: 'SCREENSHOT',
                    summary: analysis.description,
                    details: []
                };
            }
            
            // Generic
            return {
                type: 'OTHER',
                summary: analysis.summary || 'Analysis complete',
                details: []
            };
        } catch (e) {
            return {
                type: 'ERROR',
                summary: 'Could not parse analysis',
                details: []
            };
        }
    };

    const getFileIcon = (fileType: string) => {
        switch (fileType) {
            case 'har':
                return <Code className="h-5 w-5" />;
            case 'screenshot':
                return <Image className="h-5 w-5" />;
            case 'log':
                return <FileText className="h-5 w-5" />;
            default:
                return <FileText className="h-5 w-5" />;
        }
    };

    const getFileTypeBadge = (fileType: string) => {
        const colors: Record<string, string> = {
            har: 'bg-blue-500/10 text-blue-500 border-blue-500/20',
            screenshot: 'bg-purple-500/10 text-purple-500 border-purple-500/20',
            log: 'bg-orange-500/10 text-orange-500 border-orange-500/20',
            other: 'bg-gray-500/10 text-gray-500 border-gray-500/20',
        };

        return (
            <Badge variant="outline" className={colors[fileType] || colors.other}>
                {fileType.toUpperCase()}
            </Badge>
        );
    };

    return (
        <>
            <Card className="border border-border/40 bg-card">
                <div className="p-4 border-b border-border/40">
                    <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                            <Upload className="h-5 w-5 text-primary" />
                            <h3 className="font-semibold text-foreground">Uploaded Files</h3>
                            {files.length > 0 && (
                                <Badge variant="secondary" className="ml-2">
                                    {files.length}
                                </Badge>
                            )}
                        </div>
                        <div className="flex gap-2">
                            {/* ✅ NEW: Refresh button */}
                            <Button
                                variant="ghost"
                                size="sm"
                                onClick={loadFiles}
                                disabled={loading}
                                title="Refresh files"
                            >
                                <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
                            </Button>
                            <label htmlFor="file-upload">
                                <Button
                                    size="sm"
                                    disabled={uploading}
                                    onClick={() => document.getElementById('file-upload')?.click()}
                                >
                                    {uploading ? (
                                        <>
                                            <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                            Uploading...
                                        </>
                                    ) : (
                                        <>
                                            <Upload className="h-4 w-4 mr-2" />
                                            Upload File
                                        </>
                                    )}
                                </Button>
                                <input
                                    id="file-upload"
                                    type="file"
                                    className="hidden"
                                    onChange={(e) => handleFileUpload(e.target.files)}
                                    accept=".har,.png,.jpg,.jpeg,.gif,.bmp,.log,.txt,.json,.pdf"
                                    disabled={uploading}
                                />
                            </label>
                        </div>
                    </div>
                </div>

                <div className="p-4">
                    {/* Drag & Drop Zone */}
                    <div
                        className={`
                border-2 border-dashed rounded-lg p-8 text-center transition-colors
                ${dragActive
                                ? 'border-primary bg-primary/5'
                                : 'border-border/40 hover:border-border/60'
                            }
                ${uploading ? 'opacity-50 pointer-events-none' : ''}
              `}
                        onDragEnter={handleDrag}
                        onDragLeave={handleDrag}
                        onDragOver={handleDrag}
                        onDrop={handleDrop}
                    >
                        <Upload className="h-10 w-10 mx-auto mb-3 text-muted-foreground" />
                        <p className="text-sm text-muted-foreground mb-1">
                            Drag and drop files here, or click the button above
                        </p>
                        <p className="text-xs text-muted-foreground">
                            Supported: HAR, screenshots, logs, JSON, PDF (Max 50MB)
                        </p>
                    </div>

                    {/* File List */}
                    <div className="mt-4 space-y-2">
                        {loading ? (
                            <div className="flex items-center justify-center py-8">
                                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                            </div>
                        ) : files.length === 0 ? (
                            <div className="text-center py-8 text-muted-foreground text-sm">
                                <FileText className="h-12 w-12 mx-auto mb-2 opacity-50" />
                                <p className="font-medium mb-1">No files uploaded yet</p>
                                <p className="text-xs">Upload HAR files, screenshots, or logs to enhance analysis.</p>
                            </div>
                        ) : (
                            files.map((file) => {
                                const isExpanded = expandedFiles.has(file.id);
                                const analysis = file.analysis_result ? formatAnalysis(file.analysis_result) : null;
                                const isImage = file.file_type === 'screenshot';

                                return (
                                    <Card
                                        key={file.id}
                                        className="p-3 border border-border/40 bg-card/50 hover:bg-card transition-colors"
                                    >
                                        <div className="flex items-start justify-between gap-3">
                                            <div className="flex items-start gap-3 flex-1 min-w-0">
                                                <div className="mt-0.5 text-muted-foreground">
                                                    {getFileIcon(file.file_type)}
                                                </div>
                                                <div className="flex-1 min-w-0">
                                                    <div className="flex items-center gap-2 mb-1">
                                                        <p className="text-sm font-medium text-foreground truncate" title={file.filename}>
                                                            {file.filename}
                                                        </p>
                                                        {getFileTypeBadge(file.file_type)}
                                                    </div>
                                                    <p className="text-xs text-muted-foreground">
                                                        {formatFileSize(file.file_size)} •{' '}
                                                        {new Date(file.uploaded_at).toLocaleString()}
                                                    </p>

                                                    {/* Analysis Status */}
                                                    {file.analyzed ? (
                                                        file.analysis_result && analysis ? (
                                                            <div className="mt-2">
                                                                <div className="flex items-center justify-between gap-2">
                                                                    <div className="flex items-center gap-1 text-xs text-green-600 dark:text-green-400">
                                                                        <CheckCircle className="h-3 w-3" />
                                                                        <span>Analysis Complete</span>
                                                                    </div>
                                                                    {/* ✅ NEW: Expand/collapse button */}
                                                                    {analysis.details && analysis.details.length > 0 && (
                                                                        <Button
                                                                            variant="ghost"
                                                                            size="sm"
                                                                            className="h-6 px-2 text-xs"
                                                                            onClick={() => toggleFileExpanded(file.id)}
                                                                        >
                                                                            {isExpanded ? (
                                                                                <>
                                                                                    <ChevronDown className="h-3 w-3 mr-1" />
                                                                                    Hide Details
                                                                                </>
                                                                            ) : (
                                                                                <>
                                                                                    <ChevronRight className="h-3 w-3 mr-1" />
                                                                                    Show Details
                                                                                </>
                                                                            )}
                                                                        </Button>
                                                                    )}
                                                                </div>
                                                                
                                                                {/* ✅ ENHANCED: Better summary display */}
                                                                <div className="text-xs text-foreground bg-muted/50 rounded p-2 mt-1">
                                                                    <span className="font-medium">{analysis.type}:</span> {analysis.summary}
                                                                </div>

                                                                {/* ✅ NEW: Collapsible details */}
                                                                {isExpanded && analysis.details && analysis.details.length > 0 && (
                                                                    <div className="mt-2 text-xs space-y-1">
                                                                        {analysis.details.map((detail: string, idx: number) => (
                                                                            <div key={idx} className="bg-muted/30 rounded px-2 py-1 text-muted-foreground font-mono text-[10px] break-all">
                                                                                {detail}
                                                                            </div>
                                                                        ))}
                                                                        {analysis.hasMore && (
                                                                            <p className="text-muted-foreground italic">
                                                                                + more in full analysis
                                                                            </p>
                                                                        )}
                                                                    </div>
                                                                )}
                                                            </div>
                                                        ) : (
                                                            <div className="flex items-center gap-1 text-xs text-orange-600 dark:text-orange-400 mt-2">
                                                                <AlertCircle className="h-3 w-3" />
                                                                <span>Analysis completed with no results</span>
                                                            </div>
                                                        )
                                                    ) : (
                                                        <div className="flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 mt-2">
                                                            <Loader2 className="h-3 w-3 animate-spin" />
                                                            <span>Analyzing...</span>
                                                        </div>
                                                    )}
                                                </div>
                                            </div>

                                            {/* ✅ ENHANCED: Action buttons */}
                                            <div className="flex gap-1">
                                                {/* Preview button for images */}
                                                {isImage && (
                                                    <Button
                                                        variant="ghost"
                                                        size="sm"
                                                        className="h-8 w-8 p-0 hover:bg-primary/10 hover:text-primary"
                                                        title="Preview image"
                                                        onClick={() => {
                                                            // You'd need to implement image serving endpoint
                                                            toast({
                                                                title: 'Preview',
                                                                description: 'Image preview coming soon',
                                                            });
                                                        }}
                                                    >
                                                        <Eye className="h-4 w-4" />
                                                    </Button>
                                                )}
                                                
                                                <Button
                                                    variant="ghost"
                                                    size="sm"
                                                    className="h-8 w-8 p-0 hover:bg-destructive/10 hover:text-destructive"
                                                    onClick={() => handleDeleteClick(file.id, file.filename)}
                                                    title="Delete file"
                                                >
                                                    <Trash2 className="h-4 w-4" />
                                                </Button>
                                            </div>
                                        </div>
                                    </Card>
                                );
                            })
                        )}
                    </div>
                </div>
            </Card>

            {/* Delete Confirmation Dialog */}
            <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Delete file?</AlertDialogTitle>
                        <AlertDialogDescription>
                            Are you sure you want to delete <strong>{fileToDelete?.name}</strong>? This action cannot be undone.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel onClick={handleDeleteCancel} disabled={deleting}>
                            Cancel
                        </AlertDialogCancel>
                        <AlertDialogAction
                            onClick={handleDeleteConfirm}
                            disabled={deleting}
                            className="bg-destructive hover:bg-destructive/90"
                        >
                            {deleting ? (
                                <>
                                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                    Deleting...
                                </>
                            ) : (
                                'Delete'
                            )}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </>
    );
};

export default FileUploadPanel;
