/**
 * ActionQueue.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * The engineer's approval interface. Each card represents a proposed action
 * from the Communication Agent that requires approval before it's sent
 * to the customer or executed.
 *
 * Cards support: Approve · Edit & Approve · Reject
 * All decisions are logged to the event bus via the API.
 */

import { useEffect, useState, useRef } from 'react';
import {
  CheckCircle2, XCircle, Edit3, MessageSquare, FileText,
  AlertTriangle, ArrowUpRight, RefreshCw, Inbox,
} from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';

// ── Types ─────────────────────────────────────────────────────────────────────
export type ActionType = 'DRAFT_RESPONSE' | 'REQUEST_LOGS' | 'REQUEST_DETAILS' | 'ESCALATE' | 'UPDATE_STATUS';
export type ActionStatus = 'pending' | 'approved' | 'rejected' | 'edited_approved';

interface Evidence {
  title: string;
  url?: string;
  type: string;
  snippet?: string;
}

interface ActionItem {
  id: string;
  sr_number: string;
  action_type: ActionType;
  draft_content: string;
  supporting_evidence: Evidence[];
  confidence: number;
  status: ActionStatus;
  engineer_decision: string | null;
  edited_content: string | null;
  decision_at: string | null;
  created_at: string;
}

interface ActionQueueProps {
  srNumber: string;
  onQueueChange?: (pendingCount: number) => void;
}

// ── API helpers ───────────────────────────────────────────────────────────────
const API = import.meta.env.VITE_API_URL || 'http://localhost:3000';

async function fetchActions(srNumber: string): Promise<ActionItem[]> {
  const r = await fetch(`${API}/api/sr/${srNumber}/actions`);
  const data = await r.json();
  return data.actions || [];
}

async function approveAction(srNumber: string, actionId: string) {
  return fetch(`${API}/api/sr/${srNumber}/actions/${actionId}/approve`, { method: 'POST' });
}

async function rejectAction(srNumber: string, actionId: string) {
  return fetch(`${API}/api/sr/${srNumber}/actions/${actionId}/reject`, { method: 'POST' });
}

