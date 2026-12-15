import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

export type GraphicsQuality = 'low' | 'medium' | 'high';

interface GraphicsContextValue {
  quality: GraphicsQuality;
  setQuality: (q: GraphicsQuality) => void;
  pixelRatioCap: number;
  shadowsEnabled: boolean;
  antialiasEnabled: boolean;
  shadowMapSize: number;
}

const STORAGE_KEY = 'aeronexus.graphicsQuality.v1';

const GraphicsContext = createContext<GraphicsContextValue>({
  quality: 'high',
  setQuality: () => {},
  pixelRatioCap: 2,
  shadowsEnabled: true,
  antialiasEnabled: true,
  shadowMapSize: 1024,
});

function loadInitialQuality(): GraphicsQuality {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'low' || saved === 'medium' || saved === 'high') return saved;
  } catch {
    // ignore
  }
  return 'high';
}

export function GraphicsProvider({ children }: { children: ReactNode }) {
  const [quality, setQuality] = useState<GraphicsQuality>(() => loadInitialQuality());

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, quality);
    } catch {
      // ignore
    }
  }, [quality]);

  const value: GraphicsContextValue = {
    quality,
    setQuality,
    pixelRatioCap: quality === 'low' ? 1 : quality === 'medium' ? 1.5 : 2,
    shadowsEnabled: quality !== 'low',
    antialiasEnabled: quality !== 'low',
    shadowMapSize: quality === 'high' ? 1024 : 512,
  };

  return <GraphicsContext.Provider value={value}>{children}</GraphicsContext.Provider>;
}

export function useGraphicsQuality(): GraphicsContextValue {
  return useContext(GraphicsContext);
}
