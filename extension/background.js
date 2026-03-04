const SERVER_URL = "http://localhost:3000";
const POLL_INTERVAL = 2000; // Poll every 2 seconds

// KB Tab URL patterns
const KB_TAB_PATTERNS = [
  "https://*/fscmUI/redwood/knowledgesearch/*",
  "https://*/mosc/*",
  "https://*/knowledgesearch/*"
];

// Track current SR per tab
const tabSRMap = new Map();

// Polling flags
let kbPolling = false;
let extractionPolling = false;

// ============================================
// KB SEARCH JOB POLLING
// ============================================

async function pollForKBJobs() {
  if (kbPolling) return;
  kbPolling = true;

  try {
    const response = await fetch(`${SERVER_URL}/kb-job/next`);

    if (response.status === 204) {
      return; // No jobs available
    }

    if (!response.ok) {
      console.error("[KB Worker] Server error:", response.status);
      return;
    }

    const job = await response.json();
    console.log(`[KB Worker] 📦 Got KB search job ${job.id}: "${job.query}"`);

    // Find existing KB tab
    const tabs = await chrome.tabs.query({ url: KB_TAB_PATTERNS });

    if (tabs.length === 0) {
      console.warn("[KB Worker] ❌ No KB tab open, failing job");
      await fetch(`${SERVER_URL}/kb-job/${job.id}/result`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          error: "No KB tab open. Please open the Knowledge Base search page."
        })
      });
      return;
    }

    const tab = tabs[0];
    console.log(`[KB Worker] ✓ Found KB tab ${tab.id}: ${tab.url}`);

    // Send search job to content script
    try {
      await chrome.tabs.sendMessage(tab.id, {
        type: "RUN_KB_SEARCH",
        job
      });
      console.log("[KB Worker] ✓ Search message sent successfully");
    } catch (err) {
      console.warn("[KB Worker] Content script not responding, injecting...");
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ["content.js"]
        });
        console.log("[KB Worker] ✓ Content script injected");

        await new Promise(resolve => setTimeout(resolve, 500));

        await chrome.tabs.sendMessage(tab.id, {
          type: "RUN_KB_SEARCH",
          job
        });
        console.log("[KB Worker] ✓ Search message sent after injection");
      } catch (injectErr) {
        console.error("[KB Worker] ❌ Failed to inject/send:", injectErr);
        await fetch(`${SERVER_URL}/kb-job/${job.id}/result`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            error: "Could not inject content script. Please refresh the KB tab."
          })
        });
      }
    }

  } catch (error) {
    console.error("[KB Worker] Poll error:", error);
  } finally {
    kbPolling = false;
  }
}

// ============================================
// ARTICLE EXTRACTION JOB POLLING
// ============================================

async function pollForExtractionJobs() {
  if (extractionPolling) return;
  extractionPolling = true;

  try {
    const response = await fetch(`${SERVER_URL}/kb-extract-job/next`);

    if (response.status === 204) {
      return; // No jobs available
    }

    if (!response.ok) {
      console.error("[KB Worker] Server error:", response.status);
      return;
    }

    const job = await response.json();
    console.log("[KB Worker] Got extraction job:", job);

    const tabs = await chrome.tabs.query({ url: KB_TAB_PATTERNS });

    if (tabs.length === 0) {
      console.warn("[KB Worker] No KB tab open for extraction");
      await fetch(`${SERVER_URL}/kb-extract-job/${job.id}/result`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          error: "No KB tab open. Please open the Knowledge Base page."
        })
      });
      return;
    }

    const tab = tabs[0];
    console.log(`[KB Worker] Navigating to article: ${job.url}`);

    // Navigate to the article URL
    await chrome.tabs.update(tab.id, { url: job.url });

    // Wait for navigation to complete
    await waitForTabLoad(tab.id);

    console.log("[KB Worker] Page loaded, extracting content...");

    // Inject content script if needed
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ["content.js"]
      });
      console.log("[KB Worker] Content script injected for extraction");
    } catch (err) {
      console.log("[KB Worker] Content script already loaded");
    }

    // Small delay to ensure script is ready
    await new Promise(resolve => setTimeout(resolve, 1000));

    // Request extraction
    try {
      const response = await chrome.tabs.sendMessage(tab.id, {
        type: "EXTRACT_ARTICLE_CONTENT"
      });

      if (response && response.ok) {
        console.log("[KB Worker] ✅ Article content extracted successfully");
        await fetch(`${SERVER_URL}/kb-extract-job/${job.id}/result`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            content: response.content
          })
        });
      } else {
        throw new Error(response?.error || "Extraction failed");
      }

    } catch (err) {
      console.error("[KB Worker] Extraction error:", err);
      await fetch(`${SERVER_URL}/kb-extract-job/${job.id}/result`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          error: err.message || "Content extraction failed"
        })
      });
    }

  } catch (error) {
    console.error("[KB Worker] Extraction poll error:", error);
  } finally {
    extractionPolling = false;
  }
}

// Helper function to wait for tab to finish loading
function waitForTabLoad(tabId) {
  return new Promise((resolve) => {
    const checkStatus = setInterval(async () => {
      const tab = await chrome.tabs.get(tabId);
      if (tab.status === 'complete') {
        clearInterval(checkStatus);
        resolve();
      }
    }, 500);

    // Timeout after 15 seconds
    setTimeout(() => {
      clearInterval(checkStatus);
      resolve();
    }, 15000);
  });
}

