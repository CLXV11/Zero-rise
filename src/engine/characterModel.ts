import * as THREE from 'three';
import { groundHeightAt } from './worldBuilder';

export interface CharacterAnimState {
  prevPos: THREE.Vector3;
  prevYaw: number;
  yawVelocity: number;
  speedBlend: number;
  sprintBlend: number;
  jumpBlend: number;
  landingBlend: number;
  wasInAir: boolean;
  cloakAngles: number[];
  cloakRolls: number[];
  lastTime: number;
}

export interface ManMesh {
  g: THREE.Group;
  body: THREE.Group;
  head: THREE.Group;
  l: THREE.Group;
  shinL: THREE.Group;
  r: THREE.Group;
  shinR: THREE.Group;
  al: THREE.Group;
  foreL: THREE.Group;
  ar: THREE.Group;
  foreR: THREE.Group;
  chute: THREE.Group;
  sh: THREE.Mesh;
  cloakTiers: THREE.Group[];
  state: CharacterAnimState;
}

let _softShadowTex: THREE.CanvasTexture | null = null;
let _softShadowGeo: THREE.BufferGeometry | null = null;
let _cloakCrestTex: THREE.CanvasTexture | null = null;
let _clothNormalTex: THREE.CanvasTexture | null = null;
let _armorRoughTex: THREE.CanvasTexture | null = null;

export function getSoftShadowTexture(): THREE.CanvasTexture {
  if (_softShadowTex) return _softShadowTex;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    grad.addColorStop(0.0, 'rgba(4, 7, 17, 0.92)');
    grad.addColorStop(0.45, 'rgba(4, 7, 17, 0.56)');
    grad.addColorStop(0.78, 'rgba(4, 7, 17, 0.18)');
    grad.addColorStop(1.0, 'rgba(4, 7, 17, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  _softShadowTex = tex;
  return tex;
}

export function createShadowCircle(scene: THREE.Scene): THREE.Mesh {
  if (!_softShadowGeo) {
    _softShadowGeo = new THREE.PlaneGeometry(2.3, 2.3).rotateX(-Math.PI / 2);
  }
  const m = new THREE.Mesh(
    _softShadowGeo,
    new THREE.MeshBasicMaterial({
      map: getSoftShadowTexture(),
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  );
  m.castShadow = false;
  m.receiveShadow = false;
  scene.add(m);
  return m;
}

/**
 * Procedural high-resolution canvas texture for the assassin cloak:
 * Features woven dark charcoal cloth, distressed fold shading,
 * the distinct silver winged blade crest emblem on the back, and shredded hem at the bottom.
 */
export function getCloakCrestTexture(): THREE.CanvasTexture {
  if (_cloakCrestTex) return _cloakCrestTex;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // 1. Deep charcoal/black stealth woven fabric background
    const bgGrad = ctx.createLinearGradient(0, 0, 0, 1024);
    bgGrad.addColorStop(0, '#090a0f');
    bgGrad.addColorStop(0.25, '#12141a');
    bgGrad.addColorStop(0.65, '#0d0e13');
    bgGrad.addColorStop(1.0, '#07080b');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, 512, 1024);

    // Subtle cloth fold shading / fabric creasing
    for (let x = 32; x < 512; x += 44) {
      const creaseGrad = ctx.createLinearGradient(x - 18, 0, x + 18, 0);
      creaseGrad.addColorStop(0, 'rgba(0,0,0,0)');
      creaseGrad.addColorStop(0.5, 'rgba(255,255,255,0.028)');
      creaseGrad.addColorStop(1, 'rgba(0,0,0,0.18)');
      ctx.fillStyle = creaseGrad;
      ctx.fillRect(x - 22, 0, 44, 1024);
    }

    // 2. Silver Winged Blade Crest Emblem on the upper-middle back (center x=256, y=270)
    ctx.save();
    ctx.translate(256, 270);

    // Circular halo / runic aegis ring
    ctx.beginPath();
    ctx.arc(0, 0, 84, 0, Math.PI * 2);
    ctx.lineWidth = 5.5;
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.45)';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, 68, 0, Math.PI * 2);
    ctx.lineWidth = 2.0;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.65)';
    ctx.stroke();

    // Symmetrical Feathered Wings flaring outward
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.scale(side, 1);

      const feathers = [
        { p1: [18, -36], p2: [142, -96], p3: [198, -68], p4: [122, -44], p5: [25, -20] },
        { p1: [20, -16], p2: [156, -46], p3: [188, -18], p4: [126, -4], p5: [25, 6] },
        { p1: [20, 12], p2: [146, 12], p3: [168, 32], p4: [112, 36], p5: [22, 28] },
        { p1: [18, 34], p2: [122, 56], p3: [136, 76], p4: [86, 72], p5: [18, 48] },
        { p1: [14, 54], p2: [92, 92], p3: [100, 110], p4: [62, 96], p5: [14, 66] },
      ];

      for (let i = 0; i < feathers.length; i++) {
        const f = feathers[i];
        ctx.beginPath();
        ctx.moveTo(f.p1[0], f.p1[1]);
        ctx.quadraticCurveTo(f.p2[0], f.p2[1], f.p3[0], f.p3[1]);
        ctx.quadraticCurveTo(f.p4[0], f.p4[1], f.p5[0], f.p5[1]);
        ctx.closePath();

        const wingGrad = ctx.createLinearGradient(f.p1[0], f.p1[1], f.p3[0], f.p3[1]);
        wingGrad.addColorStop(0, '#f8fafc');
        wingGrad.addColorStop(0.35, '#e2e8f0');
        wingGrad.addColorStop(0.7, '#94a3b8');
        wingGrad.addColorStop(1.0, '#475569');
        ctx.fillStyle = wingGrad;
        ctx.fill();

        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#334155';
        ctx.stroke();
      }

      ctx.restore();
    }

    // Central Silver Dagger / Winged Blade
    ctx.beginPath();
    ctx.moveTo(0, 155); // Sharp blade tip pointing down
    ctx.lineTo(16, 32);
    ctx.lineTo(24, -28);
    ctx.lineTo(58, -34); // Right crossguard wing
    ctx.lineTo(58, -48);
    ctx.lineTo(18, -48);
    ctx.lineTo(15, -92); // Grip right
    ctx.lineTo(26, -96); // Pommel right
    ctx.lineTo(0, -120); // Top pommel spike
    ctx.lineTo(-26, -96);
    ctx.lineTo(-15, -92);
    ctx.lineTo(-18, -48);
    ctx.lineTo(-58, -48);
    ctx.lineTo(-58, -34);
    ctx.lineTo(-24, -28);
    ctx.lineTo(-16, 32);
    ctx.closePath();

    const bladeGrad = ctx.createLinearGradient(-30, 0, 30, 0);
    bladeGrad.addColorStop(0, '#64748b');
    bladeGrad.addColorStop(0.35, '#f1f5f9');
    bladeGrad.addColorStop(0.5, '#ffffff');
    bladeGrad.addColorStop(0.65, '#cbd5e1');
    bladeGrad.addColorStop(1.0, '#475569');
    ctx.fillStyle = bladeGrad;
    ctx.fill();

    ctx.lineWidth = 2.0;
    ctx.strokeStyle = '#334155';
    ctx.stroke();

    // Central Fuller groove on blade
    ctx.beginPath();
    ctx.moveTo(0, -32);
    ctx.lineTo(0, 130);
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = '#334155';
    ctx.stroke();

    ctx.restore();

    // 3. Shredded / Torn Ragged Hem along the bottom edge (y=870 to 1024)
    ctx.fillStyle = '#06070a';
    ctx.beginPath();
    ctx.moveTo(0, 910);
    const teeth = 20;
    for (let i = 0; i < teeth; i++) {
      const step = 512 / teeth;
      const x1 = i * step + step * 0.5;
      const y1 = 980 + Math.sin(i * 1.8) * 36 + (i % 2 === 0 ? 18 : -16);
      const x2 = (i + 1) * step;
      const y2 = 905 + Math.cos(i * 2.1) * 22;
      ctx.lineTo(x1, y1);
      ctx.lineTo(x2, y2);
    }
    ctx.lineTo(512, 1024);
    ctx.lineTo(0, 1024);
    ctx.closePath();
    ctx.fill();

    // Distressed fray threads
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 2.0;
    for (let x = 12; x < 505; x += 20) {
      const h = 925 + (x % 31) * 2;
      ctx.beginPath();
      ctx.moveTo(x, h);
      ctx.lineTo(x + ((x % 7) - 3), h + 42 + (x % 28));
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  _cloakCrestTex = tex;
  return tex;
}

