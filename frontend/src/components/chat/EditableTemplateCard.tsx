import { useState, useRef } from 'react';
import { Copy, Check, Send, Loader2, Undo2, Save, FileText, ChevronDown, Wand2, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { reviseDraft, updateGeneratedTemplate } from '@/api/api';

interface EditableTemplateCardProps {
  srNumber: string;
  id: string;
  templateName: string;
  category: string;
  triggeredBy?: string;
  fileName?: string;
  initialContent: string;
  useGroq: boolean;
  onDelete?: () => void;
  isDeleting?: boolean;
}

export function EditableTemplateCard({
  srNumber,
  id,
  templateName,
  category,
  triggeredBy,
  fileName,
  initialContent,
  useGroq,
  onDelete,
  isDeleting = false,
}: EditableTemplateCardProps) {
  const [content, setContent]             = useState(initialContent);
  const [savedContent, setSavedContent]   = useState(initialContent);
  const [copied, setCopied]               = useState(false);
  const [saving, setSaving]               = useState(false);
  const [saveError, setSaveError]         = useState('');
  const [savedFlash, setSavedFlash]       = useState(false);
  const [revising, setRevising]           = useState(false);
  const [revisionInput, setRevisionInput] = useState('');
  const [revisionError, setRevisionError] = useState('');
  const [history, setHistory]             = useState<string[]>([initialContent]);
  const [isExpanded, setIsExpanded]       = useState(false);
  const [isReviseOpen, setIsReviseOpen]   = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const isDirty = content !== savedContent;

  const handleCopy = async () => {
    await navigator.clipboard.writeText(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleSave = async () => {
    if (!isDirty || saving) return;
    setSaving(true);
    setSaveError('');
    try {
      await updateGeneratedTemplate(srNumber, id, content);
      setSavedContent(content);
      setSavedFlash(true);
      setTimeout(() => setSavedFlash(false), 2000);
    } catch (e: any) {
      setSaveError(e.message ?? 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleUndo = () => {
    if (history.length <= 1) return;
    const prev = history[history.length - 2];
    setHistory(h => h.slice(0, -1));
    setContent(prev);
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
      setIsReviseOpen(false);
    } catch (e: any) {
      setRevisionError(e.message ?? 'Revision failed');
    } finally {
      setRevising(false);
    }
  };

  return (
    <div className="rounded-xl border border-border bg-card shadow-sm overflow-hidden">

      {/* Header — clicking left side toggles expand/collapse */}
      <div
        className="flex items-center justify-between px-3 py-2 border-b border-border bg-muted/40 cursor-pointer select-none"
        onClick={() => setIsExpanded(prev => !prev)}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <ChevronDown
            className={`h-3.5 w-3.5 text-muted-foreground flex-shrink-0 transition-transform duration-200 ${isExpanded ? 'rotate-0' : '-rotate-90'}`}
          />
          <FileText className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />
          <span className="text-xs font-medium text-foreground truncate">
            {templateName}
          </span>
          <Badge variant="secondary" className="text-[10px] px-1.5 py-0 h-4 font-normal flex-shrink-0">
            {category}
          </Badge>
          {triggeredBy === 'file-upload' && fileName && (
            <Badge variant="outline"
              className="text-[10px] px-1.5 py-0 h-4 font-normal flex-shrink-0 text-muted-foreground">
              📎 {fileName}
            </Badge>
          )}
        </div>

        {/* Action buttons — stop propagation so they don't toggle collapse */}
        <div className="flex items-center gap-1 flex-shrink-0" onClick={e => e.stopPropagation()}>
          {history.length > 1 && (
            <Button variant="ghost" size="icon" onClick={handleUndo}
              className="h-6 w-6 text-muted-foreground hover:text-foreground"
              title="Undo last change">
              <Undo2 className="h-3 w-3" />
            </Button>
          )}

          {isDirty && (
            <Button variant="ghost" size="sm" onClick={handleSave}
              disabled={saving}
              className="h-6 text-xs px-2 gap-1 text-primary hover:text-primary hover:bg-primary/10">
              {saving
                ? <Loader2 className="h-3 w-3 animate-spin" />
                : <Save className="h-3 w-3" />}
              {saving ? 'Saving…' : 'Save'}
            </Button>
          )}

          {savedFlash && !isDirty && (
            <span className="text-[10px] text-green-600 dark:text-green-400 px-1">
              ✓ Saved
            </span>
          )}

          <Button variant="ghost" size="sm" onClick={handleCopy}
            className="h-6 text-xs px-2 gap-1 text-muted-foreground hover:text-foreground">
            {copied
              ? <><Check className="h-3 w-3 text-green-500" />Copied</>
              : <><Copy className="h-3 w-3" />Copy</>}
          </Button>

          <Button
            variant="ghost"
            size="sm"
            onClick={() => setIsReviseOpen(prev => !prev)}
            className={`h-6 w-6 p-0 ${isReviseOpen ? 'text-primary bg-primary/10' : 'text-muted-foreground hover:text-foreground'}`}
            title="Ask AI to revise"
          >
            <Wand2 className="h-3 w-3" />
          </Button>

          {onDelete && (
            <Button
              variant="ghost"
              size="sm"
              onClick={onDelete}
              disabled={isDeleting}
              className="h-6 w-6 p-0 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
              title="Delete template"
            >
              {isDeleting
                ? <Loader2 className="h-3 w-3 animate-spin" />
                : <Trash2 className="h-3 w-3" />}
            </Button>
          )}
        </div>
      </div>

      {/* Dirty bar — always visible so engineers see unsaved state even when collapsed */}
      {isDirty && <div className="h-0.5 bg-primary/40 w-full" />}

      {/* Body + revision footer — only when expanded */}
      {isExpanded && (
        <>
          {/* Editable content */}
          <textarea
            ref={textareaRef}
            value={content}
            onChange={e => setContent(e.target.value)}
            className="w-full resize-none overflow-y-auto bg-transparent
                       text-sm leading-relaxed text-foreground font-mono
                       px-4 py-3 outline-none border-0
                       placeholder:text-muted-foreground"
            style={{ minHeight: '160px', maxHeight: '320px' }}
            placeholder="Template content…"
          />

          {saveError && (
            <div className="px-4 pb-2">
              <p className="text-xs text-destructive">{saveError}</p>
            </div>
          )}

          {/* AI Revision panel — only when wand is toggled on */}
          {isReviseOpen && (
            <div className="border-t border-border bg-muted/20 px-3 py-2">
              {revisionError && (
                <p className="text-xs text-destructive mb-1.5">{revisionError}</p>
              )}
              <div className="flex gap-2 items-center">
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
                  placeholder="Revise instruction… e.g. add the bug ID, shorten it"
                  className="flex-1 resize-none rounded-md border border-border
                             bg-background text-xs text-foreground
                             px-3 py-1.5 outline-none
                             focus:ring-1 focus:ring-ring
                             placeholder:text-muted-foreground
                             disabled:opacity-50"
                  style={{ minHeight: '30px', maxHeight: '72px' }}
                />
                <Button size="icon" variant="secondary"
                  onClick={handleRevise}
                  disabled={!revisionInput.trim() || revising}
                  className="h-7 w-7 shrink-0">
                  {revising
                    ? <Loader2 className="h-3 w-3 animate-spin" />
                    : <Send className="h-3 w-3" />}
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
