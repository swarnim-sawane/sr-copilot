import { useState } from 'react';
import { MessageSquare, User, Mail, ChevronDown, ChevronUp, Clock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';

interface SRMessage {
  message_id?: string;
  timestamp?: string;
  author?: string;
  message_type?: string;
  content_text?: string;
  content_html?: string;
}

interface MessagesTimelineProps {
  messages: SRMessage[];
  maxVisible?: number;
  className?: string;
}

function formatTimestamp(timestamp?: string): string {
  if (!timestamp) return '';
  const date = new Date(timestamp);
  if (isNaN(date.getTime())) return '';
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getMessageIcon(type?: string) {
  switch (type?.toLowerCase()) {
    case 'email':
      return <Mail className="h-3.5 w-3.5" />;
    case 'initial':
      return <MessageSquare className="h-3.5 w-3.5" />;
    default:
      return <User className="h-3.5 w-3.5" />;
  }
}

function getMessageTypeColor(type?: string): string {
  switch (type?.toLowerCase()) {
    case 'email':
      return 'bg-blue-500/20 text-blue-400 border-blue-500/30';
    case 'initial':
      return 'bg-green-500/20 text-green-400 border-green-500/30';
    case 'update':
      return 'bg-oracle/20 text-oracle border-oracle/30';
    default:
      return 'bg-muted text-muted-foreground border-border';
  }
}

export function MessagesTimeline({ 
  messages, 
  maxVisible = 3,
  className 
}: MessagesTimelineProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [expandedMessages, setExpandedMessages] = useState<Set<string>>(new Set());

  if (!messages || messages.length === 0) {
    return (
      <div className={cn("p-4 text-center text-muted-foreground text-sm", className)}>
        No messages available
      </div>
    );
  }

  // ✅ Fixed
const sortedMessages = [...messages].sort((a, b) => {
    const ta = a.timestamp ? new Date(a.timestamp).getTime() : 0;
    const tb = b.timestamp ? new Date(b.timestamp).getTime() : 0;

    // If both have timestamps, sort newest first
    if (ta !== 0 && tb !== 0) return tb - ta;

    // ✅ Fallback: use original array index (newest = highest index)
    // messages without timestamps preserve insertion order reversed
    const ia = messages.indexOf(a);
    const ib = messages.indexOf(b);
    return ib - ia; // higher index = newer = comes first
});

  const visibleMessages = isExpanded ? sortedMessages : sortedMessages.slice(0, maxVisible);
  const hasMore = messages.length > maxVisible;

  const toggleMessageExpand = (id: string) => {
    setExpandedMessages(prev => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  return (
    <div className={cn("space-y-3", className)}>
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium text-foreground flex items-center gap-2">
          <Clock className="h-4 w-4 text-oracle" />
          Activity Timeline
          <span className="text-xs text-muted-foreground">({messages.length})</span>
        </h3>
      </div>

      <ScrollArea className={cn("pr-2", isExpanded && messages.length > 5 ? "h-64" : "")}>
        <div className="relative space-y-1">
          {/* Timeline line */}
          <div className="absolute left-[11px] top-3 bottom-3 w-px bg-border" />

          {visibleMessages.map((message, index) => {
            const id = message.message_id || `msg-${index}`;
            const isMessageExpanded = expandedMessages.has(id);
            const content = message.content_text || '';
            const shouldTruncate = content.length > 150;

            return (
              <div key={id} className="relative pl-7 pb-3">
                {/* Timeline dot */}
                <div className={cn(
                  "absolute left-0 top-1.5 h-[22px] w-[22px] rounded-full border-2 flex items-center justify-center",
                  getMessageTypeColor(message.message_type)
                )}>
                  {getMessageIcon(message.message_type)}
                </div>

                {/* Message content */}
                <div className="bg-card/50 border border-border/50 rounded-lg p-3 hover:border-oracle/30 transition-colors">
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-foreground">
                        {message.author || 'Unknown'}
                      </span>
                      {message.message_type && (
                        <span className={cn(
                          "text-[10px] px-1.5 py-0.5 rounded border",
                          getMessageTypeColor(message.message_type)
                        )}>
                          {message.message_type}
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] text-muted-foreground">
                      {formatTimestamp(message.timestamp)}
                    </span>
                  </div>

                  <p className="text-xs text-muted-foreground leading-relaxed">
                    {shouldTruncate && !isMessageExpanded
                      ? `${content.slice(0, 150)}...`
                      : content
                    }
                  </p>

                  {shouldTruncate && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => toggleMessageExpand(id)}
                      className="h-6 px-2 mt-1 text-[10px] text-oracle hover:text-oracle/80"
                    >
                      {isMessageExpanded ? 'Show less' : 'Show more'}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </ScrollArea>

      {hasMore && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setIsExpanded(!isExpanded)}
          className="w-full h-8 text-xs text-muted-foreground hover:text-foreground"
        >
          {isExpanded ? (
            <>
              <ChevronUp className="h-3 w-3 mr-1" />
              Show less
            </>
          ) : (
            <>
              <ChevronDown className="h-3 w-3 mr-1" />
              Show {messages.length - maxVisible} more messages
            </>
          )}
        </Button>
      )}
    </div>
  );
}
