import { useEffect, useRef, useState, useCallback } from 'react';
import type { SimulationStateSnapshot } from '../types/aeronexus';
import { api } from '../services/api';

export interface TelemetryStreamHandle {
  snapshot: SimulationStateSnapshot | null;
  history: SimulationStateSnapshot[];
  connected: boolean;
  sendCommand: (command: string, payload?: Record<string, unknown>) => Promise<void>;
  clearHistory: () => void;
}

export function useTelemetryStream(maxHistory = 160): TelemetryStreamHandle {
  const [snapshot, setSnapshot] = useState<SimulationStateSnapshot | null>(null);
  const [history, setHistory] = useState<SimulationStateSnapshot[]>([]);
  const [connected, setConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);

  useEffect(() => {
    let disposed = false;

    // Fetch initial state immediately over HTTP so UI renders with zero latency
    api
      .getSimulationState()
      .then((snap) => {
        if (!disposed) {
          setSnapshot(snap);
          setHistory([snap]);
        }
      })
      .catch(() => {});

    const connect = () => {
      if (disposed) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws/telemetry`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (!disposed) setConnected(true);
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        try {
          const msg = JSON.parse(event.data);
          if (msg?.type === 'telemetry' && msg.data) {
            const snap = msg.data as SimulationStateSnapshot;
            setSnapshot(snap);
            setHistory((prev) => {
              const next = [...prev, snap];
              return next.length > maxHistory ? next.slice(next.length - maxHistory) : next;
            });
          }
        } catch {
          // ignore malformed packet
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        setConnected(false);
        reconnectTimerRef.current = window.setTimeout(connect, 1800);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      wsRef.current?.close();
    };
  }, [maxHistory]);

  const sendCommand = useCallback(async (command: string, payload: Record<string, unknown> = {}) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'command', command, payload }));
    }
    // Also mirror via REST for guaranteed response & error visibility if WS is reconnecting
    try {
      const snap = await api.sendSimulationCommand(command, payload);
      setSnapshot(snap);
    } catch {
      // handled gracefully
    }
  }, []);

  const clearHistory = useCallback(() => {
    setHistory((prev) => (prev.length ? [prev[prev.length - 1]] : []));
  }, []);

  return { snapshot, history, connected, sendCommand, clearHistory };
}
