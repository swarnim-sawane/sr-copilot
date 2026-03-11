// src/slack.ts
import fetch from 'node-fetch';

// DON'T store in constants - read directly from process.env each time
function getSlackTokens() {
    return {
        xoxc: process.env.SLACK_XOXC_TOKEN,
        xoxd: process.env.SLACK_XOXD_TOKEN
    };
}

interface SlackSearchParams {
    query: string;
    channel?: string;
    from_user?: string;
    date_after?: string;
    limit?: number;
}

interface SlackMessage {
    text: string;
    channel: string;
    user: string;
    timestamp: string;
    url: string;
    thread_ts?: string;
}

export async function searchSlackMessages(params: SlackSearchParams): Promise<SlackMessage[]> {
    const { xoxc, xoxd } = getSlackTokens();

    if (!xoxc) {
        throw new Error('Slack XOXC token not configured');
    }

    let searchQuery = params.query;
    if (params.channel) searchQuery += ` in:${params.channel}`;
    if (params.from_user) searchQuery += ` from:${params.from_user}`;
    if (params.date_after) searchQuery += ` after:${params.date_after}`;

    console.log('[Slack] Searching:', searchQuery);

    try {
        // Use application/x-www-form-urlencoded instead of JSON
        const formData = new URLSearchParams({
            query: searchQuery,
            count: String(params.limit || 10),
            sort: 'timestamp',
            sort_dir: 'desc'
        });

        const response = await fetch('https://slack.com/api/search.messages', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'Authorization': `Bearer ${xoxc}`,
                'Cookie': xoxd ? `d=${xoxd}` : ''
            },
            body: formData.toString()
        });

        if (!response.ok) {
            throw new Error(`Slack API HTTP error: ${response.status}`);
        }

        const data = await response.json() as any;

        if (!data.ok) {
            console.log('[Slack Debug] Full error response:', JSON.stringify(data, null, 2));
            throw new Error(`Slack API error: ${data.error}`);
        }

        const matches = data.messages?.matches || [];
        console.log(`[Slack] Found ${matches.length} messages`);

        return matches.map((msg: any) => ({
            text: msg.text || '',
            channel: msg.channel?.name || msg.channel?.id || 'unknown',
            user: msg.username || msg.user || 'unknown',
            timestamp: msg.ts || '',
            url: msg.permalink || '',
            thread_ts: msg.thread_ts
        }));

    } catch (error: any) {
        console.error('[Slack] Search error:', error.message);
        throw error;
    }
}


export async function testSlackConnection(): Promise<boolean> {
    const { xoxc, xoxd } = getSlackTokens();

    console.log('[Slack Debug] XOXC present:', !!xoxc);
    console.log('[Slack Debug] XOXC value:', xoxc?.substring(0, 20) + '...');

    if (!xoxc) {
        console.log('[Slack] ❌ Token not configured');
        return false;
    }

    try {
        const response = await fetch('https://slack.com/api/auth.test', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${xoxc}`,
                'Cookie': xoxd ? `d=${xoxd}` : ''
            }
        });

        const data = await response.json() as any;

        if (data.ok) {
            console.log('[Slack] ✅ Connected as:', data.user, 'on team:', data.team);
            console.log('[Slack] Enterprise ID:', data.enterprise_id);
            return true;
        } else {
            console.log('[Slack] ❌ Connection failed:', data.error);
            return false;
        }
    } catch (error: any) {
        console.error('[Slack] ❌ Connection test failed:', error.message);
        return false;
    }
}

export async function fetchThreadReplies(
    channel: string,
    threadTs: string
): Promise<string[]> {
    const { xoxc, xoxd } = getSlackTokens();
    if (!xoxc) return [];

    try {
        const formData = new URLSearchParams({
            channel,
            ts: threadTs,
            limit: '8',
        });

        const response = await fetch('https://slack.com/api/conversations.replies', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'Authorization': `Bearer ${xoxc}`,
                ...(xoxd ? { 'Cookie': `d=${xoxd}` } : {}),
            },
            body: formData.toString(),
        });

        if (!response.ok) return [];
        const data = await response.json() as any;
        if (!data.ok) return [];

        // Skip the root message (index 0), return reply texts only
        return (data.messages as any[])
            .slice(1)
            .map((m: any) => m.text || '')
            .filter((t: string) => t.length > 20);
    } catch (e) {
        return [];
    }
}
