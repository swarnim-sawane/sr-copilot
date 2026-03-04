import { useState, useRef, useEffect } from 'react';
import { Send, Loader2, Copy, Check, Sparkles, Trash2, Download, RotateCcw, Mic, Paperclip, Brain, Package, Zap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Card } from '@/components/ui/card';
import { useChat } from '@/contexts/ChatContext';
import { sendSRChatStreaming } from '@/api/api';
import type { ChatMessage } from '@/types/sr.types';
import ReactMarkdown from 'react-markdown';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark } from 'react-syntax-highlighter/dist/esm/styles/prism';
import { formatDistanceToNow } from 'date-fns';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';  // ✅ ADD THIS IMPORT


interface ChatInterfaceProps {
  srNumber: string;
  srTitle?: string;
}


// ✅ Component message type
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
  const { getSession, addMessage, setLoading, updateMessage } = useChat();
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
  const [useGroq, setUseGroq] = useState(false);  // ✅ NEW STATE


  useEffect(() => {
    scrollToBottom();
  }, [session.messages, currentThought]);


  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };


  const handleSend = async (text?: string) => {
    const messageText = text || input.trim();
    if (!messageText) return;


    console.log('[Chat] Sending message with mode:', searchMode, 'model:', useGroq ? 'Groq' : 'Ollama', 'product:', selectedProduct);  // ✅ UPDATED LOG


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
        useGroq,  // ✅ PASS useGroq FLAG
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
            console.log('[Chat] Clearing thoughts');
            setThoughts([]);
            setCurrentThought('');
            setIsThinking(false);
          } else {
            console.log('[Chat] 💭 Thought received:', thought);
            setThoughts((prev) => [...prev, thought]);
            setCurrentThought(thought);
            setIsThinking(true);
          }
        },
        (component: any) => {
          console.log('[Chat] 📊 Component received:', component);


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
      {/* CSS Animations - SAME AS BEFORE */}
      <style>{`
        @keyframes slideInUp {
          from {
            opacity: 0;
            transform: translateY(8px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }

        @keyframes fadeIn {
          from {
            opacity: 0;
          }
          to {
            opacity: 1;
          }
        }

        @keyframes fadeOut {
          from {
            opacity: 1;
          }
          to {
            opacity: 0;
          }
        }

        @keyframes pulse {
          0%, 100% {
            opacity: 1;
          }
          50% {
            opacity: 0.5;
          }
        }

        .thought-text {
          animation: fadeIn 0.3s ease-out;
        }

        .thought-container {
          animation: fadeIn 0.2s ease-out;
        }

        .thinking-dot {
          animation: pulse 1.4s ease-in-out infinite;
        }

        .thinking-dot:nth-child(2) {
          animation-delay: 0.2s;
        }

        .thinking-dot:nth-child(3) {
          animation-delay: 0.4s;
        }

        @keyframes shimmer {
          0% {
            background-position: -200% 0;
          }
          100% {
            background-position: 200% 0;
          }
        }

        .shimmer {
          background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.1), transparent);
          background-size: 200% 100%;
          animation: shimmer 2s infinite;
        }

        .chat-messages-container {
          overflow-x: hidden;
          overflow-y: auto;
          word-wrap: break-word;
          overflow-wrap: break-word;
        }

        .chat-messages-container * {
          max-width: 100%;
        }

        .thought-container,
        .message-bubble {
          max-width: 85%;
          word-break: break-word;
          overflow-wrap: break-word;
        }

        .chat-messages-container pre {
          overflow-x: auto;
          max-width: 100%;
        }

        .chat-messages-container code {
          word-break: break-all;
          overflow-wrap: break-word;
        }

        .chat-messages-container a {
          word-break: break-all;
          overflow-wrap: break-word;
        }

        .chat-messages-container ul,
        .chat-messages-container ol {
          padding-left: 1.5rem;
        }
      `}</style>


      {/* Header */}
      <div className="flex-shrink-0 p-4 border-b border-border bg-card">
        <div className="flex items-center justify-between">
          <div className="flex-1">
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" />
              AI Assistant
              {/* ✅ NEW: Model Badge */}
              <Badge variant={useGroq ? "default" : "secondary"} className="text-[10px] px-1.5 py-0">
                {useGroq ? (
                  <>
                    <Zap className="h-2.5 w-2.5 mr-0.5" />
                    Groq
                  </>
                ) : (
                  'Ollama'
                )}
              </Badge>
            </h2>
            {srTitle && (
              <p className="text-xs text-muted-foreground mt-0.5 line-clamp-1">{srTitle}</p>
            )}
          </div>
          <div className="flex gap-1">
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
              onClick={() => window.location.reload()}
              className="h-8 w-8"
              title="Refresh"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </div>


      {/* Messages - SAME AS BEFORE */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden p-4 space-y-4 chat-messages-container">
        {session.messages.length === 0 && !session.isLoading && !isThinking && (
          <div className="flex flex-col items-center justify-center h-full text-center px-6">
            <div className="w-12 h-12 rounded-2xl bg-primary/10 flex items-center justify-center mb-4">
              <Sparkles className="h-6 w-6 text-primary" />
            </div>
            <h3 className="text-sm font-medium mb-2">Ask me anything</h3>
            <p className="text-xs text-muted-foreground mb-6">
              I can help you understand this service request, suggest solutions, and search Slack for similar issues.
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
            <div className="bg-gradient-to-br from-muted/40 to-muted/60 backdrop-blur-sm border border-border/50 rounded-2xl px-4 py-3.5 max-w-[calc(100%-2rem)] shadow-sm thought-container shimmer">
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


      {/* ✅ UPDATED: Input Area with Groq Toggle */}
      <div className="flex-shrink-0 border-t border-border bg-card">
        {/* ✅ UPDATED: Controls Row with Groq Toggle */}
        <div className="px-4 py-2.5 border-b bg-muted/20 flex items-center justify-between gap-4 flex-wrap">
          {/* Search Mode */}
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">Mode:</span>
            <div className="flex gap-1">
              <Button
                variant={searchMode === 'quick' ? 'default' : 'ghost'}
                size="sm"
                onClick={() => setSearchMode('quick')}
                className="h-7 text-xs px-2"
              >
                Quick
              </Button>
              <Button
                variant={searchMode === 'deep' ? 'default' : 'ghost'}
                size="sm"
                onClick={() => setSearchMode('deep')}
                className="h-7 text-xs px-2"
              >
                <Brain className="h-3 w-3 mr-1" />
                Deep
              </Button>
            </div>
          </div>

          {/* ✅ NEW: Groq Toggle */}
          <div className="flex items-center gap-2.5 px-3 py-1 rounded-md bg-muted/50 border border-border/50">
            <span className="text-xs text-muted-foreground">Model:</span>
            <div className="flex items-center gap-2">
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
              <SelectTrigger className="h-7 w-[160px] text-xs border-0 bg-transparent focus:ring-1">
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

        {/* Input - SAME AS BEFORE */}
        <div className="p-4">
          <div className="flex gap-2">
            <div className="flex-1 relative">
              <Textarea
                ref={textareaRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Type your message..."
                className="min-h-[60px] max-h-[200px] resize-none pr-20 text-sm"
                disabled={session.isLoading}
              />
            </div>
            <Button
              onClick={() => handleSend()}
              disabled={!input.trim() || session.isLoading}
              className="h-[60px] w-[60px] shrink-0"
              size="icon"
            >
              <Send className="h-4 w-4" />
            </Button>
          </div>
          <div className="flex items-center gap-2 mt-2">
            <span className="text-xs text-muted-foreground">
              {session.messages.length} message{session.messages.length !== 1 ? 's' : ''}
            </span>
            {session.messages.length > 0 && (
              <>
                <span className="text-xs text-muted-foreground">•</span>
                <button
                  onClick={() => {
                    if (window.confirm('Clear chat history for this SR?')) {
                      window.location.reload();
                    }
                  }}
                  className="text-xs text-muted-foreground hover:text-destructive transition-colors flex items-center gap-1"
                >
                  <Trash2 className="h-3 w-3" />
                  Clear
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// MessageBubble and DynamicComponent remain EXACTLY the same as your original code
// (Keep all the code below unchanged)


// MessageBubble and DynamicComponent remain exactly the same
interface MessageBubbleProps {
  message: ChatMessage;
  onCopy: (text: string, id: string) => void;
  copiedId: string | null;
}

// ✅ UPDATE MessageBubble with overflow fixes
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
          className={`rounded-2xl px-4 py-3 break-words ${isUser
            ? 'bg-primary text-primary-foreground'
            : 'bg-muted border border-border'
            }`}
        >
          {isUser ? (
            <p className="text-sm whitespace-pre-wrap break-words">{message.content}</p>
          ) : (
            <div className="prose prose-sm dark:prose-invert max-w-none break-words">
              <ReactMarkdown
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
                  p: ({ children, ...props }: React.ComponentPropsWithoutRef<'p'>) => (
                    <p className="text-sm mb-2 last:mb-0 break-words" {...props}>
                      {children}
                    </p>
                  ),
                  ul: ({ children, ...props }: React.ComponentPropsWithoutRef<'ul'>) => (
                    <ul className="text-sm space-y-1 ml-4 break-words" {...props}>
                      {children}
                    </ul>
                  ),
                  ol: ({ children, ...props }: React.ComponentPropsWithoutRef<'ol'>) => (
                    <ol className="text-sm space-y-1 ml-4 break-words" {...props}>
                      {children}
                    </ol>
                  ),
                  li: ({ children, ...props }: React.ComponentPropsWithoutRef<'li'>) => (
                    <li className="text-sm break-words" {...props}>
                      {children}
                    </li>
                  ),
                  h1: ({ children, ...props }: React.ComponentPropsWithoutRef<'h1'>) => (
                    <h1 className="text-base font-semibold mb-2 break-words" {...props}>
                      {children}
                    </h1>
                  ),
                  h2: ({ children, ...props }: React.ComponentPropsWithoutRef<'h2'>) => (
                    <h2 className="text-sm font-semibold mb-2 break-words" {...props}>
                      {children}
                    </h2>
                  ),
                  h3: ({ children, ...props }: React.ComponentPropsWithoutRef<'h3'>) => (
                    <h3 className="text-sm font-medium mb-1 break-words" {...props}>
                      {children}
                    </h3>
                  ),
                  a: ({ children, href, ...props }: React.ComponentPropsWithoutRef<'a'>) => (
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
                  pre: ({ children, ...props }: React.ComponentPropsWithoutRef<'pre'>) => (
                    <pre className="overflow-x-auto max-w-full" {...props}>
                      {children}
                    </pre>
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

// ✅ UPDATE DynamicComponent with overflow fixes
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

            {/* Table Component with horizontal scroll */}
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
