/**
 * Oracle SR Extractor - ULTIMATE VERSION
 * Combines Oracle-specific selectors with robust fallbacks
 */

class OracleSRExtractor {
    constructor() {
        this.sr_data = null;
    }

    isSRPage() {
        const url = window.location.href;
        const urlPatterns = [
            'service?flow=sr',
            'service/ec?flow=sr',
            'fscmUI/faces/',
            'deeplink?objType=SVC_SERVICE_REQUEST',
            '/redwood/service',
            'SR_MGMT_SERVICE_REQUEST',
            'redwood/x-limited-srviewer/main/main-messages-viewer'
        ];

        return urlPatterns.some(pattern => url.includes(pattern));
    }

    async extractSR() {
        console.log('[SR Extractor] Starting ULTIMATE extraction...');

        // Wait for Oracle components to load
        await this.waitForOracleComponents();

        const sr_data = {
            sr_number: this.extractSRNumber(),
            title: this.extractTitle(),
            url: window.location.href,
            extracted_at: new Date().toISOString(),

            // Classification
            product: this.extractOracleField('Product'),
            category: this.extractOracleField('Category'),
            sub_category: this.extractOracleField('Sub Category', 'SubCategory'),
            severity: this.extractOracleField('Severity'),
            status: this.extractOracleField('Status'),
            substatus: this.extractOracleField('Substatus', 'Sub Status'),

            // Parties
            owner: this.extractOracleField('Owner'),
            contact: this.extractOracleField('Contact'),
            account: this.extractOracleField('Account'),
            assigned_to: this.extractOracleField('Assigned To'),

            // Dates
            created_date: this.extractOracleField('Created'),
            updated_date: this.extractOracleField('Updated', 'Last Updated'),

            // Problem details
            problem_description: this.extractProblemDescription(),
            resolution_plan: this.extractResolutionPlan(),

            // THE CRITICAL PART - Messages
            messages: this.extractMessages(),

            // Additional
            knowledge_articles: this.extractKnowledgeArticles(),
            attachments: this.extractAttachments(),
        };

        this.sr_data = sr_data;
        console.log('… [SR Extractor] Extraction complete:', sr_data);
        return sr_data;
    }

    // Wait for Oracle JET components to fully load
    async waitForOracleComponents() {
        console.log('[SR Extractor] Waiting for Oracle components...');
        await new Promise(resolve => setTimeout(resolve, 1500));

        // Wait for oj-complete class (Oracle's way of saying component is ready)
        let attempts = 0;
        while (attempts < 10) {
            const completeElements = document.querySelectorAll('.oj-complete');
            if (completeElements.length > 5) {
                console.log('[SR Extractor] “ Oracle components loaded');
                return;
            }
            await new Promise(resolve => setTimeout(resolve, 300));
            attempts++;
        }
    }

    // ROBUST SR Number Extraction
    extractSRNumber() {
        console.log('[SR Extractor] Extracting SR number...');

        // Strategy 1: Oracle input components (most reliable)
        const oracleInputs = document.querySelectorAll(
            'oj-c-input-text[label-hint*="SR"], oj-c-input-text[id*="srNumber"], ' +
            'oj-input-text[label-hint*="SR"], input[id*="srNumber"]'
        );

        for (const input of oracleInputs) {
            const value = input.value || input.getAttribute('value');
            if (value && value.match(/\d+-\d{7,10}/)) {
                console.log('[SR Extractor] “ Found SR in Oracle input:', value);
                return value;
            }

            // Check for readonly display
            const displayElem = input.querySelector('[role="textbox"], .ReadonlyTextFieldInputStylesreadOnlyTextFieldInputBase');
            if (displayElem) {
                const text = displayElem.textContent.trim();
                if (text.match(/\d+-\d{7,10}/)) {
                    console.log('[SR Extractor] “ Found SR in readonly input:', text);
                    return text;
                }
            }
        }

        // Strategy 2: Look in divs with specific text pattern
        const readonlyDivs = document.querySelectorAll('[role="textbox"], [class*="readOnly"]');
        for (const div of readonlyDivs) {
            const text = div.textContent.trim();
            const match = text.match(/\b(\d+-\d{7,10})\b/);
            if (match) {
                console.log('[SR Extractor] “ Found SR in readonly div:', match[1]);
                return match[1];
            }
        }

        // Strategy 3: Look for "SR Number" label + nearby value
        const labels = document.querySelectorAll('label');
        for (const label of labels) {
            if (label.textContent.includes('SR Number')) {
                const parent = label.closest('div');
                if (parent) {
                    const match = parent.textContent.match(/\b(\d+-\d{7,10})\b/);
                    if (match) {
                        console.log('[SR Extractor] “ Found SR near label:', match[1]);
                        return match[1];
                    }
                }
            }
        }

        // Strategy 4: Page text search
        const allText = document.body.innerText;
        const textMatch = allText.match(/\b(\d+-\d{7,10})\b/);
        if (textMatch) {
            console.log('[SR Extractor] “ Found SR in page text:', textMatch[1]);
            return textMatch[1];
        }

        console.warn('[SR Extractor] âš  Could not find SR number');
        return 'UNKNOWN';
    }

