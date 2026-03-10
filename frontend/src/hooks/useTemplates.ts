import { useState, useEffect, useCallback } from 'react';
import type { GeneratedTemplate } from '@/types/sr.types';
import { getTemplates, fillTemplateAPI, getGeneratedTemplates } from '@/api/api';

function mapFromAPI(t: any, srNumber: string): GeneratedTemplate {
  return {
    id: t.id,
    templateId: t.template_id || t.templateId,
    templateName: t.template_name || t.templateName,
    category: t.category,
    content: t.content,
    triggeredBy: t.triggered_by || t.triggeredBy || 'manual',
    fileContext: t.file_name ? { name: t.file_name } : (t.fileContext || undefined),
    generatedAt: t.created_at || t.generatedAt,
    srNumber,
  };
}

export function useTemplates(srNumber: string) {
  const [templates, setTemplates] = useState<GeneratedTemplate[]>([]);
  const [availableTemplates, setAvailableTemplates] = useState<any[]>([]);
  const [loadingTemplateId, setLoadingTemplateId] = useState<string | null>(null);

  // Load available (library) templates once on mount
  useEffect(() => {
    getTemplates()
      .then(d => setAvailableTemplates(d.templates || []))
      .catch(console.error);
  }, []);

  // Reset + reload on every SR change
  useEffect(() => {
    // Clear immediately — prevents old SR's templates from showing
    setTemplates([]);

    // Load from localStorage for instant display
    try {
      const saved = localStorage.getItem(`sr_templates_${srNumber}`);
      if (saved) {
        const parsed: GeneratedTemplate[] = JSON.parse(saved);
        if (parsed.length > 0) setTemplates(parsed);
      }
    } catch {}

    // Sync from DB — source of truth (catches auto-fills, other sessions)
    getGeneratedTemplates(srNumber)
      .then(d => {
        // Always call setTemplates (even for empty) so DB wins over stale localStorage
        setTemplates(d.templates?.length > 0
          ? d.templates.map((t: any) => mapFromAPI(t, srNumber))
          : []);
      })
      .catch(console.error);
  }, [srNumber]);

  // Persist generated templates to localStorage (always write to keep in sync)
  useEffect(() => {
    localStorage.setItem(`sr_templates_${srNumber}`, JSON.stringify(templates));
  }, [templates, srNumber]);

  const fillTemplate = useCallback(async (
    templateId: string,
    options?: {
      triggeredBy?: GeneratedTemplate['triggeredBy'];
      fileContext?: { name: string; type?: string };
      additionalContext?: string;
      useGroq?: boolean;
    }
  ): Promise<GeneratedTemplate | null> => {
    setLoadingTemplateId(templateId);
    try {
      const data = await fillTemplateAPI(srNumber, templateId, options);
      if (!data.success) throw new Error(data.error || 'Fill failed');

      const generated: GeneratedTemplate = {
        id: data.id,
        templateId: data.templateId,
        templateName: data.templateName,
        category: data.category,
        content: data.content,
        triggeredBy: data.triggeredBy,
        fileContext: data.fileContext || undefined,
        generatedAt: data.generatedAt,
        srNumber,
      };

      setTemplates(prev => [generated, ...prev.filter(t => t.id !== generated.id)]);
      return generated;
    } catch (e) {
      console.error('[useTemplates] fillTemplate failed:', e);
      return null;
    } finally {
      setLoadingTemplateId(null);
    }
  }, [srNumber]);

  return { templates, availableTemplates, loadingTemplateId, fillTemplate };
}