// ============================================
// MESSAGE LISTENER
// ============================================

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  console.log('[Background] Received message:', message.type || message.action, 'from', sender.tab ? 'tab' : 'extension');
  if (message.type === 'HEALTH_CHECK') {
    sendResponse({ status: 'ok', timestamp: Date.now() });
    return true;
  }
  // 1. KB Search results from content script
  if (message.type === 'KB_RESULTS') {
    const { jobId, links, error } = message;
    fetch(`${SERVER_URL}/kb-job/${jobId}/result`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ links, error })
    })
      .then(() => {
        console.log(`[KB Worker] ✅ Sent ${links?.length || 0} links to backend`);
        sendResponse({ ok: true });
      })
      .catch(err => {
        console.error("[KB Worker] ❌ Failed to send results:", err);
        sendResponse({ ok: false, error: err.message });
      });
    return true;
  }

  // 2. Sidebar → Content Script: Extract request
  if (message.action === 'EXTRACT_SR_REQUEST') {
    console.log('[Background] Relaying extract request to active tab...');
    chrome.tabs.query({ active: true, currentWindow: true }, async (tabs) => {
      if (!tabs[0]?.id) {
        sendResponse({ success: false, error: 'No active tab' });
        return;
      }

      const tabId = tabs[0].id;
      try {
        chrome.tabs.sendMessage(tabId, { action: 'extractSR' }, (response) => {
          if (chrome.runtime.lastError) {
            console.warn('[Background] Content script not loaded, injecting...');
            chrome.scripting.executeScript({
              target: { tabId },
              files: ['content-sr.js']
            }).then(() => {
              console.log('[Background] Content script injected, waiting...');
              setTimeout(() => {
                chrome.tabs.sendMessage(tabId, { action: 'extractSR' }, (retryResponse) => {
                  if (chrome.runtime.lastError) {
                    sendResponse({ success: false, error: chrome.runtime.lastError.message });
                  } else {
                    sendResponse(retryResponse || { success: true });
                  }
                });
              }, 1000);
            }).catch(err => {
              sendResponse({ success: false, error: 'Failed to inject: ' + err.message });
            });
          } else {
            sendResponse(response || { success: true });
          }
        });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    });
    return true;
  }

  // 3. Content Script → Sidebar: SR extracted
  if (message.type === 'SR_EXTRACTED') {
    (async () => {
      try {
        await handleSRExtracted(message.data, sender.tab);
        sendResponse({ success: true });
      } catch (err) {
        console.error('[Background] Error processing SR_EXTRACTED:', err);
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  // 4. Open sidebar
  if (message.type === 'OPEN_SIDEBAR') {
    chrome.sidePanel.open({ tabId: sender.tab.id });
    sendResponse({ opened: true });
    return true;
  }
});

// ============================================
// SR EXTRACTION HANDLER
// ============================================

async function handleSRExtracted(srData, tab) {
  console.log(`[Background] Processing SR: ${srData?.sr_number || 'UNKNOWN'}`);
  try {
    // 1. Send to backend
    const response = await fetch(`${SERVER_URL}/sr-data`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(srData)
    });

    if (response.ok) {
      console.log('[Background] ✅ SR data sent to backend');
    }

    // 2. Store locally
    await chrome.storage.local.set({ currentSR: srData });

    // 3. Track SR for this tab
    if (tab?.id) tabSRMap.set(tab.id, srData.sr_number);

    // 4. Broadcast to sidebar
    chrome.runtime.sendMessage(
      { type: 'SR_DETECTED', data: srData },
      (resp) => {
        if (chrome.runtime.lastError) {
          console.log('[Background] No sidebar listening (ok if closed)');
        } else {
          console.log('[Background] ✅ Sidebar received SR');
        }
      }
    );

    console.log('[Background] ✅ SR processing complete');
  } catch (error) {
    console.error('[Background] ❌ Error:', error);
    throw error;
  }
}

// ============================================
// TAB TRACKING
// ============================================

chrome.tabs.onRemoved.addListener((tabId) => {
  tabSRMap.delete(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete') {
    const srNumber = tabSRMap.get(tabId);
    if (srNumber) {
      console.log(`[Background] Tab ${tabId} reloaded, SR: ${srNumber}`);
    }
  }
});

// ============================================
// ACTION BUTTON
// ============================================

chrome.action.onClicked.addListener((tab) => {
  console.log('[Background] Opening sidebar');
  chrome.sidePanel.open({ tabId: tab.id });
});

// ============================================
// EXTENSION INITIALIZATION
// ============================================

console.log('[Background] ✅ Extension started, starting KB job polling...');

// Start polling immediately
pollForKBJobs();
pollForExtractionJobs();

// Set up continuous polling
setInterval(pollForKBJobs, POLL_INTERVAL);
setInterval(pollForExtractionJobs, POLL_INTERVAL);

// Also start on extension install/update
chrome.runtime.onInstalled.addListener(() => {
  console.log('[Background] Extension installed/updated, injecting scripts...');

  chrome.tabs.query({}, (tabs) => {
    tabs.forEach((tab) => {
      if (tab.url?.includes('oracle.com')) {
        if (tab.id != null) {
          chrome.scripting.executeScript({
            target: { tabId: tab.id },
            files: ['content.js', 'content-sr.js']
          }).catch(err => console.warn('[Background] Injection failed:', err));
        } else {
          console.warn('[Background] Tab ID is null or undefined');
        }
      }
    });
  });
});

console.log('[Background] ✅ All workers initialized');
