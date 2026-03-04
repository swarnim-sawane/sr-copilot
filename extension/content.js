console.log("[KB Helper] Content script loaded");

const KB_CONFIG = {
    SEARCH_INPUT_SELECTOR: "input[placeholder='Ask a question']",
    RESULT_LINK_SELECTOR: "a.oj-link",
    RESULTS_TIMEOUT: 20000, // 20 seconds max
    STABILIZATION_TIME: 3000, // Wait 3 seconds after stable
    MINIMUM_RESULTS: 5,
    ARTICLE_LOAD_TIMEOUT: 5000, // Wait 5 seconds for article to load
    DEBUG: true
};

// ============================================
// MESSAGE LISTENER - Handles both search and extraction
// ============================================
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === "RUN_KB_SEARCH") {
        console.log("[KB Helper] ✓ Received search job:", message.job.query);
        runKbSearch(message.job)
            .then(() => {
                console.log("[KB Helper] ✓ Search completed successfully");
                sendResponse({ ok: true });
            })
            .catch(err => {
                console.error("[KB Helper] ✗ Search failed:", err);
                sendResponse({ ok: false, error: err.message });
            });
        return true;
    }
    
    if (message.type === "EXTRACT_ARTICLE_CONTENT") {
        console.log("[KB Helper] ✓ Extracting article content from current page");
        extractArticleContent()
            .then(content => {
                console.log("[KB Helper] ✓ Article extracted successfully");
                sendResponse({ ok: true, content });
            })
            .catch(err => {
                console.error("[KB Helper] ✗ Extraction failed:", err);
                sendResponse({ ok: false, error: err.message });
            });
        return true;
    }
});

// ============================================
// KB SEARCH FUNCTIONS
// ============================================
async function runKbSearch(job) {
    const query = job.query;
    
    console.log("[KB Helper] Step 1: Starting search for:", query);

    try {
        const searchInput = document.querySelector(KB_CONFIG.SEARCH_INPUT_SELECTOR);

        if (!searchInput) {
            throw new Error("Search input not found");
        }

        console.log("[KB Helper] ✓ Search input found");

        searchInput.value = "";
        searchInput.focus();
        searchInput.value = query;
        console.log("[KB Helper] ✓ Query entered:", query);

        searchInput.dispatchEvent(new Event("input", { bubbles: true }));
        searchInput.dispatchEvent(new Event("change", { bubbles: true }));
        console.log("[KB Helper] ✓ Events dispatched");

        const enterEvent = new KeyboardEvent("keydown", {
            key: "Enter",
            code: "Enter",
            keyCode: 13,
            which: 13,
            bubbles: true,
            cancelable: true
        });
        searchInput.dispatchEvent(enterEvent);
        console.log("[KB Helper] ✓ Enter key pressed");

        console.log("[KB Helper] Waiting for results to stabilize...");
        await waitForStableResults(KB_CONFIG.RESULTS_TIMEOUT);
        console.log("[KB Helper] ✓ Results stable and ready");

        const links = extractAllResultLinks();
        
        console.log("[KB Helper] ✓ Extracted", links.length, "unique result links");

        chrome.runtime.sendMessage({
            type: "KB_RESULTS",
            jobId: job.id,
            links
        });
        console.log("[KB Helper] ✓ Results sent to background script");

    } catch (error) {
        console.error("[KB Helper] ✗ Error during search:", error);
        chrome.runtime.sendMessage({
            type: "KB_RESULTS",
            jobId: job.id,
            error: error.message
        });
        throw error;
    }
}

