console.log('[Popup] Popup script loaded');

let extracting = false; // Prevent duplicate calls

async function extractSR(forceMode = false) {
  if (extracting) {
    console.log('[Popup] Already extracting, ignoring duplicate call');
    return;
  }

  extracting = true;
  const statusDiv = document.getElementById('status');
  
  if (!statusDiv) {
    console.error('[Popup] Status div not found');
    extracting = false;
    return;
  }

  statusDiv.style.display = 'block';
  statusDiv.className = 'status info';
  statusDiv.textContent = forceMode ? '⚡ Force extracting...' : '⏳ Checking SR page...';

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    
    if (!tab) {
      throw new Error('No active tab found');
    }

    if (!tab.url.includes('fa-etmi-saasfaprod1.fa.ocs.oraclecloud.com')) {
      statusDiv.className = 'status error';
      statusDiv.textContent = '❌ Not an Oracle page. Open an SR first.';
      extracting = false;
      return;
    }

    console.log('[Popup] Current tab URL:', tab.url);
    statusDiv.textContent = '⏳ Injecting extraction script...';

    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['content-sr.js']
      });
      console.log('[Popup] Content script injected successfully');
    } catch (injectError) {
      console.log('[Popup] Script already loaded:', injectError.message);
    }

    await new Promise(resolve => setTimeout(resolve, 500));
    statusDiv.textContent = '⏳ Extracting SR data...';

    chrome.tabs.sendMessage(
      tab.id,
      { action: 'extractSR', forceMode: forceMode },
      async (response) => {
        if (chrome.runtime.lastError) {
          console.error('[Popup] Message error:', chrome.runtime.lastError);
          statusDiv.className = 'status error';
          statusDiv.textContent = `❌ Cannot connect. Refresh the SR page and try again.`;
          extracting = false;
          return;
        }

        if (response?.error) {
          console.error('[Popup] Extraction error:', response.error);
          statusDiv.className = 'status error';
          statusDiv.textContent = `❌ ${response.error}`;
          extracting = false;
          return;
        }

        if (!response?.success || !response?.data) {
          statusDiv.className = 'status error';
          statusDiv.textContent = '❌ No data extracted. Try "Force Extract" button.';
          extracting = false;
          return;
        }

        console.log('[Popup] Extracted data:', response.data);
        statusDiv.textContent = '⏳ Sending to backend...';

        try {
          // ✅ FIX: Changed from /api/sr-data to /sr-data
          const result = await fetch('http://localhost:3000/sr-data', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ...response.data,
              auto_summarize: false
            })
          });

          if (!result.ok) {
            const errorText = await result.text();
            throw new Error(`Server ${result.status}: ${errorText}`);
          }

          const data = await result.json();
          console.log('[Popup] Backend response:', data);
          
          statusDiv.className = 'status success';
          const srNumber = data.sr_number || response.data.sr_number;
          statusDiv.textContent = `✅ Extracted SR ${srNumber}`;

          // ✅ FIX: Changed from srData.sr_number to srNumber
          setTimeout(() => {
            chrome.tabs.create({
              url: `http://localhost:5173/sr-extractor?sr=${srNumber}`
            });
            window.close();
          }, 1000);

        } catch (error) {
          console.error('[Popup] Backend error:', error);
          statusDiv.className = 'status error';
          statusDiv.textContent = `❌ Backend error: ${error.message}`;
          extracting = false;
        }
      }
    );

  } catch (error) {
    console.error('[Popup] Fatal error:', error);
    statusDiv.className = 'status error';
    statusDiv.textContent = `❌ Error: ${error.message}`;
    extracting = false;
  }
}

// ✅ FIX: Removed duplicate event listeners, kept only one set
document.getElementById('extract-btn').addEventListener('click', () => extractSR(false));
document.getElementById('force-extract-btn').addEventListener('click', () => extractSR(true));
document.getElementById('open-app-btn').addEventListener('click', () => {
  chrome.tabs.create({ url: 'http://localhost:5173' });
  window.close();
});
