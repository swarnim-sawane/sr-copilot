import * as fs from 'fs';

export interface HARAnalysis {
  totalRequests: number;
  failedRequests: Array<{
    url: string;
    method: string;
    status: number;
    statusText: string;
  }>;
  authIssues: Array<{
    url: string;
    status: number;
    headers: string[];
  }>;
  slowRequests: Array<{
    url: string;
    time: number;
  }>;
  summary: string;
}

export function analyzeHARFile(filePath: string): HARAnalysis {
  try {
    const harContent = fs.readFileSync(filePath, 'utf-8');
    const harData = JSON.parse(harContent);
    
    const entries = harData.log?.entries || [];
    
    const analysis: HARAnalysis = {
      totalRequests: entries.length,
      failedRequests: [],
      authIssues: [],
      slowRequests: [],
      summary: ''
    };

    entries.forEach((entry: any) => {
      const { request, response, time } = entry;
      const status = response?.status || 0;
      const url = request?.url || 'Unknown URL';

      // Failed requests (4xx, 5xx)
      if (status >= 400) {
        analysis.failedRequests.push({
          url: url.substring(0, 100), // Truncate long URLs
          method: request.method,
          status,
          statusText: response.statusText || 'Unknown'
        });
      }

      // Auth issues (401, 403)
      if (status === 401 || status === 403) {
        const authHeaders = (request.headers || [])
          .filter((h: any) => /authorization|auth|token/i.test(h.name))
          .map((h: any) => h.name);
        
        analysis.authIssues.push({
          url: url.substring(0, 100),
          status,
          headers: authHeaders
        });
      }

      // Slow requests (>3 seconds)
      if (time > 3000) {
        analysis.slowRequests.push({ 
          url: url.substring(0, 100), 
          time: Math.round(time) 
        });
      }
    });

    // Generate summary
    analysis.summary = generateHARSummary(analysis);
    
    return analysis;
  } catch (error) {
    console.error('[HAR] Analysis failed:', error);
    throw new Error('Failed to analyze HAR file');
  }
}

function generateHARSummary(analysis: HARAnalysis): string {
  let summary = `📊 HAR File Analysis: ${analysis.totalRequests} requests captured\n\n`;
  
  if (analysis.failedRequests.length > 0) {
    summary += `❌ **Failed Requests (${analysis.failedRequests.length}):**\n`;
    analysis.failedRequests.slice(0, 5).forEach(req => {
      summary += `- ${req.method} ${req.url}\n  Status: ${req.status} ${req.statusText}\n\n`;
    });
  }
  
  if (analysis.authIssues.length > 0) {
    summary += `🔒 **Authentication Issues (${analysis.authIssues.length}):**\n`;
    analysis.authIssues.forEach(issue => {
      summary += `- ${issue.url}\n  Status: ${issue.status}\n  Auth Headers: ${issue.headers.length > 0 ? issue.headers.join(', ') : 'None found'}\n\n`;
    });
  }
  
  if (analysis.slowRequests.length > 0) {
    summary += `⏱️ **Slow Requests (${analysis.slowRequests.length}):**\n`;
    analysis.slowRequests.slice(0, 3).forEach(req => {
      summary += `- ${req.url}: ${(req.time / 1000).toFixed(2)}s\n`;
    });
  }
  
  if (analysis.failedRequests.length === 0 && analysis.authIssues.length === 0) {
    summary += `✅ No critical issues found in HAR file`;
  }
  
  return summary;
}
