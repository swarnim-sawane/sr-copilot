// src/pages/SRDetailPage.tsx
import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
    ArrowLeft,
    Sparkles,
    Search,
    MessageSquare,
    Clock,
    ExternalLink,
    Loader2,
    AlertCircle,
    Book,
    BarChart3,
    RefreshCw,
    BookOpen,
} from 'lucide-react';
import type { SRData, SRAnalysis, KBLink, ChatMessage } from '../types/sr.types';
import {
    fetchSRDetails,
    analyzeSR,
    searchKB,
    sendSRChat,
    fetchSRChat,
    checkKBSearchStatus
} from '../api/api';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { Badge } from '../components/ui/badge';
import { Input } from '../components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/tabs';
// Add this to your imports section:
import { useToast } from '@/components/ui/use-toast';
import { KBResultsSection } from '@/components/sr/KBResultsSection';


export function SRDetailPage() {
    const { sr_number } = useParams<{ sr_number: string }>();
    const navigate = useNavigate();
    // Add this line after your useState declarations:
    const { toast } = useToast();


    // Data state
    const [sr, setSr] = useState<SRData | null>(null);
    const [analysis, setAnalysis] = useState<SRAnalysis | null>(null);
    const [kbLinks, setKbLinks] = useState<KBLink[]>([]);
    const [chat, setChat] = useState<ChatMessage[]>([]);
    // Add this new state variable around line 25-30 with your other state:
    const [isRefreshingKB, setIsRefreshingKB] = useState(false);


    // Loading states
    const [loading, setLoading] = useState(true);
    const [analyzing, setAnalyzing] = useState(false);
    const [searchingKB, setSearchingKB] = useState(false);
    const [sendingChat, setSendingChat] = useState(false);

    // UI state
    const [error, setError] = useState<string | null>(null);
    const [chatInput, setChatInput] = useState('');
    const [activeTab, setActiveTab] = useState('analysis');

    useEffect(() => {
        if (!sr_number) return;
        loadSRData();
    }, [sr_number]);



    async function loadSRData() {
        setLoading(true);
        setError(null);
        try {
            const data = await fetchSRDetails(sr_number!);
            setSr(data.sr);
            setAnalysis(data.analysis || null);
            setKbLinks(data.kbLinks || []);

            // Load chat history
            const chatHistory = await fetchSRChat(sr_number!).catch(() => []);
            setChat(chatHistory);
        } catch (e: any) {
            setError(e.message || 'Failed to load SR');
        } finally {
            setLoading(false);
        }
    }

    async function handleAnalyze() {
        if (!sr) return;
        setAnalyzing(true);
        try {
            const result = await analyzeSR(sr_number!);
            setAnalysis(result);
            if (result.kbLinks) {
                setKbLinks(result.kbLinks);
            }
        } catch (e: any) {
            setError(e.message || 'Analysis failed');
        } finally {
            setAnalyzing(false);
        }
    }

    // Add this function after handleRefresh() around line 85:
    const handleRefreshKB = async () => {
        if (!sr_number) return;

        try {
            setIsRefreshingKB(true);
            // Trigger re-analysis which will regenerate KB search
            const newAnalysis = await analyzeSR(sr_number);

            // Reload SR details to get new KB links
            const details = await fetchSRDetails(sr_number);
            setKbLinks(details.kbLinks || []);
            setAnalysis(newAnalysis);

            toast({
                title: "KB Articles Refreshed",
                description: "Updated knowledge base suggestions",
            });
        } catch (error) {
            console.error('Failed to refresh KB:', error);
            toast({
                variant: "destructive",
                title: "Refresh Failed",
                description: "Unable to refresh KB articles",
            });
        } finally {
            setIsRefreshingKB(false);
        }
    };

    async function handleKBSearch() {
        if (!sr) return;

        setSearchingKB(true);
        setError(null);

        try {
            // Generate query from SR content
            const query = sr.problem_description || `${sr.product} ${sr.title}`;
            const { jobId } = await searchKB(query);

            // Poll for search results
            const pollInterval = setInterval(async () => {
                try {
                    const status = await checkKBSearchStatus(jobId);

                    if (status.status === 'completed') {
                        setKbLinks(status.results || []);
                        clearInterval(pollInterval);
                        setSearchingKB(false);

                        toast({
                            title: "KB Search Complete",
                            description: `Found ${status.results?.length || 0} articles`,
                        });
                    } else if (status.status === 'failed') {
                        setError(status.error || 'KB search failed');
                        clearInterval(pollInterval);
                        setSearchingKB(false);

                        toast({
                            variant: "destructive",
                            title: "Search Failed",
                            description: status.error || 'Unable to search knowledge base',
                        });
                    }
                } catch (e) {
                    console.error('Polling error:', e);
                    clearInterval(pollInterval);
                    setSearchingKB(false);
                }
            }, 2000);
        } catch (e: any) {
            setError(e.message || 'KB search failed');
            setSearchingKB(false);

            toast({
                variant: "destructive",
                title: "Search Failed",
                description: e.message || 'Unable to search knowledge base',
            });
        }
    }


    async function handleSendChat() {
        if (!chatInput.trim() || !sr) return;

        const userMessage: ChatMessage = {
            id: Date.now().toString(),
            role: 'user',
            content: chatInput.trim(),
            timestamp: new Date().toISOString(),
        };

        setChat(prev => [...prev, userMessage]);
        setChatInput('');
        setSendingChat(true);

        try {
            const answer = await sendSRChat(sr_number!, userMessage.content, chat);
            const aiMessage: ChatMessage = {
                id: (Date.now() + 1).toString(),
                role: 'assistant',
                content: answer.answer,
                timestamp: new Date().toISOString(),
            };
            setChat(prev => [...prev, aiMessage]);
        } catch (e: any) {
            const errorMessage: ChatMessage = {
                id: (Date.now() + 1).toString(),
                role: 'assistant',
                content: `Error: ${e.message || 'Failed to send message'}`,
                timestamp: new Date().toISOString(),
            };
            setChat(prev => [...prev, errorMessage]);
        } finally {
            setSendingChat(false);
        }
    }

    if (loading) {
        return (
            <div className="flex items-center justify-center h-screen bg-[#0a0a0a]">
                <Loader2 className="w-8 h-8 animate-spin text-blue-500" />
            </div>
        );
    }

    if (error || !sr) {
        return (
            <div className="flex items-center justify-center h-screen bg-[#0a0a0a]">
                <Card className="p-6 bg-[#1a1a1a] border-red-500/20">
                    <AlertCircle className="w-12 h-12 text-red-500 mx-auto mb-4" />
                    <h2 className="text-xl font-semibold text-white text-center mb-2">
                        {error || 'SR Not Found'}
                    </h2>
                    <Button onClick={() => navigate('/')} variant="outline" className="w-full mt-4">
                        <ArrowLeft className="w-4 h-4 mr-2" />
                        Back to List
                    </Button>
                </Card>
            </div>
        );
    }

    return (
        <div className="flex h-screen bg-[#0a0a0a] text-white">
            {/* Main Content */}
            <div className="flex-1 flex flex-col overflow-hidden">
                {/* Header */}
                <div className="border-b border-white/10 bg-black/50 backdrop-blur-xl">
                    <div className="px-6 py-4">
                        <div className="flex items-center justify-between mb-3">
                            <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => navigate('/')}
                                className="text-gray-400 hover:text-white"
                            >
                                <ArrowLeft className="w-4 h-4 mr-2" />
                                Back
                            </Button>
                            <div className="flex gap-2">
                                <Button
                                    size="sm"
                                    onClick={handleAnalyze}
                                    disabled={analyzing}
                                    className="bg-blue-600 hover:bg-blue-700"
                                >
                                    {analyzing ? (
                                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                                    ) : (
                                        <Sparkles className="w-4 h-4 mr-2" />
                                    )}
                                    Analyze SR
                                </Button>
                                <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={handleKBSearch}
                                    disabled={searchingKB}
                                    className="border-white/10"
                                >
                                    {searchingKB ? (
                                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                                    ) : (
                                        <Search className="w-4 h-4 mr-2" />
                                    )}
                                    Search KB
                                </Button>
                            </div>
                        </div>

                        {/* SR Badge */}
                        <div className="bg-gradient-to-r from-blue-600/20 to-purple-600/20 border border-blue-500/30 rounded-lg p-4">
                            <div className="flex items-start justify-between">
                                <div className="flex-1">
                                    <div className="flex items-center gap-3 mb-2">
                                        <h1 className="text-xl font-bold font-mono">{sr.sr_number}</h1>
                                        <Badge variant="outline" className={getSeverityColor(sr.severity)}>
                                            Severity {sr.severity || 'N/A'}
                                        </Badge>
                                        <Badge variant="outline" className={getStatusColor(sr.status)}>
                                            {sr.status || 'Unknown'}
                                        </Badge>
                                    </div>
                                    <h2 className="text-base text-gray-300 mb-2">{sr.title}</h2>
                                    <div className="flex gap-4 text-sm text-gray-400">
                                        <span>📦 {sr.product || 'N/A'}</span>
                                        <span>👤 {sr.owner || 'Unassigned'}</span>
                                        <span>📅 {sr.created_date ? new Date(sr.created_date).toLocaleDateString() : 'N/A'}</span>
                                    </div>
                                </div>
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => window.open(sr.url, '_blank')}
                                    className="text-blue-400"
                                >
                                    <ExternalLink className="w-4 h-4" />
                                </Button>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Content Tabs */}
                <div className="flex-1 overflow-hidden">
                    <Tabs value={activeTab} onValueChange={setActiveTab} className="h-full flex flex-col">
                        <TabsList className="px-6 border-b border-white/10">
                            <TabsTrigger value="analysis" className="gap-2">
                                <BarChart3 className="w-4 h-4" />
                                Analysis
                            </TabsTrigger>
                            <TabsTrigger value="kb" className="flex-1">
                                <BookOpen className="w-4 h-4 mr-2" />
                                KB Articles
                                {kbLinks && kbLinks.length > 0 && (
                                    <Badge variant="secondary" className="ml-2 px-1.5 py-0 text-xs">
                                        {kbLinks.length}
                                    </Badge>
                                )}
                            </TabsTrigger>


                            <TabsTrigger value="messages" className="gap-2">
                                <Clock className="w-4 h-4" />
                                Timeline ({sr.messages.length})
                            </TabsTrigger>
                            <TabsTrigger value="chat" className="gap-2">
                                <MessageSquare className="w-4 h-4" />
                                Chat
                            </TabsTrigger>
                        </TabsList>

                        <div className="flex-1 overflow-y-auto">
                            {/* Analysis Tab */}
                            <TabsContent value="analysis" className="p-6 space-y-4">
                                {analysis ? (
                                    <Card className="bg-[#1a1a1a] border-white/10 p-6">
                                        <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
                                            <Sparkles className="w-5 h-5 text-blue-400" />
                                            AI Summary
                                        </h3>
                                        <div className="prose prose-invert max-w-none">
                                            <div className="text-gray-300 whitespace-pre-wrap">
                                                {analysis.summary}
                                            </div>
                                        </div>
                                        {analysis.errorCode && (
                                            <div className="mt-4 p-3 bg-red-500/10 border border-red-500/20 rounded-lg">
                                                <p className="text-sm text-red-400">
                                                    <strong>Error Code:</strong> {analysis.errorCode}
                                                </p>
                                            </div>
                                        )}
                                    </Card>
                                ) : (
                                    <Card className="bg-[#1a1a1a] border-white/10 p-12 text-center">
                                        <BarChart3 className="w-16 h-16 text-gray-600 mx-auto mb-4" />
                                        <p className="text-gray-400 mb-4">No analysis yet</p>
                                        <Button onClick={handleAnalyze} disabled={analyzing}>
                                            {analyzing ? (
                                                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                                            ) : (
                                                <Sparkles className="w-4 h-4 mr-2" />
                                            )}
                                            Run Analysis
                                        </Button>
                                    </Card>
                                )}

                                {/* Problem Description */}
                                {sr.problem_description && (
                                    <Card className="bg-[#1a1a1a] border-white/10 p-6">
                                        <h3 className="text-lg font-semibold mb-3">Problem Description</h3>
                                        <p className="text-gray-300 whitespace-pre-wrap">
                                            {sr.problem_description}
                                        </p>
                                    </Card>
                                )}
                            </TabsContent>

                            {/* KB Articles Tab */}
                            <TabsContent value="kb" className="h-full overflow-y-auto">
                                <KBResultsSection
                                    kbLinks={kbLinks || []}
                                    isLoading={loading || isRefreshingKB || searchingKB}
                                    searchQuery={analysis?.kbQuery}
                                    onRefresh={handleRefreshKB}
                                    onSearch={handleKBSearch}  // ✅ ADD THIS
                                />
                            </TabsContent>



                            {/* Messages Timeline Tab */}
                            <TabsContent value="messages" className="p-6 space-y-3">
                                {sr.messages.length > 0 ? (
                                    sr.messages.map((msg, idx) => (
                                        <Card key={idx} className="bg-[#1a1a1a] border-white/10 p-4">
                                            <div className="flex items-start gap-3">
                                                <Clock className="w-5 h-5 text-gray-500 flex-shrink-0 mt-1" />
                                                <div className="flex-1">
                                                    <div className="flex items-center justify-between mb-2">
                                                        <span className="font-semibold text-blue-400">
                                                            {msg.author || 'Unknown'}
                                                        </span>
                                                        <span className="text-xs text-gray-500">
                                                            {msg.timestamp ? new Date(msg.timestamp).toLocaleString() : 'N/A'}
                                                        </span>
                                                    </div>
                                                    <p className="text-sm text-gray-300 whitespace-pre-wrap">
                                                        {msg.content_text}
                                                    </p>
                                                </div>
                                            </div>
                                        </Card>
                                    ))
                                ) : (
                                    <Card className="bg-[#1a1a1a] border-white/10 p-12 text-center">
                                        <Clock className="w-16 h-16 text-gray-600 mx-auto mb-4" />
                                        <p className="text-gray-400">No messages in timeline</p>
                                    </Card>
                                )}
                            </TabsContent>

                            {/* Chat Tab */}
                            <TabsContent value="chat" className="h-full flex flex-col p-6">
                                <div className="flex-1 overflow-y-auto space-y-4 mb-4">
                                    {chat.length > 0 ? (
                                        chat.map((msg) => (
                                            <div
                                                key={msg.id}
                                                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                                            >
                                                <Card
                                                    className={`max-w-[80%] p-4 ${msg.role === 'user'
                                                        ? 'bg-blue-600 border-blue-500'
                                                        : 'bg-[#1a1a1a] border-white/10'
                                                        }`}
                                                >
                                                    <div className="text-xs text-gray-400 mb-2">
                                                        {msg.role === 'user' ? 'You' : 'AI Copilot'}
                                                    </div>
                                                    <p className="text-sm whitespace-pre-wrap">{msg.content}</p>
                                                </Card>
                                            </div>
                                        ))
                                    ) : (
                                        <Card className="bg-[#1a1a1a] border-white/10 p-12 text-center">
                                            <MessageSquare className="w-16 h-16 text-gray-600 mx-auto mb-4" />
                                            <p className="text-gray-400">Start a conversation about this SR</p>
                                        </Card>
                                    )}
                                    {sendingChat && (
                                        <div className="flex justify-start">
                                            <Card className="bg-[#1a1a1a] border-white/10 p-4">
                                                <Loader2 className="w-5 h-5 animate-spin text-blue-400" />
                                            </Card>
                                        </div>
                                    )}
                                </div>

                                {/* Chat Input */}
                                <div className="flex gap-2">
                                    <Input
                                        value={chatInput}
                                        onChange={(e) => setChatInput(e.target.value)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' && !e.shiftKey) {
                                                e.preventDefault();
                                                handleSendChat();
                                            }
                                        }}
                                        placeholder="Ask about this SR..."
                                        className="flex-1 bg-[#1a1a1a] border-white/10 focus:border-blue-500"
                                        disabled={sendingChat}
                                    />
                                    <Button
                                        onClick={handleSendChat}
                                        disabled={!chatInput.trim() || sendingChat}
                                        className="bg-blue-600 hover:bg-blue-700"
                                    >
                                        {sendingChat ? (
                                            <Loader2 className="w-4 h-4 animate-spin" />
                                        ) : (
                                            <MessageSquare className="w-4 h-4" />
                                        )}
                                    </Button>
                                </div>
                            </TabsContent>
                        </div>
                    </Tabs>
                </div>
            </div>
        </div>
    );
}

// Helper functions
function getSeverityColor(severity: string | null): string {
    const colors: Record<string, string> = {
        '1': 'bg-red-500/10 text-red-500 border-red-500/20',
        '2': 'bg-orange-500/10 text-orange-500 border-orange-500/20',
        '3': 'bg-yellow-500/10 text-yellow-500 border-yellow-500/20',
        '4': 'bg-blue-500/10 text-blue-500 border-blue-500/20',
    };
    return colors[severity || ''] || 'bg-gray-500/10 text-gray-500 border-gray-500/20';
}

function getStatusColor(status: string | null): string {
    const colors: Record<string, string> = {
        'Working': 'bg-blue-500/10 text-blue-400 border-blue-500/20',
        'Waiting': 'bg-yellow-500/10 text-yellow-400 border-yellow-500/20',
        'Closed': 'bg-green-500/10 text-green-400 border-green-500/20',
        'Escalated': 'bg-red-500/10 text-red-400 border-red-500/20',
    };
    return colors[status || ''] || 'bg-gray-500/10 text-gray-400 border-gray-500/20';
}
