import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  ChevronDown,
  ChevronUp,
  Eye,
  Grid3x3,
  Layers,
  Palette,
  RotateCcw,
  Ruler,
} from 'lucide-react';
import { useGraphicsQuality } from '../../context/GraphicsContext';
import {
  buildQuadcopterAssembly,
  createContactShadowTexture,
  detectSoftwareWebGL,
  hasWebGLSupport,
  type QuadcopterAssemblyHandles,
  type QuadcopterMaterialPreset,
  type QuadcopterSubsystemKey,
  type QuadcopterVisualConfig,
} from './QuadcopterBuilder';
import { WebGLFallbackView } from './WebGLFallbackView';

interface QuadcopterStudioViewportProps {
  visualConfig: QuadcopterVisualConfig;
  selectedComponentKey: string | null;
  selectedComponentLabel: string | null;
  partVisibility: Record<QuadcopterSubsystemKey, boolean>;
  materialPreset: QuadcopterMaterialPreset;
  onChangeMaterialPreset: (preset: QuadcopterMaterialPreset) => void;
  onSelectComponent: (key: string | null, label: string | null) => void;
}

const CAMERA_PRESETS: Record<string, { pos: [number, number, number]; target: [number, number, number] }> = {
  iso: { pos: [1.4, 0.96, 1.4], target: [0, 0.3, 0] },
  top: { pos: [0.01, 2.2, 0.01], target: [0, 0.28, 0] },
  front: { pos: [0, 0.45, 1.9], target: [0, 0.3, 0] },
  side: { pos: [1.9, 0.45, 0], target: [0, 0.3, 0] },
  under: { pos: [1.1, -0.35, 1.2], target: [0, 0.22, 0] },
};

const MATERIAL_OPTIONS: Array<{ id: QuadcopterMaterialPreset; label: string; dot: string }> = [
  { id: 'carbon', label: '3K Carbon', dot: '#168BFF' },
  { id: 'titanium', label: 'Titanium', dot: '#00E5FF' },
  { id: 'stealth', label: 'Stealth', dot: '#475569' },
  { id: 'aerospace', label: 'Thermal White', dot: '#F59E0B' },
];

const _targetPos = new THREE.Vector3();
const _targetLook = new THREE.Vector3();

