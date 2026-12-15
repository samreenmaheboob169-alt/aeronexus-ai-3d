import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  Layers,
  Palette,
  Plus,
  Radio,
  RotateCcw,
  Route,
  Sliders,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { useGraphicsQuality } from '../../context/GraphicsContext';
import type { FlightMode, MissionRecord, SimulationStateSnapshot } from '../../types/aeronexus';
import {
  buildQuadcopterAssembly,
  createContactShadowTexture,
  detectSoftwareWebGL,
  hasWebGLSupport,
  type QuadcopterAssemblyHandles,
  type QuadcopterVisualConfig,
} from './QuadcopterBuilder';
import { WebGLFallbackView } from './WebGLFallbackView';
import {
  buildCssGradient,
  buildCssGradientWithDecay,
  clamp,
  computeOpacityDecayFactor,
  DEFAULT_MODE_COLORS,
  DEFAULT_RIBBON_STYLE,
  getActiveGradientStops,
  GRADIENT_PRESETS,
  isHexColor,
  loadRibbonStyle,
  MAX_CUSTOM_STOPS,
  MIN_CUSTOM_STOPS,
  normalizeGradientStops,
  OPACITY_DECAY_PRESETS,
  opacityDecayCurveToUniformInt,
  RIBBON_STYLE_STORAGE_KEY,
  sampleMultiStopGradientToColor,
  sampleMultiStopHex,
  SOLID_SWATCHES,
  type GradientPresetId,
  type GradientStop,
  type OpacityDecayCurve,
  type OpacityDecayPresetDef,
  type RibbonStyleConfig,
} from './trajectoryRibbonUtils';

export type SimulatorCameraMode = 'fpv' | 'chase' | 'top' | 'side' | 'free';

interface DigitalTwinViewportProps {
  snapshot: SimulationStateSnapshot | null;
  connected?: boolean;
  visualConfig: QuadcopterVisualConfig;
  activeMission?: MissionRecord | null;
}

interface TrailSample {
  x: number;
  y: number;
  z: number;
  rollRad: number;
  yawRad: number;
  speed: number;
  mode: FlightMode;
  simTime: number;
}

const MAX_TRAIL_POINTS = 1500;

const RIBBON_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aColor;
  attribute float aProgress;
  attribute float aSimTime;
  attribute float aEdge;

  varying vec3 vColor;
  varying float vProgress;
  varying float vSimTime;
  varying float vEdge;
  varying float vFogDepth;

  void main() {
    vColor = aColor;
    vProgress = aProgress;
    vSimTime = aSimTime;
    vEdge = aEdge;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vFogDepth = -mvPosition.z;
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const RIBBON_FRAGMENT_SHADER = /* glsl */ `
  uniform float uBaseOpacity;
  uniform int uDecayMode;
  uniform int uDecayBasis;
  uniform float uDecayRate;
  uniform float uTailFloor;
  uniform float uDecayWindow;
  uniform float uCurrentSimTime;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uEdgeFeather;

  varying vec3 vColor;
  varying float vProgress;
  varying float vSimTime;
  varying float vEdge;
  varying float vFogDepth;

  float computeDecay(float freshness) {
    if (uDecayMode == 0) return 1.0;
    float f = clamp(freshness, 0.0, 1.0);
    if (uDecayMode == 1) {
      float shaped = clamp(1.0 - (1.0 - f) * uDecayRate, 0.0, 1.0);
      return mix(uTailFloor, 1.0, shaped);
    }
    if (uDecayMode == 2) {
      float shaped = f <= 0.0 ? 0.0 : pow(f, uDecayRate);
      return mix(uTailFloor, 1.0, shaped);
    }
    float warped = f <= 0.0 ? 0.0 : pow(f, uDecayRate * 0.85);
    float s = smoothstep(0.0, 1.0, warped);
    return mix(uTailFloor, 1.0, s);
  }

  void main() {
    float freshness = vProgress;
    if (uDecayBasis == 1) {
      float ageSec = max(0.0, uCurrentSimTime - vSimTime);
      freshness = clamp(1.0 - ageSec / max(1.0, uDecayWindow), 0.0, 1.0);
    }

    float decay = computeDecay(freshness);
    float edgeMask = 1.0 - uEdgeFeather * (vEdge * vEdge);
    float alpha = clamp(uBaseOpacity * decay * edgeMask, 0.0, 1.0);
    if (alpha < 0.004) discard;

    float fogFactor = smoothstep(uFogNear, uFogFar, vFogDepth);
    vec3 finalColor = mix(vColor, uFogColor, fogFactor * 0.72);

    gl_FragColor = vec4(finalColor, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function createSkyDomeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0.0, '#040814');
  grad.addColorStop(0.4, '#081228');
  grad.addColorStop(0.54, '#0E2448');
  grad.addColorStop(0.62, '#143868');
  grad.addColorStop(0.7, '#091529');
  grad.addColorStop(1.0, '#060A14');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 16, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createHelipadTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0F1B30';
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = '#00E5FF';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, 108, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = '#168BFF';
  ctx.lineWidth = 4;
  ctx.setLineDash([12, 8]);
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, 90, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = '#E6EEF8';
  ctx.fillRect(88, 72, 18, 112);
  ctx.fillRect(150, 72, 18, 112);
  ctx.fillRect(88, 118, 80, 18);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Module-level persistent trajectory buffer so the flight ribbon persists across page switches
const persistentTrailSamples: TrailSample[] = [];
let persistentLastSimTime = -1;

// Pre-allocated math & color scratch objects (zero per-frame GC allocations)
const _dronePos = new THREE.Vector3();
const _desiredCam = new THREE.Vector3();
const _desiredTarget = new THREE.Vector3();
const _windDir = new THREE.Vector3();
const _fpvOffset = new THREE.Vector3();
const _fpvLook = new THREE.Vector3();
const _fpvQuat = new THREE.Quaternion();
const _fpvEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _tangent = new THREE.Vector3();
const _side = new THREE.Vector3();
const _worldUp = new THREE.Vector3(0, 1, 0);
const _fallbackAxis = new THREE.Vector3(1, 0, 0);
const _tmpColor = new THREE.Color();
const _solidColor = new THREE.Color();
const _spineCustomColor = new THREE.Color('#FFFFFF');
const _defaultIdleColor = new THREE.Color('#168BFF');
const _stopColorPool: THREE.Color[] = Array.from({ length: MAX_CUSTOM_STOPS }, () => new THREE.Color());
const _stopPosPool: number[] = new Array<number>(MAX_CUSTOM_STOPS).fill(0);
const _modeColorPool: Record<'TAKEOFF' | 'HOVER' | 'MISSION_AUTO' | 'LANDING' | 'EMERGENCY_STOP', THREE.Color> = {
  TAKEOFF: new THREE.Color(DEFAULT_MODE_COLORS.TAKEOFF),
  HOVER: new THREE.Color(DEFAULT_MODE_COLORS.HOVER),
  MISSION_AUTO: new THREE.Color(DEFAULT_MODE_COLORS.MISSION_AUTO),
  LANDING: new THREE.Color(DEFAULT_MODE_COLORS.LANDING),
  EMERGENCY_STOP: new THREE.Color(DEFAULT_MODE_COLORS.EMERGENCY_STOP),
};

function syncStyleColorPools(style: RibbonStyleConfig): number {
  const stops = getActiveGradientStops(style);
  const stopCount = Math.min(_stopColorPool.length, stops.length);
  for (let i = 0; i < stopCount; i++) {
    _stopColorPool[i].set(stops[i].color);
    _stopPosPool[i] = stops[i].position;
  }
  _solidColor.set(style.solidColor);
  _spineCustomColor.set(style.spineCustomColor);
  _modeColorPool.TAKEOFF.set(style.modeColors.TAKEOFF);
  _modeColorPool.HOVER.set(style.modeColors.HOVER);
  _modeColorPool.MISSION_AUTO.set(style.modeColors.MISSION_AUTO);
  _modeColorPool.LANDING.set(style.modeColors.LANDING);
  _modeColorPool.EMERGENCY_STOP.set(style.modeColors.EMERGENCY_STOP);
  return stopCount;
}

function computeSampleColor(
  sample: TrailSample,
  sampleIndex: number,
  sampleCount: number,
  style: RibbonStyleConfig,
  stopCount: number,
  out: THREE.Color
): void {
  if (style.colorMode === 'solid') {
    out.copy(_solidColor);
    return;
  }

  if (style.colorMode === 'mode') {
    switch (sample.mode) {
      case 'TAKEOFF':
        out.copy(_modeColorPool.TAKEOFF);
        return;
      case 'HOVER':
        out.copy(_modeColorPool.HOVER);
        return;
      case 'MISSION_AUTO':
        out.copy(_modeColorPool.MISSION_AUTO);
        return;
      case 'LANDING':
        out.copy(_modeColorPool.LANDING);
        return;
      case 'EMERGENCY_STOP':
        out.copy(_modeColorPool.EMERGENCY_STOP);
        return;
      default:
        out.copy(_defaultIdleColor);
        return;
    }
  }

  if (style.colorMode === 'speed') {
    sampleMultiStopGradientToColor(
      sample.speed / 8.0,
      _stopPosPool,
      _stopColorPool,
      stopCount,
      style.interpolation,
      out
    );
    return;
  }

  if (style.colorMode === 'progress') {
    const progress = sampleCount > 1 ? sampleIndex / (sampleCount - 1) : 1;
    sampleMultiStopGradientToColor(
      progress,
      _stopPosPool,
      _stopColorPool,
      stopCount,
      style.interpolation,
      out
    );
    return;
  }

  sampleMultiStopGradientToColor(
    sample.y / 28.0,
    _stopPosPool,
    _stopColorPool,
    stopCount,
    style.interpolation,
    out
  );
}

function HexColorInput({
  value,
  onCommit,
  ariaLabel,
  className = '',
}: {
  value: string;
  onCommit: (hex: string) => void;
  ariaLabel: string;
  className?: string;
}) {
  const [draft, setDraft] = useState(value.toUpperCase());

  useEffect(() => {
    setDraft(value.toUpperCase());
  }, [value]);

  return (
    <input
      type="text"
      value={draft}
      aria-label={ariaLabel}
      maxLength={7}
      spellCheck={false}
      onChange={(e) => {
        const raw = e.target.value.trim().toUpperCase();
        const normalized = raw.startsWith('#') ? raw : `#${raw}`;
        setDraft(normalized);
        if (isHexColor(normalized)) {
          onCommit(normalized);
        }
      }}
      onBlur={() => setDraft(value.toUpperCase())}
      className={className}
    />
  );
}

