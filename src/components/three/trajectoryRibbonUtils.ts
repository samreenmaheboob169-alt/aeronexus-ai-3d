import * as THREE from 'three';

export type RibbonColorMode = 'altitude' | 'speed' | 'progress' | 'mode' | 'solid';

export type GradientPresetId =
  | 'telemetry'
  | 'afterburner'
  | 'mach'
  | 'thermal'
  | 'viridis'
  | 'plasma'
  | 'turbo'
  | 'aurora'
  | 'arctic'
  | 'solar'
  | 'neon'
  | 'custom';

export type GradientInterpolation = 'smooth' | 'stepped';
export type SpineColorMode = 'match' | 'custom';
export type OpacityDecayCurve = 'none' | 'linear' | 'exponential' | 'smoothstep';
export type OpacityDecayBasis = 'length' | 'time';

export interface GradientStop {
  position: number; // Normalized 0..1
  color: string; // #RRGGBB
}

export interface GradientPresetDef {
  id: Exclude<GradientPresetId, 'custom'>;
  label: string;
  category: 'Aerospace' | 'Scientific' | 'Spectral';
  stops: GradientStop[];
}

export interface OpacityDecayPresetDef {
  id: string;
  label: string;
  description: string;
  curve: OpacityDecayCurve;
  basis: OpacityDecayBasis;
  rate: number;
  tailFloor: number;
  windowSec: number;
}

export interface RibbonStyleConfig {
  showRibbon: boolean;
  colorMode: RibbonColorMode;
  gradientPreset: GradientPresetId;
  customStops: GradientStop[];
  interpolation: GradientInterpolation;
  reverseGradient: boolean;
  solidColor: string;
  spineColorMode: SpineColorMode;
  spineCustomColor: string;
  modeColors: Record<'TAKEOFF' | 'HOVER' | 'MISSION_AUTO' | 'LANDING' | 'EMERGENCY_STOP', string>;
  opacity: number;
  halfWidth: number;
  opacityDecayCurve: OpacityDecayCurve;
  opacityDecayBasis: OpacityDecayBasis;
  opacityDecayRate: number;
  opacityDecayTailFloor: number;
  opacityDecayWindowSec: number;
  decaySpineMatch: boolean;
}

export const MAX_CUSTOM_STOPS = 6;
export const MIN_CUSTOM_STOPS = 2;
export const RIBBON_STYLE_STORAGE_KEY = 'aeronexus.ribbonStyle.v2';
const LEGACY_STORAGE_KEY = 'aeronexus.ribbonStyle.v1';

