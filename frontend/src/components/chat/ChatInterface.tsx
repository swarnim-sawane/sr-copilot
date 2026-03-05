import { useState, useRef, useEffect } from 'react';
import { Send, Loader2, Copy, Check, Sparkles, Trash2, Download, RotateCcw, Brain, Package, Zap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Card } from '@/components/ui/card';
import { useChat } from '@/contexts/ChatContext';
import { sendSRChatStreaming } from '@/api/api';
import type { ChatMessage } from '@/types/sr.types';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark } from 'react-syntax-highlighter/dist/esm/styles/prism';
import { formatDistanceToNow } from 'date-fns';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';

interface ChatInterfaceProps {
  srNumber: string;
  srTitle?: string;
}

interface ComponentMessage extends ChatMessage {
  type: 'component';
  componentType: 'chart' | 'table' | 'card' | 'timeline' | 'comparison';
  componentData: any;
  componentTitle?: string;
}

const SUGGESTED_PROMPTS = [
  'Summarize the issue',
  'What are the troubleshooting steps?',
  'Find related KB articles',
  'Check for similar past issues in Slack',
  'Suggest a resolution',
];

export function ChatInterface({ srNumber, srTitle }: ChatInterfaceProps) {
  const { getSession, addMessage, setLoading, updateMessage, clearSession } = useChat();
  const session = getSession(srNumber);
  const [input, setInput] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [thoughts, setThoughts] = useState<string[]>([]);
  const [currentThought, setCurrentThought] = useState<string>('');
  const [isThinking, setIsThinking] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [searchMode, setSearchMode] = useState<'quick' | 'deep'>('quick');
  const [streamingMessageId, setStreamingMessageId] = useState<string | null>(null);
  const [selectedProduct, setSelectedProduct] = useState<string>('auto');
  const [useGroq, setUseGroq] = useState(false);

  useEffect(() => {
    scrollToBottom();
  }, [session.messages, currentThought]);

  // Restore from localStorage on mount (once per srNumber)
  useEffect(() => {
    if (session.messages.length === 0) {
      try {
        const saved = localStorage.getItem(`sr_chat_${srNumber}`);
        if (saved) {
          const msgs: ChatMessage[] = JSON.parse(saved);
          msgs.forEach(m => addMessage(srNumber, m));
        }
      } catch {}
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [srNumber]);

  // Persist to localStorage whenever messages change
  useEffect(() => {
    if (session.messages.length > 1) {
      localStorage.setItem(`sr_chat_${srNumber}`, JSON.stringify(session.messages.slice(-50)));
    }
  }, [session.messages, srNumber]);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const handleSend = async (text?: string) => {
    const messageText = text || input.trim();
    if (!messageText) return;

    console.log('[Chat] Sending message with mode:', searchMode, 'model:', useGroq ? 'Groq' : 'Ollama', 'product:', selectedProduct);

    setInput('');
    setThoughts([]);
    setCurrentThought('');
    setIsThinking(false);

    const userMsg: ChatMessage = {
      id: Date.now().toString(),
      role: 'user',
      content: messageText,
      timestamp: new Date().toISOString(),
    };

    addMessage(srNumber, userMsg);
    setLoading(srNumber, true);

    const aiMsgId = (Date.now() + 1).toString();
    setStreamingMessageId(aiMsgId);

    try {
      const allMessages = [...session.messages, userMsg];
      let accumulatedContent = '';
      let hasStartedStreaming = false;

      await sendSRChatStreaming(
        srNumber,
        messageText,
        allMessages,
        searchMode,
        selectedProduct,
        useGroq,
        (chunk: string) => {
          if (!hasStartedStreaming) {
            const aiMsg: ChatMessage = {
              id: aiMsgId,
              role: 'assistant',
              content: chunk,
              timestamp: new Date().toISOString(),
            };
            addMessage(srNumber, aiMsg);
            hasStartedStreaming = true;
            setIsThinking(false);
            setCurrentThought('');
          } else {
            accumulatedContent += chunk;
            updateMessage(srNumber, aiMsgId, accumulatedContent);
          }
        },
        (thought: string) => {
          if (thought === '') {
            setThoughts([]);
            setCurrentThought('');
            setIsThinking(false);
          } else {
            setThoughts((prev) => [...prev, thought]);
            setCurrentThought(thought);
            setIsThinking(true);
          }
        },
        (component: any) => {
          const compMsg: ComponentMessage = {
            id: `comp-${Date.now()}`,
            role: 'assistant',
            content: '',
            timestamp: new Date().toISOString(),
            type: 'component',
            componentType: component.component,
            componentData: component.data,
            componentTitle: component.title
          };
          addMessage(srNumber, compMsg as any);
        },
        () => {
          setThoughts([]);
          setCurrentThought('');
          setIsThinking(false);
          setStreamingMessageId(null);
          setLoading(srNumber, false);
        },
        (error: string) => {
          if (!hasStartedStreaming) {
            const aiMsg: ChatMessage = {
              id: aiMsgId,
              role: 'assistant',
              content: `⚠️ Error: ${error}`,
              timestamp: new Date().toISOString(),
            };
            addMessage(srNumber, aiMsg);
          } else {
            updateMessage(srNumber, aiMsgId, `⚠️ Error: ${error}`);
          }
          setThoughts([]);
          setCurrentThought('');
          setIsThinking(false);
          setStreamingMessageId(null);
          setLoading(srNumber, false);
        }
      );

    } catch (e: any) {
      const aiMsg: ChatMessage = {
        id: aiMsgId,
        role: 'assistant',
        content: `⚠️ Error: ${e.message || 'Failed to get response'}`,
        timestamp: new Date().toISOString(),
      };
      addMessage(srNumber, aiMsg);
      setThoughts([]);
      setCurrentThought('');
      setIsThinking(false);
      setStreamingMessageId(null);
      setLoading(srNumber, false);
    }
  };

  const handleCopy = async (text: string, id: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleExport = () => {
    const chatText = session.messages
      .map(m => `[${m.role.toUpperCase()}] ${new Date(m.timestamp).toLocaleString()}\n${m.content}\n`)
      .join('\n---\n\n');

    const blob = new Blob([chatText], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `chat-${srNumber}-${Date.now()}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <div className="flex flex-col h-full bg-background">
      <style>{`
        @keyframes slideInUp {
          from { opacity: 0; transform: translateY(8px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes fadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        @keyframes pulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.5; }
        }
        .thought-text { animation: fadeIn 0.3s ease-out; }
        .thought-container { animation: fadeIn 0.2s ease-out; }
        .thinking-dot {
          animation: pulse 1.4s ease-in-out infinite;
        }
        .thinking-dot:nth-child(2) { animation-delay: 0.2s; }
        .thinking-dot:nth-child(3) { animation-delay: 0.4s; }
        @keyframes shimmer {
          0% { background-position: -200% 0; }
          100% { background-position: 200% 0; }
        }
        .shimmer {
          background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.1), transparent);
          background-size: 200% 100%;
          animation: shimmer 2s infinite;
        }
      `}</style>

      {/* ✅ CLEANED UP: Minimal Header */}
      <div className="flex-shrink-0 px-4 py-3 border-b border-border">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <Sparkles className="h-4 w-4 text-primary flex-shrink-0" />
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold truncate">AI Assistant</h2>
              {srTitle && (
                <p className="text-xs text-muted-foreground truncate">{srTitle}</p>
              )}
            </div>
          </div>
          <div className="flex gap-1 flex-shrink-0">
            <Button
              variant="ghost"
              size="icon"
              onClick={handleExport}
              disabled={session.messages.length === 0}
              className="h-8 w-8"
              title="Export chat"
            >
              <Download className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => {
                localStorage.removeItem(`sr_chat_${srNumber}`);
                clearSession(srNumber);
              }}
              disabled={session.messages.length === 0}
              className="h-8 w-8"
              title="Clear chat history"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => window.location.reload()}
              className="h-8 w-8"
              title="Refresh page"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden p-4 space-y-4">
        {session.messages.length === 0 && !session.isLoading && !isThinking && (
          <div className="flex flex-col items-center justify-center h-full text-center px-6">
            <div className="w-12 h-12 rounded-2xl bg-primary/10 flex items-center justify-center mb-4">
              <Sparkles className="h-6 w-6 text-primary" />
            </div>
            <h3 className="text-sm font-medium mb-2">Ask me anything</h3>
            <p className="text-xs text-muted-foreground mb-6">
              I can help you understand this service request, suggest solutions, and search for similar issues.
            </p>

            <div className="w-full max-w-sm space-y-2">
              {SUGGESTED_PROMPTS.map((prompt, idx) => (
                <button
                  key={idx}
                  onClick={() => handleSend(prompt)}
                  className="w-full text-left px-4 py-3 rounded-lg border border-border hover:bg-secondary/50 transition-colors text-xs group"
                >
                  <span className="text-muted-foreground group-hover:text-foreground transition-colors">
                    {prompt}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {session.messages.map((message) => (
          <MessageBubble
            key={message.id}
            message={message}
            onCopy={handleCopy}
            copiedId={copiedId}
          />
        ))}

        {isThinking && currentThought && (
          <div className="flex justify-start">
            <div className="bg-gradient-to-br from-muted/40 to-muted/60 backdrop-blur-sm border border-border/50 rounded-2xl px-4 py-3.5 max-w-[85%] shadow-sm thought-container shimmer">
              <div className="flex items-center gap-2.5 mb-2.5">
                <div className="relative">
                  <Brain className="h-4 w-4 text-primary" />
                  <div className="absolute -inset-1 bg-primary/20 rounded-full blur-sm"></div>
                </div>
                <span className="text-xs font-medium text-foreground/90">
                  {searchMode === 'deep' ? 'Deep Search' : 'Analyzing'}
                </span>
                <div className="flex gap-1 ml-auto">
                  <span className="thinking-dot w-1 h-1 bg-primary/60 rounded-full"></span>
                  <span className="thinking-dot w-1 h-1 bg-primary/60 rounded-full"></span>
                  <span className="thinking-dot w-1 h-1 bg-primary/60 rounded-full"></span>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <div className="w-1.5 h-1.5 bg-primary/70 rounded-full mt-1.5 flex-shrink-0"></div>
                <span className="text-xs text-foreground/80 leading-relaxed thought-text break-words">
                  {currentThought}
                </span>
              </div>
            </div>
          </div>
        )}

        {session.isLoading && !isThinking && !currentThought && (
          <div className="flex justify-start">
            <div className="bg-muted rounded-2xl px-4 py-3 flex items-center gap-2.5 shadow-sm">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              <span className="text-xs text-muted-foreground">Thinking...</span>
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* ✅ CLEANED UP: Compact Input Area */}
      <div className="flex-shrink-0 border-t border-border">
        {/* ✅ SIMPLIFIED: Single row controls */}
        <div className="px-4 py-2 bg-muted/30 flex items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-3">
            {/* Mode Toggle */}
            <div className="flex gap-1">
              <Button
                variant={searchMode === 'quick' ? 'default' : 'ghost'}
                size="sm"
                onClick={() => setSearchMode('quick')}
                className="h-7 text-xs px-3"
              >
                Quick
              </Button>
              <Button
                variant={searchMode === 'deep' ? 'default' : 'ghost'}
                size="sm"
                onClick={() => setSearchMode('deep')}
                className="h-7 text-xs px-3"
              >
                <Brain className="h-3 w-3 mr-1" />
                Deep
              </Button>
            </div>

            {/* Model Toggle */}
            <div className="flex items-center gap-2 px-2.5 py-1 rounded-md bg-background border">
              <span className={`text-xs font-medium transition-colors ${!useGroq ? 'text-foreground' : 'text-muted-foreground'}`}>
                Ollama
              </span>
              <Switch
                checked={useGroq}
                onCheckedChange={setUseGroq}
                className="scale-75"
              />
              <span className={`text-xs font-medium transition-colors flex items-center gap-1 ${useGroq ? 'text-foreground' : 'text-muted-foreground'}`}>
                <Zap className="h-3 w-3" />
                Groq
              </span>
            </div>
          </div>

          {/* Product Selector */}
          <div className="flex items-center gap-2">
            <Package className="h-3.5 w-3.5 text-muted-foreground" />
            <Select value={selectedProduct} onValueChange={setSelectedProduct}>
              <SelectTrigger className="h-7 w-[140px] text-xs border-0 bg-background focus:ring-1">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">Auto-detect</SelectItem>
                <SelectItem value="vbcs">VBCS</SelectItem>
                <SelectItem value="jdbc">JDBC</SelectItem>
                <SelectItem value="database">Database</SelectItem>
                <SelectItem value="kubernetes">Kubernetes</SelectItem>
                <SelectItem value="oci">Oracle Cloud</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* Input */}
        <div className="p-4">
          <div className="flex gap-2">
            <Textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Type your message..."
              className="min-h-[60px] max-h-[200px] resize-none text-sm"
              disabled={session.isLoading}
            />
            <Button
              onClick={() => handleSend()}
              disabled={!input.trim() || session.isLoading}
              className="h-[60px] w-[60px] shrink-0"
              size="icon"
            >
              <Send className="h-4 w-4" />
            </Button>
          </div>
          
          {/* ✅ CLEANED UP: Minimal footer */}
          {session.messages.length > 0 && (
            <div className="flex items-center gap-2 mt-2 text-xs text-muted-foreground">
              <span>{session.messages.length} messages</span>
              <span>•</span>
              <button
                onClick={() => {
                  localStorage.removeItem(`sr_chat_${srNumber}`);
                  clearSession(srNumber);
                }}
                className="hover:text-destructive transition-colors flex items-center gap-1"
              >
                <Trash2 className="h-3 w-3" />
                Clear
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// MessageBubble and DynamicComponent remain the same
interface MessageBubbleProps {
  message: ChatMessage;
  onCopy: (text: string, id: string) => void;
  copiedId: string | null;
}

function MessageBubble({ message, onCopy, copiedId }: MessageBubbleProps) {
  const isUser = message.role === 'user';
  const isCopied = copiedId === message.id;
  const isComponent = (message as any).type === 'component';

  if (isComponent) {
    return <DynamicComponent message={message as ComponentMessage} />;
  }

  return (
    <div className={`flex ${isUser ? 'justify-end' : 'justify-start'} group`}>
      <div className={`max-w-[85%] min-w-0 ${isUser ? 'order-2' : 'order-1'}`}>
        <div
          className={`rounded-2xl px-4 py-3 break-words ${
            isUser
              ? 'bg-primary text-primary-foreground'
              : 'bg-muted border border-border'
          }`}
        >
          {isUser ? (
            <p className="text-sm whitespace-pre-wrap break-words">{message.content}</p>
          ) : (
            <div className="prose prose-sm dark:prose-invert max-w-none break-words">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                  code({ className, children, ...props }: React.ComponentPropsWithoutRef<'code'>) {
                    const match = /language-(\w+)/.exec(className || '');
                    return !match ? (
                      <code className="bg-secondary px-1 py-0.5 rounded text-xs break-all" {...props}>
                        {children}
                      </code>
                    ) : (
                      <div className="overflow-x-auto max-w-full">
                        <SyntaxHighlighter
                          language={match[1]}
                          PreTag="div"
                          className="rounded-lg text-xs"
                          style={oneDark as any}
                          {...props}
                        >
                          {String(children).replace(/\n$/, '')}
                        </SyntaxHighlighter>
                      </div>
                    );
                  },
                  p: ({ children, ...props }) => (
                    <p className="text-sm mb-2 last:mb-0 break-words" {...props}>{children}</p>
                  ),
                  ul: ({ children, ...props }) => (
                    <ul className="text-sm space-y-1 ml-4 break-words" {...props}>{children}</ul>
                  ),
                  ol: ({ children, ...props }) => (
                    <ol className="text-sm space-y-1 ml-4 break-words" {...props}>{children}</ol>
                  ),
                  li: ({ children, ...props }) => (
                    <li className="text-sm break-words" {...props}>{children}</li>
                  ),
                  h1: ({ children, ...props }) => (
                    <h1 className="text-base font-semibold mb-2 break-words" {...props}>{children}</h1>
                  ),
                  h2: ({ children, ...props }) => (
                    <h2 className="text-sm font-semibold mb-2 break-words" {...props}>{children}</h2>
                  ),
                  h3: ({ children, ...props }) => (
                    <h3 className="text-sm font-medium mb-1 break-words" {...props}>{children}</h3>
                  ),
                  a: ({ children, href, ...props }) => (
                    <a
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-primary hover:underline break-all"
                      {...props}
                    >
                      {children}
                    </a>
                  ),
                  pre: ({ children, ...props }) => (
                    <pre className="overflow-x-auto max-w-full" {...props}>{children}</pre>
                  ),
                  blockquote: ({ children }) => (
                    <blockquote className="border-l-4 border-blue-400 pl-3 my-2 text-muted-foreground italic bg-blue-50 dark:bg-blue-950/30 py-1 pr-2 rounded-r">
                      {children}
                    </blockquote>
                  ),
                  table: ({ children }) => (
                    <div className="overflow-x-auto my-3">
                      <table className="min-w-full border-collapse border border-border text-sm">
                        {children}
                      </table>
                    </div>
                  ),
                  th: ({ children }) => (
                    <th className="border border-border bg-muted px-3 py-2 text-left font-semibold text-xs">
                      {children}
                    </th>
                  ),
                  td: ({ children }) => (
                    <td className="border border-border px-3 py-2 text-xs">{children}</td>
                  ),
                }}
              >
                {message.content}
              </ReactMarkdown>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 mt-1 px-2">
          <span className="text-xs text-muted-foreground">
            {formatDistanceToNow(new Date(message.timestamp), { addSuffix: true })}
          </span>
          {!isUser && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => onCopy(message.content, message.id)}
              className="h-6 w-6 opacity-0 group-hover:opacity-100 transition-opacity"
            >
              {isCopied ? (
                <Check className="h-3 w-3 text-green-500" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function DynamicComponent({ message }: { message: ComponentMessage }) {
  const { componentType, componentData, componentTitle } = message;

  return (
    <div className="flex justify-start mb-4">
      <div className="max-w-[85%] min-w-0">
        <Card className="border-2 shadow-md overflow-hidden">
          <div className="p-4 overflow-x-auto">
            {componentTitle && (
              <h3 className="font-semibold mb-3 text-sm flex items-center gap-2 break-words">
                <Sparkles className="h-4 w-4 text-primary flex-shrink-0" />
                <span className="break-words">{componentTitle}</span>
              </h3>
            )}

            {componentType === 'table' && Array.isArray(componentData) && componentData.length > 0 && (
              <div className="overflow-x-auto -mx-4 px-4">
                <table className="w-full text-xs border-collapse min-w-full">
                  <thead>
                    <tr className="border-b">
                      {Object.keys(componentData[0] || {}).map(key => (
                        <th key={key} className="text-left p-2 font-semibold bg-muted whitespace-nowrap">
                          {key}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {componentData.map((row: any, idx: number) => (
                      <tr key={idx} className="border-b hover:bg-muted/50">
                        {Object.values(row).map((val: any, i: number) => (
                          <td key={i} className="p-2 break-words max-w-xs">{String(val)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {componentType === 'card' && (
              <div className="space-y-2">
                {Object.entries(componentData).map(([key, value]) => (
                  <div key={key} className="text-sm break-words">
                    <span className="font-medium">{key}: </span>
                    <span className="text-muted-foreground break-all">{String(value)}</span>
                  </div>
                ))}
              </div>
            )}

            {componentType === 'timeline' && Array.isArray(componentData) && (
              <div className="space-y-3">
                {componentData.map((item: any, idx: number) => (
                  <div key={idx} className="flex gap-3">
                    <div className="w-2 h-2 rounded-full bg-primary mt-1.5 flex-shrink-0" />
                    <div className="flex-1 text-sm min-w-0">
                      <div className="font-medium break-words">{item.title || item.label || item.timestamp}</div>
                      <div className="text-muted-foreground text-xs break-words">
                        {item.description || item.value || item.content}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {componentType === 'comparison' && (
              <div className="grid grid-cols-2 gap-4">
                {Object.entries(componentData).map(([key, value]: [string, any]) => (
                  <div key={key} className="p-3 bg-muted rounded-lg min-w-0">
                    <div className="font-medium text-sm mb-1 break-words">{key}</div>
                    <div className="text-xs text-muted-foreground break-all">
                      {typeof value === 'object' ? JSON.stringify(value) : String(value)}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {!['table', 'card', 'timeline', 'comparison'].includes(componentType) && (
              <pre className="text-xs bg-muted p-2 rounded overflow-x-auto max-w-full">
                {JSON.stringify(componentData, null, 2)}
              </pre>
            )}
          </div>
        </Card>

        <div className="flex items-center gap-2 mt-1 px-2">
          <span className="text-xs text-muted-foreground">
            {formatDistanceToNow(new Date(message.timestamp), { addSuffix: true })}
          </span>
        </div>
      </div>
    </div>
  );
}