/** Helper to generate curved cloak segment geometry with top pivot and exact UV slice */
function makeCloakSegmentGeo(w: number, h: number, vMin: number, vMax: number): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(w, h, 6, 2);
  geo.translate(0, -h * 0.5, 0); // Pivot around the top edge
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    // Subtle cylindrical curve so the cloak hugs the back in 3D
    pos.setZ(i, -Math.pow(x / (w * 0.5), 2) * 0.038);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();

  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    const v = uv.getY(i);
    uv.setY(i, vMin + v * (vMax - vMin));
  }
  uv.needsUpdate = true;
  return geo;
}

/**
 * Builds an articulated, high-detail 3D tactical assassin character:
 * Matches the reference image turnaround:
 * - Peaked cowl hood with shadowed interior cavity
 * - Concealed ninja half-mask with glowing violet/purple eye slits (#c084fc)
 * - Draped cowl neck mantle
 * - Segmented ballistic trauma plates on chest & abdomen
 * - Dual crossed leather tactical harness (X-harness) with brushed silver buckles
 * - Heavy utility belt with silver buckle, ammo pouches, and drop holster straps
 * - Armored shoulder pauldrons, reinforced forearm gauntlets/vambraces with rivets, fingerless gloves
 * - Cargo combat trousers with faceted knee armor guards and shin greaves
 * - Heavy military combat boots with lugged soles
 * - 5-tier chained dynamic physics cloak with silver winged blade crest and shredded hem
 */
