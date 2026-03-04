import { useState, useCallback, useEffect } from "react";
import { Bot, Minimize2, Maximize2 } from "lucide-react";
import { SRBadge } from "./SRBadge";
import { SummarySection } from "./SummarySection";
import { KBResultsSection } from "./KBResultsSection";
import { TechnicalDetailsSection } from "./TechnicalDetailsSection";
import { ChatInterface } from "./ChatInterface";
import { QuickActionsBar } from "./QuickActionsBar";
import { MessagesTimeline } from "./MessagesTimeline";
import { SettingsPanel, loadSettings, CopilotSettings } from "./SettingsPanel";
import { ExportPanel } from "./ExportPanel";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useSRCopilot } from "@/hooks/useSRCopilot";
import { SRData, KBLink, ChatMessage } from "@/types/sr.types";
import { toast } from "sonner";

interface SRCopilotSidebarProps {
  // For direct data injection (from extension)
  initialSRData?: SRData | null;
  // For fetching from backend
  srNumber?: string;
  // Demo mode
  demoMode?: boolean;
}

export const SRCopilotSidebar = ({
  initialSRData,
  srNumber: initialSRNumber,
  demoMode = false,
}: SRCopilotSidebarProps) => {
  const [isMinimized, setIsMinimized] = useState(false);
  const [settings, setSettings] = useState<CopilotSettings>(loadSettings);
  const [activeTab, setActiveTab] = useState<string>("analysis");

  // Use the copilot hook for real API integration
  const {
    srData,
    srNumber,
    isLoadingSR,
    srError,
    analysis,
    isAnalyzing,
    analysisError,
    messages,
    isTyping,
    chatError,
    kbArticles,
    isSearchingKB,
    loadSR,
    setSRData,
    analyze,
    sendMessage,
    regenerateSummary,
    searchKnowledgeBase,
    clearChat,
    reset,
  } = useSRCopilot({ autoAnalyze: false });

  const [isExtracting, setIsExtracting] = useState(false);

  // Demo mode state (for preview/testing)
  const [demoState, setDemoState] = useState<{
    srData: SRData | null;
    summary: string | null;
    kbLinks: KBLink[];
    messages: ChatMessage[];
    isAnalyzing: boolean;
    isChatLoading: boolean;
  }>({
    srData: null,
    summary: null,
    kbLinks: [],
    messages: [],
    isAnalyzing: false,
    isChatLoading: false,
  });

  // Initialize with provided data
  useEffect(() => {
    if (initialSRData) {
      if (demoMode) {
        setDemoState(prev => ({ ...prev, srData: initialSRData }));
      } else {
        setSRData(initialSRData);
      }
    } else if (initialSRNumber && !demoMode) {
      loadSR(initialSRNumber);
    }
  }, [initialSRData, initialSRNumber, demoMode, setSRData, loadSR]);

  // Demo mode handlers
  const handleDemoAnalyze = useCallback(() => {
    setDemoState(prev => ({ ...prev, isAnalyzing: true }));

    setTimeout(() => {
      setDemoState(prev => ({
        ...prev,
        isAnalyzing: false,
        summary: `## Executive Summary\n\nCustomer experiencing intermittent **ORA-12541: TNS:no listener** errors during peak hours. Impact: Critical business operations affected.\n\n## Root Cause Analysis\n\nPreliminary analysis indicates network saturation during peak load, combined with listener timeout configuration mismatch.\n\n## Recommended Actions\n\n1. Increase listener queue size\n2. Review network infrastructure\n3. Apply Patch 34567890`,
        kbLinks: [
          { title: "ORA-12541 Troubleshooting Guide", url: "https://support.oracle.com/kb/123456", relevance: 95 },
          { title: "TNS Listener Best Practices", url: "https://support.oracle.com/kb/234567", relevance: 88 },
          { title: "Network Configuration for RAC", url: "https://support.oracle.com/kb/345678", relevance: 72 },
        ],
      }));
      toast.success("Analysis complete");
    }, 2000);
  }, []);

  const handleDemoChat = useCallback((content: string) => {
    const userMessage: ChatMessage = {
      id: Date.now().toString(),
      role: "user",
      content,
      timestamp: new Date().toISOString(),
    };
    setDemoState(prev => ({
      ...prev,
      messages: [...prev.messages, userMessage],
      isChatLoading: true,
    }));

    setTimeout(() => {
      const aiResponse: ChatMessage = {
        id: (Date.now() + 1).toString(),
        role: "assistant",
        content: generateMockResponse(content, demoState.srData),
        timestamp: new Date().toISOString(),
      };
      setDemoState(prev => ({
        ...prev,
        messages: [...prev.messages, aiResponse],
        isChatLoading: false,
      }));
    }, 1500);
  }, [demoState.srData]);

  // Determine which state to use
  const currentSRData = demoMode ? demoState.srData : srData;
  const currentSummary = demoMode ? demoState.summary : analysis?.summary || null;
  const currentKBLinks = demoMode ? demoState.kbLinks : kbArticles;
  const currentMessages = demoMode ? demoState.messages : messages;
  const currentIsAnalyzing = demoMode ? demoState.isAnalyzing : isAnalyzing;
  const currentIsChatLoading = demoMode ? demoState.isChatLoading : isTyping;

  const handleAnalyze = demoMode ? handleDemoAnalyze : analyze;
  const handleRegenerate = demoMode ? handleDemoAnalyze : regenerateSummary;
  const handleSendMessage = demoMode ? handleDemoChat : sendMessage;

  // Add this useEffect at the top of your component (after state declarations)
  // Listen for SR data from background script (UPDATED)
  useEffect(() => {
    const handleMessage = (message: any) => {
      console.log('[Sidebar] Received message:', message);

      if (message.type === 'SR_DETECTED' && message.data) {
        const srData = message.data as SRData;

        if (demoMode) {
          setDemoState(prev => ({ ...prev, srData }));
        } else {
          setSRData(srData);
        }

        setIsExtracting(false);
        toast.success(`✅ Extracted ${srData.sr_number}`);

        // 🔹 NEW: auto-analyze and KB search for real mode
        if (!demoMode) {
          if (srData.sr_number) {
            // load by SR number if your hook expects that
            loadSR(srData.sr_number);
          } else {
            // or directly analyze current in‑memory SR
            analyze();
          }

          // optional: fire a default KB search based on product/category
          const kbQuery =
            srData.problem_description ||
            `${srData.product || ''} ${srData.category || ''} ${srData.title || ''}`.trim();

          if (kbQuery) {
            searchKnowledgeBase(kbQuery);
          }
        }
      }
    };

    chrome.runtime.onMessage.addListener(handleMessage);
    return () => chrome.runtime.onMessage.removeListener(handleMessage);
  }, [demoMode, setSRData, setDemoState, analyze, loadSR, searchKnowledgeBase]);

  // Extract handler - sends request to background (UPDATED)
  const handleExtractSR = useCallback(() => {
    setIsExtracting(true);
    console.log('[Sidebar] Sending extract request to background...');

    chrome.runtime.sendMessage(
      { action: 'EXTRACT_SR_REQUEST' },
      (response) => {
        console.log('[Sidebar] Background response:', response);

        if (chrome.runtime.lastError) {
          setIsExtracting(false);
          toast.error('Failed: ' + chrome.runtime.lastError.message);
          return;
        }

        if (!response?.success) {
          setIsExtracting(false);
          toast.error(response?.error || 'Extraction failed');
        }

        // Note: isExtracting will be set to false when SR_DETECTED arrives
      }
    );

    // Timeout safety
    setTimeout(() => {
      setIsExtracting(false);
    }, 15000);
  }, []);




  const handleExport = useCallback(() => {
    if (!currentSRData) return;

    const exportData = {
      sr: currentSRData,
      summary: currentSummary,
      kbLinks: currentKBLinks,
      messages: currentMessages,
      exportedAt: new Date().toISOString(),
    };

    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${currentSRData.sr_number}-analysis.json`;
    a.click();
    URL.revokeObjectURL(url);

    toast.success(`Exported ${currentSRData.sr_number}-analysis.json`);
  }, [currentSRData, currentSummary, currentKBLinks, currentMessages]);

  const handleSettingsSave = useCallback((newSettings: CopilotSettings) => {
    setSettings(newSettings);
  }, []);

  if (isMinimized) {
    return (
      <div className="w-12 h-full bg-card border-l border-border flex flex-col items-center py-4">
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setIsMinimized(false)}
          className="mb-4"
        >
          <Maximize2 className="w-4 h-4" />
        </Button>
        <div className="w-8 h-8 rounded-lg bg-oracle/20 flex items-center justify-center">
          <Bot className="w-4 h-4 text-oracle" />
        </div>
        {currentSRData && (
          <span className="mt-2 text-[9px] text-muted-foreground writing-mode-vertical">
            {currentSRData.sr_number.slice(-6)}
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen w-full bg-background text-foreground overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between p-4 border-b border-border bg-card/50 backdrop-blur-sm shrink-0">
        <div className="flex items-center gap-3">
          <Bot className="w-6 h-6 text-oracle" />
          <div>
            <h2 className="font-semibold text-lg text-foreground">SR Copilot</h2>
            <p className="text-xs text-muted-foreground">AI-Powered Assistant</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <ExportPanel
            data={{
              srNumber: currentSRData?.sr_number,
              srData: currentSRData,
              summary: currentSummary,
              kbArticles: currentKBLinks,
              messages: currentMessages.map((m) => ({
                role: m.role,
                content: m.content,
                timestamp: m.timestamp, // Already a string, no conversion needed
              })),
            }}
            className="h-7 w-7"
          />
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setIsMinimized(true)}
            className="h-7 w-7"
          >
            <Minimize2 className="w-4 h-4" />
          </Button>
        </div>
      </div>

      <div className="shrink-0">
        <SRBadge
          srData={currentSRData}
          isLoading={isLoadingSR}
          onExtract={handleExtractSR}
          extracting={isExtracting}
        />
      </div>


      {/* Error Display */}
      {(srError || analysisError) && (
        <div className="mx-4 mt-2 p-3 bg-destructive/20 border border-destructive/50 rounded-lg text-sm text-destructive shrink-0">
          {srError || analysisError}
        </div>
      )}

      {/* Tabs for Content */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="flex flex-col flex-1 min-h-0 px-4">
        <TabsList className="grid w-full grid-cols-3 shrink-0">
          <TabsTrigger value="analysis">Analysis</TabsTrigger>
          <TabsTrigger value="timeline">Timeline</TabsTrigger>
          <TabsTrigger value="chat">Chat</TabsTrigger>
        </TabsList>

        {/* Analysis Tab */}
        <TabsContent
          value="analysis"
          className="hidden data-[state=active]:block flex-1 overflow-y-auto space-y-4 py-4"
        >
          <SummarySection
            summary={currentSummary}
            isLoading={currentIsAnalyzing}
            onRegenerate={handleRegenerate}
          />
          <KBResultsSection kbLinks={currentKBLinks} isLoading={isSearchingKB} />
          <TechnicalDetailsSection srData={currentSRData} />
        </TabsContent>

        {/* Timeline Tab */}
        <TabsContent
          value="timeline"
          className="hidden data-[state=active]:block flex-1 overflow-y-auto py-4"
        >
          <MessagesTimeline messages={currentSRData?.messages} />
        </TabsContent>

        {/* Chat Tab */}
        <TabsContent
          value="chat"
          className="hidden data-[state=active]:flex flex-1 flex-col min-h-0"
        >
          {chatError && (
            <div className="mb-2 p-3 bg-destructive/20 border border-destructive/50 rounded-lg text-sm text-destructive">
              {chatError}
            </div>
          )}
          <ChatInterface
            messages={currentMessages}
            onSendMessage={handleSendMessage}
            isLoading={currentIsChatLoading}
            disabled={!currentSRData}
          />
        </TabsContent>
      </Tabs>

      {/* Quick Actions */}
      <div className="border-t border-border bg-card/50 backdrop-blur-sm p-4 shrink-0">
        <QuickActionsBar
          onRefresh={handleRegenerate}
          onExport={handleExport}
          disabled={!currentSRData}
          isLoading={currentIsAnalyzing}
        />
      </div>

    </div>
  );

};

// Mock response generator (for demo mode)
function generateMockResponse(question: string, srData: SRData | null): string {
  if (!srData) return "Please extract an SR first to get AI assistance.";

  const lower = question.toLowerCase();

  if (lower.includes("root cause")) {
    return `Based on the SR analysis for ${srData.sr_number}:\n\nThe most likely root cause appears to be related to ${srData.category || 'the reported issue'}. I'd recommend checking:\n\n1. Recent configuration changes\n2. Resource utilization metrics\n3. Related error logs around ${srData.created_date}\n\nWould you like me to search for relevant KB articles?`;
  }

  if (lower.includes("similar") || lower.includes("related")) {
    return `I found potential patterns for ${srData.sr_number}:\n\nBased on the ${srData.severity || 'reported'} severity and ${srData.product || 'product'} category, similar issues have been reported. Common resolutions include:\n\n• Applying latest patches\n• Configuration adjustments\n• Environment-specific tuning\n\nShall I search for specific KB articles?`;
  }

  if (lower.includes("next step") || lower.includes("recommend")) {
    return `Recommended next steps for ${srData.sr_number}:\n\n1. **Gather logs** - Collect relevant diagnostic data\n2. **Review KB articles** - Check the suggested articles above\n3. **Verify environment** - Confirm versions and configurations\n4. **Test in lower environment** - If applicable\n\nDo you need help with any specific step?`;
  }

  return `I'm analyzing ${srData.sr_number} regarding: "${question}"\n\nBased on the available data:\n• Product: ${srData.product || 'Unknown'}\n• Category: ${srData.category || 'Unknown'}\n• Status: ${srData.status || 'Unknown'}\n\nI can help you investigate further. Would you like me to search for specific KB articles or analyze particular aspects of this SR?`;
}