export const GRADIENT_PRESETS: GradientPresetDef[] = [
  {
    id: 'telemetry',
    label: 'Telemetry',
    category: 'Aerospace',
    stops: [
      { position: 0.0, color: '#168BFF' },
      { position: 0.35, color: '#00E5FF' },
      { position: 0.72, color: '#10B981' },
      { position: 1.0, color: '#F59E0B' },
    ],
  },
  {
    id: 'afterburner',
    label: 'Afterburner',
    category: 'Aerospace',
    stops: [
      { position: 0.0, color: '#1E293B' },
      { position: 0.28, color: '#1D4ED8' },
      { position: 0.56, color: '#00E5FF' },
      { position: 0.82, color: '#F59E0B' },
      { position: 1.0, color: '#FFF7ED' },
    ],
  },
  {
    id: 'mach',
    label: 'Mach Spectrum',
    category: 'Aerospace',
    stops: [
      { position: 0.0, color: '#1E3A8A' },
      { position: 0.22, color: '#2563EB' },
      { position: 0.44, color: '#06B6D4' },
      { position: 0.66, color: '#10B981' },
      { position: 0.84, color: '#F59E0B' },
      { position: 1.0, color: '#EF4444' },
    ],
  },
  {
    id: 'thermal',
    label: 'Thermal IR',
    category: 'Scientific',
    stops: [
      { position: 0.0, color: '#1E1B4B' },
      { position: 0.26, color: '#7E22CE' },
      { position: 0.52, color: '#DB2777' },
      { position: 0.78, color: '#F97316' },
      { position: 1.0, color: '#FEF08A' },
    ],
  },
  {
    id: 'viridis',
    label: 'Viridis',
    category: 'Scientific',
    stops: [
      { position: 0.0, color: '#440154' },
      { position: 0.25, color: '#3B528B' },
      { position: 0.5, color: '#21918C' },
      { position: 0.75, color: '#5EC962' },
      { position: 1.0, color: '#FDE725' },
    ],
  },
  {
    id: 'plasma',
    label: 'Plasma',
    category: 'Scientific',
    stops: [
      { position: 0.0, color: '#0D0887' },
      { position: 0.25, color: '#7E03A8' },
      { position: 0.5, color: '#CC4778' },
      { position: 0.75, color: '#F89540' },
      { position: 1.0, color: '#F0F921' },
    ],
  },
  {
    id: 'turbo',
    label: 'CFD Turbo',
    category: 'Scientific',
    stops: [
      { position: 0.0, color: '#30123B' },
      { position: 0.2, color: '#4145AB' },
      { position: 0.4, color: '#2BB07F' },
      { position: 0.6, color: '#A8DB34' },
      { position: 0.8, color: '#FA781E' },
      { position: 1.0, color: '#A81515' },
    ],
  },
  {
    id: 'aurora',
    label: 'Aurora Borealis',
    category: 'Spectral',
    stops: [
      { position: 0.0, color: '#0F172A' },
      { position: 0.25, color: '#0F766E' },
      { position: 0.5, color: '#10B981' },
      { position: 0.75, color: '#00E5FF' },
      { position: 1.0, color: '#8B5CF6' },
    ],
  },
  {
    id: 'arctic',
    label: 'Arctic Lidar',
    category: 'Spectral',
    stops: [
      { position: 0.0, color: '#172554' },
      { position: 0.34, color: '#0284C7' },
      { position: 0.68, color: '#22D3EE' },
      { position: 1.0, color: '#F0F9FF' },
    ],
  },
  {
    id: 'solar',
    label: 'Solar Flare',
    category: 'Spectral',
    stops: [
      { position: 0.0, color: '#450A0A' },
      { position: 0.25, color: '#B91C1C' },
      { position: 0.52, color: '#EA580C' },
      { position: 0.78, color: '#FACC15' },
      { position: 1.0, color: '#FEF9C3' },
    ],
  },
  {
    id: 'neon',
    label: 'Cyber Neon',
    category: 'Spectral',
    stops: [
      { position: 0.0, color: '#1E1B4B' },
      { position: 0.26, color: '#7C3AED' },
      { position: 0.52, color: '#EC4899' },
      { position: 0.78, color: '#00E5FF' },
      { position: 1.0, color: '#6EE7B7' },
    ],
  },
];

export const OPACITY_DECAY_PRESETS: OpacityDecayPresetDef[] = [
  {
    id: 'persistent',
    label: 'Flat Persistent',
    description: 'Uniform opacity across entire flight history',
    curve: 'none',
    basis: 'length',
    rate: 1.0,
    tailFloor: 1.0,
    windowSec: 30,
  },
  {
    id: 'ghost-history',
    label: 'Ghost History',
    description: 'Bright recent maneuvers with subtle 15% full-mission history',
    curve: 'exponential',
    basis: 'length',
    rate: 1.5,
    tailFloor: 0.15,
    windowSec: 30,
  },
  {
    id: 'comet',
    label: 'Comet Wake',
    description: 'Rapid exponential tail falloff to near-transparent',
    curve: 'exponential',
    basis: 'length',
    rate: 2.3,
    tailFloor: 0.02,
    windowSec: 25,
  },
  {
    id: 'smooth-taper',
    label: 'Smooth Taper',
    description: 'S-curve fade preserving mid-range legs cleanly',
    curve: 'smoothstep',
    basis: 'length',
    rate: 1.4,
    tailFloor: 0.08,
    windowSec: 30,
  },
  {
    id: 'radar-30s',
    label: 'Radar 30s',
    description: 'Time-based persistence window decaying over 30 seconds',
    curve: 'exponential',
    basis: 'time',
    rate: 1.4,
    tailFloor: 0.06,
    windowSec: 30,
  },
];

