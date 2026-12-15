import type { QuadcopterVisualConfig } from './QuadcopterBuilder';

interface WebGLFallbackViewProps {
  title?: string;
  visualConfig?: QuadcopterVisualConfig;
}

export function WebGLFallbackView({ title = '3D Viewport Schematic Fallback', visualConfig }: WebGLFallbackViewProps) {
  const isPlus = visualConfig?.frame_type === 'PLUS';
  return (
    <div className="w-full h-full flex flex-col items-center justify-center bg-[#070B16] text-slate-300 p-6 text-center">
      <svg viewBox="0 0 280 280" className="w-48 h-48 mb-3 opacity-90">
        <circle cx="140" cy="140" r="110" fill="none" stroke="#168BFF" strokeOpacity="0.22" strokeDasharray="5 5" />
        <g transform={isPlus ? 'rotate(45 140 140)' : undefined}>
          <line x1="65" y1="65" x2="215" y2="215" stroke="#00E5FF" strokeWidth="4" />
          <line x1="215" y1="65" x2="65" y2="215" stroke="#00E5FF" strokeWidth="4" />
          {[
            [65, 65],
            [215, 65],
            [65, 215],
            [215, 215],
          ].map(([cx, cy], idx) => (
            <g key={idx}>
              <circle cx={cx} cy={cy} r="32" fill="rgba(0,229,255,0.08)" stroke="#168BFF" strokeWidth="1.5" />
              <circle cx={cx} cy={cy} r="8" fill="#0D1526" stroke="#00E5FF" strokeWidth="2" />
            </g>
          ))}
        </g>
        <polygon points="140,108 164,124 164,156 140,172 116,156 116,124" fill="#0D1526" stroke="#00E5FF" strokeWidth="2" />
      </svg>
      <p className="text-xs font-semibold text-cyan-300">{title}</p>
      <p className="text-[11px] text-slate-400 mt-1 max-w-xs">
        Hardware WebGL is unavailable on this browser context. Parametric telemetry and engineering calculations remain active.
      </p>
    </div>
  );
}
