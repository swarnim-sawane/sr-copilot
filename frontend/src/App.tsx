import { Toaster } from "@/components/ui/toaster";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { SidebarLayout } from "@/components/layout/SidebarLayout";
import { SRConversationPage } from "@/components/sr/SRConversationPage";
import { Analytics } from "@/pages/Analytics";
import { KBSearch } from "@/pages/KBSearch"; 
import { ChatProvider } from "@/contexts/ChatContext";
import { ThemeProvider } from "@/components/ThemeProvider";
import { CommandPalette } from "@/components/CommandPalette";
import { SRDetailPage } from '@/pages/SRDetailPage';

const queryClient = new QueryClient();

const App = () => (
  <ThemeProvider defaultTheme="system">
    <QueryClientProvider client={queryClient}>
      <ChatProvider>
        <BrowserRouter>
          <Toaster />
          <CommandPalette />
          <Routes>
            <Route path="/" element={<SidebarLayout />}>
              <Route index element={<EmptyState />} />
              <Route path="sr/:srNumber" element={<SRConversationPage />} />
              <Route path="/sr/:srNumber" element={<SRDetailPage />} />
            </Route>
            <Route path="/analytics" element={<Analytics />} />
            <Route path="/kb-search" element={<KBSearch />} /> 
          </Routes>
        </BrowserRouter>
      </ChatProvider>
    </QueryClientProvider>
  </ThemeProvider>
);

function EmptyState() {
  return (
    <div className="flex items-center justify-center h-full">
      <div className="text-center px-6">
        <p className="text-sm text-muted-foreground">Select a service request from the sidebar</p>
        <p className="text-xs text-muted-foreground mt-2">
          Press <kbd className="px-2 py-1 bg-muted rounded text-[10px]">Ctrl+K</kbd> to search
        </p>
      </div>
    </div>
  );
}

export default App;
