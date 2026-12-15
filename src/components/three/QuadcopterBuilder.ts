import * as THREE from 'three';
import type { DroneDesignRecord } from '../../types/aeronexus';

export type QuadcopterMaterialPreset = 'carbon' | 'titanium' | 'stealth' | 'aerospace';

export type QuadcopterSubsystemKey =
  | 'frame'
  | 'arms'
  | 'motors'
  | 'propellers'
  | 'escs'
  | 'battery'
  | 'flight_controller'
  | 'sensors'
  | 'gps'
  | 'camera'
  | 'payload';

export interface QuadcopterVisualConfig {
  frame_type: 'X' | 'PLUS';
  wheelbase_mm: number;
  arm_diameter_mm: number;
  propeller_diameter_in: number;
  propeller_blades: number;
  payload_mass_g: number;
  camera_enabled: boolean;
  gps_offset_m: [number, number, number];
  camera_offset_m: [number, number, number];
  payload_offset_m: [number, number, number];
  material_preset?: QuadcopterMaterialPreset;
}

export interface QuadcopterAssemblyHandles {
  root: THREE.Group;
  propellers: THREE.Group[];
  explodableParts: Array<{
    key: QuadcopterSubsystemKey;
    obj: THREE.Object3D;
    basePos: THREE.Vector3;
    explodeOffset: THREE.Vector3;
  }>;
  subsystemGroups: Record<QuadcopterSubsystemKey, THREE.Object3D[]>;
  clickables: THREE.Object3D[];
  dimensions: {
    armLengthM: number;
    propRadiusM: number;
    totalSpanM: number;
    heightM: number;
  };
  setWireframe: (enabled: boolean) => void;
  setVisibility: (visibility: Partial<Record<QuadcopterSubsystemKey, boolean>>) => void;
  setHighlightedKey: (key: string | null) => void;
  dispose: () => void;
}