const MODE_LABELS: Array<{ key: keyof RibbonStyleConfig['modeColors']; label: string }> = [
  { key: 'TAKEOFF', label: 'Takeoff' },
  { key: 'HOVER', label: 'Hover' },
  { key: 'MISSION_AUTO', label: 'Mission' },
  { key: 'LANDING', label: 'Landing' },
  { key: 'EMERGENCY_STOP', label: 'E-Stop' },
];

const CAMERA_MODES: Array<{ id: SimulatorCameraMode; label: string }> = [
  { id: 'fpv', label: 'First Person' },
  { id: 'chase', label: 'Third Person' },
  { id: 'top', label: 'Top View' },
  { id: 'side', label: 'Side View' },
  { id: 'free', label: 'Free Cam' },
];

export function DigitalTwinViewport({
  snapshot,
  connected = true,
  visualConfig,
  activeMission,
}: DigitalTwinViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const graphics = useGraphicsQuality();
  const [webglSupported] = useState(() => hasWebGLSupport());
  const [cameraMode, setCameraMode] = useState<SimulatorCameraMode>('chase');
  const [ribbonStyle, setRibbonStyle] = useState<RibbonStyleConfig>(() => loadRibbonStyle());
  const [customizerOpen, setCustomizerOpen] = useState(false);
  const [studioTab, setStudioTab] = useState<'gradient' | 'decay'>('gradient');
  const [presetCategory, setPresetCategory] = useState<'All' | 'Aerospace' | 'Scientific' | 'Spectral'>('All');
  const [dockCollapsed, setDockCollapsed] = useState(false);

  const snapshotRef = useRef<SimulationStateSnapshot | null>(snapshot);
  snapshotRef.current = snapshot;
  const cameraModeRef = useRef<SimulatorCameraMode>(cameraMode);
  cameraModeRef.current = cameraMode;
  const ribbonStyleRef = useRef<RibbonStyleConfig>(ribbonStyle);
  ribbonStyleRef.current = ribbonStyle;

  const sceneRef = useRef<THREE.Scene | null>(null);
  const droneRef = useRef<QuadcopterAssemblyHandles | null>(null);
  const missionGroupRef = useRef<THREE.Group | null>(null);
  const maxAnisoRef = useRef(4);
  const clearTrailFnRef = useRef<(() => void) | null>(null);
  const rebuildRibbonFnRef = useRef<(() => void) | null>(null);

  const activeGradientStops = useMemo(() => getActiveGradientStops(ribbonStyle), [ribbonStyle]);
  const activeGradientCss = useMemo(
    () => buildCssGradient(activeGradientStops, ribbonStyle.interpolation),
    [activeGradientStops, ribbonStyle.interpolation]
  );
  const activeDecayPreviewCss = useMemo(
    () => buildCssGradientWithDecay(activeGradientStops, ribbonStyle),
    [activeGradientStops, ribbonStyle]
  );
  const isGradientEncoding =
    ribbonStyle.colorMode === 'altitude' ||
    ribbonStyle.colorMode === 'speed' ||
    ribbonStyle.colorMode === 'progress';

  const filteredGradientPresets = useMemo(
    () =>
      presetCategory === 'All'
        ? GRADIENT_PRESETS
        : GRADIENT_PRESETS.filter((p) => p.category === presetCategory),
    [presetCategory]
  );

  const activeDecayPresetId = useMemo(() => {
    const match = OPACITY_DECAY_PRESETS.find(
      (p) =>
        p.curve === ribbonStyle.opacityDecayCurve &&
        (p.curve === 'none' ||
          (p.basis === ribbonStyle.opacityDecayBasis &&
            Math.abs(p.rate - ribbonStyle.opacityDecayRate) < 0.05 &&
            Math.abs(p.tailFloor - ribbonStyle.opacityDecayTailFloor) < 0.02 &&
            (p.basis !== 'time' || Math.abs(p.windowSec - ribbonStyle.opacityDecayWindowSec) < 1)))
    );
    return match?.id ?? 'custom';
  }, [ribbonStyle]);

  const decayCurveSvgPath = useMemo(() => {
    const w = 220;
    const h = 52;
    const padX = 4;
    const padY = 4;
    const plotW = w - padX * 2;
    const plotH = h - padY * 2;
    const steps = 32;
    const points: string[] = [];
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const factor = computeOpacityDecayFactor(
        u,
        ribbonStyle.opacityDecayCurve,
        ribbonStyle.opacityDecayRate,
        ribbonStyle.opacityDecayTailFloor
      );
      const effectiveAlpha = ribbonStyle.opacity * factor;
      const x = padX + u * plotW;
      const y = padY + (1 - effectiveAlpha) * plotH;
      points.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    }
    const linePath = `M ${points.join(' L ')}`;
    const areaPath = `${linePath} L ${(padX + plotW).toFixed(1)},${(padY + plotH).toFixed(1)} L ${padX.toFixed(1)},${(padY + plotH).toFixed(1)} Z`;
    return { linePath, areaPath };
  }, [
    ribbonStyle.opacity,
    ribbonStyle.opacityDecayCurve,
    ribbonStyle.opacityDecayRate,
    ribbonStyle.opacityDecayTailFloor,
  ]);

  const updateRibbonStyle = (patch: Partial<RibbonStyleConfig>) => {
    setRibbonStyle((prev) => ({ ...prev, ...patch }));
  };

  const applyDecayPreset = (preset: OpacityDecayPresetDef) => {
    setRibbonStyle((prev) => ({
      ...prev,
      opacityDecayCurve: preset.curve,
      opacityDecayBasis: preset.basis,
      opacityDecayRate: preset.rate,
      opacityDecayTailFloor: preset.curve === 'none' ? prev.opacityDecayTailFloor : preset.tailFloor,
      opacityDecayWindowSec: preset.windowSec,
    }));
  };

  const handleSelectGradientPreset = (presetId: GradientPresetId) => {
    setRibbonStyle((prev) => {
      if (presetId === 'custom') {
        const seeded =
          prev.gradientPreset === 'custom'
            ? prev.customStops
            : getActiveGradientStops({ ...prev, reverseGradient: false });
        return { ...prev, gradientPreset: 'custom', customStops: seeded };
      }
      return { ...prev, gradientPreset: presetId };
    });
  };

  const getEditableStopsBase = (prev: RibbonStyleConfig): GradientStop[] =>
    prev.gradientPreset === 'custom'
      ? prev.customStops.map((s) => ({ ...s }))
      : getActiveGradientStops({ ...prev, reverseGradient: false });

  const handleCustomStopColorChange = (index: number, hex: string) => {
    setRibbonStyle((prev) => {
      const base = getEditableStopsBase(prev);
      if (index < 0 || index >= base.length) return prev;
      base[index] = { ...base[index], color: hex.toUpperCase() };
      return { ...prev, gradientPreset: 'custom', customStops: base };
    });
  };

  const handleCustomStopPositionChange = (index: number, position: number) => {
    setRibbonStyle((prev) => {
      const base = getEditableStopsBase(prev);
      if (index < 0 || index >= base.length) return prev;
      base[index] = { ...base[index], position: clamp(position, 0, 1) };
      return { ...prev, gradientPreset: 'custom', customStops: normalizeGradientStops(base) };
    });
  };

  const handleAddCustomStop = () => {
    setRibbonStyle((prev) => {
      const base = getEditableStopsBase(prev);
      if (base.length >= MAX_CUSTOM_STOPS) return prev;
      // Insert in the largest gap between consecutive stops
      let bestIdx = 0;
      let bestGap = -1;
      for (let i = 0; i < base.length - 1; i++) {
        const gap = base[i + 1].position - base[i].position;
        if (gap > bestGap) {
          bestGap = gap;
          bestIdx = i;
        }
      }
      const midPos = clamp((base[bestIdx].position + base[bestIdx + 1].position) / 2, 0.02, 0.98);
      const midColor = sampleMultiStopHex(midPos, base, 'smooth');
      const next = normalizeGradientStops([...base, { position: midPos, color: midColor }]);
      return { ...prev, gradientPreset: 'custom', customStops: next };
    });
  };

  const handleRemoveCustomStop = (index: number) => {
    setRibbonStyle((prev) => {
      const base = getEditableStopsBase(prev);
      if (base.length <= MIN_CUSTOM_STOPS || index < 0 || index >= base.length) return prev;
      const next = base.filter((_, i) => i !== index);
      return { ...prev, gradientPreset: 'custom', customStops: normalizeGradientStops(next) };
    });
  };

  const handleModeColorChange = (key: keyof RibbonStyleConfig['modeColors'], hex: string) => {
    setRibbonStyle((prev) => ({
      ...prev,
      modeColors: { ...prev.modeColors, [key]: hex },
    }));
  };

  useEffect(() => {
    try {
      window.localStorage.setItem(RIBBON_STYLE_STORAGE_KEY, JSON.stringify(ribbonStyle));
    } catch {
      // ignore
    }
  }, [ribbonStyle]);

  // Initialize Three.js Digital Twin Flight Arena
  useEffect(() => {
    if (!webglSupported) return;
    const container = containerRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = container.clientWidth || 960;
    const height = container.clientHeight || 580;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#070B16');
    scene.fog = new THREE.Fog('#091327', 65, 240);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(50, width / height, 0.1, 420);
    camera.position.set(10, 8, -12);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl && graphics.antialiasEnabled,
      powerPreference: 'high-performance',
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(
      isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, graphics.pixelRatioCap)
    );
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    renderer.shadowMap.enabled = !isSoftwareGl && graphics.shadowsEnabled;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    maxAnisoRef.current = renderer.capabilities.getMaxAnisotropy();

    container.appendChild(renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    // Atmospheric Sky Dome
    const skyTex = createSkyDomeTexture();
    const skyGeo = new THREE.SphereGeometry(280, 24, 16);
    const skyMat = new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false });
    scene.add(new THREE.Mesh(skyGeo, skyMat));

    // Aerospace Proving Ground Lighting
    scene.add(new THREE.HemisphereLight(0x93c5fd, 0x0a1324, 0.95));
    const sun = new THREE.DirectionalLight(0xfff4e0, 1.85);
    sun.position.set(32, 48, 24);
    sun.castShadow = !isSoftwareGl && graphics.shadowsEnabled;
    sun.shadow.mapSize.set(graphics.shadowMapSize, graphics.shadowMapSize);
    sun.shadow.camera.left = -50;
    sun.shadow.camera.right = 50;
    sun.shadow.camera.top = 50;
    sun.shadow.camera.bottom = -50;
    sun.shadow.bias = -0.0006;
    scene.add(sun);

    // Sculpted Test-Range Terrain (flat center flight range + rolling hills beyond 105 m)
    const terrainGeo = new THREE.PlaneGeometry(360, 360, 48, 48);
    terrainGeo.rotateX(-Math.PI / 2);
    const tPos = terrainGeo.attributes.position;
    for (let i = 0; i < tPos.count; i++) {
      const x = tPos.getX(i);
      const z = tPos.getZ(i);
      const dist = Math.hypot(x, z);
      if (dist > 106) {
        const blend = Math.min(1, (dist - 106) / 48);
        const ridge =
          (Math.sin(x * 0.045) * Math.cos(z * 0.04) * 9.5 +
            Math.sin((x + z) * 0.028) * 6.0 +
            4.5) *
          blend;
        tPos.setY(i, Math.max(-0.04, ridge));
      } else {
        tPos.setY(i, -0.04);
      }
    }
    terrainGeo.computeVertexNormals();

    const groundMat = new THREE.MeshStandardMaterial({
      color: 0x0b1526,
      roughness: 0.92,
      metalness: 0.06,
    });
    const terrainMesh = new THREE.Mesh(terrainGeo, groundMat);
    terrainMesh.receiveShadow = true;
    scene.add(terrainMesh);

    const grid = new THREE.GridHelper(200, 40, 0x1a3d6e, 0x10203a);
    grid.position.y = 0.002;
    scene.add(grid);

    // Illuminated Helipad Landing Platform at (0,0,0)
    const helipadTex = createHelipadTexture();
    const padPlatformGeo = new THREE.CylinderGeometry(2.1, 2.35, 0.08, 32);
    const padPlatformMat = new THREE.MeshStandardMaterial({
      color: 0x16243d,
      roughness: 0.65,
      metalness: 0.35,
    });
    const padPlatform = new THREE.Mesh(padPlatformGeo, padPlatformMat);
    padPlatform.position.y = -0.03;
    padPlatform.receiveShadow = true;
    scene.add(padPlatform);

    const padTopGeo = new THREE.CircleGeometry(1.95, 36);
    const padTopMat = new THREE.MeshBasicMaterial({ map: helipadTex });
    const padTop = new THREE.Mesh(padTopGeo, padTopMat);
    padTop.rotation.x = -Math.PI / 2;
    padTop.position.y = 0.015;
    scene.add(padTop);

    // 100m Geofence Reference Ring
    const fenceGeo = new THREE.RingGeometry(99.6, 100.3, 96);
    const fenceMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.38,
    });
    const fenceRing = new THREE.Mesh(fenceGeo, fenceMat);
    fenceRing.rotation.x = -Math.PI / 2;
    fenceRing.position.y = 0.02;
    scene.add(fenceRing);

    // Dynamic Ground Shadow Marker + Vertical Altitude Drop-Line
    const shadowTex = createContactShadowTexture();
    const shadowDiscGeo = new THREE.PlaneGeometry(2.6, 2.6);
    const shadowDiscMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.55,
    });
    const shadowDisc = new THREE.Mesh(shadowDiscGeo, shadowDiscMat);
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.position.y = 0.028;
    scene.add(shadowDisc);

    const altLinePositions = new Float32Array(6);
    const altLineGeo = new THREE.BufferGeometry();
    altLineGeo.setAttribute('position', new THREE.BufferAttribute(altLinePositions, 3));
    const altLine = new THREE.Line(
      altLineGeo,
      new THREE.LineBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.55 })
    );
    altLine.frustumCulled = false;
    scene.add(altLine);

    // Target Setpoint Beacon
    const setpointBeacon = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.35, 0),
      new THREE.MeshStandardMaterial({
        color: 0x00e5ff,
        emissive: 0x00e5ff,
        emissiveIntensity: 0.6,
        wireframe: true,
      })
    );
    scene.add(setpointBeacon);

    // Wind Disturbance Vector Arrow
    const windArrow = new THREE.ArrowHelper(
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(-4, 2.5, -4),
      2,
      0xf59e0b,
      0.5,
      0.3
    );
    scene.add(windArrow);

    // Persistent Colored 3D Flight Trajectory Ribbon (GPU Opacity Decay Shader + Crisp Centerline Spine)
    const ribbonPositions = new Float32Array(MAX_TRAIL_POINTS * 2 * 3);
    const ribbonColors = new Float32Array(MAX_TRAIL_POINTS * 2 * 3);
    const ribbonProgress = new Float32Array(MAX_TRAIL_POINTS * 2);
    const ribbonSimTimes = new Float32Array(MAX_TRAIL_POINTS * 2);
    const ribbonEdges = new Float32Array(MAX_TRAIL_POINTS * 2);
    const ribbonIndices = new Uint16Array((MAX_TRAIL_POINTS - 1) * 6);
    for (let i = 0; i < MAX_TRAIL_POINTS; i++) {
      ribbonEdges[i * 2] = -1.0;
      ribbonEdges[i * 2 + 1] = 1.0;
    }
    for (let i = 0; i < MAX_TRAIL_POINTS - 1; i++) {
      const v0 = i * 2;
      const v1 = v0 + 1;
      const v2 = v0 + 2;
      const v3 = v0 + 3;
      const base = i * 6;
      ribbonIndices[base] = v0;
      ribbonIndices[base + 1] = v1;
      ribbonIndices[base + 2] = v2;
      ribbonIndices[base + 3] = v1;
      ribbonIndices[base + 4] = v3;
      ribbonIndices[base + 5] = v2;
    }

    const ribbonGeo = new THREE.BufferGeometry();
    ribbonGeo.setAttribute('position', new THREE.BufferAttribute(ribbonPositions, 3));
    ribbonGeo.setAttribute('aColor', new THREE.BufferAttribute(ribbonColors, 3));
    ribbonGeo.setAttribute('aProgress', new THREE.BufferAttribute(ribbonProgress, 1));
    ribbonGeo.setAttribute('aSimTime', new THREE.BufferAttribute(ribbonSimTimes, 1));
    ribbonGeo.setAttribute('aEdge', new THREE.BufferAttribute(ribbonEdges, 1));
    ribbonGeo.setIndex(new THREE.BufferAttribute(ribbonIndices, 1));
    ribbonGeo.setDrawRange(0, 0);

    const fogColorLinear = new THREE.Color('#091327');
    const initStyle = ribbonStyleRef.current;

    const ribbonMat = new THREE.ShaderMaterial({
      vertexShader: RIBBON_VERTEX_SHADER,
      fragmentShader: RIBBON_FRAGMENT_SHADER,
      uniforms: {
        uBaseOpacity: { value: initStyle.opacity },
        uDecayMode: { value: opacityDecayCurveToUniformInt(initStyle.opacityDecayCurve) },
        uDecayBasis: { value: initStyle.opacityDecayBasis === 'time' ? 1 : 0 },
        uDecayRate: { value: initStyle.opacityDecayRate },
        uTailFloor: { value: initStyle.opacityDecayTailFloor },
        uDecayWindow: { value: initStyle.opacityDecayWindowSec },
        uCurrentSimTime: { value: 0 },
        uFogColor: { value: fogColorLinear },
        uFogNear: { value: 65.0 },
        uFogFar: { value: 240.0 },
        uEdgeFeather: { value: 0.24 },
      },
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
    });
    const ribbonMesh = new THREE.Mesh(ribbonGeo, ribbonMat);
    ribbonMesh.frustumCulled = false;
    ribbonMesh.renderOrder = 3;
    scene.add(ribbonMesh);

    const spinePositions = new Float32Array(MAX_TRAIL_POINTS * 3);
    const spineColors = new Float32Array(MAX_TRAIL_POINTS * 3);
    const spineProgress = new Float32Array(MAX_TRAIL_POINTS);
    const spineSimTimes = new Float32Array(MAX_TRAIL_POINTS);
    const spineEdges = new Float32Array(MAX_TRAIL_POINTS);
    const spineGeo = new THREE.BufferGeometry();
    spineGeo.setAttribute('position', new THREE.BufferAttribute(spinePositions, 3));
    spineGeo.setAttribute('aColor', new THREE.BufferAttribute(spineColors, 3));
    spineGeo.setAttribute('aProgress', new THREE.BufferAttribute(spineProgress, 1));
    spineGeo.setAttribute('aSimTime', new THREE.BufferAttribute(spineSimTimes, 1));
    spineGeo.setAttribute('aEdge', new THREE.BufferAttribute(spineEdges, 1));
    spineGeo.setDrawRange(0, 0);

    const spineMat = new THREE.ShaderMaterial({
      vertexShader: RIBBON_VERTEX_SHADER,
      fragmentShader: RIBBON_FRAGMENT_SHADER,
      uniforms: {
        uBaseOpacity: { value: Math.min(1, initStyle.opacity + 0.28) },
        uDecayMode: {
          value: initStyle.decaySpineMatch ? opacityDecayCurveToUniformInt(initStyle.opacityDecayCurve) : 0,
        },
        uDecayBasis: { value: initStyle.opacityDecayBasis === 'time' ? 1 : 0 },
        uDecayRate: { value: initStyle.opacityDecayRate },
        uTailFloor: { value: Math.min(1, initStyle.opacityDecayTailFloor + 0.06) },
        uDecayWindow: { value: initStyle.opacityDecayWindowSec },
        uCurrentSimTime: { value: 0 },
        uFogColor: { value: fogColorLinear },
        uFogNear: { value: 65.0 },
        uFogFar: { value: 240.0 },
        uEdgeFeather: { value: 0.0 },
      },
      transparent: true,
      depthWrite: false,
    });
    const spineLine = new THREE.Line(spineGeo, spineMat);
    spineLine.frustumCulled = false;
    spineLine.renderOrder = 4;
    scene.add(spineLine);

    const syncRibbonShaderUniforms = (style: RibbonStyleConfig, currentSimTime: number) => {
      const decayModeInt = opacityDecayCurveToUniformInt(style.opacityDecayCurve);
      const decayBasisInt = style.opacityDecayBasis === 'time' ? 1 : 0;

      ribbonMat.uniforms.uBaseOpacity.value = style.opacity;
      ribbonMat.uniforms.uDecayMode.value = decayModeInt;
      ribbonMat.uniforms.uDecayBasis.value = decayBasisInt;
      ribbonMat.uniforms.uDecayRate.value = style.opacityDecayRate;
      ribbonMat.uniforms.uTailFloor.value = style.opacityDecayTailFloor;
      ribbonMat.uniforms.uDecayWindow.value = style.opacityDecayWindowSec;
      ribbonMat.uniforms.uCurrentSimTime.value = currentSimTime;

      spineMat.uniforms.uBaseOpacity.value = Math.min(1, style.opacity + 0.28);
      spineMat.uniforms.uDecayMode.value = style.decaySpineMatch ? decayModeInt : 0;
      spineMat.uniforms.uDecayBasis.value = decayBasisInt;
      spineMat.uniforms.uDecayRate.value = style.opacityDecayRate;
      spineMat.uniforms.uTailFloor.value = Math.min(1, style.opacityDecayTailFloor + 0.06);
      spineMat.uniforms.uDecayWindow.value = style.opacityDecayWindowSec;
      spineMat.uniforms.uCurrentSimTime.value = currentSimTime;
    };

    const rebuildRibbonBuffers = () => {
      const style = ribbonStyleRef.current;
      const count = persistentTrailSamples.length;
      ribbonMesh.visible = style.showRibbon;
      spineLine.visible = style.showRibbon;

      const latestSimTime =
        snapshotRef.current?.sim_time_s ??
        (count > 0 ? persistentTrailSamples[count - 1].simTime : 0);
      syncRibbonShaderUniforms(style, latestSimTime);

      if (count < 2) {
        ribbonGeo.setDrawRange(0, 0);
        spineGeo.setDrawRange(0, count);
        return;
      }

      const stopCount = syncStyleColorPools(style);
      const baseHalfWidth = style.halfWidth;
      const denom = Math.max(1, count - 1);

      for (let i = 0; i < count; i++) {
        const curr = persistentTrailSamples[i];
        const prev = persistentTrailSamples[Math.max(0, i - 1)];
        const next = persistentTrailSamples[Math.min(count - 1, i + 1)];

        _tangent.set(next.x - prev.x, next.y - prev.y, next.z - prev.z);
        if (_tangent.lengthSq() < 1e-6) {
          _tangent.set(Math.sin(curr.yawRad), 0, Math.cos(curr.yawRad));
        } else {
          _tangent.normalize();
        }

        _side.crossVectors(_tangent, _worldUp);
        if (_side.lengthSq() < 0.02) {
          _side.set(Math.cos(curr.yawRad), 0, -Math.sin(curr.yawRad));
          if (_side.lengthSq() < 1e-4) _side.copy(_fallbackAxis);
        }
        _side.normalize();

        const ageTaper = i < 12 ? 0.35 + (i / 12) * 0.65 : 1.0;
        const hw = baseHalfWidth * ageTaper;

        const cy = curr.y + 0.18;
        const leftIdx = i * 6;
        ribbonPositions[leftIdx] = curr.x - _side.x * hw;
        ribbonPositions[leftIdx + 1] = cy - _side.y * hw;
        ribbonPositions[leftIdx + 2] = curr.z - _side.z * hw;

        ribbonPositions[leftIdx + 3] = curr.x + _side.x * hw;
        ribbonPositions[leftIdx + 4] = cy + _side.y * hw;
        ribbonPositions[leftIdx + 5] = curr.z + _side.z * hw;

        const progress = i / denom;
        const vPair = i * 2;
        ribbonProgress[vPair] = progress;
        ribbonProgress[vPair + 1] = progress;
        ribbonSimTimes[vPair] = curr.simTime;
        ribbonSimTimes[vPair + 1] = curr.simTime;

        computeSampleColor(curr, i, count, style, stopCount, _tmpColor);
        const r = Math.min(1, _tmpColor.r);
        const g = Math.min(1, _tmpColor.g);
        const b = Math.min(1, _tmpColor.b);

        ribbonColors[leftIdx] = r;
        ribbonColors[leftIdx + 1] = g;
        ribbonColors[leftIdx + 2] = b;
        ribbonColors[leftIdx + 3] = r;
        ribbonColors[leftIdx + 4] = g;
        ribbonColors[leftIdx + 5] = b;

        const sIdx = i * 3;
        spinePositions[sIdx] = curr.x;
        spinePositions[sIdx + 1] = cy + 0.01;
        spinePositions[sIdx + 2] = curr.z;
        spineProgress[i] = progress;
        spineSimTimes[i] = curr.simTime;

        if (style.spineColorMode === 'custom') {
          spineColors[sIdx] = _spineCustomColor.r;
          spineColors[sIdx + 1] = _spineCustomColor.g;
          spineColors[sIdx + 2] = _spineCustomColor.b;
        } else {
          spineColors[sIdx] = Math.min(1, _tmpColor.r * 1.18);
          spineColors[sIdx + 1] = Math.min(1, _tmpColor.g * 1.18);
          spineColors[sIdx + 2] = Math.min(1, _tmpColor.b * 1.18);
        }
      }

      ribbonGeo.setDrawRange(0, (count - 1) * 6);
      ribbonGeo.attributes.position.needsUpdate = true;
      ribbonGeo.attributes.aColor.needsUpdate = true;
      ribbonGeo.attributes.aProgress.needsUpdate = true;
      ribbonGeo.attributes.aSimTime.needsUpdate = true;

      spineGeo.setDrawRange(0, count);
      spineGeo.attributes.position.needsUpdate = true;
      spineGeo.attributes.aColor.needsUpdate = true;
      spineGeo.attributes.aProgress.needsUpdate = true;
      spineGeo.attributes.aSimTime.needsUpdate = true;
    };

    rebuildRibbonFnRef.current = rebuildRibbonBuffers;
    clearTrailFnRef.current = () => {
      persistentTrailSamples.length = 0;
      persistentLastSimTime = -1;
      rebuildRibbonBuffers();
    };
    rebuildRibbonBuffers();

    const missionGroup = new THREE.Group();
    missionGroupRef.current = missionGroup;
    scene.add(missionGroup);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.minDistance = 2.5;
    controls.maxDistance = 155;

    let frameId = 0;
    let disposed = false;
    let lastTime = performance.now();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (gl && typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) return;
          const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (status === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } else {
        frameId = window.setTimeout(cb, 80);
      }
    }

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;

      const snap = snapshotRef.current;
      if (snap && droneRef.current) {
        const px = snap.position.x;
        const py = snap.position.y;
        const pz = snap.position.z;

        const dampAlpha = 1 - Math.exp(-16 * dt);
        droneRef.current.root.position.lerp(_dronePos.set(px, py, pz), dampAlpha);

        const rollRad = (snap.attitude_deg.roll * Math.PI) / 180;
        const pitchRad = (snap.attitude_deg.pitch * Math.PI) / 180;
        const yawRad = (snap.attitude_deg.yaw * Math.PI) / 180;
        droneRef.current.root.rotation.order = 'YXZ';
        droneRef.current.root.rotation.y = yawRad;
        droneRef.current.root.rotation.x = pitchRad;
        droneRef.current.root.rotation.z = rollRad;

        droneRef.current.propellers.forEach((prop, idx) => {
          const rpm = snap.motor_rpm[idx] ?? 0;
          const dir = Number(prop.userData.spinDir || 1);
          const radPerSec = Math.min(48, (rpm / 6000) * 28);
          prop.rotation.y += dir * radPerSec * dt;
        });

        const curPos = droneRef.current.root.position;
        shadowDisc.position.set(curPos.x, 0.028, curPos.z);
        const shadowScale = Math.max(0.45, 1.15 - curPos.y * 0.02);
        shadowDisc.scale.setScalar(shadowScale);

        altLinePositions[0] = curPos.x;
        altLinePositions[1] = 0.03;
        altLinePositions[2] = curPos.z;
        altLinePositions[3] = curPos.x;
        altLinePositions[4] = curPos.y;
        altLinePositions[5] = curPos.z;
        altLineGeo.attributes.position.needsUpdate = true;

        setpointBeacon.visible = snap.armed && snap.flight_mode !== 'ARMED_IDLE';
        setpointBeacon.position.set(snap.setpoint.x, Math.max(0.4, snap.setpoint.y), snap.setpoint.z);
        setpointBeacon.rotation.y += dt * 1.6;

        const wx = snap.wind_vector_m_s.x;
        const wz = snap.wind_vector_m_s.z;
        const wSpeed = Math.hypot(wx, wz);
        if (wSpeed > 0.15) {
          windArrow.visible = true;
          windArrow.position.set(curPos.x - 3.5, Math.max(2, curPos.y + 1.2), curPos.z - 3.5);
          windArrow.setDirection(_windDir.set(wx / wSpeed, 0, wz / wSpeed));
          windArrow.setLength(Math.min(5, 1 + wSpeed * 0.4), 0.5, 0.3);
        } else {
          windArrow.visible = false;
        }

        if (persistentLastSimTime > 0.2 && snap.sim_time_s < persistentLastSimTime - 0.1) {
          persistentTrailSamples.length = 0;
          rebuildRibbonBuffers();
        }
        persistentLastSimTime = snap.sim_time_s;
        ribbonMat.uniforms.uCurrentSimTime.value = snap.sim_time_s;
        spineMat.uniforms.uCurrentSimTime.value = snap.sim_time_s;

        const lastSample = persistentTrailSamples[persistentTrailSamples.length - 1];
        const movedDist = lastSample
          ? Math.hypot(px - lastSample.x, py - lastSample.y, pz - lastSample.z)
          : snap.armed || py > 0.08
          ? 1.0
          : 0.0;

        if (movedDist > 0.18) {
          if (persistentTrailSamples.length >= MAX_TRAIL_POINTS) {
            persistentTrailSamples.shift();
          }
          persistentTrailSamples.push({
            x: px,
            y: py,
            z: pz,
            rollRad,
            yawRad,
            speed: Math.hypot(snap.velocity.x, snap.velocity.y, snap.velocity.z),
            mode: snap.flight_mode,
            simTime: snap.sim_time_s,
          });
          rebuildRibbonBuffers();
        }

        // 5 Camera Modes: First Person (FPV), Third Person (Chase), Top, Side, Free
        const camAlpha = 1 - Math.exp(-5.5 * dt);
        const mode = cameraModeRef.current;
        if (mode === 'fpv') {
          _fpvEuler.set(pitchRad * 0.7, yawRad, rollRad * 0.5, 'YXZ');
          _fpvQuat.setFromEuler(_fpvEuler);
          _fpvOffset.set(0, 0.42, 0.72).applyQuaternion(_fpvQuat).add(curPos);
          _fpvLook.set(0, 0.25, 18).applyQuaternion(_fpvQuat).add(curPos);
          camera.position.lerp(_fpvOffset, 1 - Math.exp(-14 * dt));
          controls.target.lerp(_fpvLook, 1 - Math.exp(-14 * dt));
        } else if (mode === 'chase') {
          _desiredTarget.set(curPos.x, curPos.y + 0.45, curPos.z);
          _desiredCam.set(curPos.x + 8.5, Math.max(3.6, curPos.y + 5.0), curPos.z - 10.5);
          camera.position.lerp(_desiredCam, camAlpha);
          controls.target.lerp(_desiredTarget, camAlpha);
        } else if (mode === 'top') {
          _desiredTarget.set(curPos.x, curPos.y, curPos.z);
          _desiredCam.set(curPos.x + 0.1, Math.max(24, curPos.y + 26), curPos.z - 0.1);
          camera.position.lerp(_desiredCam, camAlpha);
          controls.target.lerp(_desiredTarget, camAlpha);
        } else if (mode === 'side') {
          _desiredTarget.set(curPos.x, curPos.y + 0.5, curPos.z);
          _desiredCam.set(curPos.x + 15.5, Math.max(2.6, curPos.y + 2.2), curPos.z);
          camera.position.lerp(_desiredCam, camAlpha);
          controls.target.lerp(_desiredTarget, camAlpha);
        }
      }

      controls.update();
      renderer.render(scene, camera);

      if (isSoftwareGl) afterDraw(tick);
      else frameId = requestAnimationFrame(tick);
    };

    const ro = new ResizeObserver(() => {
      if (!container || disposed) return;
      const w = container.clientWidth || 960;
      const h = container.clientHeight || 580;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(container);

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      ro.disconnect();
      controls.dispose();
      droneRef.current?.dispose();
      skyGeo.dispose();
      skyMat.dispose();
      skyTex.dispose();
      terrainGeo.dispose();
      groundMat.dispose();
      padPlatformGeo.dispose();
      padPlatformMat.dispose();
      padTopGeo.dispose();
      padTopMat.dispose();
      helipadTex.dispose();
      fenceGeo.dispose();
      fenceMat.dispose();
      shadowDiscGeo.dispose();
      shadowDiscMat.dispose();
      altLineGeo.dispose();
      ribbonGeo.dispose();
      ribbonMat.dispose();
      spineGeo.dispose();
      spineMat.dispose();
      envTex.dispose();
      shadowTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [webglSupported, graphics.quality, graphics.antialiasEnabled, graphics.pixelRatioCap, graphics.shadowsEnabled, graphics.shadowMapSize]);

  useEffect(() => {
    rebuildRibbonFnRef.current?.();
  }, [ribbonStyle]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    if (droneRef.current) {
      scene.remove(droneRef.current.root);
      droneRef.current.dispose();
    }
    const assembly = buildQuadcopterAssembly(visualConfig, maxAnisoRef.current, 3.0);
    droneRef.current = assembly;
    scene.add(assembly.root);
  }, [visualConfig]);

  useEffect(() => {
    const group = missionGroupRef.current;
    if (!group) return;
    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
    }
    if (!activeMission) return;

    const pts: THREE.Vector3[] = [];
    for (const wp of activeMission.waypoints) {
      const p = new THREE.Vector3(wp.x, wp.altitude_m, wp.z);
      pts.push(p);
      const marker = new THREE.Mesh(
        new THREE.SphereGeometry(0.48, 16, 16),
        new THREE.MeshStandardMaterial({ color: 0x00e5ff, emissive: 0x168bff, emissiveIntensity: 0.55 })
      );
      marker.position.copy(p);
      group.add(marker);

      const stemGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(wp.x, 0.05, wp.z),
        p,
      ]);
      group.add(
        new THREE.Line(stemGeo, new THREE.LineBasicMaterial({ color: 0x168bff, transparent: true, opacity: 0.4 }))
      );
    }
    if (pts.length >= 2) {
      const routeGeo = new THREE.BufferGeometry().setFromPoints(pts);
      const routeLine = new THREE.Line(
        routeGeo,
        new THREE.LineBasicMaterial({ color: 0x168bff, transparent: true, opacity: 0.85 })
      );
      group.add(routeLine);
    }
    for (const obs of activeMission.obstacles) {
      const cyl = new THREE.Mesh(
        new THREE.CylinderGeometry(obs.radius_m, obs.radius_m, obs.height_m, 24),
        new THREE.MeshStandardMaterial({
          color: 0xef4444,
          transparent: true,
          opacity: 0.24,
          roughness: 0.6,
        })
      );
      cyl.position.set(obs.x, obs.height_m / 2, obs.z);
      group.add(cyl);
    }
  }, [activeMission]);

  const editableGradientStops: GradientStop[] = useMemo(() => {
    if (ribbonStyle.gradientPreset === 'custom') return normalizeGradientStops(ribbonStyle.customStops);
    return getActiveGradientStops({ ...ribbonStyle, reverseGradient: false });
  }, [ribbonStyle]);

  const decaySummaryLabel = useMemo(() => {
    if (ribbonStyle.opacityDecayCurve === 'none') return 'Flat';
    const curveShort =
      ribbonStyle.opacityDecayCurve === 'exponential'
        ? 'Exp'
        : ribbonStyle.opacityDecayCurve === 'smoothstep'
        ? 'Smooth'
        : 'Lin';
    return ribbonStyle.opacityDecayBasis === 'time'
      ? `${curveShort} · ${ribbonStyle.opacityDecayWindowSec}s`
      : `${curveShort} ${ribbonStyle.opacityDecayRate.toFixed(1)}×`;
  }, [
    ribbonStyle.opacityDecayCurve,
    ribbonStyle.opacityDecayBasis,
    ribbonStyle.opacityDecayWindowSec,
    ribbonStyle.opacityDecayRate,
  ]);

  if (!webglSupported) {
    return <WebGLFallbackView title="3D Flight Simulator Fallback" visualConfig={visualConfig} />;
  }

  const speedMs = snapshot
    ? Math.hypot(snapshot.velocity.x, snapshot.velocity.y, snapshot.velocity.z)
    : 0;
  const distHomeM = snapshot ? Math.hypot(snapshot.position.x, snapshot.position.z) : 0;

  return (
    <div className="relative w-full h-full min-h-[520px] bg-[#070B16] rounded-xl overflow-hidden border border-[#168BFF]/30">
      <div ref={containerRef} className="w-full h-full cursor-grab active:cursor-grabbing" />

      {/* TOP-LEFT FLIGHT HUD: Flight Mode, Simulation Status, GPS Status */}
      {snapshot && (
        <div className="pointer-events-none absolute top-3.5 left-3.5 aero-hud px-3.5 py-2.5 rounded-lg text-xs space-y-1.5 min-w-[235px]">
          <div className="flex items-center justify-between gap-4">
            <span className="font-mono font-semibold text-[#00E5FF] tracking-wide">
              {snapshot.flight_mode}
            </span>
            <span className={`font-mono text-[10px] ${connected ? 'text-emerald-400' : 'text-amber-400'}`}>
              {connected ? '● SIM LIVE' : '▲ RECONNECT'} · T+{snapshot.sim_time_s.toFixed(1)}s
            </span>
          </div>
          <div className="flex items-center justify-between gap-3 text-[11px] font-mono text-slate-300 border-t border-[#17243B] pt-1.5">
            <span className="flex items-center gap-1 text-slate-400">
              <Radio className="w-3 h-3 text-[#00E5FF]" /> {snapshot.gps.fix_type}
            </span>
            <span>{snapshot.gps.satellites} SAT</span>
            <span className="text-slate-400">
              {snapshot.gps.latitude.toFixed(4)}°, {snapshot.gps.longitude.toFixed(4)}°
            </span>
          </div>
        </div>
      )}

      {/* TOP-RIGHT FLIGHT HUD: Battery, Altitude, Speed, Distance + Compact Ribbon Scale Legend */}
      <div className="pointer-events-none absolute top-3.5 right-3.5 flex flex-col items-end gap-2">
        {snapshot && (
          <div className="aero-hud px-3.5 py-2 rounded-lg grid grid-cols-4 gap-3 text-right font-mono tabular-nums">
            <div>
              <span className="block text-[9px] font-sans uppercase tracking-wider text-slate-400">Battery</span>
              <span className="text-xs font-semibold text-amber-300">
                {snapshot.battery_percentage.toFixed(0)}%
              </span>
              <span className="block text-[9px] text-slate-400">{snapshot.battery_voltage_v.toFixed(1)}V</span>
            </div>
            <div>
              <span className="block text-[9px] font-sans uppercase tracking-wider text-slate-400">Altitude</span>
              <span className="text-xs font-semibold text-white">{snapshot.position.y.toFixed(1)} m</span>
              <span className="block text-[9px] text-slate-400">AGL</span>
            </div>
            <div>
              <span className="block text-[9px] font-sans uppercase tracking-wider text-slate-400">Speed</span>
              <span className="text-xs font-semibold text-[#00E5FF]">{speedMs.toFixed(1)} m/s</span>
              <span className="block text-[9px] text-slate-400">3D Vel</span>
            </div>
            <div>
              <span className="block text-[9px] font-sans uppercase tracking-wider text-slate-400">Range</span>
              <span className="text-xs font-semibold text-emerald-300">{distHomeM.toFixed(1)} m</span>
              <span className="block text-[9px] text-slate-400">Home</span>
            </div>
          </div>
        )}

        {ribbonStyle.showRibbon && (
          <button
            type="button"
            onClick={() => {
              setDockCollapsed(false);
              setCustomizerOpen((open) => !open);
            }}
            title="Click to customize trajectory ribbon gradients and opacity decay"
            className="pointer-events-auto text-left aero-hud px-3 py-1.5 rounded-md text-[11px] min-w-[205px] hover:border-[#00E5FF]/60 transition-colors cursor-pointer"
          >
            {isGradientEncoding ? (
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-3 text-[10px] uppercase tracking-wider text-slate-400">
                  <span>
                    Trail ·{' '}
                    {ribbonStyle.colorMode === 'altitude'
                      ? 'Altitude'
                      : ribbonStyle.colorMode === 'speed'
                      ? 'Airspeed'
                      : 'Age'}
                  </span>
                  <span className="text-[#00E5FF]/85 capitalize">
                    {ribbonStyle.gradientPreset} · {decaySummaryLabel}
                  </span>
                </div>
                <div
                  className="h-2 w-full rounded-sm border border-[#1C2E4A]"
                  style={{ background: activeGradientCss }}
                />
                <div className="flex justify-between font-mono tabular-nums text-[9px] text-slate-300">
                  <span>
                    {ribbonStyle.colorMode === 'altitude'
                      ? '0 m'
                      : ribbonStyle.colorMode === 'speed'
                      ? '0 m/s'
                      : 'Start'}
                  </span>
                  <span>
                    {ribbonStyle.colorMode === 'altitude'
                      ? '14 m'
                      : ribbonStyle.colorMode === 'speed'
                      ? '4 m/s'
                      : 'Mid'}
                  </span>
                  <span>
                    {ribbonStyle.colorMode === 'altitude'
                      ? '28 m'
                      : ribbonStyle.colorMode === 'speed'
                      ? '8 m/s'
                      : 'Live'}
                  </span>
                </div>
              </div>
            ) : ribbonStyle.colorMode === 'solid' ? (
              <div className="flex items-center justify-between gap-3">
                <span className="text-[10px] uppercase tracking-wider text-slate-400">
                  Trail · Solid · {decaySummaryLabel}
                </span>
                <span className="flex items-center gap-1.5 font-mono text-[10px] text-slate-200">
                  <span
                    className="inline-block w-3 h-2 rounded-sm border border-[#1C2E4A]"
                    style={{ backgroundColor: ribbonStyle.solidColor }}
                  />
                  {ribbonStyle.solidColor.toUpperCase()}
                </span>
              </div>
            ) : (
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-[10px] uppercase tracking-wider text-slate-400">
                  <span>Trail · Flight Mode</span>
                  <span className="text-[#00E5FF]/85">{decaySummaryLabel}</span>
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-slate-300">
                  {MODE_LABELS.map((item) => (
                    <span key={item.key} className="inline-flex items-center gap-1">
                      <span
                        className="inline-block w-2 h-2 rounded-xs"
                        style={{ backgroundColor: ribbonStyle.modeColors[item.key] }}
                      />
                      {item.label}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </button>
        )}
      </div>

      {/* FPV Crosshair Reticle when First Person Camera is Active */}
      {cameraMode === 'fpv' && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="relative w-24 h-24 opacity-60">
            <div className="absolute top-1/2 left-0 w-7 h-px bg-[#00E5FF]" />
            <div className="absolute top-1/2 right-0 w-7 h-px bg-[#00E5FF]" />
            <div className="absolute left-1/2 top-0 h-7 w-px bg-[#00E5FF]" />
            <div className="absolute left-1/2 bottom-0 h-7 w-px bg-[#00E5FF]" />
            <div className="absolute inset-8 rounded-full border border-[#00E5FF]" />
          </div>
        </div>
      )}

      {/* Collapsible Bottom Camera & Trajectory Ribbon Dock */}
      <div className="absolute bottom-3.5 left-1/2 -translate-x-1/2 z-10 flex flex-col items-center max-w-[calc(100%-24px)]">
        {/* Expandable Ribbon Multi-Stop Gradient & Opacity Decay Studio */}
        {!dockCollapsed && customizerOpen && (
          <div className="mb-2 w-[min(740px,95vw)] bg-[#0B1325] border border-[#168BFF]/40 rounded-lg p-3.5 text-xs shadow-2xl space-y-3 max-h-[64vh] overflow-y-auto">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#17243B] pb-2">
              <div className="flex items-center gap-2">
                <Palette className="w-3.5 h-3.5 text-[#00E5FF]" />
                <span className="font-semibold text-slate-100">
                  Trajectory Ribbon Gradient &amp; Opacity Decay Studio
                </span>
              </div>
              <div className="flex items-center gap-2">
                <div className="inline-flex rounded border border-[#1C2E4A] overflow-hidden bg-[#070B16]">
                  <button
                    type="button"
                    onClick={() => setStudioTab('gradient')}
                    className={`flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      studioTab === 'gradient'
                        ? 'bg-[#168BFF]/25 text-[#00E5FF]'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Palette className="w-3 h-3" />
                    Multi-Stop Gradients
                  </button>
                  <button
                    type="button"
                    onClick={() => setStudioTab('decay')}
                    className={`flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      studioTab === 'decay'
                        ? 'bg-[#168BFF]/25 text-[#00E5FF]'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Layers className="w-3 h-3" />
                    Opacity Decay
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setRibbonStyle(DEFAULT_RIBBON_STYLE)}
                  className="flex items-center gap-1 px-2 py-1 text-[11px] text-slate-400 hover:text-slate-100 border border-[#1C2E4A] rounded transition-colors"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset
                </button>
                <button
                  type="button"
                  onClick={() => setCustomizerOpen(false)}
                  aria-label="Close ribbon customizer"
                  className="p-1 text-slate-400 hover:text-white transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Live Combined Multi-Stop Color + Opacity Decay Preview Strip */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                <span>TAIL (OLDEST · {Math.round(ribbonStyle.opacity * computeOpacityDecayFactor(0, ribbonStyle.opacityDecayCurve, ribbonStyle.opacityDecayRate, ribbonStyle.opacityDecayTailFloor) * 100)}% α)</span>
                <span className="text-[#00E5FF]">
                  {isGradientEncoding ? `${activeGradientStops.length}-STOP` : ribbonStyle.colorMode.toUpperCase()} · {decaySummaryLabel.toUpperCase()}
                </span>
                <span>HEAD (LIVE · {Math.round(ribbonStyle.opacity * 100)}% α)</span>
              </div>
              <div
                className="relative h-3.5 w-full rounded border border-[#1C2E4A] overflow-hidden"
                style={{
                  backgroundImage:
                    'repeating-conic-gradient(#13203A 0% 25%, #091021 0% 50%)',
                  backgroundSize: '10px 10px',
                }}
              >
                <div className="absolute inset-0" style={{ background: activeDecayPreviewCss }} />
              </div>
            </div>

            {studioTab === 'gradient' ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400">Color Mapping</span>
                  <div className="flex flex-wrap items-center gap-1">
                    {(
                      [
                        { id: 'altitude', label: 'Altitude' },
                        { id: 'speed', label: 'Airspeed' },
                        { id: 'progress', label: 'Trail Age' },
                        { id: 'mode', label: 'Flight Mode' },
                        { id: 'solid', label: 'Solid Color' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => updateRibbonStyle({ colorMode: m.id, showRibbon: true })}
                        className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                          ribbonStyle.colorMode === m.id
                            ? 'bg-[#168BFF]/20 text-[#00E5FF] border border-[#00E5FF]/40'
                            : 'bg-[#070B16] text-slate-400 hover:text-slate-200 border border-[#1C2E4A]'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                {isGradientEncoding && (
                  <div className="space-y-2.5 pt-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] text-slate-400">Multi-Stop Presets</span>
                        <div className="inline-flex rounded border border-[#1C2E4A] overflow-hidden bg-[#070B16]">
                          {(['All', 'Aerospace', 'Scientific', 'Spectral'] as const).map((cat) => (
                            <button
                              key={cat}
                              type="button"
                              onClick={() => setPresetCategory(cat)}
                              className={`px-2 py-0.5 text-[10px] transition-colors ${
                                presetCategory === cat
                                  ? 'bg-[#168BFF]/25 text-[#00E5FF]'
                                  : 'text-slate-400 hover:text-slate-200'
                              }`}
                            >
                              {cat}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <div className="inline-flex rounded border border-[#1C2E4A] overflow-hidden bg-[#070B16]">
                          {(
                            [
                              { id: 'smooth', label: 'Smooth' },
                              { id: 'stepped', label: 'Stepped 5-Band' },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => updateRibbonStyle({ interpolation: opt.id })}
                              className={`px-2 py-0.5 text-[11px] transition-colors ${
                                ribbonStyle.interpolation === opt.id
                                  ? 'bg-[#168BFF]/25 text-[#00E5FF]'
                                  : 'text-slate-400 hover:text-slate-200'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => updateRibbonStyle({ reverseGradient: !ribbonStyle.reverseGradient })}
                          className={`flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] border transition-colors ${
                            ribbonStyle.reverseGradient
                              ? 'bg-[#168BFF]/20 text-[#00E5FF] border-[#00E5FF]/40'
                              : 'bg-[#070B16] text-slate-400 hover:text-slate-200 border-[#1C2E4A]'
                          }`}
                        >
                          <ArrowLeftRight className="w-3 h-3" />
                          {ribbonStyle.reverseGradient ? 'Reversed' : 'Reverse'}
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      {filteredGradientPresets.map((preset) => {
                        const previewStops = ribbonStyle.reverseGradient
                          ? preset.stops
                              .map((s) => ({ position: 1 - s.position, color: s.color }))
                              .sort((a, b) => a.position - b.position)
                          : preset.stops;
                        const active = ribbonStyle.gradientPreset === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => handleSelectGradientPreset(preset.id)}
                            className={`flex flex-col gap-1 p-1.5 rounded border text-left transition-colors ${
                              active
                                ? 'bg-[#168BFF]/20 border-[#00E5FF]/60 text-[#00E5FF]'
                                : 'bg-[#070B16] border-[#1C2E4A] text-slate-400 hover:border-slate-500 hover:text-slate-200'
                            }`}
                          >
                            <span
                              className="block h-2.5 w-full rounded-xs"
                              style={{ background: buildCssGradient(previewStops, ribbonStyle.interpolation) }}
                            />
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[10px] font-medium truncate">{preset.label}</span>
                              <span className="font-mono text-[9px] text-slate-500 shrink-0">
                                {preset.stops.length}st
                              </span>
                            </div>
                          </button>
                        );
                      })}

                      <button
                        type="button"
                        onClick={() => handleSelectGradientPreset('custom')}
                        className={`flex flex-col gap-1 p-1.5 rounded border text-left transition-colors ${
                          ribbonStyle.gradientPreset === 'custom'
                            ? 'bg-[#168BFF]/20 border-[#00E5FF]/60 text-[#00E5FF]'
                            : 'bg-[#070B16] border-[#1C2E4A] text-slate-400 hover:border-slate-500 hover:text-slate-200'
                        }`}
                      >
                        <span
                          className="block h-2.5 w-full rounded-xs"
                          style={{
                            background: buildCssGradient(
                              ribbonStyle.reverseGradient
                                ? ribbonStyle.customStops
                                    .map((s) => ({ position: 1 - s.position, color: s.color }))
                                    .sort((a, b) => a.position - b.position)
                                : ribbonStyle.customStops,
                              ribbonStyle.interpolation
                            ),
                          }}
                        />
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[10px] font-medium truncate">Custom Stops</span>
                          <span className="font-mono text-[9px] text-slate-500 shrink-0">
                            {ribbonStyle.customStops.length}st
                          </span>
                        </div>
                      </button>
                    </div>

                    {/* Multi-Stop Custom Gradient Editor (2–6 Positioned Stops) */}
                    <div className="space-y-1.5 pt-1 border-t border-[#17243B]">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] text-slate-400">
                          Custom Multi-Stop Ramp ({editableGradientStops.length} / {MAX_CUSTOM_STOPS} stops)
                        </span>
                        <button
                          type="button"
                          onClick={handleAddCustomStop}
                          disabled={editableGradientStops.length >= MAX_CUSTOM_STOPS}
                          className="flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded bg-[#070B16] border border-[#1C2E4A] text-[#00E5FF] hover:border-[#00E5FF]/50 disabled:opacity-40 transition-colors"
                        >
                          <Plus className="w-3 h-3" />
                          Add Stop
                        </button>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {editableGradientStops.map((stop, idx) => (
                          <div
                            key={`stop-${idx}-${editableGradientStops.length}`}
                            className="px-2 py-1.5 rounded bg-[#070B16] border border-[#1C2E4A] hover:border-[#00E5FF]/40 transition-colors space-y-1"
                          >
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="text-[10px] font-mono text-slate-400">
                                S{idx + 1} · {Math.round(stop.position * 100)}%
                              </span>
                              <div className="flex items-center gap-1">
                                <input
                                  type="color"
                                  value={stop.color}
                                  aria-label={`Pick stop ${idx + 1} gradient color`}
                                  onChange={(e) => handleCustomStopColorChange(idx, e.target.value)}
                                  className="w-5 h-5 rounded border-0 bg-transparent cursor-pointer shrink-0"
                                />
                                {editableGradientStops.length > MIN_CUSTOM_STOPS && (
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveCustomStop(idx)}
                                    aria-label={`Remove stop ${idx + 1}`}
                                    className="p-0.5 text-slate-500 hover:text-rose-400 transition-colors"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <HexColorInput
                                value={stop.color}
                                ariaLabel={`Stop ${idx + 1} hex color`}
                                onCommit={(val) => handleCustomStopColorChange(idx, val)}
                                className="w-[58px] bg-transparent font-mono text-[10px] text-slate-200 uppercase focus:outline-none focus:text-[#00E5FF]"
                              />
                              <input
                                type="range"
                                min={0}
                                max={100}
                                step={1}
                                value={Math.round(stop.position * 100)}
                                aria-label={`Stop ${idx + 1} position percentage`}
                                onChange={(e) =>
                                  handleCustomStopPositionChange(idx, Number(e.target.value) / 100)
                                }
                                className="flex-1 min-w-0"
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {ribbonStyle.colorMode === 'solid' && (
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-slate-400 mr-1">Swatches</span>
                      {SOLID_SWATCHES.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => updateRibbonStyle({ solidColor: hex })}
                          aria-label={`Select color ${hex}`}
                          className={`w-6 h-6 rounded border transition-transform ${
                            ribbonStyle.solidColor.toLowerCase() === hex.toLowerCase()
                              ? 'border-white scale-110'
                              : 'border-[#1C2E4A] hover:scale-105'
                          }`}
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </div>
                    <div className="flex items-center gap-2 px-2.5 py-1 rounded bg-[#070B16] border border-[#1C2E4A] hover:border-[#00E5FF]/50">
                      <span className="text-[11px] text-slate-400">Color</span>
                      <HexColorInput
                        value={ribbonStyle.solidColor}
                        ariaLabel="Solid trail hex color"
                        onCommit={(val) => updateRibbonStyle({ solidColor: val })}
                        className="w-[62px] bg-transparent font-mono text-[11px] text-slate-200 uppercase focus:outline-none focus:text-[#00E5FF]"
                      />
                      <input
                        type="color"
                        value={ribbonStyle.solidColor}
                        aria-label="Pick solid trail color"
                        onChange={(e) => updateRibbonStyle({ solidColor: e.target.value })}
                        className="w-5 h-5 rounded border-0 bg-transparent cursor-pointer"
                      />
                    </div>
                  </div>
                )}

                {ribbonStyle.colorMode === 'mode' && (
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 pt-1">
                    {MODE_LABELS.map((item) => (
                      <label
                        key={item.key}
                        className="flex items-center justify-between gap-1.5 px-2 py-1.5 rounded bg-[#070B16] border border-[#1C2E4A] cursor-pointer hover:border-[#00E5FF]/50"
                      >
                        <div className="min-w-0">
                          <span className="block text-[10px] text-slate-300 truncate">{item.label}</span>
                          <span className="font-mono text-[9px] text-slate-500 uppercase">
                            {ribbonStyle.modeColors[item.key]}
                          </span>
                        </div>
                        <input
                          type="color"
                          value={ribbonStyle.modeColors[item.key]}
                          onChange={(e) => handleModeColorChange(item.key, e.target.value)}
                          className="w-5 h-5 rounded border-0 bg-transparent cursor-pointer shrink-0"
                        />
                      </label>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              /* OPACITY DECAY & GEOMETRY TAB */
              <div className="space-y-3">
                {/* Quick Decay Presets */}
                <div className="space-y-1.5">
                  <span className="text-[11px] text-slate-400 block">Opacity Decay Profiles</span>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                    {OPACITY_DECAY_PRESETS.map((preset) => {
                      const active = activeDecayPresetId === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          title={preset.description}
                          onClick={() => applyDecayPreset(preset)}
                          className={`p-2 rounded border text-left transition-colors ${
                            active
                              ? 'bg-[#168BFF]/20 border-[#00E5FF]/60 text-[#00E5FF]'
                              : 'bg-[#070B16] border-[#1C2E4A] text-slate-300 hover:border-slate-500'
                          }`}
                        >
                          <span className="block text-[11px] font-medium truncate">{preset.label}</span>
                          <span className="block font-mono text-[9px] text-slate-400 mt-0.5">
                            {preset.curve === 'none'
                              ? 'Constant α'
                              : preset.basis === 'time'
                              ? `${preset.windowSec}s · ${Math.round(preset.tailFloor * 100)}% min`
                              : `${preset.rate.toFixed(1)}× · ${Math.round(preset.tailFloor * 100)}% min`}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Live Decay Curve Visualizer + Mode & Basis Controls */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center bg-[#070B16] border border-[#1C2E4A] rounded-md p-2.5">
                  <div className="sm:col-span-5 space-y-1">
                    <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                      <span>ALPHA PROFILE</span>
                      <span className="text-[#00E5FF]">{decaySummaryLabel}</span>
                    </div>
                    <svg
                      viewBox="0 0 220 52"
                      className="w-full h-[54px] rounded bg-[#0A1224] border border-[#17243B]"
                      aria-label="Opacity decay response curve"
                    >
                      <line x1="4" y1="26" x2="216" y2="26" stroke="#17243B" strokeDasharray="3 3" />
                      <path d={decayCurveSvgPath.areaPath} fill="rgba(0, 229, 255, 0.16)" />
                      <path
                        d={decayCurveSvgPath.linePath}
                        fill="none"
                        stroke="#00E5FF"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                      />
                    </svg>
                    <div className="flex justify-between font-mono text-[9px] text-slate-500">
                      <span>{ribbonStyle.opacityDecayBasis === 'time' ? `-${ribbonStyle.opacityDecayWindowSec}s` : 'Tail (0%)'}</span>
                      <span>Mid</span>
                      <span>Head (100%)</span>
                    </div>
                  </div>

                  <div className="sm:col-span-7 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-400">Decay Curve</span>
                      <div className="inline-flex rounded border border-[#1C2E4A] overflow-hidden bg-[#0B1325]">
                        {(
                          [
                            { id: 'none', label: 'Off' },
                            { id: 'linear', label: 'Linear' },
                            { id: 'exponential', label: 'Exponential' },
                            { id: 'smoothstep', label: 'Smooth' },
                          ] as Array<{ id: OpacityDecayCurve; label: string }>
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => updateRibbonStyle({ opacityDecayCurve: opt.id })}
                            className={`px-2 py-0.5 text-[10px] transition-colors ${
                              ribbonStyle.opacityDecayCurve === opt.id
                                ? 'bg-[#168BFF]/25 text-[#00E5FF]'
                                : 'text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-400">Decay Basis</span>
                      <div className="inline-flex rounded border border-[#1C2E4A] overflow-hidden bg-[#0B1325]">
                        {(
                          [
                            { id: 'length', label: 'Trail Length' },
                            { id: 'time', label: 'Time Window' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={ribbonStyle.opacityDecayCurve === 'none'}
                            onClick={() => updateRibbonStyle({ opacityDecayBasis: opt.id })}
                            className={`px-2.5 py-0.5 text-[10px] transition-colors disabled:opacity-40 ${
                              ribbonStyle.opacityDecayBasis === opt.id
                                ? 'bg-[#168BFF]/25 text-[#00E5FF]'
                                : 'text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <label className="flex items-center justify-between gap-2 text-[11px] text-slate-300 cursor-pointer">
                      <span className="text-slate-400">Sync Centerline Spine Decay</span>
                      <input
                        type="checkbox"
                        checked={ribbonStyle.decaySpineMatch}
                        disabled={ribbonStyle.opacityDecayCurve === 'none'}
                        onChange={(e) => updateRibbonStyle({ decaySpineMatch: e.target.checked })}
                        className="accent-[#00E5FF] cursor-pointer"
                      />
                    </label>
                  </div>
                </div>

                {/* Fine Decay Sliders */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="block">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-400">Decay Rate / Slope</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {ribbonStyle.opacityDecayRate.toFixed(1)}×
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.4}
                      max={4.0}
                      step={0.1}
                      disabled={ribbonStyle.opacityDecayCurve === 'none'}
                      value={ribbonStyle.opacityDecayRate}
                      onChange={(e) => updateRibbonStyle({ opacityDecayRate: Number(e.target.value) })}
                      className="w-full mt-1 disabled:opacity-40"
                    />
                  </label>

                  <label className="block">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-400">Tail Floor Opacity</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {Math.round(ribbonStyle.opacityDecayTailFloor * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={0.85}
                      step={0.05}
                      disabled={ribbonStyle.opacityDecayCurve === 'none'}
                      value={ribbonStyle.opacityDecayTailFloor}
                      onChange={(e) => updateRibbonStyle({ opacityDecayTailFloor: Number(e.target.value) })}
                      className="w-full mt-1 disabled:opacity-40"
                    />
                  </label>

                  <label className="block">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-400">Time Decay Window</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {ribbonStyle.opacityDecayWindowSec} s
                      </span>
                    </div>
                    <input
                      type="range"
                      min={5}
                      max={120}
                      step={5}
                      disabled={
                        ribbonStyle.opacityDecayCurve === 'none' ||
                        ribbonStyle.opacityDecayBasis !== 'time'
                      }
                      value={ribbonStyle.opacityDecayWindowSec}
                      onChange={(e) => updateRibbonStyle({ opacityDecayWindowSec: Number(e.target.value) })}
                      className="w-full mt-1 disabled:opacity-40"
                    />
                  </label>
                </div>
              </div>
            )}

            {/* Shared Footer: Centerline Spine Color + Head Opacity & Width Sliders */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-[#17243B]">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-400">Centerline Spine</span>
                  <div className="inline-flex rounded border border-[#1C2E4A] overflow-hidden bg-[#070B16]">
                    {(
                      [
                        { id: 'match', label: 'Match' },
                        { id: 'custom', label: 'Custom' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => updateRibbonStyle({ spineColorMode: opt.id })}
                        className={`px-1.5 py-0.5 text-[10px] transition-colors ${
                          ribbonStyle.spineColorMode === opt.id
                            ? 'bg-[#168BFF]/25 text-[#00E5FF]'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
                {ribbonStyle.spineColorMode === 'custom' ? (
                  <label className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-[#070B16] border border-[#1C2E4A] cursor-pointer hover:border-[#00E5FF]/50">
                    <span className="font-mono text-[10px] text-slate-200 uppercase">
                      {ribbonStyle.spineCustomColor}
                    </span>
                    <input
                      type="color"
                      value={ribbonStyle.spineCustomColor}
                      aria-label="Pick centerline spine color"
                      onChange={(e) => updateRibbonStyle({ spineCustomColor: e.target.value })}
                      className="w-5 h-5 rounded border-0 bg-transparent cursor-pointer"
                    />
                  </label>
                ) : (
                  <p className="text-[10px] text-slate-500 pt-0.5">Auto-boosted from active ribbon color</p>
                )}
              </div>

              <label className="block">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-400">Head Opacity</span>
                  <span className="font-mono tabular-nums text-slate-200">
                    {Math.round(ribbonStyle.opacity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.2}
                  max={1.0}
                  step={0.05}
                  value={ribbonStyle.opacity}
                  onChange={(e) => updateRibbonStyle({ opacity: Number(e.target.value) })}
                  className="w-full mt-1"
                />
              </label>

              <label className="block">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-400">Ribbon Width</span>
                  <span className="font-mono tabular-nums text-slate-200">
                    {(ribbonStyle.halfWidth * 2).toFixed(2)} m
                  </span>
                </div>
                <input
                  type="range"
                  min={0.12}
                  max={0.6}
                  step={0.02}
                  value={ribbonStyle.halfWidth}
                  onChange={(e) => updateRibbonStyle({ halfWidth: Number(e.target.value) })}
                  className="w-full mt-1"
                />
              </label>
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => setDockCollapsed((c) => !c)}
          className="mb-1.5 flex items-center gap-1.5 px-3 py-1 text-[11px] font-medium text-slate-300 bg-[#0D1526] border border-[#1C2E4A] rounded-md hover:text-white transition-colors whitespace-nowrap"
        >
          {dockCollapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          {dockCollapsed ? 'Show Camera & Ribbon Controls' : 'Hide Viewport Controls'}
        </button>

        {!dockCollapsed && (
          <div className="flex flex-wrap items-center justify-center gap-2 px-3 py-2 aero-hud rounded-lg text-xs">
            <Video className="w-3.5 h-3.5 text-[#00E5FF] shrink-0" />
            {CAMERA_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setCameraMode(m.id)}
                className={`px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                  cameraMode === m.id
                    ? 'bg-[#168BFF]/20 text-[#00E5FF] border border-[#00E5FF]/40'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                {m.label}
              </button>
            ))}

            <div className="h-4 w-px bg-[#1C2E4A]" />

            <Route className="w-3.5 h-3.5 text-[#00E5FF] shrink-0" />
            <button
              type="button"
              onClick={() => updateRibbonStyle({ showRibbon: !ribbonStyle.showRibbon })}
              className={`px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                ribbonStyle.showRibbon
                  ? 'bg-[#168BFF]/20 text-[#00E5FF] border border-[#00E5FF]/40'
                  : 'text-slate-400 hover:text-slate-200 border border-[#1C2E4A]'
              }`}
            >
              {ribbonStyle.showRibbon ? 'Trail: On' : 'Trail: Off'}
            </button>

            {ribbonStyle.showRibbon && (
              <>
                {isGradientEncoding ? (
                  <div className="flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#070B16] border border-[#1C2E4A]">
                    <select
                      aria-label="Trail gradient preset"
                      value={ribbonStyle.gradientPreset}
                      onChange={(e) => handleSelectGradientPreset(e.target.value as GradientPresetId)}
                      className="bg-transparent text-[11px] text-slate-200 focus:outline-none cursor-pointer pr-1"
                    >
                      {GRADIENT_PRESETS.map((p) => (
                        <option key={p.id} value={p.id} className="bg-[#0B1325] text-slate-100">
                          {p.label} ({p.stops.length}st)
                        </option>
                      ))}
                      <option value="custom" className="bg-[#0B1325] text-slate-100">
                        Custom ({ribbonStyle.customStops.length}st)
                      </option>
                    </select>
                    <span
                      className="inline-block w-10 h-2.5 rounded-xs border border-white/15 shrink-0"
                      style={{ background: activeDecayPreviewCss }}
                      title="Active multi-stop gradient with opacity decay"
                    />
                  </div>
                ) : ribbonStyle.colorMode === 'solid' ? (
                  <label className="flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#070B16] border border-[#1C2E4A] cursor-pointer hover:border-[#00E5FF]/50">
                    <span className="text-[10px] text-slate-400">Color</span>
                    <input
                      type="color"
                      value={ribbonStyle.solidColor}
                      aria-label="Pick solid ribbon color"
                      onChange={(e) => updateRibbonStyle({ solidColor: e.target.value })}
                      className="w-4 h-4 rounded border-0 bg-transparent cursor-pointer"
                    />
                  </label>
                ) : null}

                {/* Quick Opacity Decay Profile Selector */}
                <div className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#070B16] border border-[#1C2E4A]">
                  <Sliders className="w-3 h-3 text-[#00E5FF] shrink-0" />
                  <select
                    aria-label="Trail opacity decay profile"
                    value={activeDecayPresetId}
                    onChange={(e) => {
                      const found = OPACITY_DECAY_PRESETS.find((p) => p.id === e.target.value);
                      if (found) applyDecayPreset(found);
                      else {
                        setStudioTab('decay');
                        setCustomizerOpen(true);
                      }
                    }}
                    className="bg-transparent text-[11px] text-slate-200 focus:outline-none cursor-pointer pr-1"
                  >
                    {OPACITY_DECAY_PRESETS.map((p) => (
                      <option key={p.id} value={p.id} className="bg-[#0B1325] text-slate-100">
                        Decay: {p.label}
                      </option>
                    ))}
                    {activeDecayPresetId === 'custom' && (
                      <option value="custom" className="bg-[#0B1325] text-slate-100">
                        Decay: Custom ({decaySummaryLabel})
                      </option>
                    )}
                  </select>
                </div>

                <button
                  type="button"
                  onClick={() => setCustomizerOpen((open) => !open)}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-medium border transition-colors whitespace-nowrap ${
                    customizerOpen
                      ? 'bg-[#168BFF]/25 text-[#00E5FF] border-[#00E5FF]/50'
                      : 'bg-[#070B16] text-slate-200 border-[#1C2E4A] hover:border-[#00E5FF]/50'
                  }`}
                >
                  <Palette className="w-3 h-3 text-[#00E5FF]" />
                  Ribbon Studio
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => clearTrailFnRef.current?.()}
              className="flex items-center gap-1 px-2 py-1 rounded text-[11px] text-slate-300 hover:text-white border border-[#1C2E4A] transition-colors whitespace-nowrap"
            >
              <Trash2 className="w-3 h-3" />
              Clear Trail
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
