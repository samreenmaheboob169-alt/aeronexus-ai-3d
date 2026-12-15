import { useRef, useState } from 'react';

interface VirtualFlightJoystickProps {
  disabled?: boolean;
  onCommand: (direction: 'forward' | 'backward' | 'left' | 'right', stepM: number) => void;
}

export function VirtualFlightJoystick({ disabled = false, onCommand }: VirtualFlightJoystickProps) {
  const padRef = useRef<HTMLDivElement | null>(null);
  const [knob, setKnob] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [active, setActive] = useState(false);
  const lastEmitRef = useRef(0);

  const MAX_RADIUS = 34;

  const updateFromPointer = (clientX: number, clientY: number, forceEmit = false) => {
    const pad = padRef.current;
    if (!pad) return;
    const rect = pad.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > MAX_RADIUS) {
      dx = (dx / dist) * MAX_RADIUS;
      dy = (dy / dist) * MAX_RADIUS;
    }
    setKnob({ x: dx, y: dy });

    const now = performance.now();
    if (!forceEmit && now - lastEmitRef.current < 280) return;

    const normX = dx / MAX_RADIUS;
    const normY = -dy / MAX_RADIUS; // Up on screen = Forward (+Z)
    if (Math.hypot(normX, normY) < 0.32) return;

    lastEmitRef.current = now;
    const step = Number((2.5 + Math.min(1, Math.hypot(normX, normY)) * 3.5).toFixed(1));
    if (Math.abs(normY) >= Math.abs(normX)) {
      onCommand(normY > 0 ? 'forward' : 'backward', step);
    } else {
      onCommand(normX > 0 ? 'right' : 'left', step);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setActive(true);
    updateFromPointer(e.clientX, e.clientY, true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!active || disabled) return;
    updateFromPointer(e.clientX, e.clientY, false);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!active) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setActive(false);
    setKnob({ x: 0, y: 0 });
  };

  return (
    <div className="flex flex-col items-center gap-1 select-none">
      <div
        ref={padRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        role="application"
        aria-label="Virtual Flight Stick"
        className={`relative w-24 h-24 rounded-full border bg-[#070B16] touch-none flex items-center justify-center transition-colors ${
          active
            ? 'border-[#00E5FF] shadow-[0_0_20px_-4px_rgba(0,229,255,0.45)]'
            : 'border-[#1C2E4A] hover:border-[#168BFF]/70'
        } ${disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-grab active:cursor-grabbing'}`}
      >
        {/* Crosshair ticks */}
        <div className="pointer-events-none absolute inset-2 rounded-full border border-dashed border-[#1C2E4A]/80" />
        <span className="pointer-events-none absolute top-1 text-[8px] font-mono text-slate-500">FWD</span>
        <span className="pointer-events-none absolute bottom-1 text-[8px] font-mono text-slate-500">REV</span>
        <span className="pointer-events-none absolute left-1.5 text-[8px] font-mono text-slate-500">L</span>
        <span className="pointer-events-none absolute right-1.5 text-[8px] font-mono text-slate-500">R</span>

        {/* Draggable Stick Head */}
        <div
          className="pointer-events-none w-9 h-9 rounded-full bg-gradient-to-br from-[#168BFF] to-[#0B2244] border border-[#00E5FF]/80 shadow-lg flex items-center justify-center transition-transform duration-75"
          style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }}
        >
          <div className="w-2.5 h-2.5 rounded-full bg-[#00E5FF]" />
        </div>
      </div>
      <span className="text-[10px] font-mono text-slate-400">VIRTUAL STICK</span>
    </div>
  );
}
