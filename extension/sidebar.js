// SR Copilot Sidebar
const SERVER_URL = 'http://localhost:3000';

// State
let currentSR = null;
let chatHistory = [];

// DOM Elements
const srBadge = document.getElementById('sr-badge');
const srNumber = document.getElementById('sr-number');
const srMeta = document.getElementById('sr-meta');
const emptyState = document.getElementById('empty-state');
const tabs = document.getElementById('tabs');
const extractBtn = document.getElementById('extract-btn');
const analyzeBtn = document.getElementById('analyze-btn');
const kbSearchBtn = document.getElementById('kb-search-btn');
const summaryContent = document.getElementById('summary-content');
const kbLinks = document.getElementById('kb-links');
const chatMessages = document.getElementById('chat-messages');
const chatInput = document.getElementById('chat-input');
const sendBtn = document.getElementById('send-btn');
const statusEl = document.getElementById('status');

console.log('[Sidebar] ✅ Initialized');

// ============================================
// SVG ICONS
// ============================================

const ICONS = {
  user: `<svg class="icon" viewBox="0 0 24 24"><path d="M20 21V19C20 17.9391 19.5786 16.9217 18.8284 16.1716C18.0783 15.4214 17.0609 15 16 15H8C6.93913 15 5.92172 15.4214 5.17157 16.1716C4.42143 16.9217 4 17.9391 4 19V21"></path><circle cx="12" cy="7" r="4"></circle></svg>`,
  bot: `<svg class="icon" viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="10" rx="2"></rect><circle cx="12" cy="5" r="2"></circle><path d="M12 7V11"></path><line x1="8" y1="16" x2="8" y2="16"></line><line x1="16" y1="16" x2="16" y2="16"></line></svg>`,
  file: `<svg class="icon" viewBox="0 0 24 24"><path d="M13 2H6C5.46957 2 4.96086 2.21071 4.58579 2.58579C4.21071 2.96086 4 3.46957 4 4V20C4 20.5304 4.21071 21.0391 4.58579 21.4142C4.96086 21.7893 5.46957 22 6 22H18C18.5304 22 19.0391 21.7893 19.4142 21.4142C19.7893 21.0391 20 20.5304 20 20V9L13 2Z"></path><polyline points="13 2 13 9 20 9"></polyline></svg>`,
  externalLink: `<svg class="icon" style="width: 14px; height: 14px;" viewBox="0 0 24 24"><path d="M18 13V19C18 19.5304 17.7893 20.0391 17.4142 20.4142C17.0391 20.7893 16.5304 21 16 21H5C4.46957 21 3.96086 20.7893 3.58579 20.4142C3.21071 20.0391 3 19.5304 3 19V8C3 7.46957 3.21071 6.96086 3.58579 6.58579C3.96086 6.21071 4.46957 6 5 6H11"></path><polyline points="15 3 21 3 21 9"></polyline><line x1="10" y1="14" x2="21" y2="3"></line></svg>`
};

// ============================================
// LISTENERS
// ============================================

// Listen for SR data from background
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  console.log('[Sidebar] Received message:', message.type);
  
  if (message.type === 'SR_DETECTED' && message.data) {
    handleSRData(message.data);
    sendResponse({ received: true });
  }
  
  return true;
});

// Extract button
extractBtn?.addEventListener('click', handleExtract);

// Analyze button
analyzeBtn?.addEventListener('click', handleAnalyze);

// KB Search button
kbSearchBtn?.addEventListener('click', handleKBSearch);

// Send chat button
sendBtn?.addEventListener('click', handleSendChat);

// Chat input enter key
chatInput?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    handleSendChat();
  }
});

// Tab switching
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    const tabName = tab.dataset.tab;
    switchTab(tabName);
  });
});

// ============================================
// SR EXTRACTION
// ============================================

async function handleExtract() {
  extractBtn.disabled = true;
  const originalContent = extractBtn.innerHTML;
  extractBtn.innerHTML = `
    <div class="spinner"></div>
    Extracting...
  `;
  showStatus('Extracting SR data...', 'info');

  try {
    const response = await chrome.runtime.sendMessage({ 
      action: 'EXTRACT_SR_REQUEST' 
    });

    if (!response?.success) {
      throw new Error(response?.error || 'Extraction failed');
    }
    
  } catch (error) {
    console.error('[Sidebar] Extract error:', error);
    showStatus('❌ ' + error.message, 'error');
    extractBtn.disabled = false;
    extractBtn.innerHTML = originalContent;
  }
}