async function editAndApprove(srNumber: string, actionId: string, editedContent: string) {
  return fetch(`${API}/api/sr/${srNumber}/actions/${actionId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ editedContent }),
  });
}

// ── Action type config ────────────────────────────────────────────────────────
const ACTION_CONFIG: Record<ActionType, { label: string; icon: React.ElementType; color: string }> = {
  DRAFT_RESPONSE:  { label: 'Customer Response', icon: MessageSquare, color: 'text-blue-600 bg-blue-50 border-blue-200' },
  REQUEST_LOGS:    { label: 'Request Logs',      icon: FileText,      color: 'text-purple-600 bg-purple-50 border-purple-200' },
  REQUEST_DETAILS: { label: 'Request Details',   icon: FileText,      color: 'text-indigo-600 bg-indigo-50 border-indigo-200' },
  ESCALATE:        { label: 'Escalate SR',        icon: ArrowUpRight,  color: 'text-red-600 bg-red-50 border-red-200' },
  UPDATE_STATUS:   { label: 'Update Status',      icon: RefreshCw,     color: 'text-gray-600 bg-gray-50 border-gray-200' },
};

const CONF_LABEL = (c: number) => {
  if (c >= 0.8) return { text: 'High confidence', cls: 'text-green-600' };
  if (c >= 0.5) return { text: 'Medium confidence', cls: 'text-yellow-600' };
  return { text: 'Low confidence', cls: 'text-red-500' };
};

// ── Single Action Card ────────────────────────────────────────────────────────
function ActionCard({
  item, srNumber, onDecision,
}: { item: ActionItem; srNumber: string; onDecision: () => void }) {
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState(item.draft_content);
  const [loading, setLoading] = useState(false);
  const cfg = ACTION_CONFIG[item.action_type] || ACTION_CONFIG.DRAFT_RESPONSE;
  const Icon = cfg.icon;
  const conf = CONF_LABEL(item.confidence);

  const handleApprove = async () => {
    setLoading(true);
    await approveAction(srNumber, item.id);
    onDecision();
  };

  const handleReject = async () => {
    setLoading(true);
    await rejectAction(srNumber, item.id);
    onDecision();
  };

  const handleEditApprove = async () => {
    setLoading(true);
    await editAndApprove(srNumber, item.id, editText);
    onDecision();
  };

  const isPending = item.status === 'pending';

  return (
    <Card className={`overflow-hidden border ${isPending ? 'border-amber-200 dark:border-amber-800' : 'border-muted opacity-70'}`}>
      {/* Card header */}
      <div className="flex items-center justify-between px-4 py-2.5 bg-muted/30 border-b">
        <div className="flex items-center gap-2">
          <Badge variant="outline" className={`text-xs ${cfg.color}`}>
            <Icon className="h-3 w-3 mr-1" />
            {cfg.label}
          </Badge>
          <span className={`text-xs font-medium ${conf.cls}`}>
            {Math.round(item.confidence * 100)}% · {conf.text}
          </span>
        </div>
        {!isPending && (
          <Badge
            variant="outline"
            className={item.status === 'rejected'
              ? 'text-red-600 bg-red-50 border-red-200 text-xs'
              : 'text-green-700 bg-green-50 border-green-200 text-xs'}
          >
            {item.status === 'rejected' ? '✗ Rejected' : '✓ Approved'}
          </Badge>
        )}
      </div>

      <div className="px-4 py-3 space-y-3">
        {/* Draft content */}
        {editing && isPending ? (
          <Textarea
            value={editText}
            onChange={e => setEditText(e.target.value)}
            className="text-sm font-mono min-h-[120px] resize-y"
            autoFocus
          />
        ) : (
          <div className="text-sm whitespace-pre-wrap bg-muted/20 rounded-md px-3 py-2.5 leading-relaxed border">
            {item.edited_content || item.draft_content}
          </div>
        )}

        {/* Supporting evidence */}
        {item.supporting_evidence.length > 0 && (
          <div>
            <p className="text-xs font-semibold text-muted-foreground mb-1">Based on:</p>
            <div className="space-y-1">
              {item.supporting_evidence.map((ev, i) => (
                <div key={i} className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="shrink-0 w-1.5 h-1.5 rounded-full bg-blue-400 mt-0.5" />
                  {ev.url ? (
                    <a href={ev.url} target="_blank" rel="noreferrer" className="hover:underline text-blue-600">
                      {ev.title}
                    </a>
                  ) : (
                    <span>{ev.title}</span>
                  )}
                  {ev.snippet && <span className="text-muted-foreground/60 truncate">— {ev.snippet}</span>}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Action buttons (only for pending) */}
        {isPending && (
          <div className="flex items-center gap-2 pt-1">
            {editing ? (
              <>
                <Button
                  size="sm"
                  onClick={handleEditApprove}
                  disabled={loading || !editText.trim()}
                  className="bg-green-600 hover:bg-green-700 text-white gap-1"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Approve edited
                </Button>
                <Button size="sm" variant="outline" onClick={() => { setEditing(false); setEditText(item.draft_content); }}>
                  Cancel
                </Button>
              </>
            ) : (
              <>
                <Button
                  size="sm"
                  onClick={handleApprove}
                  disabled={loading}
                  className="bg-green-600 hover:bg-green-700 text-white gap-1"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Approve
                </Button>
                <Button
                  size="sm" variant="outline"
                  onClick={() => setEditing(true)}
                  disabled={loading}
                  className="gap-1"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  Edit
                </Button>
                <Button
                  size="sm" variant="ghost"
                  onClick={handleReject}
                  disabled={loading}
                  className="text-red-600 hover:text-red-700 hover:bg-red-50 gap-1"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  Reject
                </Button>
              </>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}

// ── Main ActionQueue component ────────────────────────────────────────────────
export function ActionQueue({ srNumber, onQueueChange }: ActionQueueProps) {
  const [actions, setActions] = useState<ActionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'pending' | 'decided'>('all');

  const loadActions = async () => {
    try {
      const data = await fetchActions(srNumber);
      setActions(data);
      const pending = data.filter(a => a.status === 'pending').length;
      onQueueChange?.(pending);
    } catch (err) {
      console.error('[ActionQueue] Load error:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadActions();
    // Poll every 5s for new agent-generated actions
    const interval = setInterval(loadActions, 5000);
    return () => clearInterval(interval);
  }, [srNumber]);

  const filtered = actions.filter(a => {
    if (filter === 'pending')  return a.status === 'pending';
    if (filter === 'decided')  return a.status !== 'pending';
    return true;
  });

  const pendingCount = actions.filter(a => a.status === 'pending').length;

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground p-3">
        <div className="animate-spin rounded-full h-4 w-4 border-2 border-primary border-t-transparent" />
        Loading action queue…
      </div>
    );
  }

  if (actions.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-8 text-center text-muted-foreground">
        <Inbox className="h-8 w-8 mb-2 opacity-40" />
        <p className="text-sm font-medium">No actions yet</p>
        <p className="text-xs mt-1">
          Actions will appear here as agents complete research and draft responses.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Filter tabs + pending badge */}
      <div className="flex items-center justify-between">
        <div className="flex gap-1">
          {(['all', 'pending', 'decided'] as const).map(f => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`text-xs px-2.5 py-1 rounded-md font-medium transition-colors ${
                filter === f
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:bg-muted'
              }`}
            >
              {f === 'all' ? `All (${actions.length})` : f === 'pending' ? `Pending (${pendingCount})` : 'Decided'}
            </button>
          ))}
        </div>
        {pendingCount > 0 && (
          <span className="flex items-center gap-1 text-xs text-amber-600 font-medium">
            <AlertTriangle className="h-3.5 w-3.5" />
            {pendingCount} awaiting your review
          </span>
        )}
      </div>

      {/* Cards */}
      <div className="space-y-3">
        {filtered.map(item => (
          <ActionCard
            key={item.id}
            item={item}
            srNumber={srNumber}
            onDecision={loadActions}
          />
        ))}
      </div>
    </div>
  );
}