function getCharacterPbrMaps(): { clothNormal: THREE.CanvasTexture; armorRoughness: THREE.CanvasTexture } {
  if (_clothNormalTex && _armorRoughTex) {
    return { clothNormal: _clothNormalTex, armorRoughness: _armorRoughTex };
  }
  const size = 256;
  const nc = document.createElement('canvas');
  nc.width = size;
  nc.height = size;
  const nctx = nc.getContext('2d')!;
  const nImg = nctx.createImageData(size, size);
  const rc = document.createElement('canvas');
  rc.width = size;
  rc.height = size;
  const rctx = rc.getContext('2d')!;
  const rImg = rctx.createImageData(size, size);

  const tau = Math.PI * 2;
  const hAt = (u: number, v: number) =>
    Math.sin(tau * u * 32) * Math.cos(tau * v * 32) * 0.22 +
    Math.sin(tau * (u * 8 + v * 5)) * 0.14;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const vp = ((y + 1) % size) / size;
    const vm = ((y - 1 + size) % size) / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const up = ((x + 1) % size) / size;
      const um = ((x - 1 + size) % size) / size;
      const dx = (hAt(up, v) - hAt(um, v)) * 1.6;
      const dy = (hAt(u, vp) - hAt(u, vm)) * 1.6;
      const inv = 1 / Math.hypot(-dx, -dy, 1);
      const idx = (y * size + x) * 4;
      nImg.data[idx] = Math.round(((-dx * inv) * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round(((-dy * inv) * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round(((1 * inv) * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;

      const rVal = Math.round(THREE.MathUtils.clamp((0.68 + hAt(u, v) * 0.35) * 255, 110, 240));
      rImg.data[idx] = rVal;
      rImg.data[idx + 1] = rVal;
      rImg.data[idx + 2] = rVal;
      rImg.data[idx + 3] = 255;
    }
  }
  nctx.putImageData(nImg, 0, 0);
  rctx.putImageData(rImg, 0, 0);

  const clothNormal = new THREE.CanvasTexture(nc);
  clothNormal.colorSpace = THREE.NoColorSpace;
  clothNormal.wrapS = clothNormal.wrapT = THREE.RepeatWrapping;
  clothNormal.repeat.set(3, 3);

  const armorRoughness = new THREE.CanvasTexture(rc);
  armorRoughness.colorSpace = THREE.NoColorSpace;
  armorRoughness.wrapS = armorRoughness.wrapT = THREE.RepeatWrapping;
  armorRoughness.repeat.set(2, 2);

  _clothNormalTex = clothNormal;
  _armorRoughTex = armorRoughness;
  return { clothNormal, armorRoughness };
}

export function makeCharacterMesh(
  scene: THREE.Scene,
  jacketColor: number,
  pantsColor: number,
  lithamColor: number,
  withParachute: boolean
): ManMesh {
  void jacketColor;
  void lithamColor;
  const g = new THREE.Group();
  const { clothNormal, armorRoughness } = getCharacterPbrMaps();

  // Upgraded AAA PBR Tactical & Woven Materials
  const cowlMat = new THREE.MeshStandardMaterial({
    color: 0x101319,
    normalMap: clothNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.78,
    metalness: 0.14,
    envMapIntensity: 1.25,
  });
  const cowlShadowMat = new THREE.MeshBasicMaterial({ color: 0x040507 });
  const maskMat = new THREE.MeshStandardMaterial({
    color: 0x0b0d12,
    normalMap: clothNormal,
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughness: 0.86,
    metalness: 0.08,
  });
  const mantleMat = new THREE.MeshStandardMaterial({
    color: 0x161a23,
    normalMap: clothNormal,
    normalScale: new THREE.Vector2(0.5, 0.5),
    roughness: 0.74,
    metalness: 0.14,
    envMapIntensity: 1.3,
  });
  // Signature faint glowing violet-purple assassin eyes
  const eyeVioletMat = new THREE.MeshBasicMaterial({ color: 0xc084fc });
  const eyeGlowMat = new THREE.MeshBasicMaterial({ color: 0xa855f7, transparent: true, opacity: 0.52 });

  const armorMat = new THREE.MeshStandardMaterial({
    color: 0x181c26,
    roughnessMap: armorRoughness,
    roughness: 0.46,
    metalness: 0.58,
    envMapIntensity: 1.45,
  });
  const armorPlateMat = new THREE.MeshStandardMaterial({
    color: 0x262d3b,
    roughnessMap: armorRoughness,
    roughness: 0.34,
    metalness: 0.74,
    envMapIntensity: 1.65,
  });
  const harnessMat = new THREE.MeshStandardMaterial({
    color: 0x241a15,
    normalMap: clothNormal,
    normalScale: new THREE.Vector2(0.3, 0.3),
    roughness: 0.52,
    metalness: 0.24,
    envMapIntensity: 1.25,
  });
  const silverMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.2, metalness: 0.92, envMapIntensity: 1.8 });

  const pantsMat = new THREE.MeshStandardMaterial({
    color: pantsColor,
    normalMap: clothNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.76,
    metalness: 0.1,
    envMapIntensity: 1.2,
  });
  const bootMat = new THREE.MeshStandardMaterial({ color: 0x0f1218, roughness: 0.58, metalness: 0.36, envMapIntensity: 1.35 });
  const gloveMat = new THREE.MeshStandardMaterial({ color: 0x161a22, roughness: 0.62, metalness: 0.24, envMapIntensity: 1.25 });
  const sleeveMat = new THREE.MeshStandardMaterial({
    color: 0x181b22,
    normalMap: clothNormal,
    normalScale: new THREE.Vector2(0.4, 0.4),
    roughness: 0.72,
    metalness: 0.14,
  });

  const cloakTex = getCloakCrestTexture();
  const cloakMat = new THREE.MeshStandardMaterial({
    map: cloakTex,
    normalMap: clothNormal,
    normalScale: new THREE.Vector2(0.48, 0.48),
    roughness: 0.78,
    metalness: 0.16,
    envMapIntensity: 1.32,
    side: THREE.DoubleSide,
  });

  // Upper Body Group (athletic V-taper pivoted at hip y = 0.90)
  const body = new THREE.Group();
  body.position.set(0, 0.9, 0);
  g.add(body);

  // 1. Pelvis & Tactical Utility Belt
  const pelvis = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.142, 0.16, 14), pantsMat);
  pelvis.scale.set(1.06, 1.0, 0.76);
  pelvis.position.set(0, 0.02, 0);
  body.add(pelvis);

  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.164, 0.164, 0.056, 16), harnessMat);
  belt.scale.set(1.06, 1.0, 0.78);
  belt.position.set(0, 0.095, 0);
  body.add(belt);

  // Central Brushed Steel Buckle
  const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.046, 0.025), silverMat);
  buckle.position.set(0, 0.095, -0.16);
  body.add(buckle);

  // Modular Hip Ammo / Utility Pouches
  for (const s of [-1, 1]) {
    const pouch = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.082, 0.055), armorMat);
    pouch.position.set(s * 0.155, 0.08, 0.02);
    pouch.rotation.y = s * 0.25;
    body.add(pouch);

    // Drop-leg holster harness straps dangling down thigh
    const dropStrap = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.15, 0.015), harnessMat);
    dropStrap.position.set(s * 0.12, -0.02, 0.01);
    body.add(dropStrap);

    const dropRing = new THREE.Mesh(new THREE.TorusGeometry(0.018, 0.005, 4, 8), silverMat);
    dropRing.position.set(s * 0.12, -0.08, 0.02);
    body.add(dropRing);

    // Dark tactical trenchcoat side flaps flaring from utility belt
    const coatFlap = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.44, 0.24), cowlMat);
    coatFlap.position.set(s * 0.168, -0.15, 0.03);
    coatFlap.rotation.z = s * 0.11;
    body.add(coatFlap);
  }

  // Sculpted Athletic Ribcage & Molded Chest Armor (tapered V-torso silhouette)
  const waist = new THREE.Mesh(new THREE.CylinderGeometry(0.172, 0.142, 0.2, 14), sleeveMat);
  waist.scale.set(1.08, 1.0, 0.72);
  waist.position.set(0, 0.19, 0);
  body.add(waist);

  for (let i = 0; i < 3; i++) {
    const abPlate = new THREE.Mesh(new THREE.BoxGeometry(0.16 - i * 0.01, 0.036, 0.028), armorPlateMat);
    abPlate.position.set(0, 0.14 + i * 0.046, -0.116);
    body.add(abPlate);
  }

  const chest = new THREE.Mesh(new THREE.CylinderGeometry(0.195, 0.168, 0.27, 14), armorMat);
  chest.scale.set(1.06, 1.0, 0.68);
  chest.position.set(0, 0.37, -0.004);
  chest.castShadow = true;
  body.add(chest);

  for (const s of [-1, 1]) {
    const pecPlate = new THREE.Mesh(new THREE.BoxGeometry(0.125, 0.135, 0.032), armorPlateMat);
    pecPlate.position.set(s * 0.08, 0.385, -0.122);
    pecPlate.rotation.y = s * 0.14;
    pecPlate.rotation.x = -0.08;
    body.add(pecPlate);
  }

  for (const s of [-1, 1]) {
    const frontStrap = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.43, 0.018), harnessMat);
    frontStrap.position.set(s * 0.048, 0.35, -0.12);
    frontStrap.rotation.z = -s * 0.38;
    body.add(frontStrap);

    const harnessBuckle = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.034, 0.024), silverMat);
    harnessBuckle.position.set(s * 0.082, 0.42, -0.128);
    harnessBuckle.rotation.z = -s * 0.38;
    body.add(harnessBuckle);

    const backStrap = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.43, 0.018), harnessMat);
    backStrap.position.set(s * 0.048, 0.35, 0.114);
    backStrap.rotation.z = s * 0.38;
    body.add(backStrap);
  }

  const backRing = new THREE.Mesh(new THREE.TorusGeometry(0.026, 0.007, 6, 12), silverMat);
  backRing.position.set(0, 0.35, 0.12);
  body.add(backRing);

  // 3. Sculpted Layered Cowl Neck Mantle
  const mantleBase = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.175, 0.11, 16), mantleMat);
  mantleBase.position.set(0, 0.54, 0);
  body.add(mantleBase);

  const mantleFold = new THREE.Mesh(new THREE.TorusGeometry(0.132, 0.028, 8, 16), cowlMat);
  mantleFold.position.set(0, 0.53, -0.012);
  mantleFold.rotation.x = Math.PI / 2 + 0.18;
  body.add(mantleFold);

  // 4. Compact Parachute Rig Pack (mounted cleanly under cloak)
  const chutePack = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.31, 0.085), armorMat);
  chutePack.position.set(0, 0.365, 0.118);
  chutePack.castShadow = true;
  body.add(chutePack);

  // 5. Dynamic 5-Tier Articulated Cloak Rig
  const cloakTiers: THREE.Group[] = [];
  const tierConfigs = [
    { w: 0.4, h: 0.17, vMin: 0.80, vMax: 1.0, yOff: 0.52, zOff: 0.126 },
    { w: 0.44, h: 0.19, vMin: 0.60, vMax: 0.80, yOff: -0.16, zOff: 0.01 },
    { w: 0.48, h: 0.21, vMin: 0.40, vMax: 0.60, yOff: -0.18, zOff: 0.01 },
    { w: 0.52, h: 0.23, vMin: 0.20, vMax: 0.40, yOff: -0.20, zOff: 0.01 },
    { w: 0.57, h: 0.25, vMin: 0.00, vMax: 0.20, yOff: -0.22, zOff: 0.01 },
  ];

  let prevParent: THREE.Group = body;
  for (let i = 0; i < tierConfigs.length; i++) {
    const cfg = tierConfigs[i];
    const tierGroup = new THREE.Group();
    tierGroup.position.set(0, cfg.yOff, cfg.zOff);
    prevParent.add(tierGroup);
    cloakTiers.push(tierGroup);

    const centerGeo = makeCloakSegmentGeo(cfg.w, cfg.h, cfg.vMin, cfg.vMax);
    const centerMesh = new THREE.Mesh(centerGeo, cloakMat);
    centerMesh.castShadow = true;
    tierGroup.add(centerMesh);

    for (const s of [-1, 1]) {
      const flapW = cfg.w * 0.28;
      const flapGeo = makeCloakSegmentGeo(flapW, cfg.h, cfg.vMin, cfg.vMax);
      const flapMesh = new THREE.Mesh(flapGeo, cloakMat);
      flapMesh.position.set(s * (cfg.w * 0.44), 0, -0.02);
      flapMesh.rotation.y = s * 0.48;
      flapMesh.castShadow = true;
      tierGroup.add(flapMesh);
    }

    prevParent = tierGroup;
  }

  // 6. Sculpted Assassin Head with Pointed Cowl Hood & Violet Glowing Eyes
  const head = new THREE.Group();
  head.position.set(0, 0.61, 0);
  body.add(head);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.076, 0.12, 12), armorMat);
  neck.position.set(0, 0.045, 0);
  head.add(neck);

  const hoodShell = new THREE.Mesh(
    new THREE.SphereGeometry(0.146, 18, 16, 0, Math.PI * 2, 0, Math.PI * 0.68),
    cowlMat
  );
  hoodShell.scale.set(0.95, 1.16, 1.15);
  hoodShell.position.set(0, 0.185, 0.02);
  hoodShell.castShadow = true;
  head.add(hoodShell);

  // Sharp forward-swept assassin cowl peak
  const hoodPeak = new THREE.Mesh(new THREE.ConeGeometry(0.068, 0.16, 4), cowlMat);
  hoodPeak.scale.set(1.45, 0.82, 1.3);
  hoodPeak.rotation.set(-1.18, 0, 0);
  hoodPeak.position.set(0, 0.268, -0.122);
  head.add(hoodPeak);

  for (const s of [-1, 1]) {
    const hoodCheek = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.165, 0.125), cowlMat);
    hoodCheek.position.set(s * 0.11, 0.14, -0.035);
    hoodCheek.rotation.y = s * 0.26;
    hoodCheek.rotation.z = -s * 0.08;
    head.add(hoodCheek);
  }

  const innerCavity = new THREE.Mesh(new THREE.SphereGeometry(0.125, 14, 12), cowlShadowMat);
  innerCavity.scale.set(0.92, 1.05, 0.95);
  innerCavity.position.set(0, 0.175, 0.01);
  head.add(innerCavity);

  const faceMask = new THREE.Mesh(new THREE.CylinderGeometry(0.102, 0.082, 0.11, 14), maskMat);
  faceMask.scale.set(0.92, 1.0, 1.08);
  faceMask.position.set(0, 0.125, -0.025);
  faceMask.rotation.x = 0.14;
  head.add(faceMask);

  const maskNose = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.045, 0.035), maskMat);
  maskNose.position.set(0, 0.165, -0.098);
  head.add(maskNose);

  // Faintly Glowing Violet-Purple Eye Slits (#c084fc)
  for (const s of [-1, 1]) {
    const eyeMesh = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.0085, 0.012), eyeVioletMat);
    eyeMesh.position.set(s * 0.038, 0.192, -0.095);
    eyeMesh.rotation.z = -s * 0.16;
    head.add(eyeMesh);

    const eyeGlow = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.018, 0.008), eyeGlowMat);
    eyeGlow.position.set(s * 0.038, 0.192, -0.093);
    eyeGlow.rotation.z = -s * 0.16;
    head.add(eyeGlow);
  }

  // 7. Articulated Arms (Layered Shoulder Pauldrons + Hidden-Blade Vambraces + Fingerless Gloves)
  const makeArm = (side: number) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.23, 0.515, 0);
    body.add(shoulder);

    const pauldron = new THREE.Mesh(new THREE.SphereGeometry(0.088, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.65), armorPlateMat);
    pauldron.scale.set(1.08, 0.96, 1.18);
    pauldron.position.set(side * 0.02, 0.012, 0);
    pauldron.rotation.z = -side * 0.28;
    shoulder.add(pauldron);

    const pauldronRim = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.02, 0.115), silverMat);
    pauldronRim.position.set(side * 0.045, -0.025, 0);
    pauldronRim.rotation.z = -side * 0.32;
    shoulder.add(pauldronRim);

    const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.052, 0.18, 4, 10), sleeveMat);
    upper.position.set(0, -0.125, 0);
    upper.castShadow = true;
    shoulder.add(upper);

    const elbow = new THREE.Group();
    elbow.position.set(0, -0.255, 0);
    shoulder.add(elbow);

    const fore = new THREE.Mesh(new THREE.CapsuleGeometry(0.046, 0.165, 4, 10), sleeveMat);
    fore.position.set(0, -0.115, 0);
    elbow.add(fore);

    const vambrace = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.145, 0.064), armorPlateMat);
    vambrace.position.set(0, -0.12, -0.012);
    elbow.add(vambrace);

    for (let r = 0; r < 2; r++) {
      const stud = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.014, 0.014), silverMat);
      stud.position.set(side * 0.036, -0.09 - r * 0.045, -0.012);
      elbow.add(stud);
    }

    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.035, 10), harnessMat);
    cuff.position.set(0, -0.205, 0);
    elbow.add(cuff);

    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.054, 0.075, 0.068), gloveMat);
    hand.position.set(0, -0.25, -0.008);
    elbow.add(hand);

    const knuckle = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.02, 0.025), armorPlateMat);
    knuckle.position.set(0, -0.245, -0.038);
    elbow.add(knuckle);

    return { shoulder, elbow };
  };

  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);

  // 8. Articulated Legs (Hips + Cargo Pants + Knee Armor + Boots)
  const makeLeg = (side: number) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.098, 0.90, 0);
    g.add(hip);

    // Thigh with cargo pants
    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.076, 0.27, 4, 10), pantsMat);
    thigh.position.set(0, -0.21, 0);
    thigh.castShadow = true;
    hip.add(thigh);

    // Tactical cargo utility pocket on side of thigh
    const cargoPocket = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.11, 0.08), armorMat);
    cargoPocket.position.set(side * 0.082, -0.20, 0);
    hip.add(cargoPocket);

    // Knee Joint
    const knee = new THREE.Group();
    knee.position.set(0, -0.45, 0);
    hip.add(knee);

    // Faceted Knee Armor Guard Plate
    const kneePlate = new THREE.Mesh(new THREE.BoxGeometry(0.092, 0.095, 0.048), armorPlateMat);
    kneePlate.position.set(0, -0.01, -0.064);
    knee.add(kneePlate);

    const kneeRivet = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.012, 6), silverMat);
    kneeRivet.position.set(0, -0.01, -0.088);
    kneeRivet.rotation.x = Math.PI / 2;
    knee.add(kneeRivet);

    // Armored Shin Greave over trousers
    const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.060, 0.27, 4, 10), pantsMat);
    shin.position.set(0, -0.19, 0);
    shin.castShadow = true;
    knee.add(shin);

    const shinGuard = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.16, 0.038), armorMat);
    shinGuard.position.set(0, -0.19, -0.05);
    knee.add(shinGuard);

    // Heavy Military Combat Boot
    const bootUpper = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.066, 0.12, 10), bootMat);
    bootUpper.position.set(0, -0.345, 0);
    knee.add(bootUpper);

    // Lugged combat sole facing -Z
    const bootSole = new THREE.Mesh(new THREE.BoxGeometry(0.108, 0.088, 0.235), bootMat);
    bootSole.position.set(0, -0.415, -0.044);
    knee.add(bootSole);

    // Boot toe cap reinforcement
    const toeCap = new THREE.Mesh(new THREE.BoxGeometry(0.104, 0.042, 0.065), armorPlateMat);
    toeCap.position.set(0, -0.41, -0.135);
    knee.add(toeCap);

    return { hip, knee };
  };

  const leftLeg = makeLeg(-1);
  const rightLeg = makeLeg(1);

  // 9. Curved Ram-Air Parachute Canopy (retained for skydive mode)
  const chute = new THREE.Group();
  chute.position.set(0, 1.40, 0);
  chute.visible = false;
  if (withParachute) {
    const canopyOrange = new THREE.MeshStandardMaterial({ color: 0xea580c, roughness: 0.65, side: THREE.DoubleSide });
    const canopyWhite = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.65, side: THREE.DoubleSide });
    const canopyNavy = new THREE.MeshStandardMaterial({ color: 0x1e3a8a, roughness: 0.65, side: THREE.DoubleSide });
    const lineMat = new THREE.MeshBasicMaterial({ color: 0xcbd5e1 });

    const cells = 9;
    const cellW = 0.72;
    for (let i = 0; i < cells; i++) {
      const t = i - (cells - 1) / 2;
      const mat = i === 0 || i === cells - 1 ? canopyNavy : i % 2 === 0 ? canopyOrange : canopyWhite;
      const cell = new THREE.Mesh(new THREE.BoxGeometry(cellW, 0.24, 2.3), mat);
      const archY = 3.6 - t * t * 0.062;
      cell.position.set(t * 0.68, archY, 0.05);
      cell.rotation.z = -t * 0.095;
      cell.castShadow = true;
      chute.add(cell);
    }

    for (const s of [-1, 1]) {
      const stab = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.65, 2.2), canopyNavy);
      stab.position.set(s * 3.1, 2.38, 0.05);
      stab.rotation.z = s * 0.35;
      chute.add(stab);
    }

    const lineGeo = new THREE.CylinderGeometry(0.012, 0.012, 3.35, 4);
    for (const s of [-1, 1]) {
      for (const lx of [0.8, 2.2]) {
        for (const lz of [-0.65, 0.72]) {
          const line = new THREE.Mesh(lineGeo, lineMat);
          line.position.set(s * (0.2 + lx * 0.48), 1.85, lz * 0.45);
          line.rotation.z = -s * (lx * 0.24);
          line.rotation.x = lz * 0.25;
          chute.add(line);
        }
      }
    }
  }
  g.add(chute);

  // Soft Contact Ground Shadow
  const sh = createShadowCircle(scene);
  sh.scale.set(0.48, 1, 0.48);
  scene.add(g);

  // Internal smooth animation & cloak physics state
  const state: CharacterAnimState = {
    prevPos: new THREE.Vector3(),
    prevYaw: 0,
    yawVelocity: 0,
    speedBlend: 0,
    sprintBlend: 0,
    jumpBlend: 0,
    landingBlend: 0,
    wasInAir: false,
    cloakAngles: [0.06, 0.08, 0.10, 0.12, 0.14],
    cloakRolls: [0, 0, 0, 0, 0],
    lastTime: 0,
  };

  return {
    g,
    body,
    head,
    l: leftLeg.hip,
    shinL: leftLeg.knee,
    r: rightLeg.hip,
    shinR: rightLeg.knee,
    al: leftArm.shoulder,
    foreL: leftArm.elbow,
    ar: rightArm.shoulder,
    foreR: rightArm.elbow,
    chute,
    sh,
    cloakTiers,
    state,
  };
}