async function handleSRData(srData) {
  console.log('[Sidebar] Processing SR:', srData.sr_number);
  currentSR = srData;

  // Hide empty state
  emptyState.classList.add('hidden');
  tabs.classList.add('visible');
  srBadge.classList.add('visible');

  // Update SR badge
  srNumber.textContent = srData.sr_number;
  srMeta.innerHTML = `
    <strong>${srData.severity || 'Unknown'}</strong> • 
    ${srData.product || 'N/A'} • 
    ${srData.status || 'Open'}
  `;

  // Reset extract button
  extractBtn.disabled = false;
  extractBtn.innerHTML = `
    <svg class="icon" viewBox="0 0 24 24">
      <path d="M21 15V19C21 19.5304 20.7893 20.0391 20.4142 20.4142C20.0391 20.7893 19.5304 21 19 21H5C4.46957 21 3.96086 20.7893 3.58579 20.4142C3.21071 20.0391 3 19.5304 3 19V15"></path>
      <polyline points="7 10 12 15 17 10"></polyline>
      <line x1="12" y1="15" x2="12" y2="3"></line>
    </svg>
    Extract
  `;

  // Enable buttons
  analyzeBtn.disabled = false;
  kbSearchBtn.disabled = false;
  chatInput.disabled = false;
  chatInput.placeholder = 'Ask about this SR...';
  sendBtn.disabled = false;

  showStatus(`✅ Extracted ${srData.sr_number}`, 'success');

  // Reset content areas
  summaryContent.innerHTML = `
    <div style="color: #888; font-size: 14px; text-align: center; padding: 20px;">
      Click <strong>"Analyze SR"</strong> to generate AI insights
    </div>
  `;
  
  kbLinks.innerHTML = `
    <div style="color: #888; font-size: 14px; text-align: center; padding: 20px;">
      Click <strong>"Search KB"</strong> to find relevant articles
    </div>
  `;
}

// ============================================
// ANALYSIS
// ============================================

async function handleAnalyze() {
  if (!currentSR) return;

  analyzeBtn.disabled = true;
  analyzeBtn.textContent = 'Analyzing...';
  
  summaryContent.innerHTML = `
    <div class="loading">
      <div class="spinner"></div>
      Analyzing SR ${currentSR.sr_number}...
    </div>
  `;

  try {
    const response = await fetch(`${SERVER_URL}/sr/${currentSR.sr_number}/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    });

    if (!response.ok) throw new Error('Analysis failed');

    const data = await response.json();
    
    if (data.summary) {
      summaryContent.innerHTML = marked.parse(data.summary);
      showStatus('✅ Analysis complete', 'success');
    }

  } catch (error) {
    console.error('[Sidebar] Analysis error:', error);
    summaryContent.innerHTML = `
      <div style="color: #f87171; font-size: 14px;">
        ❌ Analysis failed: ${error.message}
      </div>
    `;
    showStatus('❌ Analysis failed', 'error');
  } finally {
    analyzeBtn.disabled = false;
    analyzeBtn.innerHTML = `
      <svg class="icon" viewBox="0 0 24 24">
        <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon>
      </svg>
      Analyze SR
    `;
  }
}

// ============================================
// KB SEARCH
// ============================================

async function handleKBSearch() {
  if (!currentSR) return;

  kbSearchBtn.disabled = true;
  kbSearchBtn.textContent = 'Searching...';
  
  kbLinks.innerHTML = `
    <div class="loading">
      <div class="spinner"></div>
      Searching knowledge base...
    </div>
  `;

  try {
    const query = currentSR.problem_description || 
                  `${currentSR.product} ${currentSR.title}`;

    console.log('[Sidebar] KB search query:', query);

    // ✅ FIXED: Use correct endpoint /kb-search
    const response = await fetch(`${SERVER_URL}/kb-search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query })
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('[Sidebar] KB search failed:', response.status, errorText);
      throw new Error(`KB search failed: ${response.status}`);
    }

    const data = await response.json();
    console.log('[Sidebar] KB search response:', data);
    
    if (data.links && data.links.length > 0) {
      renderKBLinks(data.links);
      showStatus(`✅ Found ${data.links.length} KB articles`, 'success');
    } else {
      kbLinks.innerHTML = `
        <div style="color: #888; font-size: 14px; text-align: center; padding: 20px;">
          No KB articles found for this query.
        </div>
      `;
    }

  } catch (error) {
    console.error('[Sidebar] KB search error:', error);
    kbLinks.innerHTML = `
      <div style="color: #f87171; font-size: 14px; text-align: center; padding: 20px;">
        ❌ KB search failed: ${error.message}
      </div>
    `;
    showStatus('❌ KB search failed', 'error');
  } finally {
    kbSearchBtn.disabled = false;
    kbSearchBtn.innerHTML = `
      <svg class="icon" viewBox="0 0 24 24">
        <circle cx="11" cy="11" r="8"></circle>
        <path d="M21 21L16.65 16.65"></path>
      </svg>
      Search KB
    `;
  }
}

