import { useState } from 'react';
import { Paperclip, ClipboardList, Loader2, Copy, Check, ChevronDown, ChevronUp, Bug } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import type { SystemEventMessage, GeneratedTemplate } from '@/types/sr.types';

interface SystemEventCardProps {
  message: SystemEventMessage;
  onFillTemplate?: (
    templateId: string,
    fileContext?: { name: string; type?: string }
  ) => Promise<GeneratedTemplate | null>;
  loadingTemplateId?: string | null;
}

export function SystemEventCard({ message, onFillTemplate, loadingTemplateId }: SystemEventCardProps) {
  if (message.type === 'sr-loaded') {
    return <SRLoadedCard metadata={message.metadata} />;
  }
  if (message.type === 'file-uploaded') {
    return (
      <FileUploadedCard
        metadata={message.metadata}
        onFillTemplate={onFillTemplate}
        loadingTemplateId={loadingTemplateId}
      />
    );
  }
  if (message.type === 'template-generated') {
    return <TemplateGeneratedCard template={message.metadata as GeneratedTemplate} />;
  }
  if (message.type === 'bug-found') {
    return <BugStatusCard bug={message.metadata} />;
  }
  return null;
}

// ── SR Loaded divider ─────────────────────────────────────────────────────────
function SRLoadedCard({ metadata }: { metadata: any }) {
  return (
    <div className="flex items-center gap-3 px-4 py-2 my-1">
      <Separator className="flex-1" />
      <div className="text-center shrink-0">
        <p className="text-xs font-medium text-muted-foreground">
          {metadata.srNumber} loaded
        </p>
        {metadata.product && (
          <p className="text-xs text-muted-foreground/60">
            {metadata.product}
            {metadata.severity ? ` · Sev ${metadata.severity}` : ''}
            {metadata.messageCount ? ` · ${metadata.messageCount} messages` : ''}
          </p>
        )}
      </div>
      <Separator className="flex-1" />
    </div>
  );
}