    // Oracle-specific field extractor
    extractOracleField(...fieldNames) {
        for (const fieldName of fieldNames) {
            // Strategy 1: Oracle label + input pattern
            const labels = document.querySelectorAll('label');
            for (const label of labels) {
                const labelText = label.textContent.trim();
                if (labelText.toLowerCase() === fieldName.toLowerCase() ||
                    labelText.includes(fieldName)) {

                    // Find parent container
                    const container = label.closest('[class*="flex-item"], .oj-form-control, div');
                    if (container) {
                        // Look for readonly text
                        const readonly = container.querySelector('[role="textbox"], [class*="readOnly"]');
                        if (readonly) {
                            const value = readonly.textContent.trim();
                            if (value && value !== fieldName && value.length < 200) {
                                console.log(`[SR Extractor] “ Found ${fieldName}:`, value);
                                return value;
                            }
                        }

                        // Look for input value
                        const input = container.querySelector('input, select, textarea');
                        if (input) {
                            const value = input.value || input.textContent;
                            if (value && value.trim() && value.trim() !== fieldName) {
                                console.log(`[SR Extractor] “ Found ${fieldName}:`, value.trim());
                                return value.trim();
                            }
                        }
                    }
                }
            }

            // Strategy 2: Text pattern in body
            const allText = document.body.innerText;
            const regex = new RegExp(`${fieldName}\\s*\\n\\s*([^\\n]+)`, 'i');
            const match = allText.match(regex);
            if (match && match[1].trim() && match[1].trim() !== 'N/A') {
                console.log(`[SR Extractor] “ Found ${fieldName}:`, match[1].trim());
                return match[1].trim();
            }
        }

        return null;
    }

    // Extract title
    extractTitle() {
        // Look for problem summary
        const richTextOutputs = document.querySelectorAll('oj-sp-output-rich-text, .oj-sp-output-rich-text');
        for (const output of richTextOutputs) {
            const text = output.textContent.trim();
            if (text.length > 30 && text.length < 1000) {
                return text;
            }
        }

        const h1 = document.querySelector('h1');
        if (h1) {
            return h1.textContent.trim();
        }

        return 'No title found';
    }

    // Extract problem description
    extractProblemDescription() {
        console.log('[SR Extractor] Extracting problem description...');

        // Strategy 1: Look for the INITIAL customer message/email subject
        const emailSubjects = document.querySelectorAll('[class*="subject"], [class*="header"]');
        for (const elem of emailSubjects) {
            const text = elem.textContent.trim();
            // Look for the SR subject pattern (contains SR number and description)
            if (text.includes(this.sr_data?.sr_number || 'SR') && text.length > 50 && text.length < 500) {
                console.log('[SR Extractor] “ Found problem in email subject');
                return text;
            }
        }

        // Strategy 2: Look specifically in problem description section
        const problemSections = document.querySelectorAll('[id*="problem"], [class*="problem"]');
        for (const section of problemSections) {
            const richText = section.querySelector('[id*="outputrichtextcontainer"]');
            if (richText) {
                const text = richText.textContent.trim();
                if (text.length > 50 && text.length < 5000) {
                    console.log('[SR Extractor] “ Found problem in dedicated section');
                    return text;
                }
            }
        }

        // Strategy 3: Look in first message content
        const firstMessage = document.querySelector('li.oj-listview-item-element [id*="outputrichtextcontainer"]');
        if (firstMessage) {
            const text = firstMessage.textContent.trim();
            if (text.length > 50) {
                console.log('[SR Extractor] “ Using first message as problem description');
                return text;
            }
        }

        return null;
    }


    // Add this new method to the OracleSRExtractor class

    // Parse Oracle's D/M/YYYY H:MM AM/PM format to ISO string
    parseOracleTimestamp(raw) {
        const normalized = raw.replace(/\s+/g, ' ').trim();
        const match = normalized.match(/(\d{1,2})\/(\d{1,2})\/(\d{4}),?\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)/i);
        if (!match) return null;

