/// <reference types="chrome" />

import React, { useState } from 'react';
import { Zap, ClipboardPaste, Sparkles, CheckCircle2, Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';

export default function ExtractPanel() {
  const [srNumber, setSrNumber] = useState('');
  const [extracting, setExtracting] = useState(false);

  const handlePaste = async () => {
    const text = await navigator.clipboard.readText();
    setSrNumber(text.trim());
  };

  const handleExtract = async () => {
    if (!srNumber) return;
    setExtracting(true);

    // This code is likely incorrect as chrome.runtime is part of Chrome Extensions API
    // and not available in a standard web page. Consider revising this logic.
    chrome.runtime.sendMessage({
      type: 'EXTRACT_SR',
      srNumber: srNumber
    });

    setTimeout(() => {
      setExtracting(false);
      setSrNumber('');
    }, 2000);
  };

  return (
    <div className="w-80 border-r border-white/10 bg-black/50 backdrop-blur-xl flex flex-col h-screen">
      {/* Header */}
      <div className="p-6 border-b border-white/10">
        <div className="flex items-center gap-3 mb-2">
          <div className="w-10 h-10 bg-gradient-to-br from-orange-500 to-red-500 rounded-lg flex items-center justify-center">
            <Zap className="w-5 h-5 text-white" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-white">SR Copilot</h2>
            <p className="text-xs text-gray-400">Extract & Analyze</p>
          </div>
        </div>
      </div>

      {/* Extract Form */}
      <div className="p-6 space-y-4">
        <div>
          <label className="text-sm font-medium text-gray-300 mb-2 block">
            SR Number
          </label>
          <div className="flex gap-2">
            <Input
              placeholder="SR-4-0001234567"
              value={srNumber}
              onChange={(e) => setSrNumber(e.target.value)}
              className="bg-white/5 border-white/10 focus:border-white/20 font-mono"
              onKeyDown={(e) => e.key === 'Enter' && handleExtract()}
            />
            <Button
              variant="outline"
              size="icon"
              onClick={handlePaste}
              className="border-white/10 hover:bg-white/5 shrink-0"
            >
              <ClipboardPaste className="w-4 h-4" />
            </Button>
          </div>
        </div>

        <Button
          onClick={handleExtract}
          disabled={!srNumber || extracting}
          className="w-full bg-gradient-to-r from-orange-500 to-red-500 hover:from-orange-600 hover:to-red-600 text-white font-medium"
        >
          {extracting ? (
            <>
              <Sparkles className="w-4 h-4 mr-2 animate-spin" />
              Extracting...
            </>
          ) : (
            <>
              <Zap className="w-4 h-4 mr-2" />
              Extract SR
            </>
          )}
        </Button>

        <p className="text-xs text-gray-500 text-center">
          Enter the full SR number to fetch and analyze
        </p>
      </div>

      {/* Quick Tips */}
      <div className="mt-auto p-6 border-t border-white/10">
        <div className="bg-white/5 rounded-lg p-4 space-y-3">
          <div className="flex items-start gap-2">
            <Info className="w-4 h-4 text-blue-400 mt-0.5 shrink-0" />
            <p className="text-xs text-gray-400">QUICK TIPS</p>
          </div>

          <div className="space-y-2">
            <div className="flex items-start gap-2">
              <CheckCircle2 className="w-3 h-3 text-green-400 mt-1 shrink-0" />
              <p className="text-xs text-gray-400">SRs are automatically analyzed</p>
            </div>
            <div className="flex items-start gap-2">
              <CheckCircle2 className="w-3 h-3 text-green-400 mt-1 shrink-0" />
              <p className="text-xs text-gray-400">KB articles matched automatically</p>
            </div>
            <div className="flex items-start gap-2">
              <CheckCircle2 className="w-3 h-3 text-green-400 mt-1 shrink-0" />
              <p className="text-xs text-gray-400">Chat with AI about any SR</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
