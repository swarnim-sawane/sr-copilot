import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { SRCopilotSidebar } from "@/components/sidebar/SRCopilotSidebar";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import "./index.css";

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <TooltipProvider delayDuration={300}>
      <SRCopilotSidebar />
      <Toaster />
    </TooltipProvider>
  </StrictMode>
);
