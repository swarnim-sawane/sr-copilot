// src/capabilities.ts
// Single source of truth for which external services are reachable.
// Checked once at startup via detectCapabilities(); re-check with recheckCapabilities().

import fetch from 'node-fetch';

interface Capabilities {
    groq: boolean;
    bugdb: boolean;
    ollama: boolean;
    oca: boolean;
    ocaStale: boolean;
    checkedAt: Date | null;
}

// Module-level state — set once at startup, readable anywhere in the process
export const CAPS: Capabilities = {
    groq: false,
    bugdb: false,
    ollama: false,
    oca: false,
    ocaStale: false,
    checkedAt: null,
};

export async function detectCapabilities(): Promise<void> {
    console.log('\n[Capabilities] Detecting available services...');

    const ocaTokenSetAt = parseInt(process.env.OCA_TOKEN_SET_AT ?? '0');
    const ocaTokenAgeHours = ocaTokenSetAt > 0
        ? (Date.now() - ocaTokenSetAt) / (1000 * 60 * 60)
        : 0;
    CAPS.oca = !!process.env.OCA_TOKEN;
    CAPS.ocaStale = ocaTokenSetAt > 0 && ocaTokenAgeHours > 3;

    await Promise.allSettled([
        checkGroq(),
        checkBugDB(),
        checkOllama(),
    ]);

    CAPS.checkedAt = new Date();

    console.log('[Capabilities] ┌─────────────────────────────┐');
    console.log(`[Capabilities] │ Groq API   : ${CAPS.groq   ? '✅ available  ' : '❌ unavailable'} │`);
    console.log(`[Capabilities] │ BugDB      : ${CAPS.bugdb  ? '✅ available  ' : '❌ unavailable'} │`);
    console.log(`[Capabilities] │ Ollama     : ${CAPS.ollama ? '✅ available  ' : '❌ unavailable'} │`);
    console.log(`[Capabilities] │ OCA        : ${CAPS.oca ? '✅ available  ' : '❌ unavailable'} │`);
    console.log('[Capabilities] └─────────────────────────────┘');


    if (CAPS.oca) {
        console.log('[Capabilities]   OCA: ✅ (token present)');
        if (CAPS.ocaStale) {
            console.warn(`[Capabilities]   OCA: ⚠️ token stale (${ocaTokenAgeHours.toFixed(1)}h) — refresh recommended`);
        }
    } else {
        console.log('[Capabilities]   OCA: ❌ OCA_TOKEN not set');
    }

    if (!CAPS.groq && !CAPS.ollama) {
        console.warn('[Capabilities] No LLM available — chat will not work');
    } else if (!CAPS.groq && CAPS.ollama) {
        console.log('[Capabilities] Running in Ollama-only mode (VPN active?)');
    } else if (CAPS.groq && !CAPS.bugdb) {
        console.log('[Capabilities] BugDB unavailable — connect VPN for live bug data');
    }
    console.log('');
}

async function checkGroq(): Promise<void> {
    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) {
        console.log('[Capabilities]   Groq:   ❌ GROQ_API_KEY not set');
        return;
    }
    try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4000);
        const res = await fetch('https://api.groq.com/openai/v1/models', {
            headers: { Authorization: `Bearer ${apiKey}` },
            signal: controller.signal as any,
        });
        clearTimeout(timer);
        CAPS.groq = res.ok || res.status === 401; // 401 = key works, wrong key; server is reachable
        console.log(`[Capabilities]   Groq:   ${CAPS.groq ? '✅' : '❌'} (HTTP ${res.status})`);
    } catch (e: any) {
        CAPS.groq = false;
        const reason = e.name === 'AbortError' ? 'timeout (4s)'
                     : e.code === 'ENOTFOUND'  ? 'DNS failed (VPN blocking?)'
                     : e.message;
        console.log(`[Capabilities]   Groq:   ❌ ${reason}`);
    }
}

async function checkBugDB(): Promise<void> {
    // Dynamic import avoids circular dependency — bugdb.ts imports db.ts etc.
    const { isBugDBConfigured } = await import('./bugdb.js');
    if (!isBugDBConfigured()) {
        console.log('[Capabilities]   BugDB:  ❌ not configured');
        return;
    }

    // Test the BugDB HOST directly — not the IDCS token URL which is a public Oracle Cloud
    // endpoint reachable without VPN. bug.oraclecorp.com is internal and requires VPN.
    // A 401/403/404 from the host means DNS + TCP work → BugDB is reachable.
    const bugdbUrl = process.env.BUGDB_BASE_URL || '';
    try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4000);
        const res = await fetch(`${bugdbUrl}/bug/v1/header/1`, {
            signal: controller.signal as any,
            headers: { 'Content-Type': 'application/json' },
            // No auth header — a 401 is fine, we just need DNS + TCP to succeed
        });
        clearTimeout(timer);
        // Any HTTP response means the host is reachable
        CAPS.bugdb = true;
        console.log(`[Capabilities]   BugDB:  ✅ (HTTP ${res.status} — host reachable)`);
    } catch (e: any) {
        CAPS.bugdb = false;
        const reason = e.name === 'AbortError'   ? 'timeout (4s) — VPN slow or off'
                     : e.code === 'ENOTFOUND'    ? 'DNS failed — VPN required'
                     : e.code === 'ECONNREFUSED' ? 'connection refused'
                     : (e.message || '').substring(0, 60);
        console.log(`[Capabilities]   BugDB:  ❌ ${reason}`);
    }
}

async function checkOllama(): Promise<void> {
    const ollamaUrl = process.env.OLLAMA_URL || 'http://localhost:11434';
    try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3000);
        const res = await fetch(`${ollamaUrl}/api/tags`, {
            signal: controller.signal as any,
        });
        clearTimeout(timer);
        CAPS.ollama = res.ok;
        console.log(`[Capabilities]   Ollama: ${CAPS.ollama ? '✅' : '❌'} (HTTP ${res.status})`);
    } catch (e: any) {
        CAPS.ollama = false;
        const reason = e.code === 'ECONNREFUSED' ? 'not running'
                     : e.name === 'AbortError'   ? 'timeout (3s)'
                     : e.message;
        console.log(`[Capabilities]   Ollama: ❌ ${reason}`);
    }
}
