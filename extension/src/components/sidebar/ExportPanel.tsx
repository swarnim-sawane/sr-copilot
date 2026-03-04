import { useState } from 'react';
import { 
  Download, 
  FileText, 
  FileJson, 
  Mail, 
  Copy, 
  CheckCircle,
  BookOpen,
  ClipboardList
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { 
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { toast } from 'sonner';

interface ExportData {
  srNumber?: string;
  srData?: any;
  summary?: string;
  kbArticles?: Array<{ title: string; url: string; snippet?: string }>;
  messages?: Array<{ role: string; content: string; timestamp: string }>;
}

interface ExportPanelProps {
  data: ExportData;
  className?: string;
}

export function ExportPanel({ data, className }: ExportPanelProps) {
  const [copiedItem, setCopiedItem] = useState<string | null>(null);

  const copyToClipboard = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedItem(label);
      toast.success(`${label} copied to clipboard`);
      setTimeout(() => setCopiedItem(null), 2000);
    } catch (err) {
      toast.error('Failed to copy to clipboard');
    }
  };

  const generateMarkdownReport = (): string => {
    const lines: string[] = [];
    
    lines.push(`# SR Analysis Report: ${data.srNumber || 'Unknown SR'}`);
    lines.push(`Generated: ${new Date().toISOString()}`);
    lines.push('');
    
    if (data.summary) {
      lines.push('## Summary');
      lines.push(data.summary);
      lines.push('');
    }
    
    if (data.kbArticles && data.kbArticles.length > 0) {
      lines.push('## Related KB Articles');
      data.kbArticles.forEach((kb, i) => {
        lines.push(`${i + 1}. [${kb.title}](${kb.url})`);
        if (kb.snippet) {
          lines.push(`   > ${kb.snippet}`);
        }
      });
      lines.push('');
    }
    
    if (data.messages && data.messages.length > 0) {
      lines.push('## Chat History');
      data.messages.forEach(msg => {
        const role = msg.role === 'user' ? '**You**' : '**AI**';
        lines.push(`${role}: ${msg.content}`);
        lines.push('');
      });
    }
    
    return lines.join('\n');
  };

  const generateJSONExport = (): string => {
    return JSON.stringify({
      sr_number: data.srNumber,
      exported_at: new Date().toISOString(),
      sr_data: data.srData,
      analysis: {
        summary: data.summary,
        kb_articles: data.kbArticles,
      },
      chat_history: data.messages,
    }, null, 2);
  };

  const generateRunbook = (): string => {
    const lines: string[] = [];
    
    lines.push(`# Runbook: ${data.srNumber || 'SR'}`);
    lines.push('');
    lines.push('## Issue Summary');
    lines.push(data.summary || 'No summary available');
    lines.push('');
    lines.push('## Resolution Steps');
    lines.push('1. [ ] Review the problem description');
    lines.push('2. [ ] Check related KB articles');
    lines.push('3. [ ] Analyze logs and metrics');
    lines.push('4. [ ] Implement fix');
    lines.push('5. [ ] Verify resolution');
    lines.push('6. [ ] Document findings');
    lines.push('');
    lines.push('## References');
    if (data.kbArticles && data.kbArticles.length > 0) {
      data.kbArticles.forEach(kb => {
        lines.push(`- [${kb.title}](${kb.url})`);
      });
    }
    lines.push('');
    lines.push('## Notes');
    lines.push('_Add your notes here_');
    
    return lines.join('\n');
  };

  const generateEmailDraft = (): string => {
    const lines: string[] = [];
    
    lines.push(`Subject: Update on ${data.srNumber || 'Service Request'}`);
    lines.push('');
    lines.push('Hi,');
    lines.push('');
    lines.push('Please find below the update on this service request:');
    lines.push('');
    lines.push('**Summary:**');
    lines.push(data.summary || 'Analysis pending');
    lines.push('');
    if (data.kbArticles && data.kbArticles.length > 0) {
      lines.push('**Relevant Documentation:**');
      data.kbArticles.slice(0, 3).forEach(kb => {
        lines.push(`- ${kb.title}: ${kb.url}`);
      });
      lines.push('');
    }
    lines.push('Please let me know if you have any questions.');
    lines.push('');
    lines.push('Best regards');
    
    return lines.join('\n');
  };

  const downloadFile = (content: string, filename: string, mimeType: string) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast.success(`Downloaded ${filename}`);
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className={className}>
          <Download className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="text-xs">Export Options</DropdownMenuLabel>
        <DropdownMenuSeparator />
        
        <DropdownMenuItem 
          onClick={() => copyToClipboard(data.summary || '', 'Summary')}
          className="text-xs cursor-pointer"
        >
          {copiedItem === 'Summary' ? (
            <CheckCircle className="h-3.5 w-3.5 mr-2 text-green-500" />
          ) : (
            <Copy className="h-3.5 w-3.5 mr-2" />
          )}
          Copy Summary
        </DropdownMenuItem>

        <DropdownMenuItem 
          onClick={() => copyToClipboard(generateEmailDraft(), 'Email Draft')}
          className="text-xs cursor-pointer"
        >
          {copiedItem === 'Email Draft' ? (
            <CheckCircle className="h-3.5 w-3.5 mr-2 text-green-500" />
          ) : (
            <Mail className="h-3.5 w-3.5 mr-2" />
          )}
          Copy Email Draft
        </DropdownMenuItem>

        <DropdownMenuItem 
          onClick={() => copyToClipboard(generateRunbook(), 'Runbook')}
          className="text-xs cursor-pointer"
        >
          {copiedItem === 'Runbook' ? (
            <CheckCircle className="h-3.5 w-3.5 mr-2 text-green-500" />
          ) : (
            <ClipboardList className="h-3.5 w-3.5 mr-2" />
          )}
          Copy Runbook Template
        </DropdownMenuItem>

        <DropdownMenuSeparator />

        <DropdownMenuItem 
          onClick={() => downloadFile(
            generateMarkdownReport(), 
            `${data.srNumber || 'sr'}-report.md`,
            'text/markdown'
          )}
          className="text-xs cursor-pointer"
        >
          <FileText className="h-3.5 w-3.5 mr-2" />
          Download Markdown Report
        </DropdownMenuItem>

        <DropdownMenuItem 
          onClick={() => downloadFile(
            generateJSONExport(), 
            `${data.srNumber || 'sr'}-export.json`,
            'application/json'
          )}
          className="text-xs cursor-pointer"
        >
          <FileJson className="h-3.5 w-3.5 mr-2" />
          Download JSON Export
        </DropdownMenuItem>

        <DropdownMenuItem 
          onClick={() => downloadFile(
            generateRunbook(), 
            `${data.srNumber || 'sr'}-runbook.md`,
            'text/markdown'
          )}
          className="text-xs cursor-pointer"
        >
          <BookOpen className="h-3.5 w-3.5 mr-2" />
          Download Runbook
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
