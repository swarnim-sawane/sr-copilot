import * as fs from 'fs';

export interface LogAnalysis {
  totalLines: number;
  errors: string[];
  warnings: string[];
  criticalPatterns: string[];
  summary: string;
}

export function analyzeLogFile(filePath: string): LogAnalysis {
  try {
    const logContent = fs.readFileSync(filePath, 'utf-8');
    const lines = logContent.split('\n');
    
    const analysis: LogAnalysis = {
      totalLines: lines.length,
      errors: [],
      warnings: [],
      criticalPatterns: [],
      summary: ''
    };

    lines.forEach((line, index) => {
      // Extract errors
      if (/error|exception|failed|fatal/i.test(line)) {
        analysis.errors.push(`[Line ${index + 1}] ${line.trim().substring(0, 150)}`);
      }
      
      // Extract warnings
      if (/warn|warning|deprecated/i.test(line)) {
        analysis.warnings.push(`[Line ${index + 1}] ${line.trim().substring(0, 150)}`);
      }
      
      // Critical patterns
      if (/ora-\d+|http [45]\d{2}|timeout|connection refused|access denied|auth.*fail/i.test(line)) {
        analysis.criticalPatterns.push(line.trim().substring(0, 200));
      }
    });

    analysis.summary = generateLogSummary(analysis);
    
    return analysis;
  } catch (error) {
    console.error('[Log] Analysis failed:', error);
    throw new Error('Failed to analyze log file');
  }
}

function generateLogSummary(analysis: LogAnalysis): string {
  let summary = `📝 **Log File Analysis**\n\n`;
  summary += `- Total Lines: ${analysis.totalLines}\n`;
  summary += `- Errors: ${analysis.errors.length}\n`;
  summary += `- Warnings: ${analysis.warnings.length}\n`;
  summary += `- Critical Issues: ${analysis.criticalPatterns.length}\n\n`;

  if (analysis.errors.length > 0) {
    summary += `**Top Errors:**\n`;
    analysis.errors.slice(0, 5).forEach(err => {
      summary += `${err}\n`;
    });
    summary += `\n`;
  }

  if (analysis.criticalPatterns.length > 0) {
    summary += `**Critical Patterns:**\n`;
    analysis.criticalPatterns.slice(0, 3).forEach(pattern => {
      summary += `- ${pattern}\n`;
    });
  }

  return summary;
}