// ── File uploaded card with inline data-collection fill ───────────────────────
function FileUploadedCard({ metadata, onFillTemplate, loadingTemplateId }: {
  metadata: any;
  onFillTemplate?: SystemEventCardProps['onFillTemplate'];
  loadingTemplateId?: string | null;
}) {
  const [result, setResult] = useState<GeneratedTemplate | null>(null);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const isLoading = loadingTemplateId === 'odm-data-collection';

  const handleFill = async () => {
    if (!onFillTemplate) return;
    const gen = await onFillTemplate('odm-data-collection', {
      name: metadata.fileName,
      type: metadata.fileType,
    });
    if (gen) {
      setResult(gen);
      setOpen(true);
    }
  };

  const copy = () => {
    if (!result) return;
    navigator.clipboard.writeText(result.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="mx-4 my-2 rounded-xl border border-border bg-card shadow-sm overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3">
        <div className="flex items-center gap-2 min-w-0">
          <Paperclip className="h-4 w-4 text-muted-foreground shrink-0" />
          <div className="min-w-0">
            <p className="text-sm font-medium truncate">{metadata.fileName}</p>
            <p className="text-xs text-muted-foreground">
              {metadata.fileType || 'file'} · uploaded
            </p>
          </div>
        </div>

        <Button
          size="sm"
          variant={result ? 'outline' : 'default'}
          className="shrink-0 h-7 text-xs gap-1.5"
          onClick={result ? () => setOpen(o => !o) : handleFill}
          disabled={isLoading}
        >
          {isLoading ? (
            <><Loader2 className="h-3 w-3 animate-spin" /> Analyzing...</>
          ) : result ? (
            <>{open ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />} Data Collection</>
          ) : (
            <><ClipboardList className="h-3 w-3" /> Data Collection</>
          )}
        </Button>
      </div>

      {/* Expanded template content */}
      {result && open && (
        <div className="border-t border-border bg-muted/30">
          <div className="flex items-center justify-between px-4 py-2">
            <Badge variant="secondary" className="text-xs">ODM Data Collection</Badge>
            <Button size="sm" variant="outline" className="h-6 text-xs gap-1" onClick={copy}>
              {copied ? <><Check className="h-3 w-3" /> Copied</> : <><Copy className="h-3 w-3" /> Copy</>}
            </Button>
          </div>
          <ScrollArea className="max-h-64">
            <pre className="px-4 pb-3 text-xs font-mono text-foreground whitespace-pre-wrap leading-relaxed">
              {result.content}
            </pre>
          </ScrollArea>
        </div>
      )}
    </div>
  );
}

// ── Bug status card ───────────────────────────────────────────────────────────
export function BugStatusCard({ bug }: { bug: any }) {
  const statusVariant: Record<string, string> = {
    'Open':             'text-red-600 bg-red-50 border-red-200 dark:bg-red-950/30 dark:border-red-900',
    'Work in Progress': 'text-orange-600 bg-orange-50 border-orange-200 dark:bg-orange-950/30 dark:border-orange-900',
    'Fixed':            'text-green-600 bg-green-50 border-green-200 dark:bg-green-950/30 dark:border-green-900',
    'Resolved':         'text-green-600 bg-green-50 border-green-200 dark:bg-green-950/30 dark:border-green-900',
    'Closed':           'text-muted-foreground bg-muted/50 border-border',
    'Reopened':         'text-red-600 bg-red-50 border-red-200 dark:bg-red-950/30 dark:border-red-900',
  };
  const statusClass = statusVariant[bug.status_name] || 'text-muted-foreground bg-muted/50 border-border';

  return (
    <div className="mx-4 my-2 flex items-center gap-3 px-4 py-2.5 rounded-xl border border-border bg-card shadow-sm">
      <Bug className="h-4 w-4 text-muted-foreground shrink-0" />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-semibold text-foreground">Bug {bug.bug_id}</span>
          <span className={`text-xs px-2 py-0.5 rounded-full border font-medium ${statusClass}`}>
            {bug.status_name}
          </span>
          <span className="text-xs text-muted-foreground">{bug.severity_name}</span>
        </div>
        <p className="text-xs text-foreground/80 truncate mt-0.5">{bug.subject}</p>
        <p className="text-xs text-muted-foreground/70 mt-0.5">
          {bug.assignee} · {bug.component}
          {bug.fix_release ? ` · Fix: ${bug.fix_release}` : ''}
        </p>
      </div>
    </div>
  );
}

// ── Template generated card (from manual/chat fill) ───────────────────────────
export function TemplateGeneratedCard({ template }: { template: GeneratedTemplate }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const copy = () => {
    navigator.clipboard.writeText(template.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div
      id={`template-card-${template.id}`}
      className="mx-4 my-2 rounded-xl border border-primary/20 bg-primary/5 overflow-hidden"
    >
      <Collapsible open={open} onOpenChange={setOpen}>
        <div className="flex items-center justify-between px-4 py-3">
          <CollapsibleTrigger className="flex items-center gap-2 min-w-0 flex-1 text-left hover:opacity-80 transition-opacity">
            <ClipboardList className="h-4 w-4 text-primary shrink-0" />
            <span className="text-sm font-medium truncate">{template.templateName}</span>
            <Badge variant="outline" className="text-xs shrink-0">{template.category}</Badge>
            {open ? (
              <ChevronUp className="h-3 w-3 text-muted-foreground ml-auto shrink-0" />
            ) : (
              <ChevronDown className="h-3 w-3 text-muted-foreground ml-auto shrink-0" />
            )}
          </CollapsibleTrigger>
          <Button
            size="sm"
            variant="outline"
            className="h-6 text-xs gap-1 ml-2 shrink-0"
            onClick={e => { e.stopPropagation(); copy(); }}
          >
            {copied ? <><Check className="h-3 w-3" /> Copied</> : <><Copy className="h-3 w-3" /> Copy</>}
          </Button>
        </div>

        <CollapsibleContent>
          <div className="border-t border-primary/10 bg-background">
            <ScrollArea className="max-h-72">
              <pre className="px-4 py-3 text-xs font-mono text-foreground whitespace-pre-wrap leading-relaxed">
                {template.content}
              </pre>
            </ScrollArea>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}