        let [, day, month, year, hours, minutes, ampm] = match;
        hours = parseInt(hours, 10);
        minutes = parseInt(minutes, 10);
        if (ampm.toUpperCase() === 'PM' && hours !== 12) hours += 12;
        if (ampm.toUpperCase() === 'AM' && hours === 12) hours = 0;

        const date = new Date(parseInt(year), parseInt(month) - 1, parseInt(day), hours, minutes);
        return isNaN(date.getTime()) ? null : date.toISOString();
    }


    fixMojibake(str) {
        return str
            .replace(/â€¢/g, '•')      // bullet •
            .replace(/â€"/g, '–')      // en dash –
            .replace(/â€"/g, '—')      // em dash —
            .replace(/â€˜/g, '\u2018') // left single quote '
            .replace(/â€™/g, '\u2019') // right single quote '
            .replace(/â€œ/g, '\u201C') // left double quote "
            .replace(/â€\x9D/g, '\u201D') // right double quote "
            .replace(/Â /g, ' ')        // non-breaking space
            .replace(/Â·/g, '·');       // middle dot
    }

    cleanMessageContent(rawContent) {
        let content = rawContent;
        content = this.fixMojibake(content);
        // Remove metadata noise — handles both "Label: value" and "Label value" (no colon)
        content = content.replace(/Message\s*(?:Sub\s*)?Type:?\s*[^\n]*/gi, '');
        content = content.replace(/Visibility\s*Code:?\s*[^\n]*/gi, '');
        content = content.replace(/Created\s*By:?\s*[\w@.\-]+/gi, '');
        content = content.replace(/\b(Contains\s*PII\s*Data):?\s*/gi, '');
        content = content.replace(/\n{3,}/g, '\n\n');
        content = content.replace(/[ \t]+/g, ' ');
        return content.trim();
    }






    // ============================================
    // IMPROVED MESSAGE EXTRACTION
    // Specifically designed for Oracle's message list page
    // ============================================
    extractMessages() {
        console.log('[SR Extractor] 🔍 Extracting messages from Oracle list view...');
        const messages = [];

        const listItems = document.querySelectorAll(
            'li.oj-listview-item-element, li.oj-listview-item, li[class*="oj-listview-item"]'
        );
        console.log(`[SR Extractor] Found ${listItems.length} list items`);

        for (const item of listItems) {
            try {
                if (item.textContent.trim().length < 20) continue;

                // ── 1. MESSAGE TYPE ─────────────────────────────────────────
                let messageType = 'Message';
                const badge = item.querySelector('[slot="overline"] .oj-badge, [slot="overline"] span.oj-badge');
                if (badge) {
                    const badgeText = badge.textContent.replace(/\s+/g, ' ').trim();
                    const typeMap = {
                        'Internal Note': 'Internal Note', 'Response': 'Response',
                        'Customer Entry': 'Customer Entry', 'EMAIL': 'Email',
                        'Email': 'Email', 'Contains PII Data': 'Internal Note',
                        'System Message': 'System Activity', 'Note': 'Internal Note'
                    };
                    messageType = typeMap[badgeText] || badgeText;
                }

                // ── 2. CONTENT ──────────────────────────────────────────────
                // FIX: use [id*=] not class selector — page uses id="outputrichtextcontainer..."
                let content = '';
                const richTextById = item.querySelector('[id*="outputrichtextcontainer"]');
                if (richTextById) {
                    content = richTextById.innerHTML
                        .replace(/<br\s*\/?>/gi, '\n')
                        .replace(/<\/p>/gi, '\n')
                        .replace(/<[^>]+>/g, '')
                        .replace(/&nbsp;/g, ' ')
                        .replace(/&amp;/g, '&')
                        .replace(/&lt;/g, '<')
                        .replace(/&gt;/g, '>')
                        .replace(/\n{3,}/g, '\n\n')
                        .trim();
                }

                // Fallback: oj-sp-output-rich-text element text
                if (!content || content.length < 20) {
                    const ojRich = item.querySelector('oj-sp-output-rich-text');
                    if (ojRich) content = ojRich.textContent.trim();
                }

                if (!content || content.length < 15) {
                    console.log('[SR Extractor] Skipping item — no content found');
                    continue;
                }
                content = this.cleanMessageContent(content);

                // ── 3. TIMESTAMP ────────────────────────────────────────────
                let timestamp = null;
                const actionSlot = item.querySelector('[slot="action"]');
                if (actionSlot) {
                    timestamp = this.parseOracleTimestamp(
                        actionSlot.textContent.replace(/\s+/g, ' ').trim()
                    );
                }

                // ── 4. AUTHOR ───────────────────────────────────────────────
                // FIX: page renders "Created By\nswarnim@oracle.com" — NO colon
                let author = 'Unknown';
                const quaternaryDivs = item.querySelectorAll('[slot="quaternary"]');
                for (const div of quaternaryDivs) {
                    const text = div.textContent.replace(/\s+/g, ' ').trim();
                    if (text.includes('Created By')) {
                        // Strip "Created By" with optional colon — handles both variants
                        const extracted = text.replace(/Created\s+By:?\s*/i, '').trim();
                        if (extracted && extracted.length > 0 && extracted.length < 200) {
                            author = extracted.split(/[\n\r]/)[0].trim();
                            break;
                        }
                    }
                }

                // ── 5. SUBTYPE ──────────────────────────────────────────────
                // FIX: page renders "Message Sub Type Update" — NO colon
                let messageSubtype = null;
                for (const div of quaternaryDivs) {
                    const text = div.textContent.replace(/\s+/g, ' ').trim();
                    // Matches "Message Sub Type Update", "Message Sub Type System Message", etc.
                    const m = text.match(/Message\s+Sub\s+Type:?\s+(.+?)(?:\s*Created\s+By|$)/i);
                    if (m && m[1] && m[1].trim().length < 100) {
                        messageSubtype = m[1].trim();
                        break;
                    }
                }

                // ── 6. VISIBILITY ───────────────────────────────────────────
                let visibility = null;
                const trailing = item.querySelector('[slot="trailing"]');
                if (trailing) {
                    const visText = trailing.textContent.trim();
                    visibility = /Internal/i.test(visText) ? 'Internal'
                        : /External/i.test(visText) ? 'External' : null;
                }

                messages.push({
                    message_type: messageType,
                    message_subtype: messageSubtype,
                    content_text: content,
                    timestamp,
                    created_by: author,
                    author,   // kept for compatibility
                    visibility,
                    extracted_from: 'oracle_listview_messages_page'
                });

                console.log(`[SR Extractor] ✓ ${messageType} | ${author} | "${content.substring(0, 60)}..."`);

            } catch (err) {
                console.warn('[SR Extractor] Failed to extract item:', err);
            }
        }

        // ── DEDUPLICATE ─────────────────────────────────────────────────────
        const seen = new Set();
        const unique = messages.filter(msg => {
            const key = `${msg.content_text.substring(0, 100)}_${msg.timestamp || 'no-time'}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });

        console.log(`[SR Extractor] ✅ Extracted ${unique.length} unique messages`);
        return unique;
    }


    // Extract resolution plan
    extractResolutionPlan() {
        const allText = document.body.innerText;

        if (allText.includes('AI automation has created')) {
            const match = allText.match(/AI automation has created[^\n]+/);
            if (match) return match[0];
        }

        const patterns = [
            /Resolution Plan[:\s]+([^\n]{50,1000})/i,
            /Next Action[:\s]+([^\n]{20,500})/i
        ];

        for (const pattern of patterns) {
            const match = allText.match(pattern);
            if (match) return match[1];
        }

        return null;
    }

    extractKnowledgeArticles() {
        const articles = [];
        const kbElements = document.querySelectorAll('a[href*="KB"], [class*="knowledge"]');

        for (const elem of kbElements) {
            const text = elem.textContent.trim();
            if (text.match(/KB\d+/i)) {
                articles.push({
                    title: text,
                    url: elem.href || null
                });
            }
        }

        return articles;
    }

    extractAttachments() {
        const attachments = [];
        const attachmentElements = document.querySelectorAll('[class*="attachment"], a[download]');

        for (const elem of attachmentElements) {
            const fileName = elem.textContent.trim();
            if (fileName && fileName.length < 200 && fileName.match(/\.[a-z]{2,4}$/i)) {
                attachments.push({
                    file_name: fileName,
                    file_url: elem.href || null
                });
            }
        }

        return attachments;
    }

    // ============================================
    // TABLE EXTRACTION (NEW)
    // ============================================
    extractAllTables() {
        console.log('[SR Extractor] Extracting all tables...');
        const tables = {};

        // Find all tables on the page
        const tableElements = document.querySelectorAll('table, .oj-table, [role="table"]');

        tableElements.forEach((table, index) => {
            try {
                // Try to find table title/header
                let title = 'Table ' + (index + 1);
                const titleElement = table.previousElementSibling;
                if (titleElement && (titleElement.tagName === 'H2' || titleElement.tagName === 'H3' || titleElement.classList.contains('oj-header'))) {
                    title = titleElement.textContent.trim();
                }

                // Skip if too small (likely not a data table)
                const rows = table.querySelectorAll('tr');
                if (rows.length < 2) return;

                // Extract headers
                const headers = [];
                const headerCells = table.querySelectorAll('th, [role="columnheader"]');
                headerCells.forEach(cell => {
                    const text = cell.textContent.trim();
                    if (text) headers.push(text);
                });

                // Extract rows
                const dataRows = [];
                const bodyRows = table.querySelectorAll('tbody tr, [role="row"]');

                bodyRows.forEach(row => {
                    const cells = row.querySelectorAll('td, [role="gridcell"]');
                    if (cells.length === 0) return;

                    const rowData = {};
                    cells.forEach((cell, cellIndex) => {
                        const header = headers[cellIndex] || `Column ${cellIndex + 1}`;
                        rowData[header] = cell.textContent.trim();
                    });

                    dataRows.push(rowData);
                });

                // Only add if we extracted data
                if (dataRows.length > 0) {
                    tables[title] = {
                        title,
                        headers,
                        rows: dataRows,
                        extracted_from: 'table_element'
                    };
                    console.log(`[SR Extractor] ✓ Extracted table: ${title} (${dataRows.length} rows)`);
                }

            } catch (err) {
                console.warn('[SR Extractor] Failed to extract table:', err);
            }
        });

        return tables;
    }
}

// Update the extractSR method to include tables
const originalExtractSR = OracleSRExtractor.prototype.extractSR;
OracleSRExtractor.prototype.extractSR = async function () {
    const srData = await originalExtractSR.call(this);

    // Add tables to SR data
    srData.tables = this.extractAllTables();

    return srData;
};

// ============================================
// MESSAGE LISTENER WITH AUTO-FORWARDING
// ============================================
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    console.log("[SR Extractor] Received message:", message);

    // Ping/pong to check if script is loaded
    if (message.action === "ping") {
        sendResponse({ success: true, loaded: true });
        return true;
    }

    if (message.action !== "extractSR") {
        return;
    }

    try {
        const extractor = new OracleSRExtractor();

        if (!message.forceMode && !extractor.isSRPage()) {
            console.error("[SR Extractor] Not an SR page");
            sendResponse({ success: false, error: "Not an SR page." });
            return true;
        }

        console.log("[SR Extractor] Starting extraction...");

        extractor
            .extractSR()
            .then((data) => {
                console.log("[SR Extractor] ✅ Extraction complete", data);

                // Forward to background (for logging / storage / broadcast)
                chrome.runtime.sendMessage(
                    {
                        type: "SR_EXTRACTED",
                        data,
                    },
                    (bgResponse) => {
                        if (chrome.runtime.lastError) {
                            console.warn(
                                "[SR Extractor] Background message error:",
                                chrome.runtime.lastError.message
                            );
                        } else {
                            console.log("[SR Extractor] Background responded:", bgResponse);
                        }

                        // Respond back to the original sender (sidebar)
                        sendResponse({ success: true, data });
                    }
                );
            })
            .catch((error) => {
                console.error("[SR Extractor] ❌ Extraction failed:", error);
                sendResponse({ success: false, error: error?.message || "Extraction failed" });
            });

        // Keep channel open for async sendResponse
        return true;
    } catch (err) {
        console.error("[SR Extractor] ❌ Unexpected error:", err);
        sendResponse({ success: false, error: err?.message || "Unexpected error" });
        return true;
    }
});

console.log("[SR Extractor] ✅ Content script loaded and ready");



// ============================================
// LISTEN FOR EXTRACTION REQUESTS FROM SIDEBAR
// ============================================
window.addEventListener('message', (event) => {
    // Only accept from same origin
    if (event.origin !== window.location.origin) return;

    if (event.data?.action === 'extractSR') {
        console.log('[SR Extractor] Received extraction request from sidebar');

        const extractor = new OracleSRExtractor();

        extractor.extractSR()
            .then(data => {
                console.log('[SR Extractor] ✅ Extraction complete, sending to sidebar...');

                // Send back to sidebar
                window.postMessage({
                    type: 'SR_EXTRACTED',
                    data: data,
                    source: 'oracle-sr-extension'
                }, '*');

                console.log('✅ Data sent to sidebar!');
            })
            .catch(error => {
                console.error('[SR Extractor] ❌ Extraction failed:', error);

                window.postMessage({
                    type: 'SR_EXTRACTION_FAILED',
                    error: error.message,
                    source: 'oracle-sr-extension'
                }, '*');
            });
    }
});