export function QuadcopterStudioViewport({
  visualConfig,
  selectedComponentKey,
  selectedComponentLabel,
  partVisibility,
  materialPreset,
  onChangeMaterialPreset,
  onSelectComponent,
}: QuadcopterStudioViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const graphics = useGraphicsQuality();
  const [webglSupported] = useState(() => hasWebGLSupport());
  const [explodeFactor, setExplodeFactor] = useState(0);
  const [wireframe, setWireframe] = useState(false);
  const [showDimensions, setShowDimensions] = useState(true);
  const [spinTest, setSpinTest] = useState(true);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [cameraPreset, setCameraPreset] = useState<'iso' | 'top' | 'front' | 'side' | 'under'>('iso');
  const [contextLost, setContextLost] = useState(false);

  const explodeTargetRef = useRef(0);
  explodeTargetRef.current = explodeFactor;
  const explodeCurrentRef = useRef(0);
  const spinTestRef = useRef(true);
  spinTestRef.current = spinTest;
  const wireframeRef = useRef(wireframe);
  wireframeRef.current = wireframe;
  const visibilityRef = useRef(partVisibility);
  visibilityRef.current = partVisibility;
  const selectedKeyRef = useRef(selectedComponentKey);
  selectedKeyRef.current = selectedComponentKey;

  const cameraGoalRef = useRef<{ pos: [number, number, number]; target: [number, number, number] } | null>(null);
  const onSelectRef = useRef(onSelectComponent);
  onSelectRef.current = onSelectComponent;

  const sceneRef = useRef<THREE.Scene | null>(null);
  const droneRef = useRef<QuadcopterAssemblyHandles | null>(null);
  const dimensionGroupRef = useRef<THREE.Group | null>(null);
  const maxAnisoRef = useRef(4);

  const applyCameraPreset = (preset: 'iso' | 'top' | 'front' | 'side' | 'under') => {
    setCameraPreset(preset);
    cameraGoalRef.current = CAMERA_PRESETS[preset];
  };

  // Mount Three.js CAD Studio Scene
  useEffect(() => {
    if (!webglSupported) return;
    const container = containerRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = container.clientWidth || 840;
    const height = container.clientHeight || 560;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#070B16');
    scene.fog = new THREE.Fog('#070B16', 5.2, 13.5);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.05, 50);
    camera.position.set(1.4, 0.96, 1.4);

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

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => setContextLost(false);
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    // 3-Point Aerospace CAD Studio Lighting Rig
    scene.add(new THREE.HemisphereLight(0x93c5fd, 0x0b1222, 0.9));

    const keyLight = new THREE.DirectionalLight(0xfff5e4, 1.9);
    keyLight.position.set(3.0, 4.4, 2.5);
    keyLight.castShadow = !isSoftwareGl && graphics.shadowsEnabled;
    keyLight.shadow.mapSize.set(graphics.shadowMapSize, graphics.shadowMapSize);
    keyLight.shadow.camera.left = -1.8;
    keyLight.shadow.camera.right = 1.8;
    keyLight.shadow.camera.top = 1.8;
    keyLight.shadow.camera.bottom = -1.8;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x00e5ff, 1.25);
    rimLight.position.set(-2.6, 2.2, -2.6);
    scene.add(rimLight);

    // CAD Ground Grid + Contact Shadow Pad + ENU Axes
    const grid = new THREE.GridHelper(6.5, 26, 0x183862, 0x0e1c34);
    grid.position.y = 0;
    scene.add(grid);

    const shadowTex = createContactShadowTexture();
    const shadowPlaneGeo = new THREE.PlaneGeometry(1.7, 1.7);
    const shadowPlaneMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.58,
    });
    const shadowPlane = new THREE.Mesh(shadowPlaneGeo, shadowPlaneMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = 0.003;
    scene.add(shadowPlane);

    const axes = new THREE.AxesHelper(0.32);
    axes.position.set(-0.98, 0.02, -0.98);
    scene.add(axes);

    // 3D CAD Dimension Overlay Group
    const dimGroup = new THREE.Group();
    dimensionGroupRef.current = dimGroup;
    scene.add(dimGroup);

    // OrbitControls (allows looking underneath too for payload/gimbal inspection)
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0.3, 0);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.minDistance = 0.55;
    controls.maxDistance = 4.8;
    controls.maxPolarAngle = Math.PI * 0.72;
    controls.addEventListener('start', () => {
      cameraGoalRef.current = null;
    });

    // Raycasting for component click selection & highlighting
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerDownX = 0;
    let pointerDownY = 0;

    const onPointerDown = (e: PointerEvent) => {
      pointerDownX = e.clientX;
      pointerDownY = e.clientY;
    };

    const onPointerUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY) > 6) return;
      if (!droneRef.current) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(droneRef.current.clickables, false);
      const visibleHit = hits.find((h) => h.object.visible);
      if (visibleHit) {
        const hitObj = visibleHit.object;
        onSelectRef.current(
          String(hitObj.userData.componentKey || 'frame'),
          String(hitObj.userData.componentLabel || 'Airframe Component')
        );
      } else {
        onSelectRef.current(null, null);
      }
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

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

      explodeCurrentRef.current = THREE.MathUtils.damp(
        explodeCurrentRef.current,
        explodeTargetRef.current,
        7.5,
        dt
      );

      if (droneRef.current) {
        for (const p of droneRef.current.explodableParts) {
          p.obj.position
            .copy(p.basePos)
            .addScaledVector(p.explodeOffset, explodeCurrentRef.current);
        }
        if (spinTestRef.current) {
          for (const prop of droneRef.current.propellers) {
            const dir = Number(prop.userData.spinDir || 1);
            prop.rotation.y += dir * dt * 11.5;
          }
        }
      }

      if (cameraGoalRef.current) {
        _targetPos.set(...cameraGoalRef.current.pos);
        _targetLook.set(...cameraGoalRef.current.target);
        camera.position.lerp(_targetPos, 1 - Math.exp(-7 * dt));
        controls.target.lerp(_targetLook, 1 - Math.exp(-7 * dt));
        if (camera.position.distanceTo(_targetPos) < 0.015) {
          cameraGoalRef.current = null;
        }
      }

      controls.update();
      renderer.render(scene, camera);

      if (isSoftwareGl) afterDraw(tick);
      else frameId = requestAnimationFrame(tick);
    };

    const ro = new ResizeObserver(() => {
      if (!container || disposed) return;
      const w = container.clientWidth || 840;
      const h = container.clientHeight || 560;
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
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      droneRef.current?.dispose();
      shadowPlaneGeo.dispose();
      shadowPlaneMat.dispose();
      envTex.dispose();
      shadowTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [webglSupported, graphics.quality, graphics.antialiasEnabled, graphics.pixelRatioCap, graphics.shadowsEnabled, graphics.shadowMapSize]);

  // Rebuild parametric quadcopter assembly & 3D CAD dimension guides whenever design or material changes
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    if (droneRef.current) {
      scene.remove(droneRef.current.root);
      droneRef.current.dispose();
    }
    const assembly = buildQuadcopterAssembly(
      { ...visualConfig, material_preset: materialPreset },
      maxAnisoRef.current,
      2.25
    );
    assembly.setWireframe(wireframeRef.current);
    assembly.setVisibility(visibilityRef.current);
    assembly.setHighlightedKey(selectedKeyRef.current);
    droneRef.current = assembly;
    scene.add(assembly.root);

    // Rebuild 3D CAD dimension measurement lines
    const dimGroup = dimensionGroupRef.current;
    if (dimGroup) {
      while (dimGroup.children.length > 0) {
        const child = dimGroup.children[0];
        dimGroup.remove(child);
        if ((child as THREE.Line).geometry) (child as THREE.Line).geometry.dispose();
        if ((child as THREE.Mesh).geometry) (child as THREE.Mesh).geometry.dispose();
      }
      const armR = assembly.dimensions.armLengthM;
      const tipR = assembly.dimensions.totalSpanM / 2;
      const h = assembly.dimensions.heightM;

      // Wheelbase diameter ring on floor
      const wbRing = new THREE.Mesh(
        new THREE.RingGeometry(armR - 0.004, armR + 0.004, 64),
        new THREE.MeshBasicMaterial({ color: 0x00e5ff, side: THREE.DoubleSide, transparent: true, opacity: 0.45 })
      );
      wbRing.rotation.x = -Math.PI / 2;
      wbRing.position.y = 0.008;
      dimGroup.add(wbRing);

      // Tip-to-tip rotor envelope ring
      const spanRing = new THREE.Mesh(
        new THREE.RingGeometry(tipR - 0.003, tipR + 0.003, 72),
        new THREE.MeshBasicMaterial({ color: 0x168bff, side: THREE.DoubleSide, transparent: true, opacity: 0.32 })
      );
      spanRing.rotation.x = -Math.PI / 2;
      spanRing.position.y = 0.007;
      dimGroup.add(spanRing);

      // Wheelbase diagonal caliper line
      const angle = visualConfig.frame_type === 'X' ? Math.PI / 4 : 0;
      const dx = Math.cos(angle) * armR;
      const dz = Math.sin(angle) * armR;
      const diagGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-dx, 0.012, -dz),
        new THREE.Vector3(dx, 0.012, dz),
      ]);
      dimGroup.add(
        new THREE.Line(diagGeo, new THREE.LineBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.7 }))
      );

      // Vertical height measurement pole at side
      const poleX = tipR + 0.14;
      const heightGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(poleX, 0.005, 0),
        new THREE.Vector3(poleX, h, 0),
        new THREE.Vector3(poleX - 0.05, h, 0),
        new THREE.Vector3(poleX + 0.05, h, 0),
      ]);
      dimGroup.add(
        new THREE.Line(heightGeo, new THREE.LineBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.75 }))
      );
      dimGroup.visible = showDimensions;
    }
  }, [visualConfig, materialPreset, showDimensions]);

  useEffect(() => {
    droneRef.current?.setWireframe(wireframe);
  }, [wireframe]);

  useEffect(() => {
    droneRef.current?.setVisibility(partVisibility);
  }, [partVisibility]);

  useEffect(() => {
    droneRef.current?.setHighlightedKey(selectedComponentKey);
  }, [selectedComponentKey]);

  useEffect(() => {
    if (dimensionGroupRef.current) {
      dimensionGroupRef.current.visible = showDimensions;
    }
  }, [showDimensions]);

  if (!webglSupported) {
    return <WebGLFallbackView title="3D CAD Design Studio Fallback" visualConfig={visualConfig} />;
  }

  const tipToTipMm = Math.round(
    visualConfig.wheelbase_mm + visualConfig.propeller_diameter_in * 25.4
  );
  const estHeightMm = Math.round((0.111 + Math.max(0.078, visualConfig.gps_offset_m[1])) * 1000);

  return (
    <div className="relative w-full h-full min-h-[540px] bg-[#070B16] rounded-xl overflow-hidden border border-[#168BFF]/30">
      <div ref={containerRef} className="w-full h-full cursor-grab active:cursor-grabbing" />

      {contextLost && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#070B16]/95 text-slate-300 text-sm">
          WebGL rendering context paused — restoring 3D CAD viewport.
        </div>
      )}

      {/* Top-Left Minimal CAD Spec Bar */}
      <div className="pointer-events-none absolute top-3.5 left-3.5 flex flex-wrap items-center gap-2.5 text-xs text-slate-300 aero-hud px-3 py-1.5 rounded-md">
        <span className="font-semibold text-[#00E5FF]">{visualConfig.frame_type}-FRAME CAD</span>
        <span className="text-slate-600">|</span>
        <span className="font-mono tabular-nums">{visualConfig.wheelbase_mm} mm WB</span>
        <span className="text-slate-600">|</span>
        <span className="font-mono tabular-nums">{visualConfig.propeller_diameter_in}&quot; × {visualConfig.propeller_blades}B</span>
        {selectedComponentLabel && (
          <>
            <span className="text-slate-600">|</span>
            <span className="text-amber-300 font-medium">{selectedComponentLabel}</span>
          </>
        )}
      </div>

      {/* Top-Right CAD Measurement Overlay Box */}
      {showDimensions && (
        <div className="pointer-events-none absolute top-3.5 right-3.5 aero-hud px-3 py-2 rounded-md text-[11px] font-mono tabular-nums space-y-1">
          <div className="text-[10px] font-sans uppercase tracking-wider text-slate-400">
            CAD Dimensions
          </div>
          <div className="flex justify-between gap-4">
            <span className="text-cyan-400">Wheelbase</span>
            <span className="text-slate-100">{visualConfig.wheelbase_mm} mm</span>
          </div>
          <div className="flex justify-between gap-4">
            <span className="text-[#168BFF]">Tip-to-Tip</span>
            <span className="text-slate-100">{tipToTipMm} mm</span>
          </div>
          <div className="flex justify-between gap-4">
            <span className="text-amber-400">Overall H</span>
            <span className="text-slate-100">{estHeightMm} mm</span>
          </div>
          <div className="flex justify-between gap-4">
            <span className="text-slate-400">Arm Tube Ø</span>
            <span className="text-slate-100">{visualConfig.arm_diameter_mm} mm</span>
          </div>
        </div>
      )}

      {/* Collapsible Unified Bottom CAD Controls Dock */}
      <div className="absolute bottom-3.5 left-1/2 -translate-x-1/2 z-10 flex flex-col items-center max-w-[96%]">
        <button
          type="button"
          onClick={() => setDockCollapsed((c) => !c)}
          className="mb-1.5 flex items-center gap-1.5 px-3 py-1 text-[11px] font-medium text-slate-300 bg-[#0D1526] border border-[#1C2E4A] rounded-md hover:text-white transition-colors whitespace-nowrap"
        >
          {dockCollapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          {dockCollapsed ? 'Show CAD Controls' : 'Hide CAD Controls'}
        </button>

        {!dockCollapsed && (
          <div className="flex flex-wrap items-center justify-center gap-3 px-3.5 py-2.5 aero-hud rounded-lg text-xs">
            {/* Exploded View Slider */}
            <label className="flex items-center gap-2 text-slate-200 whitespace-nowrap">
              <Layers className="w-3.5 h-3.5 text-[#00E5FF]" />
              <span className="text-[11px] font-medium">Explode</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={explodeFactor}
                onChange={(e) => setExplodeFactor(Number(e.target.value))}
                className="w-24"
              />
              <span className="font-mono tabular-nums w-8 text-right text-[#00E5FF] text-[11px]">
                {Math.round(explodeFactor * 100)}%
              </span>
            </label>

            <div className="h-4 w-px bg-[#1C2E4A]" />

            {/* Material Finish Switcher */}
            <div className="flex items-center gap-1">
              <Palette className="w-3.5 h-3.5 text-slate-400 mr-0.5" />
              {MATERIAL_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeMaterialPreset(opt.id)}
                  className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                    materialPreset === opt.id
                      ? 'bg-[#168BFF]/20 text-[#00E5FF] border border-[#00E5FF]/40'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  <span
                    className="inline-block w-2 h-2 rounded-full"
                    style={{ backgroundColor: opt.dot }}
                  />
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="h-4 w-px bg-[#1C2E4A]" />

            {/* Wireframe + Dimensions + Rotor Spin */}
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setWireframe((w) => !w)}
                className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                  wireframe
                    ? 'bg-[#168BFF]/20 text-[#00E5FF] border border-[#00E5FF]/40'
                    : 'text-slate-400 hover:text-slate-200 border border-[#1C2E4A]'
                }`}
              >
                <Grid3x3 className="w-3 h-3" />
                Wireframe
              </button>
              <button
                type="button"
                onClick={() => setShowDimensions((d) => !d)}
                className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                  showDimensions
                    ? 'bg-[#168BFF]/20 text-[#00E5FF] border border-[#00E5FF]/40'
                    : 'text-slate-400 hover:text-slate-200 border border-[#1C2E4A]'
                }`}
              >
                <Ruler className="w-3 h-3" />
                Dims
              </button>
              <button
                type="button"
                onClick={() => setSpinTest((s) => !s)}
                className={`px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                  spinTest
                    ? 'bg-[#168BFF]/20 text-[#00E5FF] border border-[#00E5FF]/40'
                    : 'text-slate-400 hover:text-slate-200 border border-[#1C2E4A]'
                }`}
              >
                {spinTest ? 'Spin: On' : 'Spin: Off'}
              </button>
            </div>

            <div className="h-4 w-px bg-[#1C2E4A]" />

            {/* Camera View Presets */}
            <div className="flex items-center gap-1">
              <Eye className="w-3.5 h-3.5 text-slate-400 mr-0.5" />
              {(['iso', 'top', 'front', 'side', 'under'] as const).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => applyCameraPreset(preset)}
                  className={`px-2 py-1 rounded text-[11px] font-medium capitalize transition-colors whitespace-nowrap ${
                    cameraPreset === preset
                      ? 'bg-[#168BFF]/20 text-[#00E5FF] border border-[#00E5FF]/40'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                setExplodeFactor(0);
                setWireframe(false);
                applyCameraPreset('iso');
                onSelectComponent(null, null);
              }}
              className="flex items-center gap-1 px-2.5 py-1 rounded text-[11px] text-slate-200 hover:text-white border border-[#1C2E4A] transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3 h-3" />
              Reset Camera
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