export const SOLID_SWATCHES = [
  '#00E5FF',
  '#168BFF',
  '#10B981',
  '#F59E0B',
  '#EC4899',
  '#A855F7',
  '#EF4444',
  '#F8FAFC',
];

export const DEFAULT_MODE_COLORS: RibbonStyleConfig['modeColors'] = {
  TAKEOFF: '#00E5FF',
  HOVER: '#10B981',
  MISSION_AUTO: '#8B5CF6',
  LANDING: '#F59E0B',
  EMERGENCY_STOP: '#EF4444',
};

export const DEFAULT_RIBBON_STYLE: RibbonStyleConfig = {
  showRibbon: true,
  colorMode: 'altitude',
  gradientPreset: 'telemetry',
  customStops: [
    { position: 0.0, color: '#168BFF' },
    { position: 0.35, color: '#00E5FF' },
    { position: 0.72, color: '#10B981' },
    { position: 1.0, color: '#F59E0B' },
  ],
  interpolation: 'smooth',
  reverseGradient: false,
  solidColor: '#00E5FF',
  spineColorMode: 'match',
  spineCustomColor: '#FFFFFF',
  modeColors: { ...DEFAULT_MODE_COLORS },
  opacity: 0.72,
  halfWidth: 0.28,
  opacityDecayCurve: 'exponential',
  opacityDecayBasis: 'length',
  opacityDecayRate: 1.5,
  opacityDecayTailFloor: 0.15,
  opacityDecayWindowSec: 30,
  decaySpineMatch: true,
};

export function isHexColor(val: unknown): val is string {
  return typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val);
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function normalizeGradientStops(stops: GradientStop[]): GradientStop[] {
  const valid = stops
    .filter((s) => s && typeof s.position === 'number' && Number.isFinite(s.position) && isHexColor(s.color))
    .map((s) => ({ position: clamp(s.position, 0, 1), color: s.color.toUpperCase() }))
    .slice(0, MAX_CUSTOM_STOPS);

  if (valid.length < MIN_CUSTOM_STOPS) {
    return DEFAULT_RIBBON_STYLE.customStops.map((s) => ({ ...s }));
  }
  valid.sort((a, b) => a.position - b.position);
  return valid;
}

export function getActiveGradientStops(style: RibbonStyleConfig): GradientStop[] {
  let stops: GradientStop[];
  if (style.gradientPreset === 'custom') {
    stops = normalizeGradientStops(style.customStops);
  } else {
    const preset = GRADIENT_PRESETS.find((p) => p.id === style.gradientPreset) ?? GRADIENT_PRESETS[0];
    stops = preset.stops.map((s) => ({ ...s }));
  }

  if (style.reverseGradient) {
    stops = stops
      .map((s) => ({ position: clamp(1 - s.position, 0, 1), color: s.color }))
      .sort((a, b) => a.position - b.position);
  }

  return stops;
}

export function lerpHex(aHex: string, bHex: string, tRaw: number): string {
  const t = clamp(tRaw, 0, 1);
  const a = parseInt(aHex.slice(1), 16);
  const b = parseInt(bHex.slice(1), 16);
  const ar = (a >> 16) & 255;
  const ag = (a >> 8) & 255;
  const ab = a & 255;
  const br = (b >> 16) & 255;
  const bg = (b >> 8) & 255;
  const bb = b & 255;
  const r = Math.round(ar + (br - ar) * t);
  const g = Math.round(ag + (bg - ag) * t);
  const bl = Math.round(ab + (bb - ab) * t);
  return `#${((1 << 24) + (r << 16) + (g << 8) + bl).toString(16).slice(1).toUpperCase()}`;
}

