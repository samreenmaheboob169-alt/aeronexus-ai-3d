import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Layers, RotateCcw, RefreshCw } from 'lucide-react';
import { useGraphicsQuality } from '../../context/GraphicsContext';
import type { SimulationStateSnapshot } from '../../types/aeronexus';
import {
  buildQuadcopterAssembly,
  createContactShadowTexture,
  detectSoftwareWebGL,
  hasWebGLSupport,
  type QuadcopterAssemblyHandles,
  type QuadcopterVisualConfig,
} from './QuadcopterBuilder';
import { WebGLFallbackView } from './WebGLFallbackView';

interface HeroQuadcopterViewportProps {
  visualConfig: QuadcopterVisualConfig;
  telemetry: SimulationStateSnapshot | null;
  onSelectSubsystem?: (key: string | null, label: string | null) => void;
}

const _camResetPos = new THREE.Vector3(1.55, 0.92, 1.65);
const _camResetTarget = new THREE.Vector3(0, 0.3, 0);

export function HeroQuadcopterViewport({
  visualConfig,
  telemetry,
  onSelectSubsystem,
}: HeroQuadcopterViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const graphics = useGraphicsQuality();
  const [webglSupported] = useState(() => hasWebGLSupport());
  const [autoRotate, setAutoRotate] = useState(true);
  const [explodePreview, setExplodePreview] = useState(false);
  const [selectedLabel, setSelectedLabel] = useState<string | null>(null);

  const telemetryRef = useRef(telemetry);
  telemetryRef.current = telemetry;
  const autoRotateRef = useRef(autoRotate);
  autoRotateRef.current = autoRotate;
  const explodeTargetRef = useRef(0);
  explodeTargetRef.current = explodePreview ? 0.85 : 0;
  const onSelectRef = useRef(onSelectSubsystem);
  onSelectRef.current = onSelectSubsystem;

  const sceneRef = useRef<THREE.Scene | null>(null);
  const droneRef = useRef<QuadcopterAssemblyHandles | null>(null);
  const maxAnisoRef = useRef(4);
  const resetCamRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!webglSupported) return;
    const container = containerRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = container.clientWidth || 960;
    const height = container.clientHeight || 580;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#070B16');
    scene.fog = new THREE.Fog('#070B16', 5.2, 14.0);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.05, 60);
    camera.position.copy(_camResetPos);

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
    renderer.toneMappingExposure = 1.2;
    renderer.shadowMap.enabled = !isSoftwareGl && graphics.shadowsEnabled;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    maxAnisoRef.current = renderer.capabilities.getMaxAnisotropy();

    container.appendChild(renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    // Cinematic Aerospace Laboratory 3-Point Lighting Rig
    scene.add(new THREE.HemisphereLight(0x8bc9ff, 0x08101f, 0.9));

    const keyLight = new THREE.DirectionalLight(0xfff5e8, 2.0);
    keyLight.position.set(3.2, 4.8, 2.6);
    keyLight.castShadow = !isSoftwareGl && graphics.shadowsEnabled;
    keyLight.shadow.mapSize.set(graphics.shadowMapSize, graphics.shadowMapSize);
    keyLight.shadow.camera.left = -2.0;
    keyLight.shadow.camera.right = 2.0;
    keyLight.shadow.camera.top = 2.0;
    keyLight.shadow.camera.bottom = -2.0;
    keyLight.shadow.bias = -0.0005;
    scene.add(keyLight);

    const rimCyan = new THREE.DirectionalLight(0x00e5ff, 1.35);
    rimCyan.position.set(-3.2, 2.2, -2.8);
    scene.add(rimCyan);

    const underFill = new THREE.PointLight(0x168bff, 0.85, 6);
    underFill.position.set(0, 0.12, 0.4);
    scene.add(underFill);

    // Subtle Aerospace Holo Platform + Metric Grid + Concentric Calibration Rings
    const grid = new THREE.GridHelper(10, 32, 0x16345d, 0x0c182c);
    grid.position.y = 0;
    scene.add(grid);

    const ringOuterGeo = new THREE.RingGeometry(1.12, 1.145, 72);
    const ringOuterMat = new THREE.MeshBasicMaterial({
      color: 0x168bff,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.42,
    });
    const ringOuter = new THREE.Mesh(ringOuterGeo, ringOuterMat);
    ringOuter.rotation.x = -Math.PI / 2;
    ringOuter.position.y = 0.004;
    scene.add(ringOuter);

    const ringInnerGeo = new THREE.RingGeometry(0.76, 0.775, 64);
    const ringInnerMat = new THREE.MeshBasicMaterial({
      color: 0x00e5ff,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.35,
    });
    const ringInner = new THREE.Mesh(ringInnerGeo, ringInnerMat);
    ringInner.rotation.x = -Math.PI / 2;
    ringInner.position.y = 0.005;
    scene.add(ringInner);

    const shadowTex = createContactShadowTexture();
    const shadowPlaneGeo = new THREE.PlaneGeometry(1.9, 1.9);
    const shadowPlaneMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.65,
    });
    const shadowPlane = new THREE.Mesh(shadowPlaneGeo, shadowPlaneMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = 0.003;
    scene.add(shadowPlane);

    // Smooth OrbitControls (mouse rotate, zoom, pan)
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(_camResetTarget);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.enablePan = true;
    controls.minDistance = 0.85;
    controls.maxDistance = 4.6;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.autoRotateSpeed = 0.9;

    let resetAnimating = false;
    controls.addEventListener('start', () => {
      resetAnimating = false;
    });

    resetCamRef.current = () => {
      resetAnimating = true;
    };

    // Raycasting for component click highlight
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };

    const onPointerUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return;
      if (!droneRef.current) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(droneRef.current.clickables, false);
      if (hits.length > 0) {
        const key = String(hits[0].object.userData.componentKey || 'frame');
        const label = String(hits[0].object.userData.componentLabel || 'Airframe Subsystem');
        droneRef.current.setHighlightedKey(key);
        setSelectedLabel(label);
        onSelectRef.current?.(key, label);
      } else {
        droneRef.current.setHighlightedKey(null);
        setSelectedLabel(null);
        onSelectRef.current?.(null, null);
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    let frameId = 0;
    let disposed = false;
    let lastTime = performance.now();
    let elapsed = 0;
    let explodeCurrent = 0;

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
      elapsed += dt;

      controls.autoRotate = autoRotateRef.current && !resetAnimating;

      if (resetAnimating) {
        const a = 1 - Math.exp(-7 * dt);
        camera.position.lerp(_camResetPos, a);
        controls.target.lerp(_camResetTarget, a);
        if (camera.position.distanceTo(_camResetPos) < 0.015) {
          resetAnimating = false;
        }
      }

      explodeCurrent = THREE.MathUtils.damp(explodeCurrent, explodeTargetRef.current, 6.5, dt);

      if (droneRef.current) {
        // Gentle hover levitation & micro-attitude response from live telemetry
        const snap = telemetryRef.current;
        const hoverY = 0.08 + Math.sin(elapsed * 1.9) * 0.018;
        droneRef.current.root.position.y = hoverY;

        if (snap && snap.armed) {
          droneRef.current.root.rotation.x = THREE.MathUtils.damp(
            droneRef.current.root.rotation.x,
            (snap.attitude_deg.pitch * Math.PI) / 180,
            6,
            dt
          );
          droneRef.current.root.rotation.z = THREE.MathUtils.damp(
            droneRef.current.root.rotation.z,
            (snap.attitude_deg.roll * Math.PI) / 180,
            6,
            dt
          );
        } else {
          droneRef.current.root.rotation.x = Math.sin(elapsed * 0.9) * 0.025;
          droneRef.current.root.rotation.z = Math.cos(elapsed * 0.75) * 0.025;
        }

        for (const part of droneRef.current.explodableParts) {
          part.obj.position
            .copy(part.basePos)
            .addScaledVector(part.explodeOffset, explodeCurrent);
        }

        droneRef.current.propellers.forEach((prop, idx) => {
          const rpm = snap?.armed ? snap.motor_rpm[idx] ?? 4200 : 2800;
          const dir = Number(prop.userData.spinDir || 1);
          const speed = Math.min(44, Math.max(10, (rpm / 5500) * 26));
          prop.rotation.y += dir * speed * dt;
        });
      }

      ringInner.rotation.z = elapsed * 0.12;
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
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      droneRef.current?.dispose();
      ringOuterGeo.dispose();
      ringOuterMat.dispose();
      ringInnerGeo.dispose();
      ringInnerMat.dispose();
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

  // Rebuild hero drone assembly whenever active UAV config updates
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    if (droneRef.current) {
      scene.remove(droneRef.current.root);
      droneRef.current.dispose();
    }
    const assembly = buildQuadcopterAssembly(visualConfig, maxAnisoRef.current, 2.35);
    droneRef.current = assembly;
    scene.add(assembly.root);
  }, [visualConfig]);

  if (!webglSupported) {
    return <WebGLFallbackView title="AeroNexus 3D Digital Twin Showcase" visualConfig={visualConfig} />;
  }

  return (
    <div className="relative w-full h-full bg-[#070B16] overflow-hidden">
      <div ref={containerRef} className="w-full h-full cursor-grab active:cursor-grabbing" />

      {/* Selected Component Readout (Top-Center, non-occluding) */}
      {selectedLabel && (
        <div className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 z-10 px-3.5 py-1.5 rounded-md aero-hud text-xs text-cyan-300 font-mono whitespace-nowrap">
          INSPECTING · {selectedLabel}
        </div>
      )}

      {/* Subtle Bottom-Center 3D Interaction Bar */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-10 flex items-center gap-2 px-3 py-1.5 rounded-lg aero-hud text-[11px]">
        <button
          type="button"
          onClick={() => setAutoRotate((r) => !r)}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded transition-colors whitespace-nowrap ${
            autoRotate
              ? 'bg-[#168BFF]/20 text-[#00E5FF] border border-[#00E5FF]/40'
              : 'text-slate-400 hover:text-white border border-transparent'
          }`}
        >
          <RefreshCw className="w-3 h-3" />
          Orbit {autoRotate ? 'Auto' : 'Manual'}
        </button>

        <button
          type="button"
          onClick={() => setExplodePreview((e) => !e)}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded transition-colors whitespace-nowrap ${
            explodePreview
              ? 'bg-[#168BFF]/20 text-[#00E5FF] border border-[#00E5FF]/40'
              : 'text-slate-400 hover:text-white border border-transparent'
          }`}
        >
          <Layers className="w-3 h-3" />
          {explodePreview ? 'Assembled View' : 'Explode Preview'}
        </button>

        <button
          type="button"
          onClick={() => {
            setExplodePreview(false);
            droneRef.current?.setHighlightedKey(null);
            setSelectedLabel(null);
            resetCamRef.current?.();
          }}
          className="flex items-center gap-1 px-2 py-1 rounded text-slate-300 hover:text-white border border-[#1C2E4A] transition-colors whitespace-nowrap"
        >
          <RotateCcw className="w-3 h-3" />
          Reset
        </button>
      </div>
    </div>
  );
}
