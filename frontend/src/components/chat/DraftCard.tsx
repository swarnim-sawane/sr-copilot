import { useState, useRef, useEffect } from 'react';
import { Copy, Check, Send, Loader2, Undo2, PenLine } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { reviseDraft } from '@/api/api';

interface DraftCardProps {
    srNumber: string;
    draftType: string;
    scenario: string;
    initialContent: string;
    useGroq: boolean;
}

export function DraftCard({ srNumber, draftType, scenario, initialContent, useGroq }: DraftCardProps) {
    const [content, setContent]             = useState(initialContent);
    const [copied, setCopied]               = useState(false);
    const [revising, setRevising]           = useState(false);
    const [revisionInput, setRevisionInput] = useState('');
    const [revisionError, setRevisionError] = useState('');
    const [history, setHistory]             = useState<string[]>([initialContent]);

    const mainTextareaRef = useRef<HTMLTextAreaElement>(null);

    // Auto-size main textarea to content
    useEffect(() => {
        const el = mainTextareaRef.current;
        if (!el) return;
        el.style.height = 'auto';
        el.style.height = `${el.scrollHeight}px`;
    }, [content]);

    const handleCopy = async () => {
        await navigator.clipboard.writeText(content);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };

    const handleRevise = async () => {
        const instruction = revisionInput.trim();
        if (!instruction || revising) return;
        setRevising(true);
        setRevisionError('');
        try {
            const revised = await reviseDraft(srNumber, content, instruction, useGroq);
            setHistory(h => [...h, revised]);
            setContent(revised);
            setRevisionInput('');
        } catch (e: any) {
            setRevisionError(e.message ?? 'Revision failed');
        } finally {
            setRevising(false);
        }
    };

    const handleUndo = () => {
        if (history.length <= 1) return;
        const prev = history[history.length - 2];
        setHistory(h => h.slice(0, -1));
        setContent(prev);
    };

    return (
        <div className="w-full max-w-[88%] rounded-xl border border-border bg-card shadow-sm overflow-hidden">

            {/* Header */}
            <div className="flex items-center justify-between px-3 py-2
                            border-b border-border bg-muted/40">
                <div className="flex items-center gap-2">
                    <PenLine className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />
                    <span className="text-xs font-medium text-foreground">{draftType}</span>
                    <Badge variant="secondary"
                        className="text-[10px] px-1.5 py-0 h-4 font-normal">
                        {scenario}
                    </Badge>
                </div>
                <div className="flex items-center gap-1">
                    {history.length > 1 && (
                        <Button variant="ghost" size="icon" onClick={handleUndo}
                            className="h-6 w-6 text-muted-foreground hover:text-foreground"
                            title="Undo revision">
                            <Undo2 className="h-3 w-3" />
                        </Button>
                    )}
                    <Button variant="ghost" size="sm" onClick={handleCopy}
                        className="h-6 text-xs px-2 gap-1 text-muted-foreground hover:text-foreground">
                        {copied
                            ? <><Check className="h-3 w-3 text-green-500" />Copied</>
                            : <><Copy className="h-3 w-3" />Copy</>}
                    </Button>
                </div>
            </div>

            {/* Editable content — auto-sizes to draft length */}
            <textarea
                ref={mainTextareaRef}
                value={content}
                onChange={e => setContent(e.target.value)}
                className="w-full resize-none overflow-hidden bg-transparent
                           text-sm leading-relaxed text-foreground
                           px-4 py-3 outline-none border-0
                           placeholder:text-muted-foreground"
                style={{ minHeight: '0px' }}
                placeholder="Draft content..."
            />

            {/* Revision footer */}
            <div className="border-t border-border bg-muted/20 px-3 py-2">
                {revisionError && (
                    <p className="text-xs text-destructive mb-1.5">{revisionError}</p>
                )}
                <div className="flex gap-2 items-end">
                    <textarea
                        value={revisionInput}
                        onChange={e => setRevisionInput(e.target.value)}
                        onKeyDown={e => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                                e.preventDefault();
                                handleRevise();
                            }
                        }}
                        rows={1}
                        disabled={revising}
                        placeholder="Ask to revise... e.g. make it shorter, add the bug ID"
                        className="flex-1 resize-none rounded-md border border-border
                                   bg-background text-xs text-foreground
                                   px-3 py-1.5 outline-none
                                   focus:ring-1 focus:ring-ring
                                   placeholder:text-muted-foreground
                                   disabled:opacity-50"
                        style={{ minHeight: '32px', maxHeight: '80px' }}
                    />
                    <Button
                        size="icon"
                        variant="secondary"
                        onClick={handleRevise}
                        disabled={!revisionInput.trim() || revising}
                        className="h-8 w-8 shrink-0">
                        {revising
                            ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            : <Send className="h-3.5 w-3.5" />}
                    </Button>
                </div>
                <p className="text-[10px] text-muted-foreground/50 mt-1">
                    Enter to revise · Shift+Enter for new line
                </p>
            </div>
        </div>
    );
}