export function sampleMultiStopHex(
  tRaw: number,
  stops: GradientStop[],
  interpolation: GradientInterpolation = 'smooth'
): string {
  if (stops.length === 0) return '#00E5FF';
  if (stops.length === 1) return stops[0].color;

  let t = clamp(tRaw, 0, 1);
  if (interpolation === 'stepped') {
    const bands = 5;
    t = Math.min(bands - 1, Math.floor(t * bands)) / (bands - 1);
  }

  if (t <= stops[0].position) return stops[0].color;
  const last = stops[stops.length - 1];
  if (t >= last.position) return last.color;

  for (let i = 0; i < stops.length - 1; i++) {
    const curr = stops[i];
    const next = stops[i + 1];
    if (t >= curr.position && t <= next.position) {
      const span = next.position - curr.position;
      const localT = span > 1e-5 ? (t - curr.position) / span : 0;
      return lerpHex(curr.color, next.color, localT);
    }
  }

  return last.color;
}

export function sampleMultiStopGradientToColor(
  tRaw: number,
  stopPositions: number[],
  stopColors: THREE.Color[],
  stopCount: number,
  interpolation: GradientInterpolation,
  out: THREE.Color
): void {
  if (stopCount <= 0) {
    out.set('#00E5FF');
    return;
  }
  if (stopCount === 1) {
    out.copy(stopColors[0]);
    return;
  }

  let t = clamp(tRaw, 0, 1);
  if (interpolation === 'stepped') {
    const bands = 5;
    t = Math.min(bands - 1, Math.floor(t * bands)) / (bands - 1);
  }

  if (t <= stopPositions[0]) {
    out.copy(stopColors[0]);
    return;
  }
  if (t >= stopPositions[stopCount - 1]) {
    out.copy(stopColors[stopCount - 1]);
    return;
  }

  for (let i = 0; i < stopCount - 1; i++) {
    const p0 = stopPositions[i];
    const p1 = stopPositions[i + 1];
    if (t >= p0 && t <= p1) {
      const span = p1 - p0;
      const localT = span > 1e-5 ? (t - p0) / span : 0;
      out.copy(stopColors[i]).lerp(stopColors[i + 1], localT);
      return;
    }
  }

  out.copy(stopColors[stopCount - 1]);
}

/**
 * Computes the normalized opacity decay multiplier in [tailFloor, 1.0].
 * Mirrors the exact GLSL math in the 3D trajectory ribbon ShaderMaterial.
 * freshness: 0.0 = oldest trail point (tail), 1.0 = newest trail point (drone head).
 */
export function computeOpacityDecayFactor(
  freshnessRaw: number,
  curve: OpacityDecayCurve,
  rateRaw: number,
  tailFloorRaw: number
): number {
  const freshness = clamp(freshnessRaw, 0, 1);
  const rate = clamp(rateRaw, 0.4, 4.0);
  const tailFloor = clamp(tailFloorRaw, 0, 0.85);

  if (curve === 'none') {
    return 1.0;
  }

  if (curve === 'linear') {
    const shaped = clamp(1.0 - (1.0 - freshness) * rate, 0, 1);
    return tailFloor + (1.0 - tailFloor) * shaped;
  }

  if (curve === 'exponential') {
    const shaped = Math.pow(freshness, rate);
    return tailFloor + (1.0 - tailFloor) * shaped;
  }

  // smoothstep
  const warped = Math.pow(freshness, rate * 0.85);
  const smooth = warped * warped * (3.0 - 2.0 * warped);
  return tailFloor + (1.0 - tailFloor) * smooth;
}

export function opacityDecayCurveToUniformInt(curve: OpacityDecayCurve): number {
  switch (curve) {
    case 'none':
      return 0;
    case 'linear':
      return 1;
    case 'exponential':
      return 2;
    case 'smoothstep':
      return 3;
  }
}

