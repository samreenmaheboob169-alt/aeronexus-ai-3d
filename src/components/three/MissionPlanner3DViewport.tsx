import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RotateCcw } from 'lucide-react';
import { useGraphicsQuality } from '../../context/GraphicsContext';
import type { MissionRecord, SimulationStateSnapshot } from '../../types/aeronexus';
import { detectSoftwareWebGL, hasWebGLSupport } from './QuadcopterBuilder';
import { WebGLFallbackView } from './WebGLFallbackView';

interface MissionPlanner3DViewportProps {
  mission: MissionRecord;
  snapshot: SimulationStateSnapshot | null;
  onAddWaypoint: (x: number, z: number) => void;
}

const _proj = new THREE.Vector3();
const _groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const _hitPoint = new THREE.Vector3();

export function MissionPlanner3DViewport({
  mission,
  snapshot,
  onAddWaypoint,
}: MissionPlanner3DViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const labelRefs = useRef<Array<HTMLDivElement | null>>([]);
  const graphics = useGraphicsQuality();
  const [webglSupported] = useState(() => hasWebGLSupport());

  const missionRef = useRef(mission);
  missionRef.current = mission;
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const onAddRef = useRef(onAddWaypoint);
  onAddRef.current = onAddWaypoint;

  const dynamicGroupRef = useRef<THREE.Group | null>(null);
  const droneMarkerRef = useRef<THREE.Mesh | null>(null);
  const resetCamRef = useRef<(() => void) | null>(null);

  // Mount Three.js 3D Terrain Mission Scene
  useEffect(() => {
    if (!webglSupported) return;
    const container = containerRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = container.clientWidth || 720;
    const height = container.clientHeight || 500;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#070B16');
    scene.fog = new THREE.Fog('#070B16', 120, 320);

    const camera = new THREE.PerspectiveCamera(46, width / height, 0.5, 520);
    camera.position.set(78, 68, -92);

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
    renderer.toneMappingExposure = 1.15;
    container.appendChild(renderer.domElement);

    scene.add(new THREE.HemisphereLight(0x93c5fd, 0x0a1324, 1.0));
    const dirLight = new THREE.DirectionalLight(0xe0f2fe, 1.45);
    dirLight.position.set(60, 95, 50);
    scene.add(dirLight);

    // 3D Sculpted Topographic Terrain with vertex elevation shading
    const terrainGeo = new THREE.PlaneGeometry(320, 320, 56, 56);
    terrainGeo.rotateX(-Math.PI / 2);
    const pos = terrainGeo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const cFlat = new THREE.Color('#0B1426');
    const cHill = new THREE.Color('#142848');
    const cPeak = new THREE.Color('#1E3F6E');
    const cTmp = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const dist = Math.hypot(x, z);
      let y = -0.05;
      if (dist > 78) {
        const blend = Math.min(1, (dist - 78) / 55);
        y =
          (Math.sin(x * 0.045) * Math.cos(z * 0.042) * 11 +
            Math.cos((x - z) * 0.03) * 6.5 +
            5.5) *
          blend;
      }
      pos.setY(i, Math.max(-0.05, y));
      const hNorm = Math.max(0, Math.min(1, y / 18));
      if (hNorm < 0.5) cTmp.copy(cFlat).lerp(cHill, hNorm * 2);
      else cTmp.copy(cHill).lerp(cPeak, (hNorm - 0.5) * 2);
      colors[i * 3] = cTmp.r;
      colors[i * 3 + 1] = cTmp.g;
      colors[i * 3 + 2] = cTmp.b;
    }
    terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    terrainGeo.computeVertexNormals();

    const terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.9,
      metalness: 0.08,
    });
    scene.add(new THREE.Mesh(terrainGeo, terrainMat));

    const grid = new THREE.GridHelper(220, 44, 0x1b3d6d, 0x0f1f38);
    grid.position.y = 0.02;
    scene.add(grid);

    // Home Launch Pad Marker
    const padGeo = new THREE.RingGeometry(1.6, 2.2, 40);
    const padMat = new THREE.MeshBasicMaterial({ color: 0x00e5ff, side: THREE.DoubleSide });
    const pad = new THREE.Mesh(padGeo, padMat);
    pad.rotation.x = -Math.PI / 2;
    pad.position.y = 0.05;
    scene.add(pad);

    // Dynamic Mission Group (Waypoints, Trajectory, Geofence, Obstacles)
    const dynamicGroup = new THREE.Group();
    dynamicGroupRef.current = dynamicGroup;
    scene.add(dynamicGroup);

    // Live Digital Twin Position Marker
    const droneGeo = new THREE.OctahedronGeometry(1.3, 0);
    const droneMat = new THREE.MeshStandardMaterial({
      color: 0x10b981,
      emissive: 0x10b981,
      emissiveIntensity: 0.65,
    });
    const droneMarker = new THREE.Mesh(droneGeo, droneMat);
    droneMarker.visible = false;
    droneMarkerRef.current = droneMarker;
    scene.add(droneMarker);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.maxPolarAngle = Math.PI * 0.48;
    controls.minDistance = 18;
    controls.maxDistance = 240;

    resetCamRef.current = () => {
      camera.position.set(78, 68, -92);
      controls.target.set(0, 6, 0);
    };

    // Click on 3D ground plane to add a new waypoint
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
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      if (raycaster.ray.intersectPlane(_groundPlane, _hitPoint)) {
        const limit = Math.max(115, missionRef.current.geofence_radius_m * 1.15);
        if (Math.abs(_hitPoint.x) <= limit && Math.abs(_hitPoint.z) <= limit) {
          onAddRef.current(Number(_hitPoint.x.toFixed(1)), Number(_hitPoint.z.toFixed(1)));
        }
      }
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    let frameId = 0;
    let disposed = false;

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

      const snap = snapshotRef.current;
      if (snap && droneMarkerRef.current) {
        droneMarkerRef.current.visible = true;
        droneMarkerRef.current.position.set(snap.position.x, Math.max(0.8, snap.position.y), snap.position.z);
        droneMarkerRef.current.rotation.y += 0.04;
      }

      controls.update();
      renderer.render(scene, camera);

      // Update projected 2D HTML altitude labels smoothly without React re-renders
      const w = container.clientWidth || 720;
      const h = container.clientHeight || 500;
      const wps = missionRef.current.waypoints;
      for (let i = 0; i < wps.length; i++) {
        const el = labelRefs.current[i];
        if (!el) continue;
        _proj.set(wps[i].x, wps[i].altitude_m + 2.2, wps[i].z);
        _proj.project(camera);
        if (_proj.z > 1) {
          el.style.opacity = '0';
        } else {
          const sx = (_proj.x * 0.5 + 0.5) * w;
          const sy = (-_proj.y * 0.5 + 0.5) * h;
          el.style.opacity = '1';
          el.style.transform = `translate3d(${sx}px, ${sy}px, 0) translate(-50%, -100%)`;
        }
      }

      if (isSoftwareGl) afterDraw(tick);
      else frameId = requestAnimationFrame(tick);
    };

    const ro = new ResizeObserver(() => {
      if (!container || disposed) return;
      const w = container.clientWidth || 720;
      const h = container.clientHeight || 500;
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
      terrainGeo.dispose();
      terrainMat.dispose();
      padGeo.dispose();
      padMat.dispose();
      droneGeo.dispose();
      droneMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [webglSupported, graphics.quality, graphics.antialiasEnabled, graphics.pixelRatioCap]);

  // Rebuild 3D Waypoints, Trajectory Corridor, Geofence Cylinder & Obstacles when mission edits occur
  useEffect(() => {
    const group = dynamicGroupRef.current;
    if (!group) return;
    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
      if ((child as THREE.Mesh).geometry) (child as THREE.Mesh).geometry.dispose();
    }

    // Geofence translucent cylinder + ceiling ring
    const fenceRadius = Math.max(20, mission.geofence_radius_m);
    const maxAlt = Math.max(10, mission.max_altitude_m);

    const fenceWall = new THREE.Mesh(
      new THREE.CylinderGeometry(fenceRadius, fenceRadius, maxAlt, 64, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.055,
        depthWrite: false,
      })
    );
    fenceWall.position.y = maxAlt / 2;
    group.add(fenceWall);

    const baseRing = new THREE.Mesh(
      new THREE.RingGeometry(fenceRadius - 0.35, fenceRadius + 0.35, 72),
      new THREE.MeshBasicMaterial({ color: 0xf59e0b, side: THREE.DoubleSide, transparent: true, opacity: 0.65 })
    );
    baseRing.rotation.x = -Math.PI / 2;
    baseRing.position.y = 0.08;
    group.add(baseRing);

    const topRing = new THREE.Mesh(
      new THREE.RingGeometry(fenceRadius - 0.25, fenceRadius + 0.25, 72),
      new THREE.MeshBasicMaterial({ color: 0xf59e0b, side: THREE.DoubleSide, transparent: true, opacity: 0.3 })
    );
    topRing.rotation.x = -Math.PI / 2;
    topRing.position.y = maxAlt;
    group.add(topRing);

    // Obstacles
    for (const obs of mission.obstacles) {
      const cyl = new THREE.Mesh(
        new THREE.CylinderGeometry(obs.radius_m, obs.radius_m, obs.height_m, 28),
        new THREE.MeshStandardMaterial({
          color: 0xef4444,
          emissive: 0x991b1b,
          emissiveIntensity: 0.35,
          transparent: true,
          opacity: 0.32,
          roughness: 0.55,
        })
      );
      cyl.position.set(obs.x, obs.height_m / 2, obs.z);
      group.add(cyl);

      const obsRing = new THREE.Mesh(
        new THREE.RingGeometry(obs.radius_m - 0.2, obs.radius_m + 0.25, 32),
        new THREE.MeshBasicMaterial({ color: 0xf43f5e, side: THREE.DoubleSide })
      );
      obsRing.rotation.x = -Math.PI / 2;
      obsRing.position.set(obs.x, 0.12, obs.z);
      group.add(obsRing);
    }

    // Waypoints & 3D Trajectory Tube
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < mission.waypoints.length; i++) {
      const wp = mission.waypoints[i];
      const p = new THREE.Vector3(wp.x, wp.altitude_m, wp.z);
      pts.push(p);

      const orb = new THREE.Mesh(
        new THREE.SphereGeometry(1.1, 16, 16),
        new THREE.MeshStandardMaterial({
          color: 0x00e5ff,
          emissive: 0x168bff,
          emissiveIntensity: 0.75,
        })
      );
      orb.position.copy(p);
      group.add(orb);

      // Ground drop pin + vertical stem
      const stemGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(wp.x, 0.08, wp.z),
        p,
      ]);
      group.add(
        new THREE.Line(
          stemGeo,
          new THREE.LineBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.5 })
        )
      );

      const groundPin = new THREE.Mesh(
        new THREE.RingGeometry(0.6, 1.0, 20),
        new THREE.MeshBasicMaterial({ color: 0x168bff, side: THREE.DoubleSide })
      );
      groundPin.rotation.x = -Math.PI / 2;
      groundPin.position.set(wp.x, 0.1, wp.z);
      group.add(groundPin);
    }

    if (pts.length >= 2) {
      const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.15);
      const tubeGeo = new THREE.TubeGeometry(curve, Math.max(24, pts.length * 16), 0.28, 8, false);
      const tubeMat = new THREE.MeshBasicMaterial({
        color: 0x00e5ff,
        transparent: true,
        opacity: 0.85,
      });
      group.add(new THREE.Mesh(tubeGeo, tubeMat));
    }
  }, [mission]);

  if (!webglSupported) {
    return <WebGLFallbackView title="3D Terrain Mission Planner Fallback" />;
  }

  return (
    <div className="relative w-full h-full min-h-[480px] bg-[#070B16] rounded-lg overflow-hidden border border-[#168BFF]/30">
      <div ref={containerRef} className="w-full h-full cursor-crosshair" />

      {/* Projected 3D Waypoint Altitude Labels */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {mission.waypoints.map((wp, idx) => (
          <div
            key={`${idx}-${wp.x}-${wp.z}`}
            ref={(el) => {
              labelRefs.current[idx] = el;
            }}
            style={{ opacity: 0 }}
            className="absolute top-0 left-0 px-2 py-0.5 rounded bg-[#070B16]/90 border border-[#00E5FF]/45 text-[10px] font-mono text-[#00E5FF] whitespace-nowrap"
          >
            WP{idx + 1} · {wp.altitude_m}m
          </div>
        ))}
      </div>

      {/* Top-Left 3D Interaction Hint */}
      <div className="pointer-events-none absolute top-3 left-3 aero-hud px-3 py-1.5 rounded-md text-[11px] text-slate-300">
        Click 3D terrain to drop waypoint · Drag to orbit · Scroll to zoom
      </div>

      {/* Bottom-Right Reset Camera */}
      <button
        type="button"
        onClick={() => resetCamRef.current?.()}
        className="absolute bottom-3 right-3 flex items-center gap-1.5 px-2.5 py-1.5 rounded-md aero-hud text-[11px] text-slate-200 hover:text-white transition-colors"
      >
        <RotateCcw className="w-3 h-3 text-[#00E5FF]" />
        Reset 3D View
      </button>
    </div>
  );
}