function waitForStableResults(timeoutMs) {
    return new Promise((resolve, reject) => {
        const deadline = Date.now() + timeoutMs;
        let lastResultCount = 0;
        let stableStartTime = null;
        let checkCount = 0;
        
        const checkInterval = setInterval(() => {
            checkCount++;
            
            // Count all result links (NO loading indicator check)
            const resultItems = document.querySelectorAll('li[role="row"] a.oj-link');
            const collapsibleSections = document.querySelectorAll('[id*="collapsible"][id*="content"]');
            
            let totalCollapsibleLinks = 0;
            collapsibleSections.forEach(section => {
                const sectionLinks = section.querySelectorAll('a.oj-link');
                totalCollapsibleLinks += sectionLinks.length;
            });
            
            const totalResults = resultItems.length + totalCollapsibleLinks;
            
            // Log every 2 seconds (every 4 checks at 500ms intervals)
            if (KB_CONFIG.DEBUG && checkCount % 4 === 0) {
                console.log(`[KB Helper] Monitoring: ${totalResults} links (${resultItems.length} list + ${totalCollapsibleLinks} collapsible)`);
            }
            
            // Check if we have minimum results
            if (totalResults >= KB_CONFIG.MINIMUM_RESULTS) {
                
                // Check if count is stable
                if (totalResults === lastResultCount) {
                    
                    if (!stableStartTime) {
                        stableStartTime = Date.now();
                        console.log(`[KB Helper] ✓ Results stable at ${totalResults}, waiting ${KB_CONFIG.STABILIZATION_TIME}ms...`);
                    } else {
                        const stableDuration = Date.now() - stableStartTime;
                        
                        if (stableDuration >= KB_CONFIG.STABILIZATION_TIME) {
                            console.log(`[KB Helper] ✓ Confirmed stable after ${stableDuration}ms with ${totalResults} links`);
                            clearInterval(checkInterval);
                            resolve();
                            return;
                        }
                    }
                } else {
                    // Count increased - reset stability timer
                    console.log(`[KB Helper] Results increased: ${lastResultCount} → ${totalResults}`);
                    stableStartTime = null;
                    lastResultCount = totalResults;
                }
            } else {
                // Still waiting for minimum results
                lastResultCount = totalResults;
            }
            
            // Timeout check
            if (Date.now() > deadline) {
                if (totalResults > 0) {
                    console.warn(`[KB Helper] ⚠ Timeout after ${timeoutMs/1000}s, proceeding with ${totalResults} results`);
                    clearInterval(checkInterval);
                    resolve();
                } else {
                    console.error(`[KB Helper] ✗ Timeout with no results`);
                    clearInterval(checkInterval);
                    reject(new Error("No results found within timeout period"));
                }
            }
        }, 500); // Check every 500ms
    });
}

function extractAllResultLinks() {
    const links = [];
    const seenUrls = new Set();
    
    // Strategy 1: List view results
    const listViewResults = document.querySelectorAll('li[role="row"]');
    console.log(`[KB Helper] === Extracting from ${listViewResults.length} list view items ===`);
    
    listViewResults.forEach((listItem) => {
        const linkElement = listItem.querySelector('a.oj-link');
        if (!linkElement) return;
        
        const href = linkElement.href;
        const title = linkElement.textContent.trim();
        
        const isNavigation = (
            !href || 
            href.includes('#oj-collapsible') ||
            href.endsWith('#') ||
            title.length < 8 ||
            ['skip to main', 'knowledge search', 'mos community', 'service request', 'one search'].some(nav => title.toLowerCase() === nav)
        );
        
        if (isNavigation) return;
        if (seenUrls.has(href)) return;
        
        seenUrls.add(href);
        
        const metadata = extractMetadataFromListItem(listItem, linkElement, title, href);
        links.push(metadata);
    });
    
    console.log(`[KB Helper] ✓ Extracted ${links.length} unique links from list view`);
    
    // Strategy 2: Collapsible sections
    const collapsibleSections = document.querySelectorAll('[id*="collapsible"][id*="content"]');
    console.log(`[KB Helper] === Extracting from ${collapsibleSections.length} collapsible sections ===`);
    
    let collapsibleCount = 0;
    collapsibleSections.forEach((section, sectionIndex) => {
        const sectionLinks = section.querySelectorAll('a.oj-link');
        
        sectionLinks.forEach(linkElement => {
            const href = linkElement.href;
            const title = linkElement.textContent.trim();
            
            if (!href || href.includes('#oj-') || title.length < 8) return;
            if (seenUrls.has(href)) return; // Skip duplicates
            
            const isNavigation = ['skip to main', 'knowledge search', 'mos community', 'service request', 'one search'].some(nav => 
                title.toLowerCase() === nav
            );
            
            if (isNavigation) return;
            
            seenUrls.add(href);
            collapsibleCount++;
            
            const metadata = extractMetadataFromLink(linkElement, title, href);
            links.push(metadata);
        });
    });
    
    console.log(`[KB Helper] ✓ Extracted ${collapsibleCount} additional unique links from collapsible sections`);
    console.log(`[KB Helper] === TOTAL: ${links.length} unique links ===`);
    
    return links;
}

