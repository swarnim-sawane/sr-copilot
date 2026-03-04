import React, { createContext, useContext, useState, useCallback } from 'react';
import type { ChatMessage } from '@/types/sr.types';

interface ChatSession {
  srNumber: string;
  messages: ChatMessage[];
  isLoading: boolean;
}

interface ChatContextType {
  sessions: Map<string, ChatSession>;
  getSession: (srNumber: string) => ChatSession;
  addMessage: (srNumber: string, message: ChatMessage) => void;
  setLoading: (srNumber: string, loading: boolean) => void;
  clearSession: (srNumber: string) => void;
  updateMessage: (srNumber: string, messageId: string, content: string) => void; // 
}

const ChatContext = createContext<ChatContextType | undefined>(undefined);

export function ChatProvider({ children }: { children: React.ReactNode }) {
  const [sessions, setSessions] = useState<Map<string, ChatSession>>(new Map());

  const getSession = useCallback((srNumber: string): ChatSession => {
    if (!sessions.has(srNumber)) {
      return {
        srNumber,
        messages: [],
        isLoading: false,
      };
    }
    return sessions.get(srNumber)!;
  }, [sessions]);

  const updateMessage = useCallback((srNumber: string, messageId: string, content: string) => {
    setSessions(prev => {
      const newSessions = new Map(prev);
      const session = newSessions.get(srNumber) || { srNumber, messages: [], isLoading: false };

      newSessions.set(srNumber, {
        ...session,
        messages: session.messages.map(msg =>
          msg.id === messageId ? { ...msg, content } : msg
        ),
      });

      return newSessions;
    });
  }, []);

  const addMessage = useCallback((srNumber: string, message: ChatMessage) => {
    setSessions(prev => {
      const newSessions = new Map(prev);
      const session = newSessions.get(srNumber) || {
        srNumber,
        messages: [],
        isLoading: false,
      };

      newSessions.set(srNumber, {
        ...session,
        messages: [...session.messages, message],
      });

      return newSessions;
    });
  }, []);

  const setLoading = useCallback((srNumber: string, loading: boolean) => {
    setSessions(prev => {
      const newSessions = new Map(prev);
      const session = newSessions.get(srNumber) || {
        srNumber,
        messages: [],
        isLoading: false,
      };

      newSessions.set(srNumber, {
        ...session,
        isLoading: loading,
      });

      return newSessions;
    });
  }, []);

  const clearSession = useCallback((srNumber: string) => {
    setSessions(prev => {
      const newSessions = new Map(prev);
      newSessions.delete(srNumber);
      return newSessions;
    });
  }, []);

  return (
    <ChatContext.Provider value={{ sessions, getSession, addMessage, setLoading, updateMessage, clearSession }}>
      {children}
    </ChatContext.Provider>
  );
}

export function useChat() {
  const context = useContext(ChatContext);
  if (!context) {
    throw new Error('useChat must be used within ChatProvider');
  }
  return context;
}
