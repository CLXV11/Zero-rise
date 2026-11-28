import * as THREE from 'three';
import type { TankConfig, TankDamageState, TankTrackWaypoint } from '../types/tank';

export interface TankSharedTextures {
  armorMap: THREE.CanvasTexture;
  armorBump: THREE.CanvasTexture;
  trackTex: THREE.CanvasTexture;
}

export interface TankModelInstance {
  config: TankConfig;
  root: THREE.Group;
  hullGroup: THREE.Group;
  turretYawPivot: THREE.Group;
  gunElevationPivot: THREE.Group;
  barrelRecoilGroup: THREE.Group;
  muzzleFlash: THREE.Mesh;
  hullMats: THREE.MeshStandardMaterial[];
  turretMats: THREE.MeshStandardMaterial[];
  baseHullColors: THREE.Color[];
  baseTurretColors: THREE.Color[];
  roadWheelsL: THREE.Group[];
  roadWheelsR: THREE.Group[];
  armsL: THREE.Group[];
  armsR: THREE.Group[];
  sprocketL: THREE.Group;
  sprocketR: THREE.Group;
  idlerL: THREE.Group;
  idlerR: THREE.Group;
  rollersL: THREE.Group[];
  rollersR: THREE.Group[];
  trackInstL: THREE.InstancedMesh;
  trackInstR: THREE.InstancedMesh;
  trackSpline: TankTrackWaypoint[];
  trackLoopLen: number;
  trackSegLens: number[];
  disposables: { geometries: THREE.BufferGeometry[]; materials: THREE.Material[] };
}

let _cachedTankTex: TankSharedTextures | null = null;

export function getTankSharedTextures(): TankSharedTextures {
  if (_cachedTankTex) return _cachedTankTex;

  const armorCanvas = document.createElement('canvas');
  armorCanvas.width = 256;
  armorCanvas.height = 256;
  const actx = armorCanvas.getContext('2d')!;
  actx.fillStyle = '#dcdcdc';
  actx.fillRect(0, 0, 256, 256);

  // Subtle rolled steel armor plates, weld seams & weathering grime
  for (let i = 0; i < 4200; i++) {
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    const v = 185 + Math.floor(Math.random() * 58);
    actx.fillStyle = `rgb(${v},${v},${v})`;
    actx.fillRect(x, y, 2, 2);
  }
  actx.strokeStyle = 'rgba(70,70,70,0.38)';
  actx.lineWidth = 2;
  for (let p = 32; p < 256; p += 64) {
    actx.beginPath();
    actx.moveTo(0, p);
    actx.lineTo(256, p);
    actx.stroke();
    actx.beginPath();
    actx.moveTo(p, 0);
    actx.lineTo(p, 256);
    actx.stroke();
  }
  // Rivets/bolt heads near plate corners
  actx.fillStyle = 'rgba(110,110,110,0.55)';
  for (let gx = 8; gx < 256; gx += 64) {
    for (let gy = 8; gy < 256; gy += 64) {
      actx.fillRect(gx, gy, 3, 3);
      actx.fillRect(gx + 46, gy, 3, 3);
    }
  }
  const armorMap = new THREE.CanvasTexture(armorCanvas);
  armorMap.wrapS = THREE.RepeatWrapping;
  armorMap.wrapT = THREE.RepeatWrapping;
  armorMap.colorSpace = THREE.SRGBColorSpace;
  armorMap.repeat.set(2, 2);

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = 256;
  bumpCanvas.height = 256;
  const bctx = bumpCanvas.getContext('2d')!;
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 3200; i++) {
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    const g = 105 + Math.floor(Math.random() * 50);
    bctx.fillStyle = `rgb(${g},${g},${g})`;
    bctx.fillRect(x, y, 2, 2);
  }
  bctx.strokeStyle = '#3c3c3c';
  bctx.lineWidth = 2;
  for (let p = 32; p < 256; p += 64) {
    bctx.beginPath();
    bctx.moveTo(0, p);
    bctx.lineTo(256, p);
    bctx.stroke();
  }
  const armorBump = new THREE.CanvasTexture(bumpCanvas);
  armorBump.wrapS = THREE.RepeatWrapping;
  armorBump.wrapT = THREE.RepeatWrapping;
  armorBump.repeat.set(2, 2);

  const trackCanvas = document.createElement('canvas');
  trackCanvas.width = 128;
  trackCanvas.height = 128;
  const tctx = trackCanvas.getContext('2d')!;
  tctx.fillStyle = '#2c2f33';
  tctx.fillRect(0, 0, 128, 128);
  tctx.fillStyle = '#474c52';
  tctx.fillRect(6, 12, 50, 104);
  tctx.fillRect(72, 12, 50, 104);
  tctx.fillStyle = '#1b1d20';
  tctx.fillRect(58, 0, 12, 128);
  const trackTex = new THREE.CanvasTexture(trackCanvas);
  trackTex.colorSpace = THREE.SRGBColorSpace;

  _cachedTankTex = { armorMap, armorBump, trackTex };
  return _cachedTankTex;
}

const _tmpMat4 = new THREE.Matrix4();
const _tmpPos = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _tmpScale = new THREE.Vector3(1, 1, 1);
const _tmpEuler = new THREE.Euler();
const _sootCol = new THREE.Color(0x16171a);

function buildTrackLoopWaypoints(cfg: TankConfig): {
  pts: TankTrackWaypoint[];
  segLens: number[];
  totalLen: number;
} {
  const { wheelRadius, wheelStationsZ, sprocketPos, idlerPos, returnRollers } = cfg.dims;
  const fZ = wheelStationsZ[0];
  const rZ = wheelStationsZ[wheelStationsZ.length - 1];
  const groundY = 0.04;
  const iY = idlerPos[0];
  const iZ = idlerPos[1];
  const sY = sprocketPos[0];
  const sZ = sprocketPos[1];
  const topR = wheelRadius * 0.88;

  // Closed loop around track perimeter (clockwise when viewed from +X right side):
  // Bottom ground run (front wheel -> rear wheel) -> rear wheel up to sprocket -> sprocket curve -> top rollers -> idler curve -> front wheel down
  const raw: TankTrackWaypoint[] = [];
  for (let i = 0; i < wheelStationsZ.length; i++) {
    raw.push({ y: groundY, z: wheelStationsZ[i] });
  }
  const frontW = fZ;
  const rearW = rZ;
  const backIsSprocket = sZ > iZ;
  const rearEnd = backIsSprocket ? { y: sY, z: sZ } : { y: iY, z: iZ };
  const frontEnd = backIsSprocket ? { y: iY, z: iZ } : { y: sY, z: sZ };

  // Rear wheel -> rear sprocket/idler wrap
  raw.push({ y: groundY + 0.12, z: (rearW + rearEnd.z) * 0.52 });
  raw.push({ y: rearEnd.y - topR * 0.55, z: rearEnd.z + topR * 0.72 });
  raw.push({ y: rearEnd.y + topR * 0.25, z: rearEnd.z + topR * 0.88 });
  raw.push({ y: rearEnd.y + topR * 0.85, z: rearEnd.z + topR * 0.12 });

  // Upper return run (rear -> front over return rollers)
  const sortedRollers = [...returnRollers].sort((a, b) => b[1] - a[1]);
  for (const [ry, rz] of sortedRollers) {
    raw.push({ y: ry + wheelRadius * 0.62, z: rz });
  }

  // Front idler/sprocket wrap -> front wheel
  raw.push({ y: frontEnd.y + topR * 0.85, z: frontEnd.z - topR * 0.12 });
  raw.push({ y: frontEnd.y + topR * 0.25, z: frontEnd.z - topR * 0.88 });
  raw.push({ y: frontEnd.y - topR * 0.55, z: frontEnd.z - topR * 0.72 });
  raw.push({ y: groundY + 0.12, z: (frontW + frontEnd.z) * 0.52 });

  const segLens: number[] = [];
  let totalLen = 0;
  for (let i = 0; i < raw.length; i++) {
    const a = raw[i];
    const b = raw[(i + 1) % raw.length];
    const len = Math.hypot(b.y - a.y, b.z - a.z);
    segLens.push(len);
    totalLen += len;
  }

  return { pts: raw, segLens, totalLen };
}

