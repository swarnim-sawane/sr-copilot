import { useState } from 'react';
import { ClipboardList, FileText, Bug, Microscope, Loader2, AlertTriangle } from 'lucide-react';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { ScrollArea } from '@/components/ui/scroll-area';
import type { GeneratedTemplate } from '@/types/sr.types';
import { deleteGeneratedTemplate } from '@/api/api';
import { EditableTemplateCard } from './EditableTemplateCard';

interface GeneratedTemplatesPanelProps {
  srNumber: string;
  useGroq: boolean;
  isOpen: boolean;
  onClose: () => void;
  templates: GeneratedTemplate[];
  availableTemplates: any[];
  loadingTemplateId: string | null;
  onFillTemplate: (templateId: string) => Promise<GeneratedTemplate | null>;
}

const CATEGORY_ICONS: Record<string, React.ReactNode> = {
  ODM: <Microscope className="h-3.5 w-3.5" />,
  'Non-ODM': <FileText className="h-3.5 w-3.5" />,
  Defect: <Bug className="h-3.5 w-3.5" />,
};

export function GeneratedTemplatesPanel({
  srNumber,
  useGroq,
  isOpen,
  onClose,
  templates,
  availableTemplates,
  loadingTemplateId,
  onFillTemplate,
}: GeneratedTemplatesPanelProps) {
  // Group library templates by category
  const grouped = availableTemplates.reduce<Record<string, any[]>>((acc, t) => {
    const cat = t.category || 'Other';
    if (!acc[cat]) acc[cat] = [];
    acc[cat].push(t);
    return acc;
  }, {});

  const [deletedIds, setDeletedIds] = useState<Set<string>>(new Set());
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await deleteGeneratedTemplate(srNumber, id);
      setDeletedIds(prev => new Set([...prev, id]));
    } catch (e) {
      console.error('Failed to delete template:', e);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <Sheet open={isOpen} onOpenChange={open => { if (!open) onClose(); }}>
      <SheetContent side="right" className="w-96 p-0 flex flex-col">
        <SheetHeader className="px-4 py-3 border-b flex-shrink-0 pr-10">
          <SheetTitle className="flex items-center gap-2 text-sm">
            <ClipboardList className="h-4 w-4" />
            Templates
            {templates.length - deletedIds.size > 0 && (
              <Badge variant="secondary" className="text-xs">{templates.length - deletedIds.size}</Badge>
            )}
          </SheetTitle>
        </SheetHeader>

        <Tabs defaultValue="generated" className="flex flex-col flex-1 min-h-0">
          <TabsList className="mx-4 mt-3 flex-shrink-0">
            <TabsTrigger value="generated" className="flex-1 text-xs">
              Generated
              {templates.length - deletedIds.size > 0 && (
                <Badge variant="secondary" className="ml-1.5 h-4 text-xs px-1">{templates.length - deletedIds.size}</Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="library" className="flex-1 text-xs">Library</TabsTrigger>
          </TabsList>

          {/* Generated Templates Tab */}
          <TabsContent value="generated" className="flex-1 min-h-0 mt-2">
            <ScrollArea className="h-full">
              {templates.filter(t => !deletedIds.has(t.id)).length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 px-4 text-center">
                  <ClipboardList className="h-8 w-8 text-muted-foreground mb-3" />
                  <p className="text-sm text-muted-foreground">No templates generated yet</p>
                  <p className="text-xs text-muted-foreground/60 mt-1">Use the Library tab to fill a template</p>
                </div>
              ) : (
                <div className="px-3 pb-4 space-y-3">
                  {templates
                    .filter(t => !deletedIds.has(t.id))
                    .map(t => (
                      <EditableTemplateCard
                        key={t.id}
                        srNumber={srNumber}
                        id={t.id}
                        templateName={t.templateName}
                        category={t.category}
                        triggeredBy={t.triggeredBy}
                        fileName={t.fileContext?.name}
                        initialContent={t.content}
                        useGroq={useGroq}
                        onDelete={() => handleDelete(t.id)}
                        isDeleting={deletingId === t.id}
                      />
                    ))}
                </div>
              )}
            </ScrollArea>
          </TabsContent>

          {/* Library Tab */}
          <TabsContent value="library" className="flex-1 min-h-0 mt-2">
            <ScrollArea className="h-full">
              <div className="px-3 pb-4 space-y-4">
                {/* Pinned: Escalation Update */}
                <div className="rounded-lg border border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/30 p-3">
                  <div className="flex items-center gap-1.5 mb-2">
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                    <span className="text-xs font-semibold text-amber-700 dark:text-amber-400 uppercase tracking-wide">
                      Quick Fill
                    </span>
                  </div>
                  <LibraryTemplateItem
                    template={{ id: 'escalation-update', name: 'Escalation Update' }}
                    isLoading={loadingTemplateId === 'escalation-update'}
                    onFill={() => onFillTemplate('escalation-update')}
                  />
                </div>
                <Separator />
                {Object.entries(grouped).map(([category, items], catIdx) => (
                  <div key={category}>
                    {catIdx > 0 && <Separator className="mb-4" />}
                    <div className="flex items-center gap-1.5 mb-2 px-1">
                      <span className="text-muted-foreground">{CATEGORY_ICONS[category]}</span>
                      <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                        {category}
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {items.map(t => (
                        <LibraryTemplateItem
                          key={t.id}
                          template={t}
                          isLoading={loadingTemplateId === t.id}
                          onFill={() => onFillTemplate(t.id)}
                        />
                      ))}
                    </div>
                  </div>
                ))}
                {Object.keys(grouped).length === 0 && (
                  <div className="flex flex-col items-center justify-center py-12 text-center">
                    <p className="text-sm text-muted-foreground">No templates available</p>
                  </div>
                )}
              </div>
            </ScrollArea>
          </TabsContent>
        </Tabs>
      </SheetContent>
    </Sheet>
  );
}

// ── Library template item (fill button) ───────────────────────────────────────
function LibraryTemplateItem({
  template,
  isLoading,
  onFill,
}: {
  template: any;
  isLoading: boolean;
  onFill: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-border bg-card hover:bg-muted/30 transition-colors">
      <span className="text-xs font-medium truncate flex-1">{template.name}</span>
      <Button
        size="sm"
        variant="outline"
        className="h-6 text-xs gap-1 shrink-0"
        onClick={onFill}
        disabled={isLoading}
      >
        {isLoading ? (
          <><Loader2 className="h-3 w-3 animate-spin" /> Filling...</>
        ) : (
          <><ClipboardList className="h-3 w-3" /> Fill</>
        )}
      </Button>
    </div>
  );
}
