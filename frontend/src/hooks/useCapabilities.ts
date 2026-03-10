import { useState, useEffect, useCallback } from 'react';
import { getCapabilities } from '@/api/api';

export interface Capabilities {
  groq: boolean;
  bugdb: boolean;
  ollama: boolean;
  checkedAt: string | null;
}

export function useCapabilities(pollIntervalMs = 60_000) {
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const data = await getCapabilities();
      setCaps(data);
    } catch {
      // server unreachable — keep previous state
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    const id = setInterval(refresh, pollIntervalMs);
    return () => clearInterval(id);
  }, [refresh, pollIntervalMs]);

  return { caps, loading, refresh };
}
