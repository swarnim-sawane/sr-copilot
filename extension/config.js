const KB_CONFIG = {
    // KB URL patterns to match and extract
    KB_PATTERNS: [
        "/mosc/discussion/",
        "/content/container/main/article",
        "/browse/CHANGE-",
        "/browse/",
        "/deeplink?objType=SVC_SERVICE_REQUEST",
        "knowledgesearch/",
        ".html" // Generic knowledge articles
    ],
    
    // Search input selector
    SEARCH_INPUT_SELECTOR: "input[placeholder='Ask a question']",
    
    // Result link selector
    RESULT_LINK_SELECTOR: "a.oj-link",
    
    // Timeout for waiting for results (milliseconds)
    RESULTS_TIMEOUT: 10000, // Increased to 10 seconds
    
    // Backend server URL
    SERVER_URL: "http://localhost:3000",
    
    // Debug mode - set to true for verbose logging
    DEBUG: true
};

if (typeof window !== 'undefined') {
    window.KB_CONFIG = KB_CONFIG;
}
