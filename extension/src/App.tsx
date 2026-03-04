import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, HashRouter } from "react-router-dom";
import Index from "./pages/Index";
import NotFound from "./pages/NotFound";

const queryClient = new QueryClient();

const App = () => {
  // ✅ Use HashRouter instead of BrowserRouter for extension compatibility
  const Router = (typeof (globalThis as any).chrome !== 'undefined' && (globalThis as any).chrome.runtime?.id)
    ? HashRouter  // Use HashRouter in extension
    : BrowserRouter;  // Use BrowserRouter for web

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <Router>
          <Routes>
            <Route path="/" element={<Index />} />
            <Route path="*" element={<Index />} />  {/* ✅ Fallback to Index */}
          </Routes>
        </Router>
      </TooltipProvider>
    </QueryClientProvider>
  );
};

export default App;
