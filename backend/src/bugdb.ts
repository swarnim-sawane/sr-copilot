// src/bugdb.ts
import fetch from 'node-fetch';

const IDCS_TOKEN_URL = process.env.IDCS_TOKEN_URL   || '';
const BUGDB_BASE_URL = process.env.BUGDB_BASE_URL   || '';
const CLIENT_ID      = process.env.BUGDB_CLIENT_ID  || '';
const CLIENT_SECRET  = process.env.BUGDB_CLIENT_SECRET || '';
const CLIENT_SCOPE   = process.env.BUGDB_SCOPE || 'bug.rest.idcs';

// ── Token cache — reuse until 5 mins before expiry ───────────────────────────
let cachedToken: { value: string; expiresAt: number } | null = null;

export async function getAccessToken(): Promise<string> {
    const now = Date.now();
    if (cachedToken && cachedToken.expiresAt > now + 5 * 60 * 1000) {
        return cachedToken.value;
    }

    if (!CLIENT_ID || !CLIENT_SECRET || !IDCS_TOKEN_URL) {
        throw new Error('BugDB credentials not configured — set BUGDB_CLIENT_ID, BUGDB_CLIENT_SECRET, IDCS_TOKEN_URL in .env');
    }

    const credentials = Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64');
    const params = new URLSearchParams();
    params.append('grant_type', 'client_credentials');
    params.append('scope', CLIENT_SCOPE);

    const res = await fetch(IDCS_TOKEN_URL, {
        method: 'POST',
        headers: {
            Authorization: `Basic ${credentials}`,
            'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: params.toString(),
    });

    if (!res.ok) {
        throw new Error(`IDCS token request failed: ${res.status} ${res.statusText}`);
    }

    const data = await res.json() as any;
    const expiresIn: number = data.expires_in || 3600;
    cachedToken = { value: data.access_token, expiresAt: now + expiresIn * 1000 };
    console.log(`[BugDB] Token refreshed, expires in ${expiresIn}s`);
    return cachedToken.value;
}

function authHeaders(token: string): Record<string, string> {
    return {
        Authorization: `Bearer ${token}`,
        'Client-Scope': CLIENT_SCOPE,
    };
}

// ── Types ─────────────────────────────────────────────────────────────────────
export interface BugSummary {
    bug_id: number;
    subject: string;
    status: number;
    status_name?: string;
    severity: number;
    severity_name?: string;
    assignee: string;
    product_id: number;
    component: string;
    release: string;
    bug_type: string;
    created_date?: string;
    updated_date?: string;
    fix_release?: string;
    abstract?: string;
}

export interface BugPayload {
    product_id: number;
    component: string;
    component_version: string;
    status: number;
    bug_type: string;
    gops: string;
    release_status: string;
    database_version: string;
    product_line_id: number;
    os_version: string;
    release: string;
    severity: number;
    desirability: number;
    support_contact: string;
    assignee: string;
    customer: string;
    subject: string;
}

// ── CRUD ──────────────────────────────────────────────────────────────────────
export async function getBug(bugId: number): Promise<BugSummary | null> {
    // Circuit breaker: skip if CAPS already marks BugDB as unreachable.
    // Dynamic import avoids circular dependency (capabilities.ts imports bugdb.ts).
    const { CAPS } = await import('./capabilities.js');
    if (!CAPS.bugdb) {
        return null;
    }

    try {
        const token = await getAccessToken();
        const res = await fetch(`${BUGDB_BASE_URL}/bug/v1/header/${bugId}`, {
            headers: authHeaders(token),
        });
        if (!res.ok) {
            console.error(`[BugDB] getBug ${bugId}: ${res.status} ${res.statusText}`);
            return null;
        }
        const raw = await res.json() as any;
        console.log(`[BugDB] Raw response for Bug ${bugId}:`, JSON.stringify(raw).substring(0, 400));

        // Handle ORDS collection format (`{ items: [...] }`) and common wrappers
        const bug = raw?.items?.[0]
                 ?? raw?.bug
                 ?? raw?.header
                 ?? (raw?.bug_id ? raw : null);

        if (!bug) {
            console.warn(`[BugDB] Unexpected response shape for Bug ${bugId} — keys:`, Object.keys(raw));
            return null;
        }
        return bug as BugSummary;
    } catch (e: any) {
        if (e.code === 'ENOTFOUND' || e.code === 'ETIMEDOUT') {
            // Mark unavailable so subsequent calls skip immediately this session
            const { CAPS: caps } = await import('./capabilities.js');
            caps.bugdb = false;
            console.error(`[BugDB] Host unreachable — marking BugDB unavailable for this session`);
            console.error(`[BugDB]    Connect Oracle VPN to restore BugDB access`);
        } else {
            console.error(`[BugDB] getBug ${bugId} error:`, e.message);
        }
        return null;
    }
}

export async function createBug(payload: BugPayload): Promise<{ bug_id: number } | null> {
    try {
        const token = await getAccessToken();
        const res = await fetch(`${BUGDB_BASE_URL}/bug/v1/header`, {
            method: 'POST',
            headers: { ...authHeaders(token), 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        });
        if (!res.ok) {
            const errText = await res.text();
            console.error('[BugDB] createBug failed:', res.status, errText);
            return null;
        }
        const data = await res.json() as { bug_id: number };
        console.log(`[BugDB] Created bug: ${data.bug_id}`);
        return data;
    } catch (e: any) {
        console.error('[BugDB] createBug error:', e.message);
        return null;
    }
}

export async function updateBug(bugId: number, payload: Partial<BugPayload>): Promise<boolean> {
    try {
        const token = await getAccessToken();
        const res = await fetch(`${BUGDB_BASE_URL}/bug/v1/header/${bugId}/transactions`, {
            method: 'PUT',
            headers: { ...authHeaders(token), 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        });
        if (!res.ok) {
            console.error(`[BugDB] updateBug ${bugId}: ${res.status}`);
            return false;
        }
        return true;
    } catch (e: any) {
        console.error(`[BugDB] updateBug ${bugId} error:`, e.message);
        return false;
    }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Extract all unique bug IDs (6–9 digits) from a string */
export function extractBugIds(text: string): number[] {
    const matches = text.matchAll(/[Bb]ug\s*#?\s*(\d{6,9})/g);
    return [...new Set([...matches].map(m => parseInt(m[1])))];
}

export function bugStatusLabel(status: number): string {
    const map: Record<number, string> = {
        11: 'Open',
        16: 'Work in Progress',
        21: 'Fixed',
        35: 'Not a Bug',
        36: 'Duplicate',
        37: 'Closed',
        39: 'Resolved',
        43: 'Reopened',
    };
    return map[status] || `Status ${status}`;
}

export function bugSeverityLabel(severity: number): string {
    const map: Record<number, string> = {
        1: 'S1 - Critical',
        2: 'S2 - High',
        3: 'S3 - Medium',
        4: 'S4 - Low',
    };
    return map[severity] || `Severity ${severity}`;
}

/** Returns true if BugDB is configured (env vars present) */
export function isBugDBConfigured(): boolean {
    return !!(CLIENT_ID && CLIENT_SECRET && IDCS_TOKEN_URL && BUGDB_BASE_URL);
}

/** Startup health check — logs connection status to console */
export async function checkBugDBConnection(): Promise<void> {
    if (!isBugDBConfigured()) {
        console.log('[BugDB] Not configured — skipping connection check');
        console.log('[BugDB]   Set BUGDB_CLIENT_ID, BUGDB_CLIENT_SECRET, IDCS_TOKEN_URL, BUGDB_BASE_URL to enable');
        return;
    }

    console.log('[BugDB] Testing connection...');
    try {
        const token = await getAccessToken();
        if (!token) {
            console.error('[BugDB] Token fetch returned empty — check CLIENT_ID and CLIENT_SECRET');
            return;
        }
        console.log('[BugDB] OAuth token obtained successfully');
        console.log(`[BugDB]   IDCS:  ${IDCS_TOKEN_URL.substring(0, 50)}...`);
        console.log(`[BugDB]   Base:  ${BUGDB_BASE_URL}`);
        console.log(`[BugDB]   Scope: ${CLIENT_SCOPE}`);
    } catch (e: any) {
        const msg: string = e.message || '';
        if (msg.includes('401') || msg.includes('Unauthorized')) {
            console.error('[BugDB] 401 Unauthorized — check CLIENT_ID and CLIENT_SECRET');
        } else if (msg.includes('400') || msg.includes('Bad Request')) {
            console.error('[BugDB] 400 Bad Request — check BUGDB_SCOPE value');
        } else if (e.code === 'ECONNREFUSED' || e.code === 'ENOTFOUND') {
            console.error('[BugDB] Cannot reach IDCS_TOKEN_URL — check network/VPN');
        } else {
            console.error(`[BugDB] Connection failed: ${msg}`);
        }
    }
}