/** Angle wrapping helper into [-PI, PI] */
function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

/**
 * Procedural blended locomotion system with dynamic cloak physics:
 * - Idle: rhythmic breathing, subtle shoulder shift & weight balance, cloak gentle flutter
 * - Walk: balanced human stride, hip bob & natural arm swing
 * - Run: dynamic forward lean, deeper knee drive, rapid arm flexion
 * - Sprint: pronounced forward torso lean, aggressive stride, high trailing cloak lift
 * - Jump & Skydive: in-air tuck and trailing cloak billow
 * - Landing Shock Compression: realistic knee & torso shock absorption rebounding smoothly
 * - Turn Banking: body banks smoothly into turns with centrifugal cloak lag
 * - Dynamic Cloak Physics: 5-tier spring-damper chain reacting to velocity, turns, wind, with strict anti-clipping
 */
export function animateCharacter(
  m: ManMesh,
  pos: THREE.Vector3,
  yaw: number,
  anim: number,
  speedRatio: number,
  inAirWalk: boolean,
  visible: boolean,
  elapsed: number,
  skydive: boolean,
  parachuteOpen: boolean,
  chuteInflate: number,
  skydiveBank: number,
  diveRatio: number,
  flareActive: boolean,
  inWater = false,
  underwater = false
): void {
  m.g.visible = visible;
  m.sh.visible = visible && !inWater;
  if (!visible) {
    m.chute.visible = false;
    return;
  }

  // Smooth delta-time tracking
  const st = m.state;
  const dt = st.lastTime > 0 ? THREE.MathUtils.clamp(elapsed - st.lastTime, 0.001, 0.045) : 0.016;
  st.lastTime = elapsed;

  // Turn angular velocity tracking (for realistic body lean & centrifugal cloak swing)
  const dYaw = wrapAngle(yaw - st.prevYaw) / dt;
  st.prevYaw = yaw;
  st.yawVelocity += (dYaw - st.yawVelocity) * Math.min(1, 14 * dt);

  // Locomotion state blending
  const isSprinting = speedRatio > 0.85;
  const targetSprint = isSprinting ? 1.0 : speedRatio > 0.55 ? (speedRatio - 0.55) / 0.3 : 0;
  st.sprintBlend += (targetSprint - st.sprintBlend) * Math.min(1, 10 * dt);

  const targetWalk = speedRatio > 0.04 ? THREE.MathUtils.clamp(speedRatio / 0.5, 0, 1) : 0;
  st.speedBlend += (targetWalk - st.speedBlend) * Math.min(1, 12 * dt);

  // Jump & Landing Compression tracking
  const inAir = inAirWalk || skydive;
  if (st.wasInAir && !inAir && !inWater) {
    // Touchdown shock absorption triggered!
    st.landingBlend = 1.0;
  }
  st.wasInAir = inAir;
  if (st.landingBlend > 0.001) {
    st.landingBlend += (0 - st.landingBlend) * Math.min(1, 7.5 * dt);
  } else {
    st.landingBlend = 0;
  }

  // Position root and shadow
  m.g.position.copy(pos);
  m.g.rotation.set(0, yaw, 0);

  const gh = groundHeightAt(pos.x, pos.z);
  const alt = Math.max(0, pos.y - gh);
  m.sh.position.set(pos.x, gh + 0.06, pos.z);
  const shScale = skydive ? Math.max(0.25, 0.72 - alt * 0.002) : 0.48;
  m.sh.scale.set(shScale, 1, shScale);
  (m.sh.material as THREE.MeshBasicMaterial).opacity = THREE.MathUtils.clamp(0.36 - alt * 0.001, 0.08, 0.36);

  // ==========================================
  // SKYDIVE MODE (Parachute & Freefall Dive)
  // ==========================================
  if (skydive) {
    m.chute.visible = parachuteOpen;
    if (parachuteOpen) {
      m.chute.scale.set(0.35 + chuteInflate * 0.65, 0.3 + chuteInflate * 0.7, 0.4 + chuteInflate * 0.6);
      m.chute.rotation.set(flareActive ? -0.16 : 0.06, 0, skydiveBank * 0.65);

      const swingRoll = skydiveBank * 0.5 + Math.sin(elapsed * 2.1) * 0.03;
      m.g.rotation.z = swingRoll;
      m.body.position.set(0, 0.90, 0);
      m.body.rotation.set(flareActive ? -0.15 : 0.05, 0, 0);
      m.head.rotation.set(0.1, skydiveBank * -0.4, 0);

      const legLift = flareActive ? 0.48 : 0.18;
      m.l.rotation.set(legLift, 0, 0.06);
      m.r.rotation.set(legLift * 0.85, 0, -0.06);
      m.shinL.rotation.set(-0.35, 0, 0);
      m.shinR.rotation.set(-0.28, 0, 0);

      const pullL = flareActive ? 0.65 : Math.max(0, -skydiveBank) * 0.7;
      const pullR = flareActive ? 0.65 : Math.max(0, skydiveBank) * 0.7;
      m.al.rotation.set(2.35 - pullL, 0, 0.28);
      m.ar.rotation.set(2.35 - pullR, 0, -0.28);
      m.foreL.rotation.set(0.45 + pullL * 0.4, 0, 0);
      m.foreR.rotation.set(0.45 + pullR * 0.4, 0, 0);

      // Trailing cloak in parachute glide slipstream
      for (let i = 0; i < m.cloakTiers.length; i++) {
        const flutter = Math.sin(elapsed * 12 + i * 1.1) * 0.05;
        const targetPitch = 0.28 + i * 0.06 + flutter;
        m.cloakTiers[i].rotation.set(targetPitch, 0, -skydiveBank * 0.25);
      }
    } else {
      // Freefall Dive
      const flutter = Math.sin(elapsed * 18) * 0.045;
      const pitchPose = THREE.MathUtils.lerp(-1.38, -2.18, diveRatio);
      m.g.rotation.z = skydiveBank * 0.68;
      m.body.position.set(0, 0.90, 0);
      m.body.rotation.set(pitchPose, 0, 0);
      m.head.rotation.set(0.58 - diveRatio * 0.18, skydiveBank * -0.25, 0);

      const legSpread = THREE.MathUtils.lerp(0.22, 0.06, diveRatio);
      const thighPitch = THREE.MathUtils.lerp(-1.62, -2.15, diveRatio);
      m.l.rotation.set(thighPitch + flutter, 0, -legSpread);
      m.r.rotation.set(thighPitch - flutter, 0, legSpread);
      const kneeBend = THREE.MathUtils.lerp(-0.65, -0.15, diveRatio);
      m.shinL.rotation.set(kneeBend, 0, 0);
      m.shinR.rotation.set(kneeBend, 0, 0);

      const armSpread = THREE.MathUtils.lerp(1.42, 0.2, diveRatio);
      const armPitch = THREE.MathUtils.lerp(0.28, -0.18, diveRatio);
      const elbowSweepZ = THREE.MathUtils.lerp(1.42, 0.05, diveRatio);
      const elbowBendX = THREE.MathUtils.lerp(0.35, 0.2, diveRatio);
      m.al.rotation.set(armPitch + flutter, 0, -armSpread);
      m.ar.rotation.set(armPitch - flutter, 0, armSpread);
      m.foreL.rotation.set(elbowBendX, 0, -elbowSweepZ);
      m.foreR.rotation.set(elbowBendX, 0, elbowSweepZ);

      // Violent wind flutter on cloak in terminal velocity freefall
      for (let i = 0; i < m.cloakTiers.length; i++) {
        const diveFlutter = Math.sin(elapsed * 26 + i * 1.5) * 0.16;
        const targetPitch = 0.85 + diveRatio * 0.35 + diveFlutter;
        m.cloakTiers[i].rotation.set(targetPitch, 0, -skydiveBank * 0.35);
      }
    }
    return;
  }

  m.chute.visible = false;

  // ==========================================
  // SWIMMING & WATER TREADING MODE
  // ==========================================
  if (inWater) {
    const turnBank = THREE.MathUtils.clamp(-st.yawVelocity * 0.08, -0.24, 0.24);
    const isMoving = speedRatio > 0.08;
    const strokePhase = elapsed * (isMoving ? 5.6 + speedRatio * 3.8 : 2.6);
    const bob = Math.sin(elapsed * 2.4) * (isMoving ? 0.04 : 0.07);
    const swimPitch = isMoving ? (underwater ? -1.18 : -0.95) : underwater ? -0.35 : -0.08;

    m.body.position.set(0, 0.90 + bob, 0);
    m.body.rotation.set(swimPitch, isMoving ? Math.sin(strokePhase) * 0.16 : 0, turnBank);
    m.head.rotation.set(isMoving ? 0.65 : 0.08, 0, -turnBank * 0.4);

    if (isMoving) {
      // Freestyle flutter kick & alternating crawl arm strokes
      const kick = Math.sin(strokePhase * 1.8) * 0.48;
      m.l.rotation.set(kick, 0, -0.05);
      m.r.rotation.set(-kick, 0, 0.05);
      m.shinL.rotation.set(-0.22 - Math.max(0, -kick) * 0.35, 0, 0);
      m.shinR.rotation.set(-0.22 - Math.max(0, kick) * 0.35, 0, 0);

      m.al.rotation.set(1.25 + Math.sin(strokePhase) * 1.1, 0, -0.24);
      m.ar.rotation.set(1.25 - Math.sin(strokePhase) * 1.1, 0, 0.24);
      m.foreL.rotation.set(0.45 + Math.max(0, Math.cos(strokePhase)) * 0.65, 0, 0);
      m.foreR.rotation.set(0.45 + Math.max(0, -Math.cos(strokePhase)) * 0.65, 0, 0);
    } else {
      // Treading water gently
      const tread = Math.sin(strokePhase);
      m.l.rotation.set(tread * 0.32, 0, -0.1);
      m.r.rotation.set(-tread * 0.32, 0, 0.1);
      m.shinL.rotation.set(-0.42, 0, 0);
      m.shinR.rotation.set(-0.42, 0, 0);
      m.al.rotation.set(0.32, 0, -0.52 + tread * 0.24);
      m.ar.rotation.set(0.32, 0, 0.52 - tread * 0.24);
      m.foreL.rotation.set(0.6, 0, 0);
      m.foreR.rotation.set(0.6, 0, 0);
    }

    for (let i = 0; i < m.cloakTiers.length; i++) {
      const wave = Math.sin(elapsed * 4.5 + i * 1.1) * 0.12;
      const targetPitch = Math.max(0.08, (isMoving ? 0.55 : 0.28) + i * 0.08 + wave);
      st.cloakAngles[i] += (targetPitch - st.cloakAngles[i]) * Math.min(1, 10 * dt);
      m.cloakTiers[i].rotation.set(st.cloakAngles[i], 0, 0);
    }
    return;
  }

  // ==========================================
  // JUMP & IN-AIR WALK MODE
  // ==========================================
  if (inAirWalk) {
    const fallTuck = 0.15;
    m.body.position.set(0, 0.90, 0);
    m.body.rotation.set(0.14, 0, 0);
    m.head.rotation.set(0.06, 0, 0);

    // Legs tucked for jump / drop
    m.l.rotation.set(0.48, 0, -0.06);
    m.r.rotation.set(-0.25, 0, 0.06);
    m.shinL.rotation.set(-0.75 - fallTuck, 0, 0);
    m.shinR.rotation.set(-0.52 - fallTuck, 0, 0);

    // Arms balanced
    m.al.rotation.set(0.62, 0, -0.28);
    m.ar.rotation.set(-0.32, 0, 0.28);
    m.foreL.rotation.set(0.65, 0, 0);
    m.foreR.rotation.set(0.55, 0, 0);

    // Upward airflow billows the cloak up and out
    for (let i = 0; i < m.cloakTiers.length; i++) {
      const flutter = Math.sin(elapsed * 14 + i * 1.2) * 0.08;
      const targetPitch = Math.max(0.06, 0.42 + i * 0.12 + flutter);
      st.cloakAngles[i] += (targetPitch - st.cloakAngles[i]) * Math.min(1, 14 * dt);
      m.cloakTiers[i].rotation.set(st.cloakAngles[i], 0, 0);
    }
    return;
  }

  // ==========================================
  // GROUND LOCOMOTION (IDLE, WALK, RUN, SPRINT, LANDING)
  // ==========================================
  const landingDip = st.landingBlend * 0.11; // Landing shock compression drops hip
  const turnBank = THREE.MathUtils.clamp(-st.yawVelocity * 0.065, -0.16, 0.16); // Turn banking

  if (speedRatio > 0.04) {
    // ACTIVE LOCOMOTION (WALK / RUN / SPRINT)
    const stride = THREE.MathUtils.clamp(speedRatio, 0.25, 1.25);
    const sL = Math.sin(anim);
    const cL = Math.cos(anim);
    const sR = Math.sin(anim + Math.PI);
    const cR = Math.cos(anim + Math.PI);

    // Pelvis bobbing & lean
    const bob = Math.abs(sL) * (0.028 + st.sprintBlend * 0.016) * stride;
    const forwardLean = 0.07 * stride + st.sprintBlend * 0.22 + st.landingBlend * 0.14;
    const torsoTwist = -sL * (0.055 + st.sprintBlend * 0.045) * stride;

    m.body.position.set(0, 0.90 + bob - landingDip, 0);
    m.body.rotation.set(forwardLean, torsoTwist, turnBank);
    m.head.rotation.set(-forwardLean * 0.45, -torsoTwist * 0.65, -turnBank * 0.5);

    // Leg stride & knee drive
    const hipSwing = sL * (0.58 + st.sprintBlend * 0.32) * stride;
    m.l.rotation.set(hipSwing, 0, -0.02);
    m.r.rotation.set(-hipSwing, 0, 0.02);

    const kneeDriveL = Math.max(0, cL) * (0.85 + st.sprintBlend * 0.52) * stride + 0.08 + st.landingBlend * 0.4;
    const kneeDriveR = Math.max(0, cR) * (0.85 + st.sprintBlend * 0.52) * stride + 0.08 + st.landingBlend * 0.4;
    m.shinL.rotation.set(-kneeDriveL, 0, 0);
    m.shinR.rotation.set(-kneeDriveR, 0, 0);

    // Coordinated arm pump
    const armAmp = (0.52 + st.sprintBlend * 0.42) * stride;
    m.al.rotation.set(-sL * armAmp, 0, -0.08);
    m.ar.rotation.set(-sR * armAmp, 0, 0.08);

    const foreL = 0.26 + Math.max(0, -sL) * (0.48 + st.sprintBlend * 0.45) * stride;
    const foreR = 0.26 + Math.max(0, -sR) * (0.48 + st.sprintBlend * 0.45) * stride;
    m.foreL.rotation.set(foreL, 0, 0);
    m.foreR.rotation.set(foreR, 0, 0);

    // Dynamic Multi-Tier Cloak Physics (Speed Lift + Turn Centrifugal Roll + Wind Wave)
    const basePitch = 0.12 + speedRatio * (0.35 + st.sprintBlend * 0.38);
    const centrifugalRoll = THREE.MathUtils.clamp(-st.yawVelocity * 0.26, -0.55, 0.55);

    for (let i = 0; i < m.cloakTiers.length; i++) {
      const flutter = Math.sin(elapsed * (10 + speedRatio * 16) + i * 1.15) * (0.025 + speedRatio * 0.08);
      // Strictly prevent penetration forward into legs: pitch clamped >= 0.04
      const targetPitch = Math.max(0.04, basePitch + i * (0.06 + st.sprintBlend * 0.08) + flutter);
      const targetRoll = centrifugalRoll * (0.7 + i * 0.18);

      st.cloakAngles[i] += (targetPitch - st.cloakAngles[i]) * Math.min(1, (18 - i * 1.5) * dt);
      st.cloakRolls[i] += (targetRoll - st.cloakRolls[i]) * Math.min(1, (16 - i * 1.4) * dt);

      m.cloakTiers[i].rotation.set(st.cloakAngles[i], 0, st.cloakRolls[i]);
    }
  } else {
    // IDLE MODE (Subtle breathing, gentle weight shifting, ambient cloak flutter)
    const breath = Math.sin(elapsed * 2.2);
    const microScan = Math.sin(elapsed * 0.65) * 0.16;

    m.body.position.set(0, 0.90 + breath * 0.009 - landingDip, 0);
    m.body.rotation.set(breath * 0.012 + st.landingBlend * 0.12, Math.sin(elapsed * 0.48) * 0.025, turnBank);
    m.head.rotation.set(Math.sin(elapsed * 0.8) * 0.035, microScan, 0);

    m.l.rotation.set(0.03, 0, -0.03);
    m.r.rotation.set(-0.03, 0, 0.03);
    m.shinL.rotation.set(-0.05 - st.landingBlend * 0.5, 0, 0);
    m.shinR.rotation.set(-0.05 - st.landingBlend * 0.5, 0, 0);

    m.al.rotation.set(breath * 0.025, 0, -0.08);
    m.ar.rotation.set(-breath * 0.025, 0, 0.08);
    m.foreL.rotation.set(0.20, 0, 0);
    m.foreR.rotation.set(0.20, 0, 0);

    // Gentle ambient ripple on cloak
    for (let i = 0; i < m.cloakTiers.length; i++) {
      const flutter = Math.sin(elapsed * 2.8 + i * 0.85) * 0.032;
      const targetPitch = Math.max(0.04, 0.06 + i * 0.02 + flutter);
      st.cloakAngles[i] += (targetPitch - st.cloakAngles[i]) * Math.min(1, 10 * dt);
      st.cloakRolls[i] += (0 - st.cloakRolls[i]) * Math.min(1, 8 * dt);

      m.cloakTiers[i].rotation.set(st.cloakAngles[i], 0, st.cloakRolls[i]);
    }
  }
}