function extractMetadataFromListItem(listItem, linkElement, title, href) {
    let type = "article";
    const badges = listItem.querySelectorAll('.oj-badge');
    badges.forEach(badge => {
        const text = badge.textContent.trim();
        if (!text.includes("Resolved") && 
            !text.includes("Open") && 
            !text.includes("Closed") && 
            !text.includes("Created Date") &&
            !text.includes("Modified Date") &&
            text.length > 0 && text.length < 30) {
            type = text.toLowerCase();
        }
    });
    
    let status = null;
    let createdDate = null;
    
    badges.forEach(badge => {
        const text = badge.textContent.trim();
        if (text.includes("Resolved") || text.includes("Open") || text.includes("Closed")) {
            status = text;
        }
        if (text.includes("Created Date")) {
            createdDate = text.replace("Created Date", "").trim();
        }
    });
    
    let modifiedDate = null;
    const dateSpan = listItem.querySelector('.oj-typography-body-2xs');
    if (dateSpan) {
        const dateText = dateSpan.textContent.trim();
        if (dateText.match(/\d{1,2}\s+\w{3}\s+\d{4}/)) {
            modifiedDate = dateText;
        }
    }
    
    let description = null;
    const descElement = listItem.querySelector('[slot="secondary"]');
    if (descElement) {
        let rawDesc = descElement.textContent.trim();
        rawDesc = rawDesc.replace(/\s+/g, ' ');
        description = rawDesc.substring(0, 300);
    }
    
    const metadata = { title, url: href, type };
    if (status) metadata.status = status;
    if (description) metadata.description = description;
    if (modifiedDate) metadata.modifiedDate = modifiedDate;
    if (createdDate) metadata.createdDate = createdDate;
    
    return metadata;
}

function extractMetadataFromLink(linkElement, title, href) {
    return {
        title,
        url: href,
        type: "article"
    };
}