export function hasWebGLSupport(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

export function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createCarbonWeaveTexture(maxAnisotropy: number, preset: QuadcopterMaterialPreset): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const palette =
    preset === 'aerospace'
      ? { bg: '#d8e2ef', a0: '#e8eff7', a1: '#f8fafc', b0: '#cbd5e1', b1: '#dce5f0' }
      : preset === 'titanium'
      ? { bg: '#38465a', a0: '#4e607a', a1: '#647996', b0: '#2d3a4c', b1: '#3f5066' }
      : preset === 'stealth'
      ? { bg: '#0c1018', a0: '#131924', a1: '#1a2230', b0: '#0a0d14', b1: '#111621' }
      : { bg: '#131a26', a0: '#1d2738', a1: '#2d3a52', b0: '#101520', b1: '#1b2434' };

  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, size, size);

  const cell = 16;
  for (let y = 0; y < size; y += cell) {
    for (let x = 0; x < size; x += cell) {
      const even = ((x / cell + y / cell) & 1) === 0;
      const grad = ctx.createLinearGradient(x, y, x + cell, y + cell);
      if (even) {
        grad.addColorStop(0, palette.a0);
        grad.addColorStop(0.5, palette.a1);
        grad.addColorStop(1, palette.bg);
      } else {
        grad.addColorStop(0, palette.b0);
        grad.addColorStop(0.5, palette.b1);
        grad.addColorStop(1, palette.bg);
      }
      ctx.fillStyle = grad;
      ctx.fillRect(x + 1, y + 1, cell - 2, cell - 2);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 10, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0, 12, 28, 0.65)');
  grad.addColorStop(0.55, 'rgba(0, 12, 28, 0.25)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function tagSelectable(
  obj: THREE.Object3D,
  componentKey: QuadcopterSubsystemKey,
  label: string,
  clickables: THREE.Object3D[],
  subsystemGroups: Record<QuadcopterSubsystemKey, THREE.Object3D[]>
) {
  subsystemGroups[componentKey].push(obj);
  obj.traverse((child) => {
    child.userData.componentKey = componentKey;
    child.userData.componentLabel = label;
    if ((child as THREE.Mesh).isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
      clickables.push(child);
    }
  });
}

export function buildQuadcopterVisualConfig(
  design: DroneDesignRecord,
  propDiaIn = 10,
  propBlades = 2,
  materialPreset: QuadcopterMaterialPreset = 'carbon'
): QuadcopterVisualConfig {
  return {
    frame_type: design.frame_type,
    wheelbase_mm: design.wheelbase_mm,
    arm_diameter_mm: design.arm_diameter_mm,
    propeller_diameter_in: propDiaIn,
    propeller_blades: propBlades,
    payload_mass_g: design.payload_mass_g,
    camera_enabled: design.sensor_placement.camera_enabled,
    gps_offset_m: design.sensor_placement.gps_offset_m,
    camera_offset_m: design.sensor_placement.camera_offset_m,
    payload_offset_m: design.sensor_placement.payload_offset_m,
    material_preset: materialPreset,
  };
}

/**
 * Builds a high-fidelity aerospace procedural quadcopter assembly in meters (1 unit = 1 m).
 * Supports 11 separable subsystems, PBR material presets, wireframe toggle, per-part visibility,
 * and interactive emissive selection highlighting.
 */
export function buildQuadcopterAssembly(
  cfg: QuadcopterVisualConfig,
  maxAnisotropy = 4,
  scaleMultiplier = 1.0
): QuadcopterAssemblyHandles {
  const preset: QuadcopterMaterialPreset = cfg.material_preset ?? 'carbon';
  const root = new THREE.Group();
  const propellers: THREE.Group[] = [];
  const explodableParts: QuadcopterAssemblyHandles['explodableParts'] = [];
  const clickables: THREE.Object3D[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  const subsystemGroups: Record<QuadcopterSubsystemKey, THREE.Object3D[]> = {
    frame: [],
    arms: [],
    motors: [],
    propellers: [],
    escs: [],
    battery: [],
    flight_controller: [],
    sensors: [],
    gps: [],
    camera: [],
    payload: [],
  };

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const carbonTex = createCarbonWeaveTexture(maxAnisotropy, preset);
  textures.push(carbonTex);

  // Calibrated PBR Materials by aerospace finish preset
  const primaryMetalColor =
    preset === 'aerospace'
      ? 0xf59e0b
      : preset === 'titanium'
      ? 0x00e5ff
      : preset === 'stealth'
      ? 0x334155
      : 0x168bff;

  const carbonMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: carbonTex,
      color: preset === 'aerospace' ? 0xf1f5f9 : preset === 'titanium' ? 0xcbd5e1 : 0xdbe4f0,
      roughness: preset === 'aerospace' ? 0.28 : preset === 'stealth' ? 0.64 : 0.38,
      metalness: preset === 'titanium' ? 0.72 : preset === 'aerospace' ? 0.14 : 0.26,
    })
  );
  const aluminumMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: primaryMetalColor,
      roughness: 0.2,
      metalness: 0.88,
    })
  );
  const titaniumMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: preset === 'stealth' ? 0x64748b : 0xb8c7da,
      roughness: 0.22,
      metalness: 0.9,
    })
  );
  const copperMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xd97706,
      roughness: 0.28,
      metalness: 0.92,
    })
  );
  const pcbMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x0b3d30,
      roughness: 0.5,
      metalness: 0.18,
    })
  );
  const batteryMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: preset === 'aerospace' ? 0x1e293b : 0x151e30,
      roughness: 0.66,
      metalness: 0.12,
    })
  );
  const accentCyanMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x00e5ff,
      emissive: 0x00e5ff,
      emissiveIntensity: 0.35,
      roughness: 0.32,
      metalness: 0.2,
    })
  );
  const accentAmberMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xd97706,
      emissiveIntensity: 0.22,
      roughness: 0.35,
      metalness: 0.22,
    })
  );
  const navGreenMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x10b981,
      emissive: 0x10b981,
      emissiveIntensity: 0.75,
      roughness: 0.25,
    })
  );
  const navRedMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf43f5e,
      emissive: 0xf43f5e,
      emissiveIntensity: 0.75,
      roughness: 0.25,
    })
  );
  const propBladeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: preset === 'aerospace' ? 0x1e293b : 0x121926,
      roughness: 0.3,
      metalness: 0.22,
    })
  );
  const lensGlassMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x0ea5e9,
      roughness: 0.06,
      metalness: 0.15,
      clearcoat: 1.0,
      reflectivity: 0.95,
    })
  );
  const gpsDomeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.44,
      metalness: 0.08,
    })
  );

  // Dimensions in meters
  const armLengthM = Math.max(0.11, cfg.wheelbase_mm / 2000);
  const armRadiusM = Math.max(0.0045, (cfg.arm_diameter_mm / 1000) * 0.46);
  const hubRadiusM = Math.min(0.108, Math.max(0.06, armLengthM * 0.31));
  const propRadiusM = (cfg.propeller_diameter_in * 0.0254) / 2;

  // 1. CENTRAL HUB (Upper & Lower Beveled Octagonal Decks + CNC Standoffs + Landing Gear)
  const frameGroup = new THREE.Group();
  const octShape = new THREE.Shape();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4 + Math.PI / 8;
    const px = Math.cos(a) * hubRadiusM;
    const py = Math.sin(a) * hubRadiusM;
    if (i === 0) octShape.moveTo(px, py);
    else octShape.lineTo(px, py);
  }
  octShape.closePath();

  const plateGeo = trackGeo(
    new THREE.ExtrudeGeometry(octShape, {
      depth: 0.0042,
      bevelEnabled: true,
      bevelThickness: 0.0014,
      bevelSize: 0.0016,
      bevelSegments: 2,
    })
  );
  plateGeo.rotateX(Math.PI / 2);

  const lowerPlate = new THREE.Mesh(plateGeo, carbonMat);
  lowerPlate.position.y = -0.013;
  const upperPlate = new THREE.Mesh(plateGeo, carbonMat);
  upperPlate.position.y = 0.024;
  frameGroup.add(lowerPlate, upperPlate);

  // Trim collar ring on upper deck
  const deckCollar = new THREE.Mesh(
    trackGeo(new THREE.RingGeometry(hubRadiusM * 0.62, hubRadiusM * 0.69, 32)),
    aluminumMat
  );
  deckCollar.rotation.x = -Math.PI / 2;
  deckCollar.position.y = 0.0256;
  frameGroup.add(deckCollar);

  // 8 CNC Titanium Standoffs
  const standoffGeo = trackGeo(new THREE.CylinderGeometry(0.0034, 0.0034, 0.035, 10));
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4 + Math.PI / 8;
    const st = new THREE.Mesh(standoffGeo, titaniumMat);
    st.position.set(Math.cos(a) * hubRadiusM * 0.82, 0.005, Math.sin(a) * hubRadiusM * 0.82);
    frameGroup.add(st);
  }

  // Forward Nose Orientation Arrow Indicator (+Z Forward) & Rear Beacon
  const noseGeo = trackGeo(new THREE.ConeGeometry(0.012, 0.026, 4));
  noseGeo.rotateX(Math.PI / 2);
  const noseIndicator = new THREE.Mesh(noseGeo, accentCyanMat);
  noseIndicator.position.set(0, 0.027, hubRadiusM * 0.84);
  frameGroup.add(noseIndicator);

  const rearBeacon = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.028, 0.006, 0.006)), navRedMat);
  rearBeacon.position.set(0, 0.006, -hubRadiusM * 0.94);
  frameGroup.add(rearBeacon);

  // Landing Gear Skids (T-shaped carbon struts + rubber foot pads)
  const legHeight = 0.098;
  const legSpreadX = hubRadiusM * 0.94;
  const skidLength = hubRadiusM * 2.25;
  const strutGeo = trackGeo(new THREE.CylinderGeometry(0.0042, 0.0042, legHeight, 10));
  const skidGeo = trackGeo(new THREE.CylinderGeometry(0.005, 0.005, skidLength, 12));
  skidGeo.rotateX(Math.PI / 2);
  const padCapGeo = trackGeo(new THREE.CylinderGeometry(0.0068, 0.0068, 0.016, 10));
  padCapGeo.rotateX(Math.PI / 2);

  for (const side of [-1, 1]) {
    for (const zOff of [-hubRadiusM * 0.45, hubRadiusM * 0.45]) {
      const strut = new THREE.Mesh(strutGeo, carbonMat);
      strut.position.set(side * legSpreadX * 0.88, -0.013 - legHeight / 2, zOff);
      strut.rotation.z = side * 0.18;
      frameGroup.add(strut);
    }
    const skid = new THREE.Mesh(skidGeo, carbonMat);
    skid.position.set(side * (legSpreadX + 0.006), -0.013 - legHeight + 0.005, 0);
    frameGroup.add(skid);

    for (const endZ of [-skidLength * 0.47, skidLength * 0.47]) {
      const cap = new THREE.Mesh(padCapGeo, aluminumMat);
      cap.position.set(side * (legSpreadX + 0.006), -0.013 - legHeight + 0.005, endZ);
      frameGroup.add(cap);
    }
  }

  tagSelectable(frameGroup, 'frame', 'Carbon Fiber Frame & Landing Gear', clickables, subsystemGroups);
  root.add(frameGroup);
  explodableParts.push({
    key: 'frame',
    obj: frameGroup,
    basePos: frameGroup.position.clone(),
    explodeOffset: new THREE.Vector3(0, -0.025, 0),
  });

  // 2. FOUR ARMS + ESCs + BRUSHLESS MOTORS + PROPELLERS
  const armAngles =
    cfg.frame_type === 'X'
      ? [
          { idx: 1, angle: Math.PI / 4, ccw: true, front: true },
          { idx: 2, angle: (5 * Math.PI) / 4, ccw: true, front: false },
          { idx: 3, angle: (3 * Math.PI) / 4, ccw: false, front: true },
          { idx: 4, angle: (7 * Math.PI) / 4, ccw: false, front: false },
        ]
      : [
          { idx: 1, angle: Math.PI / 2, ccw: true, front: true },
          { idx: 2, angle: (3 * Math.PI) / 2, ccw: true, front: false },
          { idx: 3, angle: Math.PI, ccw: false, front: false },
          { idx: 4, angle: 0, ccw: false, front: false },
        ];

  const armSpan = Math.max(0.06, armLengthM - hubRadiusM * 0.55);
  const armGeo = trackGeo(new THREE.CylinderGeometry(armRadiusM, armRadiusM, armSpan, 16));
  const clampGeo = trackGeo(new THREE.BoxGeometry(armRadiusM * 3.1, armRadiusM * 2.5, 0.022));
  const motorMountGeo = trackGeo(new THREE.CylinderGeometry(0.024, 0.022, 0.007, 18));
  const statorGeo = trackGeo(new THREE.CylinderGeometry(0.0165, 0.0165, 0.016, 18));
  const bellGeo = trackGeo(new THREE.CylinderGeometry(0.0205, 0.0205, 0.018, 22));
  const bellCapGeo = trackGeo(new THREE.CylinderGeometry(0.015, 0.0205, 0.005, 22));
  const shaftGeo = trackGeo(new THREE.CylinderGeometry(0.0042, 0.0042, 0.016, 12));
  const escGeo = trackGeo(new THREE.BoxGeometry(0.038, 0.0085, 0.02));
  const ledPodGeo = trackGeo(new THREE.BoxGeometry(0.014, 0.006, 0.008));

  // Tapered airfoil propeller blade geometry
  const bladeShape = new THREE.Shape();
  bladeShape.moveTo(0, -0.0045);
  bladeShape.quadraticCurveTo(propRadiusM * 0.45, -0.015, propRadiusM * 0.94, -0.006);
  bladeShape.quadraticCurveTo(propRadiusM, 0, propRadiusM * 0.94, 0.0055);
  bladeShape.quadraticCurveTo(propRadiusM * 0.42, 0.013, 0, 0.0045);
  bladeShape.closePath();
  const bladeGeo = trackGeo(
    new THREE.ExtrudeGeometry(bladeShape, {
      depth: 0.0022,
      bevelEnabled: true,
      bevelThickness: 0.0007,
      bevelSize: 0.0007,
      bevelSegments: 1,
    })
  );
  bladeGeo.rotateX(Math.PI / 2);

  const hubCapGeo = trackGeo(new THREE.ConeGeometry(0.0095, 0.013, 16));

  for (const arm of armAngles) {
    const dirX = Math.cos(arm.angle);
    const dirZ = Math.sin(arm.angle);
    const armMidDist = hubRadiusM * 0.55 + armSpan / 2;

    // Individual Carbon Arm Assembly (separates cleanly in Exploded View)
    const armGroup = new THREE.Group();
    const armMesh = new THREE.Mesh(armGeo, carbonMat);
    armMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dirX, 0, dirZ));
    armGroup.add(armMesh);

    const clamp = new THREE.Mesh(clampGeo, aluminumMat);
    clamp.position.set(-dirX * (armSpan * 0.42), 0, -dirZ * (armSpan * 0.42));
    clamp.rotation.y = -arm.angle + Math.PI / 2;
    armGroup.add(clamp);

    // Wingtip Navigation LED (Green Front / Red Rear)
    const navLed = new THREE.Mesh(ledPodGeo, arm.front ? navGreenMat : navRedMat);
    navLed.position.set(dirX * (armSpan * 0.46), -armRadiusM * 1.15, dirZ * (armSpan * 0.46));
    navLed.rotation.y = -arm.angle;
    armGroup.add(navLed);

    armGroup.position.set(dirX * armMidDist, 0.006, dirZ * armMidDist);
    tagSelectable(armGroup, 'arms', `Carbon Tubular Arm M${arm.idx}`, clickables, subsystemGroups);
    root.add(armGroup);
    explodableParts.push({
      key: 'arms',
      obj: armGroup,
      basePos: armGroup.position.clone(),
      explodeOffset: new THREE.Vector3(dirX * 0.06, 0.0, dirZ * 0.06),
    });

    // ESC Module strapped mid-arm
    const escGroup = new THREE.Group();
    const escMesh = new THREE.Mesh(escGeo, batteryMat);
    const escFin = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.03, 0.0032, 0.015)), titaniumMat);
    escFin.position.y = 0.0058;
    const escStripe = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.008, 0.0036, 0.016)), aluminumMat);
    escStripe.position.y = 0.006;
    escGroup.add(escMesh, escFin, escStripe);
    escGroup.position.set(dirX * (armLengthM * 0.56), 0.015 + armRadiusM * 0.45, dirZ * (armLengthM * 0.56));
    escGroup.rotation.y = -arm.angle;
    tagSelectable(escGroup, 'escs', `Electronic Speed Controller #${arm.idx}`, clickables, subsystemGroups);
    root.add(escGroup);
    explodableParts.push({
      key: 'escs',
      obj: escGroup,
      basePos: escGroup.position.clone(),
      explodeOffset: new THREE.Vector3(dirX * 0.075, 0.055, dirZ * 0.075),
    });

    // Brushless Outrunner Motor Assembly at arm tip
    const motorGroup = new THREE.Group();
    const mount = new THREE.Mesh(motorMountGeo, carbonMat);
    const stator = new THREE.Mesh(statorGeo, copperMat);
    stator.position.y = 0.011;
    const bell = new THREE.Mesh(bellGeo, aluminumMat);
    bell.position.y = 0.0165;
    const bellCap = new THREE.Mesh(bellCapGeo, titaniumMat);
    bellCap.position.y = 0.027;
    const shaft = new THREE.Mesh(shaftGeo, titaniumMat);
    shaft.position.y = 0.034;
    motorGroup.add(mount, stator, bell, bellCap, shaft);
    motorGroup.position.set(dirX * armLengthM, 0.01, dirZ * armLengthM);
    tagSelectable(
      motorGroup,
      'motors',
      `Brushless Motor M${arm.idx} (${arm.ccw ? 'CCW' : 'CW'})`,
      clickables,
      subsystemGroups
    );
    root.add(motorGroup);
    explodableParts.push({
      key: 'motors',
      obj: motorGroup,
      basePos: motorGroup.position.clone(),
      explodeOffset: new THREE.Vector3(dirX * 0.11, 0.04, dirZ * 0.11),
    });

    // Propeller Group
    const propGroup = new THREE.Group();
    const bladeCount = Math.max(2, Math.min(4, Math.round(cfg.propeller_blades || 2)));
    const tipMat = arm.front ? accentCyanMat : accentAmberMat;
    for (let b = 0; b < bladeCount; b++) {
      const bladeWrap = new THREE.Group();
      bladeWrap.rotation.y = (b * Math.PI * 2) / bladeCount;
      const bladeMesh = new THREE.Mesh(bladeGeo, propBladeMat);
      bladeMesh.rotation.x = arm.ccw ? 0.17 : -0.17;
      const tipStripe = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(propRadiusM * 0.12, 0.0034, 0.0125)),
        tipMat
      );
      tipStripe.position.set(propRadiusM * 0.86, 0, 0);
      bladeWrap.add(bladeMesh, tipStripe);
      propGroup.add(bladeWrap);
    }
    const spinner = new THREE.Mesh(hubCapGeo, titaniumMat);
    spinner.position.y = 0.0065;
    propGroup.add(spinner);
    propGroup.position.set(dirX * armLengthM, 0.047, dirZ * armLengthM);
    propGroup.userData.spinDir = arm.ccw ? 1 : -1;
    tagSelectable(
      propGroup,
      'propellers',
      `Propeller M${arm.idx} (${cfg.propeller_diameter_in}")`,
      clickables,
      subsystemGroups
    );
    root.add(propGroup);
    propellers.push(propGroup);
    explodableParts.push({
      key: 'propellers',
      obj: propGroup,
      basePos: propGroup.position.clone(),
      explodeOffset: new THREE.Vector3(dirX * 0.12, 0.135, dirZ * 0.12),
    });
  }

  // 3. FLIGHT CONTROLLER BOARD (Center Core)
  const fcGroup = new THREE.Group();
  const fcBoard = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.054, 0.0075, 0.054)), pcbMat);
  const mcuCap = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.018, 0.004, 0.018)), batteryMat);
  mcuCap.position.set(-0.008, 0.0055, 0.006);
  const usbPort = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.01, 0.0045, 0.008)), titaniumMat);
  usbPort.position.set(0.025, 0.003, 0);
  fcGroup.add(fcBoard, mcuCap, usbPort);
  fcGroup.position.set(0, 0.002, 0);
  tagSelectable(fcGroup, 'flight_controller', 'Flight Controller Mainboard', clickables, subsystemGroups);
  root.add(fcGroup);
  explodableParts.push({
    key: 'flight_controller',
    obj: fcGroup,
    basePos: fcGroup.position.clone(),
    explodeOffset: new THREE.Vector3(0, 0.055, 0),
  });

  // 4. IMU + BAROMETER + MAGNETOMETER SENSOR MODULE (Separate explodable sensor deck)
  const sensorGroup = new THREE.Group();
  const sensorBase = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.032, 0.005, 0.032)), aluminumMat);
  const imuChip = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.014, 0.005, 0.014)), titaniumMat);
  imuChip.position.set(-0.004, 0.0045, 0);
  const baroCap = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.0048, 0.0048, 0.005, 12)), copperMat);
  baroCap.position.set(0.009, 0.0045, -0.006);
  sensorGroup.add(sensorBase, imuChip, baroCap);
  sensorGroup.position.set(0, 0.0125, 0);
  tagSelectable(sensorGroup, 'sensors', 'IMU + Barometer + Magnetometer Suite', clickables, subsystemGroups);
  root.add(sensorGroup);
  explodableParts.push({
    key: 'sensors',
    obj: sensorGroup,
    basePos: sensorGroup.position.clone(),
    explodeOffset: new THREE.Vector3(0, 0.105, 0),
  });

  // 5. LIPO BATTERY PACK (Top-mounted with straps & XT60 plug)
  const battGroup = new THREE.Group();
  const battBox = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.054, 0.038, 0.118)), batteryMat);
  const battStrap1 = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.058, 0.041, 0.015)), accentCyanMat);
  battStrap1.position.z = -0.028;
  const battStrap2 = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.058, 0.041, 0.015)), accentCyanMat);
  battStrap2.position.z = 0.028;
  const xt60 = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.016, 0.012, 0.018)), accentAmberMat);
  xt60.position.set(0.014, 0.004, -0.066);
  battGroup.add(battBox, battStrap1, battStrap2, xt60);
  battGroup.position.set(0, 0.045, -0.005);
  tagSelectable(battGroup, 'battery', 'LiPo Propulsion Battery Pack', clickables, subsystemGroups);
  root.add(battGroup);
  explodableParts.push({
    key: 'battery',
    obj: battGroup,
    basePos: battGroup.position.clone(),
    explodeOffset: new THREE.Vector3(0, 0.17, 0),
  });

  // 6. GPS + MAGNETOMETER MAST
  const gpsGroup = new THREE.Group();
  const mastHeight = Math.max(0.048, cfg.gps_offset_m[1] - 0.022);
  const mastRod = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.0032, 0.0032, mastHeight, 10)), carbonMat);
  mastRod.position.y = -mastHeight / 2;
  const gpsPuck = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.025, 0.026, 0.011, 22)), gpsDomeMat);
  const gpsRing = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.0265, 0.0265, 0.0032, 22)), accentCyanMat);
  gpsRing.position.y = -0.003;
  gpsGroup.add(mastRod, gpsPuck, gpsRing);
  gpsGroup.position.set(cfg.gps_offset_m[0], Math.max(0.078, cfg.gps_offset_m[1]), cfg.gps_offset_m[2]);
  tagSelectable(gpsGroup, 'gps', 'GNSS + Compass Mast', clickables, subsystemGroups);
  root.add(gpsGroup);
  explodableParts.push({
    key: 'gps',
    obj: gpsGroup,
    basePos: gpsGroup.position.clone(),
    explodeOffset: new THREE.Vector3(0, 0.235, -0.025),
  });

  // 7. FORWARD OPTICAL RESEARCH CAMERA GIMBAL
  if (cfg.camera_enabled) {
    const camGroup = new THREE.Group();
    const gimbalBracket = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.038, 0.022, 0.026)), titaniumMat);
    const camBody = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.04, 0.032, 0.035)), batteryMat);
    camBody.position.set(0, -0.012, 0.008);
    const lensBarrel = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.0125, 0.0135, 0.017, 18)), titaniumMat);
    lensBarrel.rotation.x = Math.PI / 2;
    lensBarrel.position.set(0, -0.012, 0.028);
    const lensRing = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.0126, 0.0014, 8, 20)), accentCyanMat);
    lensRing.position.set(0, -0.012, 0.034);
    const lensGlass = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.01, 0.01, 0.003, 18)), lensGlassMat);
    lensGlass.rotation.x = Math.PI / 2;
    lensGlass.position.set(0, -0.012, 0.036);
    camGroup.add(gimbalBracket, camBody, lensBarrel, lensRing, lensGlass);
    camGroup.position.set(cfg.camera_offset_m[0], cfg.camera_offset_m[1], cfg.camera_offset_m[2]);
    tagSelectable(camGroup, 'camera', 'Stabilized Optical Research Camera', clickables, subsystemGroups);
    root.add(camGroup);
    explodableParts.push({
      key: 'camera',
      obj: camGroup,
      basePos: camGroup.position.clone(),
      explodeOffset: new THREE.Vector3(0, -0.055, 0.115),
    });
  }

  // 8. OPTIONAL RESEARCH PAYLOAD POD
  if (cfg.payload_mass_g > 0) {
    const payloadGroup = new THREE.Group();
    const scaleFactor = Math.min(1.5, Math.max(0.65, Math.cbrt(cfg.payload_mass_g / 250)));
    const pod = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.07 * scaleFactor, 0.044 * scaleFactor, 0.084 * scaleFactor)),
      titaniumMat
    );
    const stripe = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.072 * scaleFactor, 0.008 * scaleFactor, 0.086 * scaleFactor)),
      accentAmberMat
    );
    payloadGroup.add(pod, stripe);
    payloadGroup.position.set(cfg.payload_offset_m[0], cfg.payload_offset_m[1], cfg.payload_offset_m[2]);
    tagSelectable(payloadGroup, 'payload', `Research Payload (${cfg.payload_mass_g} g)`, clickables, subsystemGroups);
    root.add(payloadGroup);
    explodableParts.push({
      key: 'payload',
      obj: payloadGroup,
      basePos: payloadGroup.position.clone(),
      explodeOffset: new THREE.Vector3(0, -0.14, 0),
    });
  }

  // Pivot so landing skids sit flush at y = 0 when on ground
  const pivotOffsetY = 0.013 + legHeight;
  root.children.forEach((child) => {
    child.position.y += pivotOffsetY;
  });
  explodableParts.forEach((p) => {
    p.basePos.y += pivotOffsetY;
  });

  if (scaleMultiplier !== 1.0) {
    root.scale.setScalar(scaleMultiplier);
  }

  // Track cloned highlight materials for clean disposal
  const highlightClones = new Map<THREE.Mesh, { original: THREE.Material; highlight: THREE.MeshStandardMaterial }>();

  const setWireframe = (enabled: boolean) => {
    for (const m of materials) {
      if ('wireframe' in m) {
        (m as THREE.MeshStandardMaterial).wireframe = enabled;
      }
    }
    highlightClones.forEach(({ highlight }) => {
      highlight.wireframe = enabled;
    });
  };

  const setVisibility = (visibility: Partial<Record<QuadcopterSubsystemKey, boolean>>) => {
    (Object.keys(subsystemGroups) as QuadcopterSubsystemKey[]).forEach((key) => {
      const visible = visibility[key] !== false;
      for (const obj of subsystemGroups[key]) {
        obj.visible = visible;
      }
    });
  };

  const setHighlightedKey = (key: string | null) => {
    // Restore any previously highlighted meshes
    highlightClones.forEach(({ original }, mesh) => {
      mesh.material = original;
    });
    if (!key) return;

    const normalizedKey = (
      key === 'motor' ? 'motors' : key === 'propeller' ? 'propellers' : key === 'esc' ? 'escs' : key
    ) as QuadcopterSubsystemKey;
    const targets = subsystemGroups[normalizedKey];
    if (!targets) return;

    for (const group of targets) {
      group.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const mesh = child as THREE.Mesh;
          let entry = highlightClones.get(mesh);
          if (!entry) {
            const origMat = mesh.material as THREE.Material;
            const cloned = (origMat as THREE.MeshStandardMaterial).clone
              ? ((origMat as THREE.MeshStandardMaterial).clone() as THREE.MeshStandardMaterial)
              : new THREE.MeshStandardMaterial({ color: 0x00e5ff });
            if (cloned.emissive) {
              cloned.emissive.set(0x00e5ff);
              cloned.emissiveIntensity = 0.55;
            }
            entry = { original: origMat, highlight: cloned };
            highlightClones.set(mesh, entry);
          }
          mesh.material = entry.highlight;
        }
      });
    }
  };

  const totalSpanM = (armLengthM * 2 + propRadiusM * 2) * scaleMultiplier;
  const heightM = (pivotOffsetY + Math.max(0.08, cfg.gps_offset_m[1]) + 0.015) * scaleMultiplier;

  return {
    root,
    propellers,
    explodableParts,
    subsystemGroups,
    clickables,
    dimensions: {
      armLengthM: armLengthM * scaleMultiplier,
      propRadiusM: propRadiusM * scaleMultiplier,
      totalSpanM,
      heightM,
    },
    setWireframe,
    setVisibility,
    setHighlightedKey,
    dispose: () => {
      highlightClones.forEach(({ highlight }) => highlight.dispose());
      highlightClones.clear();
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
    },
  };
}
