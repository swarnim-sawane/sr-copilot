import { useEffect, useState } from 'react';
import { SRCopilotSidebar } from '@/components/sidebar/SRCopilotSidebar';
import { SRData } from '@/types/sr.types';
import { FileQuestion, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';

// Type guard for chrome
const isChromeExtension = (): boolean => {
  return typeof chrome !== 'undefined' && 
         typeof chrome.runtime !== 'undefined' && 
         Boolean(chrome.runtime.id);
};

// Type for extension messages
interface ExtensionMessage {
  type: string;
  data?: SRData;
  [key: string]: any;
}

interface ExtensionResponse {
  data?: SRData;
  success?: boolean;
  [key: string]: any;
}

export default function Index() {
  const [srData, setSRData] = useState<SRData | null>(null);
  const [isExtension, setIsExtension] = useState<boolean>(false);
  const [isExtracting, setIsExtracting] = useState<boolean>(false);

  useEffect(() => {
    // Check if running in extension
    const inExtension = isChromeExtension();
    setIsExtension(inExtension);

    if (!inExtension) return;

    console.log('🚀 [Sidebar] Initializing in extension context');

    // Listen for SR data from background script
    const messageListener = (message: ExtensionMessage) => {
      console.log('📨 [Sidebar] Received message:', message);
      
      if (message.type === 'SR_DATA_UPDATED' && message.data) {
        const data = message.data as SRData;
        console.log('✅ [Sidebar] SR data received:', data.sr_number);
        setSRData(data);
        setIsExtracting(false);
        toast.success(`SR ${data.sr_number} extracted!`);
      }
    };

    chrome.runtime.onMessage.addListener(messageListener);

    // Request current SR data on mount
    chrome.runtime.sendMessage(
      { type: 'GET_CURRENT_SR' }, 
      (response: ExtensionResponse) => {
        if (chrome.runtime.lastError) {
          console.error('Error getting current SR:', chrome.runtime.lastError);
          return;
        }
        
        if (response?.data) {
          const data = response.data as SRData;
          console.log('✅ [Sidebar] Initial SR data loaded:', data.sr_number);
          setSRData(data);
        }
      }
    );

    // Check storage for cached SR data
    chrome.storage.local.get(['currentSR'], (result: { [key: string]: any }) => {
      if (result.currentSR) {
        const data = result.currentSR as SRData;
        console.log('📦 [Sidebar] Loaded SR from storage:', data.sr_number);
        setSRData(data);
      }
    });

    return () => {
      chrome.runtime.onMessage.removeListener(messageListener);
    };
  }, []);

  // Manual extract handler
  const handleExtract = async (): Promise<void> => {
    if (!isChromeExtension()) return;
    
    setIsExtracting(true);
    console.log('🔍 [Sidebar] Requesting SR extraction...');
    
    try {
      // Get active tab
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const activeTab = tabs[0];
      
      if (!activeTab?.id) {
        throw new Error('No active tab found');
      }

      console.log('📍 [Sidebar] Active tab:', activeTab.url);

      // Try to inject content script if not already loaded
      try {
        await chrome.scripting.executeScript({
          target: { tabId: activeTab.id },
          files: ['content-sr.js']
        });
        console.log('✅ [Sidebar] Content script injected');
        
        // Wait a moment for script to initialize
        await new Promise(resolve => setTimeout(resolve, 500));
      } catch (err) {
        console.log('ℹ️ [Sidebar] Content script already loaded or injection failed:', err);
      }

      // Send extraction request
      chrome.tabs.sendMessage(
        activeTab.id,
        { type: 'EXTRACT_SR' },
        (response: ExtensionResponse) => {
          if (chrome.runtime.lastError) {
            console.error('❌ [Sidebar] Message error:', chrome.runtime.lastError);
            toast.error('Failed to extract SR. Make sure you\'re on an Oracle SR page.');
            setIsExtracting(false);
            return;
          }
          
          if (response?.success && response?.data) {
            const data = response.data as SRData;
            console.log('✅ [Sidebar] Extraction successful');
            setSRData(data);
            toast.success(`SR ${data.sr_number} extracted!`);
          } else {
            console.warn('⚠️ [Sidebar] No SR data returned');
            toast.error('No SR found on this page');
          }
          
          setIsExtracting(false);
        }
      );

      // Timeout fallback
      setTimeout(() => {
        setIsExtracting(prev => {
          if (prev) {
            toast.error('Extraction timeout. Please try again.');
            return false;
          }
          return prev;
        });
      }, 10000);

    } catch (error) {
      console.error('❌ [Sidebar] Extract error:', error);
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      toast.error('Extraction failed: ' + errorMessage);
      setIsExtracting(false);
    }
  };

  // No SR state
  if (!srData) {
    return (
      <div className="flex flex-col items-center justify-center h-screen bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 text-white p-6">
        <div className="text-center space-y-6 max-w-md">
          <div className="flex justify-center">
            <div className="p-4 bg-blue-500/10 rounded-full">
              <FileQuestion className="w-16 h-16 text-blue-400" />
            </div>
          </div>
          
          <div className="space-y-2">
            <h1 className="text-2xl font-bold">No SR Detected</h1>
            <p className="text-slate-400">
              Navigate to an Oracle SR page to automatically extract and analyze service request data.
            </p>
          </div>

          {isExtension && (
            <Button 
              onClick={handleExtract}
              disabled={isExtracting}
              className="bg-blue-600 hover:bg-blue-700"
            >
              {isExtracting ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Extracting...
                </>
              ) : (
                'Extract Current Page'
              )}
            </Button>
          )}
          
          {!isExtension && (
            <p className="text-sm text-slate-500">
              Running in web mode. Extension features not available.
            </p>
          )}
        </div>
      </div>
    );
  }

  // Show sidebar with SR data
  return (
    <div className="h-screen bg-slate-900">
      <SRCopilotSidebar initialSRData={srData} />
    </div>
  );
}