// ============================================
// ARTICLE CONTENT EXTRACTION FUNCTIONS
// ============================================
async function extractArticleContent() {
    console.log("[KB Helper] Waiting for article page to fully load...");
    
    // Wait for page to stabilize
    await new Promise(resolve => setTimeout(resolve, KB_CONFIG.ARTICLE_LOAD_TIMEOUT));
    
    const content = {
        url: window.location.href,
        title: null,
        type: null,
        problem: null,
        solution: null,
        cause: null,
        steps: [],
        codeBlocks: [],
        references: [],
        lastModified: null,
        rawContent: null
    };
    
    // Extract title
    const titleElement = document.querySelector('h1, .oj-header-title, [data-bind*="title"]');
    if (titleElement) {
        content.title = titleElement.textContent.trim();
        console.log("[KB Helper] ✓ Title:", content.title);
    }
    
    // Extract article metadata from badges
    const metadataBadges = document.querySelectorAll('.oj-badge, .oj-label');
    metadataBadges.forEach(badge => {
        const text = badge.textContent.trim();
        if (text.includes('Modified Date') || text.includes('Last Updated')) {
            content.lastModified = text.replace(/Modified Date|Last Updated/i, '').trim();
        }
        if (text && text.length < 30 && !text.includes('Date') && !text.includes('Created')) {
            content.type = text.toLowerCase();
        }
    });
    
    // Extract main content
    const contentBody = document.querySelector('.oj-panel-body, .content-body, [id*="content"]');
    if (contentBody) {
        content.rawContent = contentBody.textContent.trim().substring(0, 5000); // First 5000 chars
    }
    
    // Extract structured sections
    const allSections = document.querySelectorAll('.oj-collapsible-wrapper, .oj-panel, section, [role="region"]');
    
    console.log(`[KB Helper] Found ${allSections.length} content sections`);
    
    allSections.forEach((section, idx) => {
        const heading = section.querySelector('h1, h2, h3, h4, h5, .oj-collapsible-header');
        const headingText = heading ? heading.textContent.trim().toLowerCase() : '';
        
        // Get all text content from this section
        const paragraphs = section.querySelectorAll('p, li, div.oj-text-color-primary');
        const sectionText = Array.from(paragraphs)
            .map(p => p.textContent.trim())
            .filter(text => text.length > 20)
            .join('\n\n');
        
        // Categorize content based on heading
        if (headingText.includes('problem') || headingText.includes('symptom') || headingText.includes('issue') || headingText.includes('error')) {
            if (!content.problem || sectionText.length > content.problem.length) {
                content.problem = sectionText.substring(0, 2000);
                console.log("[KB Helper] ✓ Found PROBLEM section");
            }
        } 
        else if (headingText.includes('cause') || headingText.includes('reason') || headingText.includes('explanation')) {
            if (!content.cause || sectionText.length > content.cause.length) {
                content.cause = sectionText.substring(0, 2000);
                console.log("[KB Helper] ✓ Found CAUSE section");
            }
        }
        else if (headingText.includes('solution') || headingText.includes('resolution') || headingText.includes('fix') || headingText.includes('workaround')) {
            if (!content.solution || sectionText.length > content.solution.length) {
                content.solution = sectionText.substring(0, 3000);
                console.log("[KB Helper] ✓ Found SOLUTION section");
            }
            
            // Extract numbered/bulleted steps
            const stepElements = section.querySelectorAll('li, p');
            stepElements.forEach((el, stepIdx) => {
                const text = el.textContent.trim();
                // Filter meaningful steps (not too short, not too long)
                if (text.length > 30 && text.length < 500 && content.steps.length < 20) {
                    content.steps.push(text);
                }
            });
        }
        
        // Extract code blocks
        const codeBlocks = section.querySelectorAll('code, pre, .code-block, .oj-code');
        codeBlocks.forEach(code => {
            const codeText = code.textContent.trim();
            if (codeText.length > 10 && codeText.length < 2000 && content.codeBlocks.length < 5) {
                content.codeBlocks.push(codeText);
            }
        });
    });
    
    // If no structured solution found, try to extract from main content
    if (!content.solution && content.rawContent) {
        content.solution = content.rawContent.substring(0, 2000);
        console.log("[KB Helper] ⚠ No structured solution found, using raw content");
    }
    
    // Extract reference links
    const refLinks = document.querySelectorAll('a[href*="support.oracle.com"], a[href*="docs.oracle.com"]');
    refLinks.forEach(link => {
        const href = link.href;
        if (!content.references.includes(href) && content.references.length < 10) {
            content.references.push(href);
        }
    });
    
    console.log("[KB Helper] ✓ Extraction complete:");
    console.log(`  - Problem: ${content.problem ? 'YES' : 'NO'}`);
    console.log(`  - Cause: ${content.cause ? 'YES' : 'NO'}`);
    console.log(`  - Solution: ${content.solution ? 'YES' : 'NO'}`);
    console.log(`  - Steps: ${content.steps.length}`);
    console.log(`  - Code blocks: ${content.codeBlocks.length}`);
    console.log(`  - References: ${content.references.length}`);
    
    return content;
}