function sampleTrackLoop(
  pts: TankTrackWaypoint[],
  segLens: number[],
  totalLen: number,
  s: number,
  outPos: { y: number; z: number; pitch: number }
): void {
  let rem = ((s % totalLen) + totalLen) % totalLen;
  for (let i = 0; i < pts.length; i++) {
    const len = segLens[i];
    if (rem <= len || i === pts.length - 1) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const t = len > 1e-5 ? rem / len : 0;
      outPos.y = a.y + (b.y - a.y) * t;
      outPos.z = a.z + (b.z - a.z) * t;
      outPos.pitch = Math.atan2(b.y - a.y, -(b.z - a.z));
      return;
    }
    rem -= len;
  }
}

export function buildTankModel(config: TankConfig): TankModelInstance {
  const tex = getTankSharedTextures();
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const hullColor = new THREE.Color(config.colorHex);
  const accentColor = new THREE.Color(config.accentHex);
  const eraColor = new THREE.Color(config.eraColorHex);

  const hullPrimaryMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: hullColor.clone(),
      map: tex.armorMap,
      bumpMap: tex.armorBump,
      bumpScale: 0.035,
      roughness: 0.62,
      metalness: 0.28,
      envMapIntensity: 1.25,
    })
  );
  const hullAccentMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: accentColor.clone(),
      map: tex.armorMap,
      bumpMap: tex.armorBump,
      bumpScale: 0.03,
      roughness: 0.68,
      metalness: 0.24,
      envMapIntensity: 1.15,
    })
  );
  const eraMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: eraColor.clone(),
      map: tex.armorMap,
      bumpMap: tex.armorBump,
      bumpScale: 0.045,
      roughness: 0.56,
      metalness: 0.34,
      envMapIntensity: 1.3,
    })
  );
  const turretPrimaryMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: hullColor.clone(),
      map: tex.armorMap,
      bumpMap: tex.armorBump,
      bumpScale: 0.035,
      roughness: 0.6,
      metalness: 0.3,
      envMapIntensity: 1.3,
    })
  );
  const gunmetalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x3b4046,
      roughness: 0.44,
      metalness: 0.62,
      envMapIntensity: 1.4,
    })
  );
  const darkSteelMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x22252a,
      roughness: 0.52,
      metalness: 0.72,
      envMapIntensity: 1.3,
    })
  );
  const rubberMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x16181b,
      roughness: 0.88,
      metalness: 0.08,
    })
  );
  const louverMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x171a1f,
      roughness: 0.65,
      metalness: 0.55,
    })
  );
  const opticsMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x0ea5e9,
      emissive: 0x0284c7,
      emissiveIntensity: 0.55,
      roughness: 0.12,
      metalness: 0.85,
    })
  );
  const redOpticsMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xdc2626,
      emissiveIntensity: 0.65,
      roughness: 0.14,
      metalness: 0.8,
    })
  );
  const trackPadMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x373c42,
      map: tex.trackTex,
      roughness: 0.68,
      metalness: 0.64,
      envMapIntensity: 1.15,
    })
  );
  const flashMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xffe49e,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    })
  );

  const root = new THREE.Group();
  const hullGroup = new THREE.Group();
  root.add(hullGroup);

  const turretYawPivot = new THREE.Group();
  turretYawPivot.position.set(0, config.dims.turretPivotY, config.dims.turretPivotZ);
  hullGroup.add(turretYawPivot);

  const gunElevationPivot = new THREE.Group();
  gunElevationPivot.position.set(0, config.dims.gunPivotY, config.dims.gunPivotZ);
  turretYawPivot.add(gunElevationPivot);

  const barrelRecoilGroup = new THREE.Group();
  gunElevationPivot.add(barrelRecoilGroup);

  const muzzleFlashGeo = trackGeo(new THREE.ConeGeometry(0.55, 2.2, 8).rotateX(-Math.PI / 2));
  const muzzleFlash = new THREE.Mesh(muzzleFlashGeo, flashMat);
  muzzleFlash.position.set(0, 0, -config.dims.barrelLength - 0.9);
  muzzleFlash.visible = false;
  barrelRecoilGroup.add(muzzleFlash);

  const addBox = (
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const m = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, h, d)), mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    parent.add(m);
    return m;
  };

  const addCyl = (
    parent: THREE.Object3D,
    rt: number,
    rb: number,
    len: number,
    segs: number,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const m = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(rt, rb, len, segs)), mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    parent.add(m);
    return m;
  };

  const addExtrude = (
    parent: THREE.Object3D,
    shape: THREE.Shape,
    depth: number,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
    bevel = 0.03
  ) => {
    const g = trackGeo(
      new THREE.ExtrudeGeometry(shape, {
        depth,
        bevelEnabled: bevel > 0,
        bevelSize: bevel,
        bevelThickness: bevel,
        bevelSegments: 1,
      })
    );
    g.translate(0, 0, -depth * 0.5);
    const m = new THREE.Mesh(g, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    parent.add(m);
    return m;
  };

  // ============================================================================
  // RUNNING GEAR: ARTICULATED SWING ARMS, ROAD WHEELS, SPROCKETS, IDLERS, ROLLERS
  // ============================================================================
  const { wheelRadius, trackGauge, trackWidth, wheelStationsZ, sprocketPos, idlerPos, returnRollers } =
    config.dims;
  const halfGauge = trackGauge * 0.5;
  const wheelY = wheelRadius + 0.04;

  const rimGeo = trackGeo(new THREE.CylinderGeometry(wheelRadius * 0.72, wheelRadius * 0.72, trackWidth * 0.76, 14).rotateZ(Math.PI / 2));
  const tireGeo = trackGeo(new THREE.CylinderGeometry(wheelRadius, wheelRadius, trackWidth * 0.86, 16).rotateZ(Math.PI / 2));
  const hubGeo = trackGeo(new THREE.CylinderGeometry(wheelRadius * 0.28, wheelRadius * 0.34, trackWidth * 0.94, 8).rotateZ(Math.PI / 2));
  const armGeo = trackGeo(new THREE.BoxGeometry(0.11, 0.14, 0.42));

  const roadWheelsL: THREE.Group[] = [];
  const roadWheelsR: THREE.Group[] = [];
  const armsL: THREE.Group[] = [];
  const armsR: THREE.Group[] = [];

  for (const side of [-1, 1] as const) {
    const wheelArr = side === -1 ? roadWheelsL : roadWheelsR;
    const armArr = side === -1 ? armsL : armsR;
    for (let wi = 0; wi < wheelStationsZ.length; wi++) {
      const wz = wheelStationsZ[wi];
      const armPivot = new THREE.Group();
      armPivot.position.set(side * (halfGauge - trackWidth * 0.35), wheelY + 0.18, wz - 0.18);
      hullGroup.add(armPivot);
      const armMesh = new THREE.Mesh(armGeo, darkSteelMat);
      armMesh.position.set(0, -0.09, 0.1);
      armMesh.rotation.x = 0.45;
      armPivot.add(armMesh);
      armArr.push(armPivot);

      const wg = new THREE.Group();
      wg.position.set(side * halfGauge, wheelY, wz);
      hullGroup.add(wg);
      wg.add(new THREE.Mesh(tireGeo, rubberMat));
      wg.add(new THREE.Mesh(rimGeo, hullAccentMat));
      wg.add(new THREE.Mesh(hubGeo, darkSteelMat));
      wheelArr.push(wg);
    }
  }

  const buildSprocket = (side: number, y: number, z: number): THREE.Group => {
    const sg = new THREE.Group();
    sg.position.set(side * halfGauge, y, z);
    hullGroup.add(sg);
    addCyl(sg, wheelRadius * 0.88, wheelRadius * 0.88, trackWidth * 0.65, 12, darkSteelMat, 0, 0, 0, 0, 0, Math.PI / 2);
    addCyl(sg, wheelRadius * 0.45, wheelRadius * 0.52, trackWidth * 0.95, 10, hullAccentMat, 0, 0, 0, 0, 0, Math.PI / 2);
    for (let ti = 0; ti < 10; ti++) {
      const a = (ti / 10) * Math.PI * 2;
      addBox(
        sg,
        trackWidth * 0.82,
        0.08,
        0.1,
        darkSteelMat,
        0,
        Math.sin(a) * wheelRadius * 0.96,
        Math.cos(a) * wheelRadius * 0.96,
        a,
        0,
        0
      );
    }
    return sg;
  };

  const buildIdler = (side: number, y: number, z: number): THREE.Group => {
    const ig = new THREE.Group();
    ig.position.set(side * halfGauge, y, z);
    hullGroup.add(ig);
    addCyl(ig, wheelRadius * 0.86, wheelRadius * 0.86, trackWidth * 0.68, 14, hullAccentMat, 0, 0, 0, 0, 0, Math.PI / 2);
    addCyl(ig, wheelRadius * 0.34, wheelRadius * 0.34, trackWidth * 0.88, 10, darkSteelMat, 0, 0, 0, 0, 0, Math.PI / 2);
    return ig;
  };

  const buildRoller = (side: number, y: number, z: number): THREE.Group => {
    const rg = new THREE.Group();
    rg.position.set(side * halfGauge, y, z);
    hullGroup.add(rg);
    addCyl(rg, wheelRadius * 0.36, wheelRadius * 0.36, trackWidth * 0.55, 10, darkSteelMat, 0, 0, 0, 0, 0, Math.PI / 2);
    return rg;
  };

  const sprocketL = buildSprocket(-1, wheelY + sprocketPos[0], sprocketPos[1]);
  const sprocketR = buildSprocket(1, wheelY + sprocketPos[0], sprocketPos[1]);
  const idlerL = buildIdler(-1, wheelY + idlerPos[0], idlerPos[1]);
  const idlerR = buildIdler(1, wheelY + idlerPos[0], idlerPos[1]);
  const rollersL = returnRollers.map(([ry, rz]) => buildRoller(-1, wheelY + ry, rz));
  const rollersR = returnRollers.map(([ry, rz]) => buildRoller(1, wheelY + ry, rz));

  // Individual Articulated Track Shoe Belt InstancedMesh (Left & Right)
  const splineInfo = buildTrackLoopWaypoints(config);
  const shoePitch = splineInfo.totalLen / config.dims.trackLinkCount;
  const linkGeo = trackGeo(new THREE.BoxGeometry(trackWidth * 0.98, 0.085, shoePitch * 0.86));
  const trackInstL = new THREE.InstancedMesh(linkGeo, trackPadMat, config.dims.trackLinkCount);
  const trackInstR = new THREE.InstancedMesh(linkGeo, trackPadMat, config.dims.trackLinkCount);
  trackInstL.frustumCulled = false;
  trackInstR.frustumCulled = false;
  hullGroup.add(trackInstL, trackInstR);

  // ============================================================================
  // 10 INDEPENDENT HISTORICAL TANK SILHOUETTES (ZERO CLONES!)
  // ============================================================================
  const id = config.id;
  const L = config.dims.hullLength;
  const W = config.dims.hullWidth;
  const gY = config.dims.groundClearance;

  const buildStandardCannon = (
    len: number,
    boreRadius: number,
    evacPosZ: number,
    evacLen: number,
    evacRad: number,
    hasMuzzleRef: boolean,
    hasTBrake = false
  ) => {
    addCyl(barrelRecoilGroup, boreRadius * 1.15, boreRadius * 1.25, len * 0.38, 12, hullPrimaryMat, 0, 0, -len * 0.19, Math.PI / 2, 0, 0);
    addCyl(barrelRecoilGroup, boreRadius * 0.96, boreRadius * 1.05, len * 0.64, 12, gunmetalMat, 0, 0, -len * 0.68, Math.PI / 2, 0, 0);
    addCyl(barrelRecoilGroup, evacRad, evacRad * 0.95, evacLen, 12, hullPrimaryMat, 0, 0, evacPosZ, Math.PI / 2, 0, 0);
    addCyl(barrelRecoilGroup, boreRadius * 1.32, boreRadius * 1.32, 0.26, 12, darkSteelMat, 0, 0, -len * 0.99, Math.PI / 2, 0, 0);
    if (hasMuzzleRef) {
      addBox(barrelRecoilGroup, 0.04, 0.15, 0.12, darkSteelMat, 0, boreRadius * 1.5, -len + 0.12);
    }
    if (hasTBrake) {
      addBox(barrelRecoilGroup, 0.42, 0.16, 0.22, darkSteelMat, 0, 0, -len - 0.04);
    }
  };

  const addSmokePods = (countPerSide: number, xPos: number, yPos: number, zPos: number, spreadAngle: number) => {
    for (const s of [-1, 1] as const) {
      for (let i = 0; i < countPerSide; i++) {
        addCyl(
          turretYawPivot,
          0.045,
          0.045,
          0.32,
          6,
          darkSteelMat,
          s * xPos,
          yPos + (i % 2) * 0.09,
          zPos + Math.floor(i / 2) * 0.12,
          Math.PI / 2 - 0.25,
          0,
          s * (spreadAngle + (i % 2) * 0.12)
        );
      }
    }
  };

  if (id === 'm1a2') {
    // 1. M1A2 Abrams — Wide angular composite turret, flat glacis, turbine rear grille, 7 ballistic side skirts
    const hullProfile = new THREE.Shape();
    hullProfile.moveTo(-L * 0.48, gY + 0.18);
    hullProfile.lineTo(L * 0.48, gY + 0.18);
    hullProfile.lineTo(L * 0.5, gY + 0.72);
    hullProfile.lineTo(L * 0.44, gY + 1.05);
    hullProfile.lineTo(-L * 0.22, gY + 1.05);
    hullProfile.lineTo(-L * 0.5, gY + 0.62);
    hullProfile.lineTo(-L * 0.45, gY + 0.18);
    addExtrude(hullGroup, hullProfile, W * 0.64, hullPrimaryMat, 0, 0, 0, 0, Math.PI / 2, 0, 0.03);
    // Wide track sponsons + 7 heavy ballistic side skirts
    for (const s of [-1, 1] as const) {
      addBox(hullGroup, 0.72, 0.26, L * 0.94, hullAccentMat, s * (W * 0.39), gY + 0.85, 0);
      for (let ki = 0; ki < 7; ki++) {
        addBox(hullGroup, 0.09, 0.66, 0.92, eraMat, s * (W * 0.49), gY + 0.46, -2.75 + ki * 0.93);
      }
      addBox(hullGroup, 0.34, 0.24, 0.42, darkSteelMat, s * (W * 0.4), gY + 0.74, -L * 0.46);
    }
    // Turbine rear grille & exhaust louver
    addBox(hullGroup, 2.05, 0.14, 1.65, louverMat, 0, gY + 1.04, 2.75);
    addBox(hullGroup, 1.9, 0.32, 0.16, louverMat, 0, gY + 0.78, L * 0.49);

    // Wide angular M1A2 turret with bustle rack
    const turShape = new THREE.Shape();
    turShape.moveTo(-1.72, -1.35);
    turShape.lineTo(-1.18, -2.55);
    turShape.lineTo(1.18, -2.55);
    turShape.lineTo(1.72, -1.35);
    turShape.lineTo(1.62, 1.95);
    turShape.lineTo(1.15, 2.68);
    turShape.lineTo(-1.15, 2.68);
    turShape.lineTo(-1.62, 1.95);
    turShape.closePath();
    addExtrude(turretYawPivot, turShape, 0.84, turretPrimaryMat, 0, 0.38, 0.15, Math.PI / 2, 0, 0, 0.04);
    // Sloped turret cheek armor wedges
    for (const s of [-1, 1] as const) {
      addBox(turretYawPivot, 1.08, 0.78, 1.45, eraMat, s * 0.94, 0.34, -1.78, -0.35, s * 0.24, 0);
      // Bustle stowage rack rails
      addBox(turretYawPivot, 0.08, 0.56, 1.1, darkSteelMat, s * 1.56, 0.46, 2.35);
    }
    addBox(turretYawPivot, 2.6, 0.52, 0.88, hullAccentMat, 0, 0.42, 2.96);
    // CITV panoramic sight + CROWS II RWS + Doghouse
    addBox(turretYawPivot, 0.58, 0.28, 0.62, turretPrimaryMat, 0.72, 0.9, -1.1);
    addBox(turretYawPivot, 0.46, 0.16, 0.1, opticsMat, 0.72, 0.92, -1.42);
    addCyl(turretYawPivot, 0.22, 0.24, 0.42, 10, turretPrimaryMat, -0.82, 0.98, -0.55);
    addBox(turretYawPivot, 0.34, 0.3, 0.55, darkSteelMat, 0.58, 1.05, 0.18);
    addCyl(turretYawPivot, 0.03, 0.03, 1.15, 6, darkSteelMat, 0.58, 1.15, -0.45, Math.PI / 2, 0, 0);
    addCyl(turretYawPivot, 0.015, 0.02, 2.4, 5, darkSteelMat, -1.25, 1.85, 1.8);
    addCyl(turretYawPivot, 0.015, 0.02, 2.2, 5, darkSteelMat, 1.25, 1.75, 1.8);
    addSmokePods(4, 1.76, 0.42, -0.75, 0.4);
    addBox(gunElevationPivot, 0.62, 0.5, 0.6, darkSteelMat, 0, 0, 0.15);
    buildStandardCannon(config.dims.barrelLength, 0.095, -2.15, 0.76, 0.155, true);
  } else if (id === 'leopard2a7') {
    // 2. Leopard 2A7V — Long angular turret, sharp arrowhead wedge cheeks, L/55 long 120mm cannon
    const hullProfile = new THREE.Shape();
    hullProfile.moveTo(-L * 0.49, gY + 0.18);
    hullProfile.lineTo(L * 0.49, gY + 0.18);
    hullProfile.lineTo(L * 0.48, gY + 1.04);
    hullProfile.lineTo(-L * 0.28, gY + 1.04);
    hullProfile.lineTo(-L * 0.51, gY + 0.64);
    hullProfile.lineTo(-L * 0.44, gY + 0.18);
    addExtrude(hullGroup, hullProfile, W * 0.64, hullPrimaryMat, 0, 0, 0, 0, Math.PI / 2, 0, 0.03);
    addBox(hullGroup, 2.25, 0.12, 1.75, louverMat, 0, gY + 1.04, 2.65);
    addBox(hullGroup, 2.1, 0.28, 0.2, hullAccentMat, 0, gY + 0.74, -L * 0.46, 0.35, 0, 0);
    for (const s of [-1, 1] as const) {
      addBox(hullGroup, 0.78, 0.24, L * 0.94, hullAccentMat, s * (W * 0.39), gY + 0.88, 0);
      addBox(hullGroup, 0.12, 0.62, L * 0.88, eraMat, s * (W * 0.49), gY + 0.48, 0.05);
    }

    // Long Leo 2A7 main turret body + iconic arrowhead cheek wedges
    addBox(turretYawPivot, 2.75, 0.82, 3.65, turretPrimaryMat, 0, 0.42, 0.65);
    addBox(turretYawPivot, 2.52, 0.76, 1.35, hullAccentMat, 0, 0.44, 2.95);
    for (const s of [-1, 1] as const) {
      const wedge = new THREE.Shape();
      wedge.moveTo(0, -1.25);
      wedge.lineTo(0.85, -0.5);
      wedge.lineTo(0.85, 0.5);
      wedge.lineTo(0, 1.25);
      wedge.closePath();
      addExtrude(turretYawPivot, wedge, 1.36, eraMat, s * 0.86, 0.38, -1.35, 0, Math.PI / 2 - s * 0.28, 0, 0.02);
      addBox(turretYawPivot, 0.22, 0.74, 2.6, eraMat, s * 1.5, 0.42, 0.55);
    }
    // PERI R17 commander periscope & EMES sight cutout
    addCyl(turretYawPivot, 0.2, 0.22, 0.55, 10, turretPrimaryMat, -0.78, 1.05, -0.4);
    addBox(turretYawPivot, 0.52, 0.32, 0.52, hullAccentMat, 0.76, 0.78, -0.95);
    addBox(turretYawPivot, 0.36, 0.18, 0.1, opticsMat, 0.76, 0.78, -1.24);
    addSmokePods(4, 1.65, 0.42, 0.35, 0.32);
    addCyl(turretYawPivot, 0.015, 0.02, 2.4, 5, darkSteelMat, -1.15, 1.85, 2.1);
    addBox(gunElevationPivot, 0.58, 0.5, 0.72, gunmetalMat, 0, 0, 0.1);
    buildStandardCannon(config.dims.barrelLength, 0.095, -2.55, 0.82, 0.155, true);
  } else if (id === 't90m') {
    // 3. T-90M Proryv — Low hull, rounded turret wrapped in angled Relikt ERA wedges, Kord RWS
    const hullProfile = new THREE.Shape();
    hullProfile.moveTo(-L * 0.48, gY + 0.14);
    hullProfile.lineTo(L * 0.48, gY + 0.14);
    hullProfile.lineTo(L * 0.46, gY + 0.88);
    hullProfile.lineTo(-L * 0.25, gY + 0.88);
    hullProfile.lineTo(-L * 0.51, gY + 0.52);
    hullProfile.lineTo(-L * 0.45, gY + 0.14);
    addExtrude(hullGroup, hullProfile, W * 0.62, hullPrimaryMat, 0, 0, 0, 0, Math.PI / 2, 0, 0.03);
    // Relikt ERA bricks on glacis & side skirts + twin rear fuel drums + log
    for (let i = -3; i <= 3; i++) {
      addBox(hullGroup, 0.3, 0.14, 0.65, eraMat, i * 0.32, gY + 0.76, -L * 0.36, 0.34, 0, 0);
    }
    for (const s of [-1, 1] as const) {
      addBox(hullGroup, 0.62, 0.2, L * 0.92, hullAccentMat, s * (W * 0.38), gY + 0.76, 0);
      for (let ki = 0; ki < 6; ki++) {
        addBox(hullGroup, 0.14, 0.56, 0.84, eraMat, s * (W * 0.48), gY + 0.42, -2.1 + ki * 0.86);
      }
      addCyl(hullGroup, 0.24, 0.24, 1.15, 10, hullAccentMat, s * 0.65, gY + 0.86, L * 0.51, 0, 0, Math.PI / 2);
    }
    addCyl(hullGroup, 0.14, 0.14, 2.5, 8, accentColor.getHex() ? hullAccentMat : darkSteelMat, 0, gY + 0.52, L * 0.5, 0, 0, Math.PI / 2);

    // Compact rounded welded/cast T-90M turret with chevron Relikt ERA bricks & rear bustle box
    addCyl(turretYawPivot, 1.38, 1.56, 0.64, 16, turretPrimaryMat, 0, 0.32, 0.05);
    addBox(turretYawPivot, 2.05, 0.58, 1.15, eraMat, 0, 0.38, 1.52);
    for (const s of [-1, 1] as const) {
      for (let ei = 0; ei < 3; ei++) {
        addBox(
          turretYawPivot,
          0.62,
          0.54,
          0.42,
          eraMat,
          s * (0.45 + ei * 0.48),
          0.34,
          -1.38 + ei * 0.44,
          -0.18,
          s * (0.35 + ei * 0.25),
          0
        );
      }
      // Side slat/net turret skirt
      addBox(turretYawPivot, 0.14, 0.52, 1.45, hullAccentMat, s * 1.56, 0.34, 0.55);
    }
    // Sosna-U sight + Kord RWS + Whip antenna
    addBox(turretYawPivot, 0.42, 0.28, 0.46, hullAccentMat, 0.56, 0.72, -0.78);
    addBox(turretYawPivot, 0.28, 0.16, 0.08, opticsMat, 0.56, 0.72, -1.02);
    addCyl(turretYawPivot, 0.26, 0.28, 0.22, 10, turretPrimaryMat, 0.58, 0.76, 0.28);
    addBox(turretYawPivot, 0.24, 0.26, 0.45, darkSteelMat, 0.58, 0.96, 0.34);
    addCyl(turretYawPivot, 0.028, 0.028, 1.3, 6, darkSteelMat, 0.58, 1.02, -0.35, Math.PI / 2, 0, 0);
    addSmokePods(4, 1.58, 0.32, -0.1, 0.36);
    addBox(gunElevationPivot, 0.48, 0.42, 0.55, gunmetalMat, 0, 0, 0.12);
    buildStandardCannon(config.dims.barrelLength, 0.1, -2.35, 0.74, 0.16, true);
  } else if (id === 'challenger2') {
    // 4. Challenger 2 — Chunky Dorcester Chobham turret + TOGS barbette atop barrel + L30A1 rifled gun
    const hullProfile = new THREE.Shape();
    hullProfile.moveTo(-L * 0.49, gY + 0.18);
    hullProfile.lineTo(L * 0.49, gY + 0.18);
    hullProfile.lineTo(L * 0.48, gY + 1.12);
    hullProfile.lineTo(-L * 0.25, gY + 1.12);
    hullProfile.lineTo(-L * 0.5, gY + 0.68);
    hullProfile.lineTo(-L * 0.45, gY + 0.18);
    addExtrude(hullGroup, hullProfile, W * 0.62, hullPrimaryMat, 0, 0, 0, 0, Math.PI / 2, 0, 0.03);
    addBox(hullGroup, 2.1, 0.14, 1.85, louverMat, 0, gY + 1.12, 2.75);
    for (const s of [-1, 1] as const) {
      addBox(hullGroup, 0.72, 0.26, L * 0.94, hullAccentMat, s * (W * 0.38), gY + 0.92, 0);
      addBox(hullGroup, 0.14, 0.66, L * 0.9, eraMat, s * (W * 0.48), gY + 0.5, 0);
      addCyl(hullGroup, 0.26, 0.26, 0.86, 10, hullAccentMat, s * 0.68, gY + 0.92, L * 0.49, Math.PI / 2, 0, 0);
    }
    // Bulky Chobham Turret + rear stowage bins
    const turShape = new THREE.Shape();
    turShape.moveTo(-1.55, -1.55);
    turShape.lineTo(-0.98, -2.35);
    turShape.lineTo(0.98, -2.35);
    turShape.lineTo(1.55, -1.55);
    turShape.lineTo(1.58, 1.9);
    turShape.lineTo(1.18, 2.48);
    turShape.lineTo(-1.18, 2.48);
    turShape.lineTo(-1.58, 1.9);
    turShape.closePath();
    addExtrude(turretYawPivot, turShape, 0.92, turretPrimaryMat, 0, 0.42, 0.1, Math.PI / 2, 0, 0, 0.05);
    for (const s of [-1, 1] as const) {
      addBox(turretYawPivot, 0.92, 0.82, 1.28, eraMat, s * 0.88, 0.38, -1.62, -0.28, s * 0.28, 0);
      addBox(turretYawPivot, 0.26, 0.62, 1.85, hullAccentMat, s * 1.6, 0.4, 0.45);
    }
    addBox(turretYawPivot, 2.25, 0.56, 0.82, hullAccentMat, 0, 0.46, 2.66);
    // Commander cupola + TOGS II thermal barbette above gun mantlet
    addCyl(turretYawPivot, 0.36, 0.38, 0.28, 10, turretPrimaryMat, -0.68, 0.96, 0.15);
    addBox(turretYawPivot, 0.44, 0.22, 0.48, hullAccentMat, 0.64, 0.95, -0.65);
    addBox(gunElevationPivot, 0.56, 0.52, 0.68, turretPrimaryMat, 0, 0, 0.12);
    // Iconic TOGS II sight pod mounted atop mantlet
    addBox(gunElevationPivot, 0.42, 0.28, 0.52, hullAccentMat, 0, 0.42, -0.35);
    addBox(gunElevationPivot, 0.3, 0.18, 0.08, opticsMat, 0, 0.42, -0.62);
    addSmokePods(5, 1.62, 0.44, -0.85, 0.38);
    buildStandardCannon(config.dims.barrelLength, 0.092, -1.9, 0.74, 0.15, true);
  } else if (id === 'merkava4') {
    // 5. Merkava Mk.4 — UNIQUE FRONT-ENGINE HULL + rear-mounted wedge turret + ball-and-chain curtain!
    const hullProfile = new THREE.Shape();
    hullProfile.moveTo(-L * 0.48, gY + 0.18);
    hullProfile.lineTo(L * 0.48, gY + 0.18);
    hullProfile.lineTo(L * 0.48, gY + 1.02);
    hullProfile.lineTo(-L * 0.22, gY + 1.12); // Raised front engine deck!
    hullProfile.lineTo(-L * 0.52, gY + 0.62);
    hullProfile.lineTo(-L * 0.44, gY + 0.18);
    addExtrude(hullGroup, hullProfile, W * 0.64, hullPrimaryMat, 0, 0, 0, 0, Math.PI / 2, 0, 0.03);
    // Front-engine exhaust louvers & armored intake on starboard bow!
    addBox(hullGroup, 1.15, 0.12, 1.65, louverMat, 0.65, gY + 1.14, -2.15);
    addBox(hullGroup, 0.14, 0.32, 0.72, louverMat, W * 0.34, gY + 0.94, -1.85);
    // Rear crew access clamshell hatch
    addBox(hullGroup, 1.35, 0.65, 0.16, hullAccentMat, 0, gY + 0.58, L * 0.48);
    for (const s of [-1, 1] as const) {
      addBox(hullGroup, 0.75, 0.24, L * 0.94, hullAccentMat, s * (W * 0.39), gY + 0.88, 0);
      for (let ki = 0; ki < 6; ki++) {
        addBox(hullGroup, 0.12, 0.62, 0.98, eraMat, s * (W * 0.49), gY + 0.48, -2.45 + ki * 0.98);
      }
    }

    // Ultra-sleek low-profile wedge Merkava Mk.4 turret (rear-mounted!)
    const turShape = new THREE.Shape();
    turShape.moveTo(0, -2.42);
    turShape.lineTo(1.76, -0.35);
    turShape.lineTo(1.48, 2.05);
    turShape.lineTo(-1.48, 2.05);
    turShape.lineTo(-1.76, -0.35);
    turShape.closePath();
    addExtrude(turretYawPivot, turShape, 0.72, turretPrimaryMat, 0, 0.36, -0.1, Math.PI / 2, 0, 0, 0.06);
    for (const s of [-1, 1] as const) {
      addBox(turretYawPivot, 0.68, 0.44, 1.85, eraMat, s * 1.18, 0.42, -0.82, -0.22, s * 0.58, -s * 0.25);
    }
    addBox(turretYawPivot, 2.45, 0.46, 0.95, hullAccentMat, 0, 0.42, 2.25);
    // Signature Ball-and-Chain RPG curtain hanging below rear bustle!
    for (let ci = -5; ci <= 5; ci++) {
      addCyl(turretYawPivot, 0.015, 0.015, 0.45, 5, darkSteelMat, ci * 0.21, 0.02, 2.66);
      addCyl(turretYawPivot, 0.055, 0.055, 0.08, 6, darkSteelMat, ci * 0.21, -0.2, 2.66);
    }
    addBox(turretYawPivot, 0.44, 0.26, 0.5, hullAccentMat, -0.68, 0.82, -0.35);
    addBox(turretYawPivot, 0.3, 0.14, 0.08, opticsMat, -0.68, 0.82, -0.62);
    addCyl(turretYawPivot, 0.26, 0.3, 0.2, 10, turretPrimaryMat, 0.66, 0.78, 0.35);
    addSmokePods(4, 1.72, 0.36, 0.2, 0.42);
    addBox(gunElevationPivot, 0.54, 0.42, 0.65, gunmetalMat, 0, 0, 0.15);
    buildStandardCannon(config.dims.barrelLength, 0.095, -2.05, 0.72, 0.15, true);
  } else if (id === 'leclerc') {
    // 6. Leclerc XLR — Modular boxy turret with elongated autoloader bustle + Galix launchers
    const hullProfile = new THREE.Shape();
    hullProfile.moveTo(-L * 0.48, gY + 0.16);
    hullProfile.lineTo(L * 0.48, gY + 0.16);
    hullProfile.lineTo(L * 0.47, gY + 1.0);
    hullProfile.lineTo(-L * 0.26, gY + 1.0);
    hullProfile.lineTo(-L * 0.5, gY + 0.58);
    hullProfile.lineTo(-L * 0.44, gY + 0.16);
    addExtrude(hullGroup, hullProfile, W * 0.63, hullPrimaryMat, 0, 0, 0, 0, Math.PI / 2, 0, 0.03);
    addBox(hullGroup, 2.15, 0.14, 1.55, louverMat, 0, gY + 1.0, 2.35);
    for (const s of [-1, 1] as const) {
      addBox(hullGroup, 0.72, 0.22, L * 0.94, hullAccentMat, s * (W * 0.38), gY + 0.84, 0);
      addBox(hullGroup, 0.14, 0.58, L * 0.88, eraMat, s * (W * 0.48), gY + 0.46, 0);
    }
    // Modular angular Leclerc turret + long rear autoloader bustle
    addBox(turretYawPivot, 2.68, 0.78, 3.8, turretPrimaryMat, 0, 0.38, 0.65);
    for (const s of [-1, 1] as const) {
      addBox(turretYawPivot, 0.88, 0.74, 1.25, eraMat, s * 0.92, 0.36, -1.35, -0.18, s * 0.26, 0);
      addBox(turretYawPivot, 0.24, 0.7, 2.85, eraMat, s * 1.46, 0.38, 0.35);
      // Galix side grenade box
      addBox(turretYawPivot, 0.22, 0.24, 0.75, hullAccentMat, s * 1.54, 0.48, 1.95);
    }
    addBox(turretYawPivot, 2.22, 0.64, 1.15, hullAccentMat, 0, 0.42, 2.85);
    addCyl(turretYawPivot, 0.2, 0.24, 0.48, 10, turretPrimaryMat, -0.68, 0.96, -0.35);
    addBox(turretYawPivot, 0.46, 0.28, 0.46, hullAccentMat, 0.72, 0.84, -0.95);
    addBox(turretYawPivot, 0.32, 0.16, 0.08, opticsMat, 0.72, 0.84, -1.2);
    addBox(gunElevationPivot, 0.56, 0.46, 0.62, gunmetalMat, 0, 0, 0.1);
    buildStandardCannon(config.dims.barrelLength, 0.095, -2.55, 0.74, 0.145, true);
  } else if (id === 'type99a') {
    // 7. Type 99A — Arrowhead FY-5 ERA wedges + active laser defense emitter mast + 125mm ZPT-98
    const hullProfile = new THREE.Shape();
    hullProfile.moveTo(-L * 0.48, gY + 0.16);
    hullProfile.lineTo(L * 0.48, gY + 0.16);
    hullProfile.lineTo(L * 0.46, gY + 0.92);
    hullProfile.lineTo(-L * 0.24, gY + 0.92);
    hullProfile.lineTo(-L * 0.5, gY + 0.54);
    hullProfile.lineTo(-L * 0.44, gY + 0.16);
    addExtrude(hullGroup, hullProfile, W * 0.62, hullPrimaryMat, 0, 0, 0, 0, Math.PI / 2, 0, 0.03);
    for (let i = -3; i <= 3; i++) {
      addBox(hullGroup, 0.3, 0.13, 0.68, eraMat, i * 0.32, gY + 0.78, -L * 0.36, 0.36, 0, 0);
    }
    for (const s of [-1, 1] as const) {
      addBox(hullGroup, 0.66, 0.2, L * 0.92, hullAccentMat, s * (W * 0.38), gY + 0.8, 0);
      addBox(hullGroup, 0.11, 0.56, L * 0.88, eraMat, s * (W * 0.48), gY + 0.45, 0);
      addCyl(hullGroup, 0.24, 0.24, 1.0, 10, hullAccentMat, s * 0.72, gY + 0.9, L * 0.48, 0, 0, Math.PI / 2);
    }
    // Arrowhead Type 99A turret
    addBox(turretYawPivot, 2.55, 0.72, 2.85, turretPrimaryMat, 0, 0.38, 0.45);
    addBox(turretYawPivot, 2.15, 0.58, 0.95, hullAccentMat, 0, 0.42, 2.12);
    for (const s of [-1, 1] as const) {
      const wedge = new THREE.Shape();
      wedge.moveTo(0, -1.15);
      wedge.lineTo(0.75, -0.35);
      wedge.lineTo(0.75, 0.35);
      wedge.lineTo(0, 1.15);
      wedge.closePath();
      addExtrude(turretYawPivot, wedge, 1.24, eraMat, s * 0.78, 0.36, -1.25, 0, Math.PI / 2 - s * 0.34, 0, 0.02);
      addBox(turretYawPivot, 0.22, 0.58, 2.2, eraMat, s * 1.42, 0.38, 0.45);
    }
    // Signature active laser defense mast on turret left rear + panoramic commander sight
    addBox(turretYawPivot, 0.38, 0.44, 0.46, darkSteelMat, -0.78, 0.95, 0.95);
    addBox(turretYawPivot, 0.28, 0.18, 0.08, redOpticsMat, -0.78, 1.02, 0.7);
    addCyl(turretYawPivot, 0.18, 0.22, 0.42, 10, turretPrimaryMat, 0.68, 0.92, -0.3);
    addSmokePods(5, 1.54, 0.38, 0.1, 0.34);
    addBox(gunElevationPivot, 0.5, 0.42, 0.58, gunmetalMat, 0, 0, 0.1);
    buildStandardCannon(config.dims.barrelLength, 0.1, -2.4, 0.72, 0.16, true);
  } else if (id === 'k2') {
    // 8. K2 Black Panther — Angular composite turret, side ERA/slat boxes, visible suspension actuators, long L/55 barrel
    const hullProfile = new THREE.Shape();
    hullProfile.moveTo(-L * 0.48, gY + 0.18);
    hullProfile.lineTo(L * 0.48, gY + 0.18);
    hullProfile.lineTo(L * 0.47, gY + 0.98);
    hullProfile.lineTo(-L * 0.25, gY + 0.98);
    hullProfile.lineTo(-L * 0.51, gY + 0.58);
    hullProfile.lineTo(-L * 0.44, gY + 0.18);
    addExtrude(hullGroup, hullProfile, W * 0.62, hullPrimaryMat, 0, 0, 0, 0, Math.PI / 2, 0, 0.03);
    addBox(hullGroup, 2.1, 0.13, 1.65, louverMat, 0, gY + 0.98, 2.55);
    for (const s of [-1, 1] as const) {
      addBox(hullGroup, 0.7, 0.22, L * 0.94, hullAccentMat, s * (W * 0.38), gY + 0.84, 0);
      // Half-height segmented composite skirts exposing lower hydropneumatic roadwheels
      for (let ki = 0; ki < 5; ki++) {
        addBox(hullGroup, 0.12, 0.42, 1.05, eraMat, s * (W * 0.48), gY + 0.58, -2.2 + ki * 1.12);
      }
    }
    const turShape = new THREE.Shape();
    turShape.moveTo(-1.55, -1.2);
    turShape.lineTo(-1.05, -2.35);
    turShape.lineTo(1.05, -2.35);
    turShape.lineTo(1.55, -1.2);
    turShape.lineTo(1.48, 2.15);
    turShape.lineTo(1.05, 2.75);
    turShape.lineTo(-1.05, 2.75);
    turShape.lineTo(-1.48, 2.15);
    turShape.closePath();
    addExtrude(turretYawPivot, turShape, 0.78, turretPrimaryMat, 0, 0.4, 0.15, Math.PI / 2, 0, 0, 0.04);
    for (const s of [-1, 1] as const) {
      addBox(turretYawPivot, 0.95, 0.72, 1.25, eraMat, s * 0.85, 0.38, -1.65, -0.32, s * 0.26, 0);
      addBox(turretYawPivot, 0.22, 0.56, 2.4, eraMat, s * 1.54, 0.4, 0.45);
    }
    addCyl(turretYawPivot, 0.2, 0.22, 0.46, 10, turretPrimaryMat, -0.72, 0.98, -0.45);
    addBox(turretYawPivot, 0.44, 0.26, 0.44, hullAccentMat, 0.68, 0.86, -0.95);
    addBox(turretYawPivot, 0.32, 0.16, 0.08, opticsMat, 0.68, 0.86, -1.18);
    addSmokePods(6, 1.62, 0.4, -0.55, 0.36);
    addBox(gunElevationPivot, 0.56, 0.48, 0.62, gunmetalMat, 0, 0, 0.1);
    buildStandardCannon(config.dims.barrelLength, 0.095, -2.5, 0.78, 0.15, true);
  } else if (id === 't72b3') {
    // 9. T-72B3M — Classic Soviet cast dome turret + clamshell Kontakt-5 ERA wedges + rear drums + NSVT MG
    const hullProfile = new THREE.Shape();
    hullProfile.moveTo(-L * 0.48, gY + 0.14);
    hullProfile.lineTo(L * 0.48, gY + 0.14);
    hullProfile.lineTo(L * 0.46, gY + 0.86);
    hullProfile.lineTo(-L * 0.24, gY + 0.86);
    hullProfile.lineTo(-L * 0.51, gY + 0.5);
    hullProfile.lineTo(-L * 0.45, gY + 0.14);
    addExtrude(hullGroup, hullProfile, W * 0.62, hullPrimaryMat, 0, 0, 0, 0, Math.PI / 2, 0, 0.03);
    for (let i = -3; i <= 3; i++) {
      addBox(hullGroup, 0.28, 0.12, 0.58, eraMat, i * 0.31, gY + 0.74, -L * 0.36, 0.36, 0, 0);
    }
    for (const s of [-1, 1] as const) {
      addBox(hullGroup, 0.62, 0.2, L * 0.9, hullAccentMat, s * (W * 0.38), gY + 0.74, 0);
      addBox(hullGroup, 0.09, 0.52, L * 0.86, rubberMat, s * (W * 0.47), gY + 0.42, 0.05);
      addCyl(hullGroup, 0.25, 0.25, 1.1, 10, hullAccentMat, s * 0.62, gY + 0.84, L * 0.51, 0, 0, Math.PI / 2);
    }
    addCyl(hullGroup, 0.15, 0.15, 2.45, 8, hullAccentMat, 0, gY + 0.52, L * 0.49, 0, 0, Math.PI / 2);

    // Classic cast dome turret + clamshell Kontakt-5 ERA wedges + snorkel tube
    const dome = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(1.48, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.55)),
      turretPrimaryMat
    );
    dome.scale.set(1.04, 0.52, 1.12);
    dome.position.set(0, 0.08, 0.05);
    turretYawPivot.add(dome);
    for (const s of [-1, 1] as const) {
      for (let ei = 0; ei < 3; ei++) {
        addBox(
          turretYawPivot,
          0.54,
          0.42,
          0.34,
          eraMat,
          s * (0.42 + ei * 0.44),
          0.3,
          -1.32 + ei * 0.36,
          -0.24,
          s * (0.36 + ei * 0.26),
          0
        );
      }
    }
    addBox(turretYawPivot, 1.55, 0.42, 0.62, hullAccentMat, 0, 0.34, 1.48);
    // Snorkel tube across rear + Sosna-U sight + Commander NSVT MG
    addCyl(turretYawPivot, 0.11, 0.11, 2.1, 8, hullAccentMat, 0, 0.66, 1.56, 0, 0, Math.PI / 2);
    addBox(turretYawPivot, 0.36, 0.26, 0.42, darkSteelMat, 0.52, 0.68, -0.78);
    addBox(turretYawPivot, 0.24, 0.14, 0.08, opticsMat, 0.52, 0.68, -1.0);
    addCyl(turretYawPivot, 0.26, 0.28, 0.22, 10, turretPrimaryMat, 0.52, 0.74, 0.25);
    addCyl(turretYawPivot, 0.024, 0.024, 1.25, 6, darkSteelMat, 0.52, 0.96, -0.35, Math.PI / 2, 0, 0);
    addSmokePods(4, 1.44, 0.28, 0.08, 0.32);
    addBox(gunElevationPivot, 0.44, 0.4, 0.52, gunmetalMat, 0, 0, 0.12);
    buildStandardCannon(config.dims.barrelLength, 0.1, -2.25, 0.72, 0.155, true);
  } else {
    // 10. M60A3 Patton — Tall cast boat hull, exposed return rollers (NO side skirts!), needle-nose turret + tall M19 cupola + 105mm M68
    const hullProfile = new THREE.Shape();
    hullProfile.moveTo(-L * 0.46, gY + 0.16);
    hullProfile.lineTo(L * 0.47, gY + 0.16);
    hullProfile.lineTo(L * 0.46, gY + 1.26); // High engine deck!
    hullProfile.lineTo(-L * 0.22, gY + 1.16);
    hullProfile.lineTo(-L * 0.5, gY + 0.66);
    hullProfile.lineTo(-L * 0.42, gY + 0.16);
    addExtrude(hullGroup, hullProfile, W * 0.62, hullPrimaryMat, 0, 0, 0, 0, Math.PI / 2, 0, 0.08);
    addBox(hullGroup, 2.0, 0.16, 1.8, louverMat, 0, gY + 1.26, 2.35);
    // Thin mudguard fenders only (exposing all 6 road wheels + 3 return rollers cleanly!)
    for (const s of [-1, 1] as const) {
      addBox(hullGroup, 0.72, 0.08, L * 0.96, hullAccentMat, s * (W * 0.39), gY + 0.96, 0);
      addBox(hullGroup, 0.24, 0.2, 0.36, darkSteelMat, s * (W * 0.38), gY + 1.08, -L * 0.42);
    }

    // M60A3 Cast Needle-Nose Oval Turret + Bustle + Tall M19 Commander Cupola + IR Searchlight
    const dome = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(1.42, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.62)),
      turretPrimaryMat
    );
    dome.scale.set(0.95, 0.62, 1.38);
    dome.position.set(0, 0.08, -0.05);
    turretYawPivot.add(dome);
    addBox(turretYawPivot, 1.42, 0.52, 1.05, hullAccentMat, 0, 0.38, 1.85);
    addBox(turretYawPivot, 1.65, 0.44, 0.42, darkSteelMat, 0, 0.42, 2.48); // Rear bustle rack
    // Signature Tall Cylindrical M19 Cupola + .50cal dome!
    addCyl(turretYawPivot, 0.36, 0.4, 0.54, 12, turretPrimaryMat, 0.26, 1.04, 0.18);
    addBox(turretYawPivot, 0.24, 0.14, 0.08, opticsMat, 0.26, 1.12, -0.18);
    addCyl(turretYawPivot, 0.025, 0.025, 1.1, 6, darkSteelMat, 0.26, 1.1, -0.68, Math.PI / 2, 0, 0);
    // Coaxial AN/VSS Xenon Searchlight beside mantlet
    addBox(gunElevationPivot, 0.52, 0.46, 0.56, hullPrimaryMat, 0, 0, 0.12);
    addBox(gunElevationPivot, 0.44, 0.44, 0.38, darkSteelMat, 0.58, 0.22, -0.18);
    addBox(gunElevationPivot, 0.34, 0.34, 0.06, opticsMat, 0.58, 0.22, -0.38);
    addSmokePods(4, 1.32, 0.38, -0.45, 0.3);
    buildStandardCannon(config.dims.barrelLength, 0.078, -1.75, 0.68, 0.135, false, true);
  }

  const hullMats = [hullPrimaryMat, hullAccentMat, eraMat];
  const turretMats = [turretPrimaryMat, hullAccentMat, eraMat];
  const baseHullColors = hullMats.map((m) => m.color.clone());
  const baseTurretColors = turretMats.map((m) => m.color.clone());

  const inst: TankModelInstance = {
    config,
    root,
    hullGroup,
    turretYawPivot,
    gunElevationPivot,
    barrelRecoilGroup,
    muzzleFlash,
    hullMats,
    turretMats,
    baseHullColors,
    baseTurretColors,
    roadWheelsL,
    roadWheelsR,
    armsL,
    armsR,
    sprocketL,
    sprocketR,
    idlerL,
    idlerR,
    rollersL,
    rollersR,
    trackInstL,
    trackInstR,
    trackSpline: splineInfo.pts,
    trackLoopLen: splineInfo.totalLen,
    trackSegLens: splineInfo.segLens,
    disposables: { geometries, materials },
  };

  updateTankModelVisuals(
    inst,
    0,
    0,
    0,
    0,
    0,
    0,
    { hull: 1, leftTrack: 1, rightTrack: 1, turret: 1, engine: 1, breech: 1 }
  );

  return inst;
}