function renderKBLinks(articles) {
  kbLinks.innerHTML = articles.map(article => `
    <a href="${article.url}" target="_blank" class="kb-link">
      <div class="kb-link-icon">
        ${ICONS.file}
      </div>
      <div class="kb-link-content">
        <div class="kb-link-title">${article.title}</div>
      </div>
      ${ICONS.externalLink}
    </a>
  `).join('');
}

// ============================================
// CHAT
// ============================================

async function handleSendChat() {
  const message = chatInput.value.trim();
  if (!message || !currentSR) return;

  // Add user message
  addMessage('user', message);
  chatInput.value = '';
  chatInput.disabled = true;
  sendBtn.disabled = true;

  // Add loading indicator
  const loadingId = Date.now();
  addMessage('assistant', '<div class="loading"><div class="spinner"></div>Thinking...</div>', loadingId);

  try {
    const response = await fetch(`${SERVER_URL}/sr/${currentSR.sr_number}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: message,
        history: chatHistory
      })
    });

    if (!response.ok) throw new Error('Chat failed');

    const data = await response.json();
    
    // Remove loading, add real response
    removeMessage(loadingId);
    addMessage('assistant', data.answer || data.response || data.message);

    // Update history
    chatHistory.push(
      { role: 'user', content: message },
      { role: 'assistant', content: data.answer || data.response }
    );

  } catch (error) {
    console.error('[Sidebar] Chat error:', error);
    removeMessage(loadingId);
    addMessage('assistant', `❌ Error: ${error.message}`);
  } finally {
    chatInput.disabled = false;
    sendBtn.disabled = false;
    chatInput.focus();
  }
}

function addMessage(role, content, id) {
  const messageEl = document.createElement('div');
  messageEl.className = `message ${role}`;
  if (id) messageEl.dataset.id = id;
  
  const icon = role === 'user' ? ICONS.user : ICONS.bot;
  const time = new Date().toLocaleTimeString('en-US', { 
    hour: '2-digit', 
    minute: '2-digit' 
  });
  
  messageEl.innerHTML = `
    <div class="message-avatar">${icon}</div>
    <div class="message-content">
      ${marked.parse(content)}
      <div class="message-time">${time}</div>
    </div>
  `;
  
  chatMessages.appendChild(messageEl);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

function removeMessage(id) {
  const messageEl = chatMessages.querySelector(`[data-id="${id}"]`);
  if (messageEl) messageEl.remove();
}

// ============================================
// UI HELPERS
// ============================================

function switchTab(tabName) {
  document.querySelectorAll('.tab').forEach(t => {
    t.classList.toggle('active', t.dataset.tab === tabName);
  });
  
  document.querySelectorAll('.tab-content').forEach(c => {
    c.classList.toggle('active', c.id === `${tabName}-tab`);
  });
}

function showStatus(message, type = 'info') {
  statusEl.textContent = message;
  statusEl.className = `status visible ${type}`;
  
  setTimeout(() => {
    statusEl.classList.remove('visible');
  }, 3000);
}

// ============================================
// MARKDOWN PARSER
// ============================================

const marked = {
  parse(text) {
    return text
      .replace(/### (.*)/g, '<h3>$1</h3>')
      .replace(/## (.*)/g, '<h3>$1</h3>')
      .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
      .replace(/\n\n/g, '</p><p>')
      .replace(/\n- /g, '<li>')
      .replace(/\n/g, '<br>')
      .replace(/<li>/g, '</p><ul><li>')
      .replace(/<\/li><li>/g, '</li><li>')
      .replace(/<\/li>([^<])/g, '</li></ul><p>$1');
  }
};

// Check for existing SR on load
chrome.storage.local.get(['currentSR'], (result) => {
  if (result.currentSR) {
    handleSRData(result.currentSR);
  }
});