export function buildCssGradient(
  stops: GradientStop[],
  interpolation: GradientInterpolation = 'smooth'
): string {
  if (stops.length === 0) return '#00E5FF';
  if (stops.length === 1) return stops[0].color;

  if (interpolation === 'smooth') {
    const parts = stops.map((s) => `${s.color} ${(s.position * 100).toFixed(1)}%`);
    return `linear-gradient(90deg, ${parts.join(', ')})`;
  }

  const bands = 5;
  const segments: string[] = [];
  for (let i = 0; i < bands; i++) {
    const sampleT = i / (bands - 1);
    const color = sampleMultiStopHex(sampleT, stops, 'smooth');
    const startPct = ((i / bands) * 100).toFixed(1);
    const endPct = (((i + 1) / bands) * 100).toFixed(1);
    segments.push(`${color} ${startPct}% ${endPct}%`);
  }
  return `linear-gradient(90deg, ${segments.join(', ')})`;
}

function hexToRgba(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r}, ${g}, ${b}, ${clamp(alpha, 0, 1).toFixed(3)})`;
}

/**
 * Builds a CSS linear-gradient preview combining the active multi-stop colors (or solid color)
 * with the live opacity decay curve from tail (left, 0%) to head (right, 100%).
 */
export function buildCssGradientWithDecay(
  stops: GradientStop[],
  style: RibbonStyleConfig
): string {
  const samples = 12;
  const parts: string[] = [];
  for (let i = 0; i <= samples; i++) {
    const u = i / samples;
    const hex =
      style.colorMode === 'solid'
        ? style.solidColor
        : sampleMultiStopHex(u, stops, style.interpolation);
    const decay = computeOpacityDecayFactor(
      u,
      style.opacityDecayCurve,
      style.opacityDecayRate,
      style.opacityDecayTailFloor
    );
    const alpha = style.opacity * decay;
    parts.push(`${hexToRgba(hex, alpha)} ${(u * 100).toFixed(1)}%`);
  }
  return `linear-gradient(90deg, ${parts.join(', ')})`;
}

export function loadRibbonStyle(): RibbonStyleConfig {
  try {
    const raw =
      window.localStorage.getItem(RIBBON_STYLE_STORAGE_KEY) ??
      window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return DEFAULT_RIBBON_STYLE;

    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const validModes: RibbonColorMode[] = ['altitude', 'speed', 'progress', 'mode', 'solid'];
    const validPresets: GradientPresetId[] = [
      ...GRADIENT_PRESETS.map((p) => p.id),
      'custom',
    ];
    const validCurves: OpacityDecayCurve[] = ['none', 'linear', 'exponential', 'smoothstep'];
    const validBases: OpacityDecayBasis[] = ['length', 'time'];

    // Support both v2 GradientStop[] and v1 string[] customStops
    let customStops: GradientStop[] = DEFAULT_RIBBON_STYLE.customStops.map((s) => ({ ...s }));
    if (Array.isArray(parsed.customStops) && parsed.customStops.length >= 2) {
      if (typeof parsed.customStops[0] === 'string') {
        const legacyHex = (parsed.customStops as unknown[]).filter(isHexColor);
        if (legacyHex.length >= 2) {
          const useTwo = parsed.customStopCount === 2 && legacyHex.length === 3;
          const chosen = useTwo ? [legacyHex[0], legacyHex[2]] : legacyHex;
          customStops = chosen.map((color, idx) => ({
            position: chosen.length > 1 ? idx / (chosen.length - 1) : 0,
            color: color.toUpperCase(),
          }));
        }
      } else {
        customStops = normalizeGradientStops(parsed.customStops as GradientStop[]);
      }
    }

    const mc = (parsed.modeColors ?? {}) as Record<string, unknown>;
    const modeColors: RibbonStyleConfig['modeColors'] = {
      TAKEOFF: isHexColor(mc.TAKEOFF) ? mc.TAKEOFF : DEFAULT_MODE_COLORS.TAKEOFF,
      HOVER: isHexColor(mc.HOVER) ? mc.HOVER : DEFAULT_MODE_COLORS.HOVER,
      MISSION_AUTO: isHexColor(mc.MISSION_AUTO) ? mc.MISSION_AUTO : DEFAULT_MODE_COLORS.MISSION_AUTO,
      LANDING: isHexColor(mc.LANDING) ? mc.LANDING : DEFAULT_MODE_COLORS.LANDING,
      EMERGENCY_STOP: isHexColor(mc.EMERGENCY_STOP) ? mc.EMERGENCY_STOP : DEFAULT_MODE_COLORS.EMERGENCY_STOP,
    };

    return {
      showRibbon: typeof parsed.showRibbon === 'boolean' ? parsed.showRibbon : DEFAULT_RIBBON_STYLE.showRibbon,
      colorMode: validModes.includes(parsed.colorMode as RibbonColorMode)
        ? (parsed.colorMode as RibbonColorMode)
        : DEFAULT_RIBBON_STYLE.colorMode,
      gradientPreset: validPresets.includes(parsed.gradientPreset as GradientPresetId)
        ? (parsed.gradientPreset as GradientPresetId)
        : DEFAULT_RIBBON_STYLE.gradientPreset,
      customStops,
      interpolation: parsed.interpolation === 'stepped' ? 'stepped' : 'smooth',
      reverseGradient: Boolean(parsed.reverseGradient),
      solidColor: isHexColor(parsed.solidColor) ? parsed.solidColor : DEFAULT_RIBBON_STYLE.solidColor,
      spineColorMode: parsed.spineColorMode === 'custom' ? 'custom' : 'match',
      spineCustomColor: isHexColor(parsed.spineCustomColor)
        ? parsed.spineCustomColor
        : DEFAULT_RIBBON_STYLE.spineCustomColor,
      modeColors,
      opacity:
        typeof parsed.opacity === 'number' && Number.isFinite(parsed.opacity)
          ? clamp(parsed.opacity, 0.2, 1.0)
          : DEFAULT_RIBBON_STYLE.opacity,
      halfWidth:
        typeof parsed.halfWidth === 'number' && Number.isFinite(parsed.halfWidth)
          ? clamp(parsed.halfWidth, 0.12, 0.6)
          : DEFAULT_RIBBON_STYLE.halfWidth,
      opacityDecayCurve: validCurves.includes(parsed.opacityDecayCurve as OpacityDecayCurve)
        ? (parsed.opacityDecayCurve as OpacityDecayCurve)
        : DEFAULT_RIBBON_STYLE.opacityDecayCurve,
      opacityDecayBasis: validBases.includes(parsed.opacityDecayBasis as OpacityDecayBasis)
        ? (parsed.opacityDecayBasis as OpacityDecayBasis)
        : DEFAULT_RIBBON_STYLE.opacityDecayBasis,
      opacityDecayRate:
        typeof parsed.opacityDecayRate === 'number' && Number.isFinite(parsed.opacityDecayRate)
          ? clamp(parsed.opacityDecayRate, 0.4, 4.0)
          : DEFAULT_RIBBON_STYLE.opacityDecayRate,
      opacityDecayTailFloor:
        typeof parsed.opacityDecayTailFloor === 'number' && Number.isFinite(parsed.opacityDecayTailFloor)
          ? clamp(parsed.opacityDecayTailFloor, 0.0, 0.85)
          : DEFAULT_RIBBON_STYLE.opacityDecayTailFloor,
      opacityDecayWindowSec:
        typeof parsed.opacityDecayWindowSec === 'number' && Number.isFinite(parsed.opacityDecayWindowSec)
          ? clamp(parsed.opacityDecayWindowSec, 5, 120)
          : DEFAULT_RIBBON_STYLE.opacityDecayWindowSec,
      decaySpineMatch:
        typeof parsed.decaySpineMatch === 'boolean'
          ? parsed.decaySpineMatch
          : DEFAULT_RIBBON_STYLE.decaySpineMatch,
    };
  } catch {
    return DEFAULT_RIBBON_STYLE;
  }
}