const _sampleOut = { y: 0, z: 0, pitch: 0 };

export function updateTankModelVisuals(
  inst: TankModelInstance,
  trackDispL: number,
  trackDispR: number,
  turretYawRad: number,
  gunElevRad: number,
  recoilRatio: number,
  flashAlpha: number,
  damage: TankDamageState,
  wheelDropL?: number[],
  wheelDropR?: number[]
): void {
  const { dims } = inst.config;
  const r = dims.wheelRadius;
  const halfGauge = dims.trackGauge * 0.5;
  const linkCount = dims.trackLinkCount;
  const stepLen = inst.trackLoopLen / linkCount;

  inst.turretYawPivot.rotation.y = turretYawRad;
  inst.gunElevationPivot.rotation.x = gunElevRad;
  inst.barrelRecoilGroup.position.z = recoilRatio * dims.recoilDist;

  if (flashAlpha > 0.02) {
    inst.muzzleFlash.visible = true;
    const mat = inst.muzzleFlash.material as THREE.MeshBasicMaterial;
    mat.opacity = flashAlpha;
    const s = 0.8 + flashAlpha * 0.65;
    inst.muzzleFlash.scale.set(s, s, 0.8 + flashAlpha * 0.9);
  } else {
    inst.muzzleFlash.visible = false;
  }

  // Rotate sprockets, idlers, return rollers, and road wheels cleanly by exact displacement!
  const rotL = -trackDispL / r;
  const rotR = -trackDispR / r;
  inst.sprocketL.rotation.x = rotL;
  inst.idlerL.rotation.x = rotL;
  inst.sprocketR.rotation.x = rotR;
  inst.idlerR.rotation.x = rotR;
  for (let i = 0; i < inst.rollersL.length; i++) {
    inst.rollersL[i].rotation.x = rotL * 2.2;
    inst.rollersR[i].rotation.x = rotR * 2.2;
  }

  const baseWheelY = r + 0.04;
  for (let wi = 0; wi < inst.roadWheelsL.length; wi++) {
    const dL = wheelDropL ? wheelDropL[wi] ?? 0 : 0;
    const dR = wheelDropR ? wheelDropR[wi] ?? 0 : 0;
    inst.roadWheelsL[wi].rotation.x = rotL;
    inst.roadWheelsR[wi].rotation.x = rotR;
    inst.roadWheelsL[wi].position.y = baseWheelY + dL;
    inst.roadWheelsR[wi].position.y = baseWheelY + dR;
    if (inst.armsL[wi]) inst.armsL[wi].rotation.x = -dL * 1.4;
    if (inst.armsR[wi]) inst.armsR[wi].rotation.x = -dR * 1.4;
  }

  // Update Left & Right closed-loop InstancedMesh track belts
  const leftSnapped = damage.leftTrack < 0.25;
  const rightSnapped = damage.rightTrack < 0.25;
  for (let side = 0; side < 2; side++) {
    const isLeft = side === 0;
    const snapped = isLeft ? leftSnapped : rightSnapped;
    const xPos = (isLeft ? -1 : 1) * halfGauge;
    const disp = isLeft ? trackDispL : trackDispR;
    const mesh = isLeft ? inst.trackInstL : inst.trackInstR;
    const drops = isLeft ? wheelDropL : wheelDropR;

    for (let i = 0; i < linkCount; i++) {
      const s = i * stepLen + disp;
      sampleTrackLoop(inst.trackSpline, inst.trackSegLens, inst.trackLoopLen, s, _sampleOut);

      let y = _sampleOut.y;
      let z = _sampleOut.z;
      let pitch = _sampleOut.pitch;

      // Ground run conforms dynamically under terrain-compressed road wheels
      if (drops && y < 0.12) {
        let bestDrop = 0;
        let minDz = 1.2;
        for (let wi = 0; wi < dims.wheelStationsZ.length; wi++) {
          const dz = Math.abs(z - dims.wheelStationsZ[wi]);
          if (dz < minDz) {
            minDz = dz;
            bestDrop = drops[wi] ?? 0;
          }
        }
        y += bestDrop * 0.72;
      }

      if (snapped && y > r + 0.14) {
        // Broken track loses upper tension and collapses downward around fenders/ground
        y = 0.05 + (i % 3) * 0.04;
        pitch = 0.08 * ((i % 2) * 2 - 1);
      }

      _tmpPos.set(xPos, y, z);
      _tmpEuler.set(pitch, 0, 0);
      _tmpQuat.setFromEuler(_tmpEuler);
      _tmpMat4.compose(_tmpPos, _tmpQuat, _tmpScale);
      mesh.setMatrixAt(i, _tmpMat4);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  // Visual armor charring when hull or turret suffers heavy damage
  const hullChar = THREE.MathUtils.clamp((0.75 - damage.hull) * 1.15, 0, 0.72);
  for (let i = 0; i < inst.hullMats.length; i++) {
    inst.hullMats[i].color.copy(inst.baseHullColors[i]).lerp(_sootCol, hullChar);
  }
  const turChar = THREE.MathUtils.clamp((0.75 - Math.min(damage.hull, damage.turret)) * 1.15, 0, 0.72);
  for (let i = 0; i < inst.turretMats.length; i++) {
    inst.turretMats[i].color.copy(inst.baseTurretColors[i]).lerp(_sootCol, turChar);
  }
}

export function disposeTankModel(inst: TankModelInstance): void {
  inst.disposables.geometries.forEach((g) => g.dispose());
  inst.disposables.materials.forEach((m) => m.dispose());
}
