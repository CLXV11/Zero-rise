import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TimeOfDay } from '../types/flight';
import type { WorldTextures } from './materials';
import { WaterSystem, resolveWaterQuality } from './waterSystem';

export interface HelipadDeck {
  x: number;
  z: number;
  halfW: number;
  halfL: number;
  y: number;
}

export interface BuildingCollider {
  x: number;
  z: number;
  hw: number;
  hd: number;
  h: number;
}

export interface BombTarget {
  id: number;
  pos: THREE.Vector3;
  radius: number;
  destroyed: boolean;
}

export interface AirfieldBounds {
  x: number;
  y: number;
  z: number;
  halfW: number;
  halfL: number;
}

export interface WorldObjects {
  root: THREE.Group;
  radarDish: THREE.Object3D;
  windsock: THREE.Object3D;
  clouds: THREE.InstancedMesh;
  water: WaterSystem;
  setOceanOrigin: (rx: number, rz: number) => void;
  skyMesh: THREE.Mesh;
  skyUniforms: {
    uTopColor: { value: THREE.Color };
    uHorizonColor: { value: THREE.Color };
    uSunColor: { value: THREE.Color };
    uSunDir: { value: THREE.Vector3 };
    uNightFactor: { value: number };
  };
  cloudUniforms: {
    uTopColor: { value: THREE.Color };
    uShadowColor: { value: THREE.Color };
    uFogColor: { value: THREE.Color };
    uFogDensity: { value: number };
    uOvercast: { value: number };
  };
  sampleCloudDensity: (wx: number, wy: number, wz: number) => number;
  runwayLights: THREE.InstancedMesh;
  updatePapiLights: (slope: 'high' | 'on' | 'low' | 'off') => void;
  setTargetVisible: (id: number, visible: boolean) => void;
  nightGlowMats: (THREE.MeshStandardMaterial | THREE.MeshLambertMaterial)[];
  targets: BombTarget[];
  helipads: HelipadDeck[];
  colliders: BuildingCollider[];
  shipColliders: BuildingCollider[];
  carrier: { x: number; z: number; dz: number; halfW: number; halfL: number; deckY: number; wireZ: number[] };
  highlandBase: AirfieldBounds;
  islandRunway: AirfieldBounds;
  northernAirstrip: AirfieldBounds;
  desertRadarBase: AirfieldBounds;
  canyonAirbase: AirfieldBounds;
  navalAirStation: AirfieldBounds;
  airports: { nameAr: string; bounds: AirfieldBounds }[];
  applyTimeOfDay: (
    tod: TimeOfDay,
    scene: THREE.Scene,
    sun: THREE.DirectionalLight,
    hemi: THREE.HemisphereLight
  ) => void;
  applyWeather: (
    fogMul: number,
    cloudScale: number,
    overcast: number,
    windX: number,
    windZ: number,
    dt: number,
    elapsed: number,
    scene: THREE.Scene,
    sun: THREE.DirectionalLight,
    hemi: THREE.HemisphereLight
  ) => void;
  update: (dt: number, elapsed: number, focusX?: number, focusY?: number, focusZ?: number) => void;
}

const _turbDummy = new THREE.Object3D();
const _papiColor = new THREE.Color();
const _targetDummy = new THREE.Object3D();

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function hash2(x: number, z: number): number {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function valueNoise(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm(x: number, z: number): number {
  let v = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < 4; i++) {
    v += amp * valueNoise(x * freq, z * freq);
    freq *= 2.05;
    amp *= 0.5;
  }
  return v;
}

/**
 * Deterministic terrain height across the 80km x 80km open world:
 * - Main Coastal Mega-Airport plateau at y=0 (dual parallel runways + terminals + hangars)
 * - Highland Forward Airbase plateau at (-2900, -3400), y=145m
 * - Northern Mountain Range & High-Altitude Military Airstrip at (-3200, -16500), y=340m
 * - Southern Desert Dunes & Radar Base plateau at (-1400, 15500), y=32m
 * - Offshore Tropical Island & Airstrip at (2900, -1400), y=14m
 * - Endless ocean east of x > 1160 & surrounding outer continental coastline
 */
/**
 * Fades tangent-space normal-map detail out with view distance. High-frequency procedural normal
 * grain that is still above Nyquist at mid range is the source of the crawling cross-hatch moire on
 * runways and terrain, so beyond ~40 m the surface smoothly falls back to its geometric normal.
 */
function fadeNormalDetailByDistance(shader: { fragmentShader: string }, start = 38, end = 240): void {
  const chunk = THREE.ShaderChunk.normal_fragment_maps.replace(
    'mapN.xy *= normalScale;',
    `mapN.xy *= normalScale * (1.0 - smoothstep(${start.toFixed(1)}, ${end.toFixed(1)}, length(vViewPosition)));`
  );
  shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', chunk);
}

export function groundHeightAt(x: number, z: number): number {
  // Fast-path flat plateau for Mega-Airport
  if (x >= -440 && x <= 440 && z >= -3350 && z <= 680) {
    return 0;
  }

  // Fast-path flat plateau for Highland Forward Airbase (x=-2900, z=-3400, y=145)
  if (Math.abs(x + 2900) <= 145 && Math.abs(z + 3400) <= 640) {
    return 145;
  }

  // Fast-path flat plateau for Northern High-Altitude Military Airstrip (x=-3200, z=-16500, y=340)
  if (Math.abs(x + 3200) <= 185 && Math.abs(z + 16500) <= 820) {
    return 340;
  }

  // Fast-path flat plateau for Southern Desert Radar Base (x=-1400, z=15500, y=32)
  if (Math.abs(x + 1400) <= 165 && Math.abs(z - 15500) <= 740) {
    return 32;
  }

  // Fast-path flat plateau for Offshore Island Runway (x=2900, z=-1400, y=14)
  if (Math.abs(x - 2900) <= 135 && Math.abs(z + 1400) <= 490) {
    return 14;
  }

  // Fast-path flat plateau for Western Canyon Airbase (x=-3600, z=5400, y=68)
  if (Math.abs(x + 3600) <= 155 && Math.abs(z - 5400) <= 720) {
    return 68;
  }

  // Fast-path flat plateau for South-East Naval Air Station (x=580, z=2850, y=12)
  if (Math.abs(x - 580) <= 150 && Math.abs(z - 2850) <= 680) {
    return 12;
  }

  // 1. Airport & Downtown Flat Mask (y = 0)
  const airX = x < -440 ? smoothstep(-440, -720, x) : x > 440 ? smoothstep(440, 700, x) : 0;
  const airZ = z > 680 ? smoothstep(680, 1060, z) : z < -3350 ? smoothstep(-3350, -3800, z) : 0;
  const outsideAirport = Math.max(airX, airZ);

  // Coastal city flat zone: x in [520, 1140], z in [-1150, 550]
  const inCityX = 1 - smoothstep(300, 460, Math.abs(x - 830));
  const inCityZ = 1 - smoothstep(820, 1080, Math.abs(z + 300));
  const cityFlat = inCityX * inCityZ;

  // 2. Towering Alpine Peaks, Yinshi Ridged Canyons & Terraced Mountain Cliffs
  const westFactor = smoothstep(-620, -1820, x) * (1 - smoothstep(4200, 7600, z));
  const northFactor = smoothstep(-3550, -5650, z);
  const southHills = smoothstep(950, 2400, z) * (1 - smoothstep(4200, 6200, z)) * (1 - smoothstep(900, 1500, x));
  const mtnMask = Math.max(westFactor, northFactor, southHills * 0.72);

  let h = 0;
  if (mtnMask > 0.001) {
    const n1 = fbm(x * 0.00046 + 3.1, z * 0.00046 - 1.7);
    const n2 = fbm(x * 0.00152 - 5.4, z * 0.00152 + 2.3);
    const ridge1 = 1 - Math.abs(n1 * 2 - 1);
    const ridge2 = 1 - Math.abs(n2 * 2 - 1);
    const northBoost = smoothstep(-4200, -11000, z) * 440;
    let peak = Math.pow(ridge1, 1.38) * (790 + northBoost) + Math.pow(ridge2, 1.18) * 195;
    const terraceStep = 48;
    const terraced = Math.floor(peak / terraceStep) * terraceStep + smoothstep(0.18, 0.85, (peak % terraceStep) / terraceStep) * terraceStep;
    peak = THREE.MathUtils.lerp(peak, terraced, 0.36);

    const canyonGorge1 = 1 - smoothstep(95, 295, Math.abs(z + 1500 - Math.sin(x * 0.002) * 260));
    const canyonGorge2 = 1 - smoothstep(110, 310, Math.abs(x + 2150 - Math.cos(z * 0.0015) * 320)) * smoothstep(-3600, -6200, z);
    const canyonCut = Math.max(canyonGorge1 * 0.76, canyonGorge2 * 0.72);
    h += peak * mtnMask * (1 - canyonCut);
  }

  // Prominent Summit Citadel Mountain Peak at (-1580, -4950) rising cleanly to ~920m
  const citDx = (x + 1580) / 860;
  const citDz = (z + 4950) / 860;
  const citD = Math.hypot(citDx, citDz);
  if (citD < 1.35) {
    const citCone = Math.pow(Math.max(0, 1 - citD / 1.35), 1.45) * 920;
    const citNoise = fbm(x * 0.0022, z * 0.0022) * 110 * (1 - smoothstep(0, 0.25, citD));
    h = Math.max(h, citCone - citNoise);
    const padBlend = 1 - smoothstep(58, 145, Math.hypot(x + 1580, z + 4950));
    if (padBlend > 0) h = THREE.MathUtils.lerp(h, 880, padBlend);
  }

  // Arid coastal scrub & rolling foothills outside airport, city & desert
  const desertMask = smoothstep(4600, 7800, z) * (1 - smoothstep(950, 1300, x));
  const meadowN = fbm(x * 0.0011 + 11.2, z * 0.0011 + 7.8);
  h += Math.max(0, (meadowN - 0.34) * 52) * outsideAirport * (1 - cityFlat) * (1 - desertMask);

  // Coastal cliff shelf & valley river gorge south of airbase (x in [-700, 1180], z ~ 720)
  const riverZ = 760 + Math.sin(x * 0.0032) * 95;
  const riverMask = (1 - smoothstep(28, 105, Math.abs(z - riverZ))) * smoothstep(-850, -350, x) * (1 - smoothstep(1180, 1320, x));
  if (riverMask > 0.001) {
    h = THREE.MathUtils.lerp(h, 6.5, riverMask * 0.9);
  }

  // Southern Desert wind-sculpted sand dunes & sharp flat-top mesas (z > 4600)
  if (desertMask > 0.001) {
    const duneBase = fbm(x * 0.00075 - 2.4, z * 0.00075 + 4.9);
    const duneWave = Math.sin(x * 0.0042 + z * 0.0028 + duneBase * 4.5) * 0.5 + 0.5;
    const mesa = smoothstep(0.64, 0.73, fbm(x * 0.00032 + 8.1, z * 0.00032 - 3.6)) * 68;
    const desertH = 14 + duneBase * 34 + duneWave * 16 + mesa;
    h = THREE.MathUtils.lerp(h, desertH, desertMask);
  }

  // Blend in Highland Base plateau cleanly (x=-2900, z=-3400, y=145)
  const highDx = smoothstep(145, 390, Math.abs(x + 2900));
  const highDz = smoothstep(640, 960, Math.abs(z + 3400));
  const highBlend = 1 - Math.max(highDx, highDz);
  if (highBlend > 0) {
    h = THREE.MathUtils.lerp(h, 145, highBlend);
  }

  // Blend in Northern Military Airstrip plateau cleanly (x=-3200, z=-16500, y=340)
  const northBaseDx = smoothstep(185, 480, Math.abs(x + 3200));
  const northBaseDz = smoothstep(820, 1220, Math.abs(z + 16500));
  const northBaseBlend = 1 - Math.max(northBaseDx, northBaseDz);
  if (northBaseBlend > 0) {
    h = THREE.MathUtils.lerp(h, 340, northBaseBlend);
  }

  // Blend in Southern Desert Radar Base plateau cleanly (x=-1400, z=15500, y=32)
  const desertBaseDx = smoothstep(165, 480, Math.abs(x + 1400));
  const desertBaseDz = smoothstep(740, 1120, Math.abs(z - 15500));
  const desertBaseBlend = 1 - Math.max(desertBaseDx, desertBaseDz);
  if (desertBaseBlend > 0) {
    h = THREE.MathUtils.lerp(h, 32, desertBaseBlend);
  }

  // Blend in Western Canyon Airbase plateau cleanly (x=-3600, z=5400, y=68)
  const canyonDx = smoothstep(155, 420, Math.abs(x + 3600));
  const canyonDz = smoothstep(720, 1080, Math.abs(z - 5400));
  const canyonBlend = 1 - Math.max(canyonDx, canyonDz);
  if (canyonBlend > 0) {
    h = THREE.MathUtils.lerp(h, 68, canyonBlend);
  }

  // Blend in South-East Naval Air Station plateau cleanly (x=580, z=2850, y=12)
  const navalDx = smoothstep(150, 390, Math.abs(x - 580));
  const navalDz = smoothstep(680, 1020, Math.abs(z - 2850));
  const navalBlend = 1 - Math.max(navalDx, navalDz);
  if (navalBlend > 0) {
    h = THREE.MathUtils.lerp(h, 12, navalBlend);
  }

  // 3. Ocean Coastline Slope & Continental Perimeter Shelf
  const eastCoast = smoothstep(1155, 1380, x);
  const westCoast = smoothstep(-32000, -37500, x);
  const northCoast = smoothstep(-33500, -38500, z);
  const southCoast = smoothstep(32000, 37500, z);
  const coastT = Math.max(eastCoast, westCoast, northCoast, southCoast);
  if (coastT > 0) {
    h = THREE.MathUtils.lerp(h, -11, coastT);
  }

  // 4. Offshore Rocky Island & Airfield at (x=2900, z=-1400)
  const dxIsl = (x - 2900) / 720;
  const dzIsl = (z + 1400) / 900;
  const islDist = Math.hypot(dxIsl, dzIsl);
  if (islDist < 1.18) {
    const islShape = 1 - smoothstep(0.65, 1.12, islDist);
    const stripMask =
      (1 - smoothstep(135, 240, Math.abs(x - 2900))) *
      (1 - smoothstep(490, 650, Math.abs(z + 1400)));
    const islBump = fbm(x * 0.0028, z * 0.0028) * 48;
    const islH = -11 + islShape * (25 + islBump * (1 - stripMask));
    h = Math.max(h, islH);
  }

  h *= outsideAirport * (1 - cityFlat * 0.96);
  return h;
}

export function buildWorld(
  scene: THREE.Scene,
  textures: WorldTextures,
  isSoftwareGl: boolean
): WorldObjects {
  const root = new THREE.Group();
  root.frustumCulled = true;
  scene.add(root);

  const airportChunk = new THREE.Group();
  airportChunk.frustumCulled = true;
  const cityChunk = new THREE.Group();
  cityChunk.frustumCulled = true;
  const natureChunk = new THREE.Group();
  natureChunk.frustumCulled = true;
  const carrierChunk = new THREE.Group();
  carrierChunk.frustumCulled = true;
  root.add(airportChunk, cityChunk, natureChunk, carrierChunk);

  const helipads: HelipadDeck[] = [];
  const colliders: BuildingCollider[] = [];
  const shipColliders: BuildingCollider[] = [];
  const nightGlowMats: (THREE.MeshStandardMaterial | THREE.MeshLambertMaterial)[] = [];

  // 1. Physical-Inspired Rayleigh / Mie Atmospheric Sky Dome + Smooth Sun Glow (No Polygon Horizon Disc)
  const skyUniforms = {
    uTopColor: { value: new THREE.Color(0x0c3473) },
    uHorizonColor: { value: new THREE.Color(0x7fb4e8) },
    uSunColor: { value: new THREE.Color(0xfff2d6) },
    uSunDir: { value: new THREE.Vector3(0.4, 0.55, -0.35).normalize() },
    uNightFactor: { value: 0.0 },
  };
  const skyMat = new THREE.ShaderMaterial({
    uniforms: skyUniforms,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vWorldPos = position;
        vec4 viewPos = vec4(mat3(viewMatrix) * position, 1.0);
        gl_Position = projectionMatrix * viewPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uTopColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunColor;
      uniform vec3 uSunDir;
      uniform float uNightFactor;
      varying vec3 vWorldPos;

      float hgPhase(float cosTheta, float g) {
        float g2 = g * g;
        return (1.0 - g2) / (4.0 * 3.14159 * pow(max(0.001, 1.0 + g2 - 2.0 * g * cosTheta), 1.5));
      }

      float starHash(vec3 p) {
        p = fract(p * vec3(443.897, 441.423, 437.195));
        p += dot(p, p.yzx + 19.19);
        return fract((p.x + p.y) * p.z);
      }

      void main() {
        vec3 dir = normalize(vWorldPos);
        vec3 sunDir = normalize(uSunDir);
        float elev = max(dir.y, 0.0);
        float cosTheta = dot(dir, sunDir);

        float rayleighT = exp(-elev * 3.6);
        vec3 midSky = mix(uTopColor, uHorizonColor, 0.52);
        vec3 col = mix(uTopColor, midSky, smoothstep(0.0, 0.46, rayleighT));
        col = mix(col, uHorizonColor, pow(max(1e-4, 1.0 - elev), 2.25));

        float sunElev = max(sunDir.y, 0.0);
        float horHaze = pow(max(1e-4, 1.0 - elev), 4.0);
        float mieHor = pow(max(1e-4, cosTheta * 0.5 + 0.5), 2.4) * horHaze;
        vec3 warmHorizon = mix(uHorizonColor * 1.12, uSunColor * 1.08, clamp(0.52 - sunElev * 0.22, 0.12, 0.72));
        col = mix(col, warmHorizon, clamp(mieHor * 0.68 + horHaze * 0.26, 0.0, 0.88));

        float c1 = sin(dir.x * 11.0 + dir.z * 6.5) * cos(dir.z * 13.0 - dir.x * 4.5);
        float c2 = sin(dir.x * 23.0 - dir.z * 15.0) * 0.5;
        float cirrus = max(0.0, c1 + c2 * 0.5) * smoothstep(0.06, 0.42, elev) * (1.0 - smoothstep(0.55, 0.95, elev));
        col += mix(uHorizonColor, vec3(0.95, 0.97, 1.0), 0.48) * cirrus * (0.065 * (1.0 - uNightFactor * 0.75));

        if (uNightFactor > 0.05 && dir.y > 0.02) {
          vec3 grid = floor(dir * 260.0);
          float h = starHash(grid);
          if (h > 0.9935) {
            float tw = (h - 0.9935) / 0.0065;
            col += vec3(0.82, 0.90, 1.0) * tw * uNightFactor * smoothstep(0.02, 0.24, dir.y) * 1.1;
          }
        }

        float mieHalo = hgPhase(cosTheta, 0.72) * 0.24 + hgPhase(cosTheta, 0.94) * 0.52;
        col += uSunColor * mieHalo * (0.48 + horHaze * 0.56);
        col += uSunColor * smoothstep(0.9988, 0.99972, cosTheta) * (1.65 - uNightFactor * 0.65);

        if (dir.y < 0.0) {
          col = mix(col, uHorizonColor * 0.46, (1.0 - smoothstep(-0.22, 0.0, dir.y)));
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const skyMesh = new THREE.Mesh(new THREE.SphereGeometry(6000, 64, 40), skyMat);
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = -1000;

  // Full Moon Billboard Disc floating in upper twilight sky
  const moonMat = new THREE.MeshBasicMaterial({
    map: textures.fullMoon,
    transparent: true,
    opacity: 0.96,
    depthWrite: false,
    depthTest: false,
    toneMapped: false,
  });
  const skyMoonMesh = new THREE.Mesh(new THREE.PlaneGeometry(550, 550), moonMat);
  skyMoonMesh.position.set(-0.24, 0.34, -0.91).normalize().multiplyScalar(5400);
  skyMoonMesh.lookAt(0, 0, 0);
  skyMoonMesh.frustumCulled = false;
  skyMoonMesh.renderOrder = -999;
  skyMesh.add(skyMoonMesh);

  // Smooth Additive Sun Glow billboard (soft radial falloff, depthTest disabled so zero horizon seam)
  const sunHaloUniforms = {
    uColor: { value: new THREE.Color(0xffb454) },
    uOpacity: { value: 1.05 },
  };
  const sunHaloMat = new THREE.ShaderMaterial({
    uniforms: sunHaloUniforms,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 viewPos = vec4(mat3(viewMatrix) * (modelMatrix * vec4(position, 1.0)).xyz, 1.0);
        gl_Position = projectionMatrix * viewPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r >= 1.0) discard;
        float radialFade = pow(max(1e-4, 1.0 - r), 3.2);
        float core = exp(-r * r * 28.0) * 1.15;
        float corona = exp(-r * 4.5) * 0.42;
        float streak = exp(-abs(p.y) * 14.0) * exp(-abs(p.x) * 2.4) * 0.22;
        float glow = (core + corona + streak) * radialFade * uOpacity;
        if (glow < 0.004) discard;
        gl_FragColor = vec4(uColor * glow, glow);
      }
    `,
  });
  const sunHaloMesh = new THREE.Mesh(new THREE.PlaneGeometry(1380, 1380), sunHaloMat);
  sunHaloMesh.frustumCulled = false;
  sunHaloMesh.renderOrder = -999;
  skyMesh.add(sunHaloMesh);
  root.add(skyMesh);

  // 2. Single Unified Adaptive-Grid Unity-Grade PBR Terrain (zero overlapping meshes, zero seams)
  textures.grass.repeat.set(1060, 1060);
  textures.terrainDetailNormal.repeat.set(1500, 1500);
  textures.terrainRockBump.repeat.set(1200, 1200);

  const buildUnifiedTerrainGeo = (seg: number, extent: number, offsetZ: number) => {
    const geo = new THREE.PlaneGeometry(2, 2, seg, seg);
    geo.rotateX(-Math.PI / 2);
    const posAttr = geo.attributes.position;
    const uvAttr = geo.attributes.uv;
    for (let i = 0; i < posAttr.count; i++) {
      const u = THREE.MathUtils.clamp(posAttr.getX(i), -1, 1);
      const v = THREE.MathUtils.clamp(posAttr.getZ(i), -1, 1);
      // Smooth monotonic adaptive warp: ~49m resolution near airport/coast, stretching to 42km edges
      const vx = extent * (0.14 * u + 0.86 * u * u * u);
      const vz = offsetZ + extent * (0.16 * v + 0.84 * v * v * v);
      posAttr.setXYZ(i, vx, groundHeightAt(vx, vz), vz);
      uvAttr.setXY(i, vx / 80000 + 0.5, -(vz - offsetZ) / 80000 + 0.5);
    }
    geo.computeVertexNormals();
    return geo;
  };

  const applyTerrainPbrShader = (mat: THREE.MeshStandardMaterial) => {
    mat.onBeforeCompile = (shader) => {
      fadeNormalDetailByDistance(shader, 45, 300);
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vTerrainWorldPos;
          varying vec3 vTerrainWorldNormal;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vTerrainWorldPos = position;
          vTerrainWorldNormal = normal;`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vTerrainWorldPos;
          varying vec3 vTerrainWorldNormal;

          float tHash(vec2 p) {
            return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
          }
          float tNoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            vec2 u = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(tHash(i), tHash(i + vec2(1.0, 0.0)), u.x),
              mix(tHash(i + vec2(0.0, 1.0)), tHash(i + vec2(1.0, 1.0)), u.x),
              u.y
            );
          }
          float tFbm(vec2 p) {
            float v = 0.0;
            float a = 0.56;
            for (int i = 0; i < 2; i++) {
              v += a * tNoise(p);
              p *= 2.07;
              a *= 0.44;
            }
            return v;
          }`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          vec2 wp = vTerrainWorldPos.xz;
          float alt = vTerrainWorldPos.y;
          float flatMask = clamp(normalize(vTerrainWorldNormal).y, 0.0, 1.0);

          float macroN = tFbm(wp * 0.0014 + vec2(2.3, 5.1));
          float patchN = tFbm(wp * 0.0062 - vec2(4.7, 1.9));
          float microN = tNoise(wp * 0.032 + vec2(patchN * 2.1));
          float gridCell = tHash(floor(wp * 0.0038 + vec2(patchN * 0.55)));

          vec3 cGrass = vec3(0.14, 0.27, 0.11);
          vec3 cLush = vec3(0.08, 0.20, 0.08);
          vec3 cMeadow = vec3(0.20, 0.33, 0.13);
          vec3 cDirt = vec3(0.26, 0.22, 0.14);
          vec3 cFieldGreen = vec3(0.15, 0.28, 0.11);
          vec3 cSand = vec3(0.54, 0.46, 0.34);
          vec3 cDesertSand = vec3(0.62, 0.48, 0.31);
          vec3 cDesertDune = vec3(0.44, 0.33, 0.20);
          vec3 cRockDark = vec3(0.08, 0.09, 0.12);
          vec3 cRockWarm = vec3(0.24, 0.18, 0.14);
          vec3 cRockLight = vec3(0.32, 0.35, 0.39);
          vec3 cSnow = vec3(0.95, 0.97, 1.0);

          vec3 valleyCol = mix(cGrass, cLush, smoothstep(0.18, 0.74, macroN));
          valleyCol = mix(valleyCol, cMeadow, smoothstep(0.45, 0.88, patchN) * 0.46);
          float fieldMask = smoothstep(0.88, 0.98, flatMask) * (1.0 - smoothstep(35.0, 105.0, alt));
          vec3 agriCol = mix(cFieldGreen, cMeadow, smoothstep(0.35, 0.80, gridCell));
          valleyCol = mix(valleyCol, agriCol, fieldMask * 0.24 * smoothstep(0.28, 0.72, patchN));

          float desertBiome = smoothstep(4600.0, 7600.0, wp.y) * (1.0 - smoothstep(1050.0, 1250.0, wp.x));
          float duneRipple = sin(wp.x * 0.025 + wp.y * 0.018 + patchN * 4.0) * 0.5 + 0.5;
          vec3 desertCol = mix(cDesertDune, cDesertSand, macroN * 0.65 + duneRipple * 0.35);
          valleyCol = mix(valleyCol, desertCol, desertBiome * 0.92);

          float notAirport = max(
            smoothstep(430.0, 510.0, abs(wp.x)),
            max(smoothstep(670.0, 760.0, wp.y), smoothstep(3340.0, 3430.0, -wp.y))
          );

          float seaLevelBand = smoothstep(-2.2, 0.25, alt) * (1.0 - smoothstep(1.3, 5.4, alt));
          float coastalSandMask = seaLevelBand * smoothstep(0.72, 0.94, flatMask) * notAirport;
          valleyCol = mix(valleyCol, cSand * (0.94 + microN * 0.12), coastalSandMask * 0.90);

          float rCenterZ = 760.0 + sin(wp.x * 0.0032) * 95.0;
          float rBand = (1.0 - smoothstep(16.0, 48.0, abs(wp.y - rCenterZ))) * smoothstep(-850.0, -350.0, wp.x) * (1.0 - smoothstep(1165.0, 1215.0, wp.x));
          valleyCol = mix(valleyCol, vec3(0.05, 0.21, 0.29), rBand * 0.95);

          float roadBand1 = 1.0 - smoothstep(4.5, 9.5, abs(wp.x - 495.0 - sin(wp.y * 0.0018) * 35.0));
          float roadBand2 = 1.0 - smoothstep(4.5, 9.5, abs(wp.y + 420.0 - cos(wp.x * 0.0016) * 65.0));
          float roadBand3 = 1.0 - smoothstep(4.0, 9.0, abs(wp.x + 620.0 - sin(wp.y * 0.0014) * 90.0));
          float roadMask = max(roadBand1, max(roadBand2, roadBand3)) * smoothstep(0.92, 0.99, flatMask) * (1.0 - smoothstep(1100.0, 1180.0, wp.x)) * (1.0 - smoothstep(45.0, 110.0, alt)) * notAirport;
          valleyCol = mix(valleyCol, vec3(0.09, 0.10, 0.14), roadMask * 0.90);

          float strataWave = sin(alt * 0.24 + macroN * 6.0) * 0.5 + 0.5;
          float fineStrata = sin(alt * 0.76 + patchN * 4.0) * 0.5 + 0.5;
          float strata = (macroN * 0.45 + patchN * 0.35) * 0.58 + strataWave * 0.28 + fineStrata * 0.14;
          vec3 rockCol = mix(cRockDark, cRockLight, smoothstep(0.22, 0.82, strata));
          rockCol = mix(rockCol, cRockWarm, smoothstep(0.32, 0.78, strataWave * 0.65 + patchN * 0.35) * 0.48);
          rockCol = mix(rockCol, vec3(0.44, 0.30, 0.19), desertBiome * 0.62);
          float slopeRock = (1.0 - smoothstep(0.54, 0.92, flatMask));
          float altRock = smoothstep(95.0, 240.0, alt);
          vec3 tCol = mix(valleyCol, rockCol, clamp(max(slopeRock, altRock * 0.9), 0.0, 1.0));

          float snowLine = 275.0 + (macroN - 0.5) * 44.0;
          float snowMask = smoothstep(snowLine, snowLine + 85.0, alt) * smoothstep(0.32, 0.70, flatMask) * (1.0 - desertBiome);
          tCol = mix(tCol, cSnow, clamp(snowMask * 1.15, 0.0, 1.0));

          diffuseColor.rgb *= tCol;`
        );
    };
  };

  const terrainMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.grass,
    normalMap: textures.terrainDetailNormal,
    normalScale: new THREE.Vector2(1.22, 1.22),
    bumpMap: textures.terrainRockBump,
    bumpScale: 1.35,
    roughness: 0.88,
    metalness: 0.04,
  });
  applyTerrainPbrShader(terrainMat);
  const terrainMesh = new THREE.Mesh(buildUnifiedTerrainGeo(240, 42000, -1600), terrainMat);
  terrainMesh.castShadow = false;
  terrainMesh.receiveShadow = false;
  terrainMesh.frustumCulled = false;

  natureChunk.add(terrainMesh);

  // 3. AAA Photorealistic Animated Ocean Water (deep marine navy -> crystal coastal turquoise + Fresnel sky reflection + surf foam)
  const oceanUniforms = {
    uOceanTime: { value: 0 },
    uRenderOrigin: { value: new THREE.Vector2(0, 0) },
    uOceanSunDir: { value: new THREE.Vector3(0.4, 0.55, -0.35).normalize() },
    uOceanSunColor: { value: new THREE.Color(0xfff2d6) },
    uOceanHorizonColor: { value: new THREE.Color(0x7fb4e8) },
  };
  const isTouchDevice =
    typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0 && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
  const water = new WaterSystem(oceanUniforms, textures.waterNormal, resolveWaterQuality(isSoftwareGl, isTouchDevice));
  water.bindSky(skyUniforms);
  natureChunk.add(water.root);

  function setOceanOrigin(rx: number, rz: number): void {
    oceanUniforms.uRenderOrigin.value.set(rx, rz);
  }

  const bakeTransformedGeo = (
    geo: THREE.BufferGeometry,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
    uvScaleU = 1,
    uvScaleV = 1
  ): THREE.BufferGeometry => {
    const dummyObj = new THREE.Object3D();
    dummyObj.position.set(x, y, z);
    dummyObj.rotation.set(rx, ry, rz);
    dummyObj.updateMatrix();
    geo.applyMatrix4(dummyObj.matrix);
    if (uvScaleU !== 1 || uvScaleV !== 1) {
      const uv = geo.attributes.uv;
      if (uv) {
        for (let i = 0; i < uv.count; i++) {
          uv.setXY(i, uv.getX(i) * uvScaleU, uv.getY(i) * uvScaleV);
        }
      }
    }
    return geo;
  };

  const safeMerge = (geos: THREE.BufferGeometry[]): THREE.BufferGeometry => {
    const hasNonIndexed = geos.some((g) => !g.index);
    const normalized = hasNonIndexed
      ? geos.map((g) => {
          if (!g.index) return g;
          const nonIdx = g.toNonIndexed();
          g.dispose();
          return nonIdx;
        })
      : geos;
    const merged = mergeGeometries(normalized, false);
    normalized.forEach((g) => g.dispose());
    if (!merged) {
      throw new Error('Failed to merge geometries');
    }
    return merged;
  };

  // 4. Enlarged Mega-Airport Complex
  const applyWetAsphaltReflection = (mat: THREE.MeshStandardMaterial, isRunway: boolean) => {
    mat.onBeforeCompile = (shader) => {
      fadeNormalDetailByDistance(shader, 30, 190);
      shader.uniforms.uWetSunDir = oceanUniforms.uOceanSunDir;
      shader.uniforms.uWetSunColor = oceanUniforms.uOceanSunColor;
      shader.uniforms.uWetHorizonColor = oceanUniforms.uOceanHorizonColor;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vAsphaltWorld;
          varying vec3 vAsphaltToCam;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vec4 awp = modelMatrix * vec4(position, 1.0);
          vAsphaltWorld = position;
          vAsphaltToCam = cameraPosition - awp.xyz;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform vec3 uWetSunDir;
          uniform vec3 uWetSunColor;
          uniform vec3 uWetHorizonColor;
          varying vec3 vAsphaltWorld;
          varying vec3 vAsphaltToCam;`
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          vec3 aV = normalize(vAsphaltToCam);
          vec3 aL = normalize(uWetSunDir);
          vec3 aH = normalize(aL + vec3(aV.x, max(0.06, aV.y), aV.z));
          float aFresnel = pow(1.0 - clamp(aV.y, 0.0, 1.0), 3.6);
          float puddleNoise = sin(vAsphaltWorld.x * 0.14) * cos(vAsphaltWorld.z * 0.09);
          float wetMask = 0.48 + 0.52 * smoothstep(-0.35, 0.55, puddleNoise);
          float sunSpec = pow(max(0.0, aH.y), 90.0) * 0.85 * smoothstep(-0.02, 0.14, aL.y);
          totalEmissiveRadiance += uWetHorizonColor * aFresnel * wetMask * 0.24;
          totalEmissiveRadiance += uWetSunColor * sunSpec * wetMask;
          ${
            isRunway
              ? `
          float edgeDist = min(abs(vAsphaltWorld.x - 27.5), abs(vAsphaltWorld.x + 27.5));
          float edgePool = exp(-edgeDist * 0.28) * (0.55 + 0.45 * cos(vAsphaltWorld.z * 0.08377));
          float blueDist = min(abs(vAsphaltWorld.x - 78.0), abs(vAsphaltWorld.x + 75.0));
          float bluePool = exp(-blueDist * 0.24) * 0.45;
          totalEmissiveRadiance += vec3(1.0, 0.72, 0.28) * edgePool * wetMask * 0.42;
          totalEmissiveRadiance += vec3(0.28, 0.72, 1.0) * bluePool * wetMask * 0.36;
          `
              : `
          float apronGlow = exp(-abs(vAsphaltWorld.x - 195.0) * 0.05) * 0.28;
          totalEmissiveRadiance += vec3(0.95, 0.78, 0.46) * apronGlow * wetMask;
          `
          }`
        );
    };
  };

  textures.asphaltRoughness.repeat.set(36, 48);
  const apronMat = new THREE.MeshStandardMaterial({
    map: textures.apron,
    normalMap: textures.asphaltNormal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: textures.asphaltRoughness,
    roughness: 0.45,
    metalness: 0.14,
    envMapIntensity: 1.4,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  applyWetAsphaltReflection(apronMat, false);
  textures.apron.repeat.set(28, 36);
  const apronGeos = [
    bakeTransformedGeo(new THREE.PlaneGeometry(245, 740), 192.5, 0.04, -10, -Math.PI / 2, 0, 0, 245 / 340, 740 / 540),
    bakeTransformedGeo(new THREE.PlaneGeometry(245, 760), 192.5, 0.04, -760, -Math.PI / 2, 0, 0, 245 / 340, 760 / 540),
    bakeTransformedGeo(new THREE.PlaneGeometry(140, 760), -300, 0.04, -20, -Math.PI / 2, 0, 0, 140 / 340, 760 / 540),
    bakeTransformedGeo(
      new THREE.PlaneGeometry(82, 160),
      -2840,
      145.06,
      -3280,
      -Math.PI / 2,
      0,
      0,
      82 / 340,
      160 / 540
    ),
    bakeTransformedGeo(
      new THREE.PlaneGeometry(96, 220),
      -3120,
      340.06,
      -16380,
      -Math.PI / 2,
      0,
      0,
      96 / 340,
      220 / 540
    ),
    bakeTransformedGeo(
      new THREE.PlaneGeometry(160, 280),
      -1290,
      32.06,
      15460,
      -Math.PI / 2,
      0,
      0,
      160 / 340,
      280 / 540
    ),
    bakeTransformedGeo(
      new THREE.PlaneGeometry(98, 240),
      -3495,
      68.06,
      5400,
      -Math.PI / 2,
      0,
      0,
      98 / 340,
      240 / 540
    ),
    bakeTransformedGeo(
      new THREE.PlaneGeometry(94, 220),
      680,
      12.06,
      2850,
      -Math.PI / 2,
      0,
      0,
      94 / 340,
      220 / 540
    ),
  ];
  const mergedApronGeo = mergeGeometries(apronGeos, false);
  apronGeos.forEach((g) => g.dispose());
  const apronMesh = new THREE.Mesh(mergedApronGeo, apronMat);
  apronMesh.castShadow = false;
  apronMesh.receiveShadow = false;
  apronMesh.frustumCulled = true;
  airportChunk.add(apronMesh);

  textures.runway.repeat.set(1, 3400 / 72);
  const runwayMat = new THREE.MeshStandardMaterial({
    map: textures.runway,
    normalMap: textures.asphaltNormal,
    normalScale: new THREE.Vector2(0.72, 0.72),
    roughnessMap: textures.asphaltRoughness,
    roughness: 0.45,
    metalness: 0.14,
    envMapIntensity: 1.42,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  applyWetAsphaltReflection(runwayMat, true);
  const runwayGeos = [
    bakeTransformedGeo(new THREE.PlaneGeometry(54, 3400), 0, 0.085, -1300, -Math.PI / 2),
    bakeTransformedGeo(new THREE.PlaneGeometry(48, 2900), -190, 0.085, -1050, -Math.PI / 2, 0, 0, 1, 2900 / 3400),
    bakeTransformedGeo(new THREE.PlaneGeometry(36, 1200), -2900, 145.1, -3400, -Math.PI / 2, 0, 0, 1, 1200 / 3400),
    bakeTransformedGeo(new THREE.PlaneGeometry(34, 920), 2900, 14.1, -1400, -Math.PI / 2, 0, 0, 1, 920 / 3400),
    bakeTransformedGeo(new THREE.PlaneGeometry(40, 1540), -3200, 340.1, -16500, -Math.PI / 2, 0, 0, 1, 1540 / 3400),
    bakeTransformedGeo(new THREE.PlaneGeometry(42, 1380), -1400, 32.1, 15500, -Math.PI / 2, 0, 0, 1, 1380 / 3400),
    bakeTransformedGeo(new THREE.PlaneGeometry(40, 1280), -3600, 68.1, 5400, -Math.PI / 2, 0, 0, 1, 1280 / 3400),
    bakeTransformedGeo(new THREE.PlaneGeometry(38, 1200), 580, 12.1, 2850, -Math.PI / 2, 0, 0, 1, 1200 / 3400),
  ];
  const mergedRunwayGeo = mergeGeometries(runwayGeos, false);
  runwayGeos.forEach((g) => g.dispose());
  const runwayMesh = new THREE.Mesh(mergedRunwayGeo, runwayMat);
  runwayMesh.castShadow = false;
  runwayMesh.receiveShadow = false;
  runwayMesh.frustumCulled = true;
  airportChunk.add(runwayMesh);

  const taxiMat = new THREE.MeshStandardMaterial({
    color: 0x262d37,
    normalMap: textures.asphaltNormal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: textures.asphaltRoughness,
    roughness: 0.45,
    metalness: 0.14,
    envMapIntensity: 1.38,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const taxiGeos = [
    bakeTransformedGeo(new THREE.PlaneGeometry(24, 3100), 78, 0.06, -1150, -Math.PI / 2),
    bakeTransformedGeo(new THREE.PlaneGeometry(24, 2800), -75, 0.06, -1000, -Math.PI / 2),
    bakeTransformedGeo(new THREE.PlaneGeometry(20, 1800), -242, 0.06, -520, -Math.PI / 2),
  ];
  for (const cz of [280, -450]) {
    taxiGeos.push(bakeTransformedGeo(new THREE.PlaneGeometry(460, 22), -55, 0.06, cz, -Math.PI / 2));
  }
  for (const cz of [-1450, -2450]) {
    taxiGeos.push(bakeTransformedGeo(new THREE.PlaneGeometry(310, 22), -60, 0.06, cz, -Math.PI / 2));
  }
  const mergedTaxiGeo = mergeGeometries(taxiGeos, false);
  taxiGeos.forEach((g) => g.dispose());
  const taxiMesh = new THREE.Mesh(mergedTaxiGeo, taxiMat);
  taxiMesh.castShadow = false;
  taxiMesh.receiveShadow = false;
  taxiMesh.frustumCulled = true;
  airportChunk.add(taxiMesh);

  const markMat = new THREE.MeshLambertMaterial({
    color: 0xe2e8f0,
    polygonOffset: true,
    polygonOffsetFactor: -6,
    polygonOffsetUnits: -6,
  });
  const markInst = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(2.4, 22).rotateX(-Math.PI / 2),
    markMat,
    24
  );
  markInst.castShadow = false;
  markInst.receiveShadow = false;
  markInst.frustumCulled = true;
  const markDummy = new THREE.Object3D();
  let markIdx = 0;
  for (const [rx, rz] of [
    [0, 370],
    [0, -2970],
    [-190, 370],
    [-190, -2470],
  ]) {
    for (let i = -3; i <= 3; i++) {
      if (i === 0) continue;
      markDummy.position.set(rx + i * 5.8, 0.1, rz);
      markDummy.updateMatrix();
      markInst.setMatrixAt(markIdx++, markDummy.matrix);
    }
  }
  markInst.instanceMatrix.needsUpdate = true;
  markInst.computeBoundingSphere();
  airportChunk.add(markInst);

  const embankmentMat = new THREE.MeshLambertMaterial({
    color: 0x3b424c,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const embankGeos: THREE.BufferGeometry[] = [
    bakeTransformedGeo(new THREE.BoxGeometry(58, 4.0, 1230), -2900, 143.05, -3400),
    bakeTransformedGeo(new THREE.BoxGeometry(54, 3.0, 950), 2900, 12.55, -1400),
    bakeTransformedGeo(new THREE.BoxGeometry(72, 4.5, 1580), -3200, 337.8, -16500),
    bakeTransformedGeo(new THREE.BoxGeometry(92, 4.5, 1420), -1400, 29.8, 15500),
    bakeTransformedGeo(new THREE.BoxGeometry(30, 8, 44), -3115, 344.0, -16440),
    bakeTransformedGeo(new THREE.BoxGeometry(24, 3.5, 38), -3115, 349.8, -16440),
    bakeTransformedGeo(new THREE.BoxGeometry(30, 8, 44), -3115, 344.0, -16330),
    bakeTransformedGeo(new THREE.BoxGeometry(24, 3.5, 38), -3115, 349.8, -16330),
    bakeTransformedGeo(new THREE.BoxGeometry(10, 28, 10), -3110, 354.0, -16540),
    bakeTransformedGeo(new THREE.BoxGeometry(14, 7, 14), -3110, 343.5, -16540),
    bakeTransformedGeo(new THREE.BoxGeometry(13, 3.5, 13), -3110, 369.5, -16540),
    bakeTransformedGeo(new THREE.BoxGeometry(38, 9, 54), -1275, 36.5, 15430),
    bakeTransformedGeo(new THREE.BoxGeometry(30, 3.8, 44), -1275, 42.9, 15430),
    bakeTransformedGeo(new THREE.BoxGeometry(30, 8, 36), -1275, 36.0, 15520),
    bakeTransformedGeo(new THREE.CylinderGeometry(8.5, 12, 14, 8), -1220, 39.0, 15360),
    bakeTransformedGeo(new THREE.CylinderGeometry(10.5, 10.5, 2.2, 8), -1220, 46.5, 15360),
    bakeTransformedGeo(new THREE.CylinderGeometry(5.2, 7.5, 11, 8), -1210, 37.5, 15590),
    bakeTransformedGeo(new THREE.CylinderGeometry(5.2, 7.5, 11, 8), -1515, 37.5, 15520),
    bakeTransformedGeo(new THREE.BoxGeometry(52, 2.4, 84), -385, 1.2, -1150),
    bakeTransformedGeo(new THREE.BoxGeometry(14, 5.2, 20), -385, 2.6, -1105),
    bakeTransformedGeo(new THREE.BoxGeometry(18, 4.4, 14), -385, 2.2, -1155),
    bakeTransformedGeo(new THREE.BoxGeometry(18, 4.4, 14), -385, 2.2, -1180),
    // Western Canyon Airbase plateau embankment & control tower
    bakeTransformedGeo(new THREE.BoxGeometry(72, 4.5, 1320), -3600, 65.8, 5400),
    bakeTransformedGeo(new THREE.BoxGeometry(12, 26, 12), -3525, 81.0, 5260),
    bakeTransformedGeo(new THREE.CylinderGeometry(8.2, 5.4, 4.2, 8), -3525, 95.5, 5260),
    // South-East Naval Air Station plateau embankment & control tower
    bakeTransformedGeo(new THREE.BoxGeometry(70, 4.5, 1240), 580, 9.8, 2850),
    bakeTransformedGeo(new THREE.BoxGeometry(12, 26, 12), 652, 25.0, 2720),
    bakeTransformedGeo(new THREE.CylinderGeometry(8.2, 5.4, 4.2, 8), 652, 39.5, 2720),
  ];
  colliders.push({ x: -3110, z: -16540, hw: 7, hd: 7, h: 376 });
  colliders.push({ x: -1275, z: 15430, hw: 20, hd: 28, h: 46 });
  colliders.push({ x: -1220, z: 15360, hw: 14, hd: 14, h: 72 });
  colliders.push({ x: -3525, z: 5260, hw: 8, hd: 8, h: 99 });
  colliders.push({ x: 652, z: 2720, hw: 8, hd: 8, h: 43 });

  const mergedEmbankGeo = safeMerge(embankGeos);
  const embankMesh = new THREE.Mesh(mergedEmbankGeo, embankmentMat);
  embankMesh.castShadow = false;
  embankMesh.receiveShadow = false;
  embankMesh.frustumCulled = true;
  airportChunk.add(embankMesh);

  const radomeMat = new THREE.MeshLambertMaterial({ color: 0xcbd5e1 });
  const radomeGeos: THREE.BufferGeometry[] = [
    bakeTransformedGeo(new THREE.IcosahedronGeometry(16, 2), -1220, 58, 15360),
    bakeTransformedGeo(new THREE.SphereGeometry(7.5, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.45), -1210, 44, 15590, 0.75, 0.4, 0),
    bakeTransformedGeo(new THREE.SphereGeometry(7.5, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.45), -1515, 44, 15520, 0.75, -0.5, 0),
    bakeTransformedGeo(new THREE.CylinderGeometry(7.4, 5.0, 4.4, 8), -3110, 373.5, -16540),
    bakeTransformedGeo(new THREE.CylinderGeometry(7.2, 5.0, 4.2, 8), -3525, 98.8, 5260),
    bakeTransformedGeo(new THREE.CylinderGeometry(7.2, 5.0, 4.2, 8), 652, 42.8, 2720),
  ];
  const mergedRadomeGeo = safeMerge(radomeGeos);
  const radomeMesh = new THREE.Mesh(mergedRadomeGeo, radomeMat);
  radomeMesh.castShadow = false;
  radomeMesh.frustumCulled = true;
  airportChunk.add(radomeMesh);

  helipads.push({ x: -2900, z: -3400, halfW: 52, halfL: 620, y: 145.08 });
  helipads.push({ x: 2900, z: -1400, halfW: 48, halfL: 470, y: 14.08 });
  helipads.push({ x: -3200, z: -16500, halfW: 68, halfL: 790, y: 340.08 });
  helipads.push({ x: -1400, z: 15500, halfW: 112, halfL: 710, y: 32.08 });
  helipads.push({ x: -3600, z: 5400, halfW: 72, halfL: 655, y: 68.08 });
  helipads.push({ x: 580, z: 2850, halfW: 68, halfL: 615, y: 12.08 });

  const lightGeo = new THREE.SphereGeometry(0.46, 6, 5);
  const lightMat = new THREE.MeshStandardMaterial({
    color: 0xfef08a,
    emissive: 0xfde047,
    emissiveIntensity: 2.6,
    roughness: 0.2,
  });
  const lightPositions: THREE.Vector3[] = [];
  for (let z = -2980; z <= 380; z += 75) {
    lightPositions.push(new THREE.Vector3(-27.5, 0.35, z));
    lightPositions.push(new THREE.Vector3(27.5, 0.35, z));
  }
  for (let z = -2480; z <= 380; z += 80) {
    lightPositions.push(new THREE.Vector3(-214.5, 0.35, z));
    lightPositions.push(new THREE.Vector3(-165.5, 0.35, z));
  }
  for (let z = -3980; z <= -2820; z += 75) {
    lightPositions.push(new THREE.Vector3(-2918.5, 145.45, z));
    lightPositions.push(new THREE.Vector3(-2881.5, 145.45, z));
  }
  for (let z = -1840; z <= -960; z += 70) {
    lightPositions.push(new THREE.Vector3(2882.5, 14.45, z));
    lightPositions.push(new THREE.Vector3(2917.5, 14.45, z));
  }
  for (let z = -17250; z <= -15750; z += 85) {
    lightPositions.push(new THREE.Vector3(-3220.5, 340.45, z));
    lightPositions.push(new THREE.Vector3(-3179.5, 340.45, z));
  }
  for (let z = 14830; z <= 16170; z += 85) {
    lightPositions.push(new THREE.Vector3(-1421.5, 32.45, z));
    lightPositions.push(new THREE.Vector3(-1378.5, 32.45, z));
  }
  for (let z = 4780; z <= 6020; z += 80) {
    lightPositions.push(new THREE.Vector3(-3620.5, 68.45, z));
    lightPositions.push(new THREE.Vector3(-3579.5, 68.45, z));
  }
  for (let z = 2270; z <= 3430; z += 80) {
    lightPositions.push(new THREE.Vector3(560.5, 12.45, z));
    lightPositions.push(new THREE.Vector3(599.5, 12.45, z));
  }
  const runwayLights = new THREE.InstancedMesh(lightGeo, lightMat, lightPositions.length);
  runwayLights.castShadow = false;
  runwayLights.receiveShadow = false;
  runwayLights.frustumCulled = true;
  const dummy = new THREE.Object3D();
  lightPositions.forEach((lp, idx) => {
    dummy.position.copy(lp);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    runwayLights.setMatrixAt(idx, dummy.matrix);
  });
  runwayLights.instanceMatrix.needsUpdate = true;
  runwayLights.computeBoundingSphere();
  airportChunk.add(runwayLights);

  const appLightMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    toneMapped: false,
  });
  const appCoords: { x: number; y: number; z: number; hex: number; sx: number }[] = [];
  for (let i = -3; i <= 3; i++) {
    appCoords.push({ x: i * 6.5, y: 0.42, z: 398, hex: 0x22c55e, sx: 1.4 });
    appCoords.push({ x: i * 6.5, y: 0.42, z: -2998, hex: 0xef4444, sx: 1.4 });
  }
  for (let k = 1; k <= 8; k++) {
    const az = 420 + k * 42;
    appCoords.push({ x: 0, y: 0.55 + k * 0.08, z: az, hex: k <= 3 ? 0xfbbf24 : 0xf8fafc, sx: 2.8 });
    if (k % 2 === 0) {
      appCoords.push({ x: -8.5, y: 0.55 + k * 0.08, z: az, hex: 0xf8fafc, sx: 1.1 });
      appCoords.push({ x: 8.5, y: 0.55 + k * 0.08, z: az, hex: 0xf8fafc, sx: 1.1 });
    }
  }
  const approachInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1.1, 0.32, 1.1), appLightMat, appCoords.length);
  approachInst.castShadow = false;
  approachInst.receiveShadow = false;
  approachInst.frustumCulled = true;
  const appCol = new THREE.Color();
  const appBaseColors: THREE.Color[] = [];
  appCoords.forEach((ac, idx) => {
    dummy.position.set(ac.x, ac.y, ac.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(ac.sx, 1, 1);
    dummy.updateMatrix();
    approachInst.setMatrixAt(idx, dummy.matrix);
    const baseC = new THREE.Color(ac.hex).multiplyScalar(1.8);
    appBaseColors.push(baseC);
    approachInst.setColorAt(idx, baseC);
  });
  approachInst.instanceMatrix.needsUpdate = true;
  if (approachInst.instanceColor) approachInst.instanceColor.needsUpdate = true;
  approachInst.computeBoundingSphere();
  airportChunk.add(approachInst);

  const papiLightInst = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.62, 8, 6),
    new THREE.MeshBasicMaterial({ color: 0xffffff }),
    4
  );
  papiLightInst.castShadow = false;
  papiLightInst.frustumCulled = true;
  for (let i = 0; i < 4; i++) {
    const px = -35 - i * 4.2;
    const pz = 110;
    dummy.position.set(px, 0.85, pz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    papiLightInst.setMatrixAt(i, dummy.matrix);
    _papiColor.setHex(i < 2 ? 0xef4444 : 0xf8fafc);
    papiLightInst.setColorAt(i, _papiColor);
  }
  papiLightInst.instanceMatrix.needsUpdate = true;
  if (papiLightInst.instanceColor) papiLightInst.instanceColor.needsUpdate = true;
  papiLightInst.computeBoundingSphere();
  airportChunk.add(papiLightInst);

  function updatePapiLights(slope: 'high' | 'on' | 'low' | 'off'): void {
    for (let pi = 0; pi < 4; pi++) {
      if (slope === 'high') _papiColor.setHex(0xf8fafc);
      else if (slope === 'low') _papiColor.setHex(0xef4444);
      else _papiColor.setHex(pi < 2 ? 0xf8fafc : 0xef4444);
      papiLightInst.setColorAt(pi, _papiColor);
    }
    if (papiLightInst.instanceColor) papiLightInst.instanceColor.needsUpdate = true;
  }

  const hangarRoofMat = new THREE.MeshLambertMaterial({ color: 0x4b5563 });
  const hangarWallMat = new THREE.MeshLambertMaterial({ color: 0x222934 });
  const hangarGlowMat = new THREE.MeshLambertMaterial({
    color: 0xfde68a,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.4,
  });
  nightGlowMats.push(hangarGlowMat);

  const hangarCoords: [number, number, number][] = [
    [-395, 0, 95],
    [-395, 0, 260],
    [355, 0, 260],
    [355, 0, -720],
    [355, 0, -915],
    [-2800, 145, -3280],
    [2975, 14, -1400],
    [-3495, 68, 5355],
    [-3495, 68, 5455],
    [680, 12, 2805],
    [680, 12, 2905],
  ];

  const hWallParts: THREE.BufferGeometry[] = [
    bakeTransformedGeo(new THREE.BoxGeometry(44, 13, 10), 0, 6.5, -26),
    bakeTransformedGeo(new THREE.BoxGeometry(6.5, 13, 52), -18.75, 6.5, 5),
    bakeTransformedGeo(new THREE.BoxGeometry(6.5, 13, 52), 18.75, 6.5, 5),
    bakeTransformedGeo(new THREE.BoxGeometry(31, 3.2, 52), 0, 11.4, 5),
    ...[-24, -12, 0, 12, 24].flatMap((bz) => [
      bakeTransformedGeo(new THREE.BoxGeometry(3.2, 10.5, 2.2), -22.6, 5.25, bz, 0, 0, -0.18),
      bakeTransformedGeo(new THREE.BoxGeometry(3.2, 10.5, 2.2), 22.6, 5.25, bz, 0, 0, 0.18),
    ]),
    bakeTransformedGeo(new THREE.BoxGeometry(7.2, 10.2, 1.4), -13.5, 5.1, 30.8),
    bakeTransformedGeo(new THREE.BoxGeometry(7.2, 10.2, 1.4), 13.5, 5.1, 30.8),
  ];
  const hangarWallGeo = safeMerge(hWallParts);

  const hRoofParts: THREE.BufferGeometry[] = [];
  const mainVault = new THREE.CylinderGeometry(22.2, 22.2, 62, 16, 1, false, 0, Math.PI)
    .rotateZ(Math.PI / 2)
    .rotateY(Math.PI / 2);
  mainVault.scale(1, 0.54, 1);
  hRoofParts.push(mainVault);
  for (let rz = -27; rz <= 27; rz += 9) {
    const rib = new THREE.CylinderGeometry(23.1, 23.1, 1.35, 16, 1, false, 0, Math.PI)
      .rotateZ(Math.PI / 2)
      .rotateY(Math.PI / 2);
    rib.scale(1, 0.56, 1);
    rib.translate(0, 0, rz);
    hRoofParts.push(rib);
  }
  for (const vz of [-15, 0, 15]) {
    hRoofParts.push(bakeTransformedGeo(new THREE.BoxGeometry(3.4, 2.2, 4.2), 0, 12.6, vz));
  }
  const hangarVaultGeo = safeMerge(hRoofParts);

  const hangarWallsInst = new THREE.InstancedMesh(hangarWallGeo, hangarWallMat, hangarCoords.length);
  hangarWallsInst.castShadow = false;
  hangarWallsInst.receiveShadow = false;
  hangarWallsInst.frustumCulled = true;
  const hangarRoofsInst = new THREE.InstancedMesh(hangarVaultGeo, hangarRoofMat, hangarCoords.length);
  hangarRoofsInst.castShadow = false;
  hangarRoofsInst.receiveShadow = false;
  hangarRoofsInst.frustumCulled = true;

  hangarCoords.forEach(([hx, hy, hz], idx) => {
    const yaw = hx === 355 || hx === 680 || hx === 2975 ? -Math.PI / 2 : Math.PI / 2;
    dummy.position.set(hx, hy, hz);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    hangarWallsInst.setMatrixAt(idx, dummy.matrix);

    dummy.position.set(hx, hy + 13, hz);
    dummy.updateMatrix();
    hangarRoofsInst.setMatrixAt(idx, dummy.matrix);

    colliders.push({ x: hx, z: hz, hw: 31, hd: 24, h: hy + 24 });
  });
  hangarWallsInst.instanceMatrix.needsUpdate = true;
  hangarWallsInst.computeBoundingSphere();
  hangarRoofsInst.instanceMatrix.needsUpdate = true;
  hangarRoofsInst.computeBoundingSphere();
  airportChunk.add(hangarWallsInst, hangarRoofsInst);

  const hangarGlowInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.45, 7.5, 22), hangarGlowMat, hangarCoords.length);
  hangarGlowInst.castShadow = false;
  hangarGlowInst.frustumCulled = true;
  hangarCoords.forEach(([hx, hy, hz], idx) => {
    dummy.position.set(hx + (hx > 0 ? 18 : -18), hy + 6.0, hz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    hangarGlowInst.setMatrixAt(idx, dummy.matrix);
  });
  hangarGlowInst.instanceMatrix.needsUpdate = true;
  hangarGlowInst.computeBoundingSphere();
  airportChunk.add(hangarGlowInst);

  const crestBannerMat = new THREE.MeshBasicMaterial({ map: textures.hangarWingCrest });
  const crestGeos = [
    bakeTransformedGeo(new THREE.PlaneGeometry(18, 18), 323.8, 11.2, 260, 0, -Math.PI / 2),
    bakeTransformedGeo(new THREE.PlaneGeometry(18, 18), 323.8, 11.2, -915, 0, -Math.PI / 2),
    bakeTransformedGeo(new THREE.PlaneGeometry(18, 18), -363.8, 11.2, 95, 0, Math.PI / 2),
  ];
  const crestBannerMesh = new THREE.Mesh(safeMerge(crestGeos), crestBannerMat);
  crestBannerMesh.frustumCulled = true;
  airportChunk.add(crestBannerMesh);

  const parkedJetGeo = safeMerge([
    bakeTransformedGeo(new THREE.ConeGeometry(1.1, 14, 6).rotateX(-Math.PI / 2), 0, 1.3, 0),
    bakeTransformedGeo(new THREE.BoxGeometry(11.5, 0.28, 4.6), 0, 1.25, 1.8),
    bakeTransformedGeo(new THREE.BoxGeometry(0.24, 2.4, 2.2), -1.4, 2.2, 5.0, 0, 0, 0.25),
    bakeTransformedGeo(new THREE.BoxGeometry(0.24, 2.4, 2.2), 1.4, 2.2, 5.0, 0, 0, -0.25),
  ]);
  const parkedCoords: [number, number, number, number][] = [
    [275, 0.05, -240, -0.78],
    [275, 0.05, -180, -0.78],
    [275, 0.05, -120, -0.78],
    [275, 0.05, -520, -0.72],
    [-350, 0.05, -190, 0.72],
    [-350, 0.05, -120, 0.72],
  ];
  const parkedJetInst = new THREE.InstancedMesh(
    parkedJetGeo,
    new THREE.MeshLambertMaterial({ color: 0x334155 }),
    parkedCoords.length
  );
  parkedJetInst.frustumCulled = true;
  parkedCoords.forEach(([px, py, pz, ry], idx) => {
    dummy.position.set(px, py, pz);
    dummy.rotation.set(0, ry, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    parkedJetInst.setMatrixAt(idx, dummy.matrix);
  });
  parkedJetInst.instanceMatrix.needsUpdate = true;
  parkedJetInst.computeBoundingSphere();
  airportChunk.add(parkedJetInst);

  const concreteMat = new THREE.MeshLambertMaterial({ color: 0x76808e });
  const cabGlassMat = new THREE.MeshStandardMaterial({
    color: 0x075985,
    emissive: 0x0284c7,
    emissiveIntensity: 0.28,
    roughness: 0.18,
    metalness: 0.65,
  });
  nightGlowMats.push(cabGlassMat);

  const lhCoords: [number, number, number][] = [
    [1190, Math.max(1.5, groundHeightAt(1190, 490)), 490],
    [1205, Math.max(1.5, groundHeightAt(1205, -1820)), -1820],
    [2340, Math.max(2.0, groundHeightAt(2340, -1040)), -1040],
  ];

  const concreteGeos: THREE.BufferGeometry[] = [
    bakeTransformedGeo(new THREE.BoxGeometry(48, 17, 210), 345, 8.5, -20),
    bakeTransformedGeo(new THREE.BoxGeometry(52, 4.0, 214), 345, 2.0, -20),
    bakeTransformedGeo(new THREE.CylinderGeometry(4.4, 6.8, 43, 8), 270, 21.5, 200),
    bakeTransformedGeo(new THREE.BoxGeometry(11.5, 10, 11.5), 270, 5, 200),
    bakeTransformedGeo(new THREE.CylinderGeometry(8.2, 5.2, 3.2, 8), 270, 42.6, 200),
    bakeTransformedGeo(new THREE.BoxGeometry(1.6, 40, 11.8), 270, 20, 200),
    bakeTransformedGeo(new THREE.BoxGeometry(11.8, 40, 1.6), 270, 20, 200),
    bakeTransformedGeo(new THREE.CylinderGeometry(0.14, 0.18, 9, 8), -44, 4.5, 220),
    bakeTransformedGeo(new THREE.BoxGeometry(22, 14, 44), 1420, 5, -1400),
    bakeTransformedGeo(new THREE.BoxGeometry(22, 14, 44), 1980, 5, -1400),
    ...lhCoords.map(([lx, ly, lz]) =>
      bakeTransformedGeo(new THREE.CylinderGeometry(2.6, 4.0, 28, 8), lx, ly + 14, lz)
    ),
    // Precision Deep-Water Port & Harbor Terminal Complex (with solid colliders & deck surfaces)
    bakeTransformedGeo(new THREE.BoxGeometry(92, 6.8, 760), 1142, 0.1, -580),
    bakeTransformedGeo(new THREE.BoxGeometry(36, 4.4, 880), 1200, -0.3, -580),
    // 3 Reinforced Finger Piers + Mooring Bollards
    bakeTransformedGeo(new THREE.BoxGeometry(148, 6.0, 32), 1252, -0.2, -840),
    bakeTransformedGeo(new THREE.BoxGeometry(148, 6.0, 32), 1252, -0.2, -580),
    bakeTransformedGeo(new THREE.BoxGeometry(148, 6.0, 32), 1252, -0.2, -320),
    // Harbor Logistics Warehouses & Port Control Tower
    bakeTransformedGeo(new THREE.BoxGeometry(28, 13.5, 92), 1122, 6.75, -720),
    bakeTransformedGeo(new THREE.BoxGeometry(28, 13.5, 92), 1122, 6.75, -440),
    bakeTransformedGeo(new THREE.BoxGeometry(18, 28, 18), 1124, 14.0, -580),
    bakeTransformedGeo(new THREE.BoxGeometry(22, 4.5, 22), 1124, 29.8, -580),
    // Coastal Breakwater Jetty protecting the harbor basin
    bakeTransformedGeo(new THREE.BoxGeometry(24, 6.5, 420), 1375, 0.2, -790),
    bakeTransformedGeo(new THREE.BoxGeometry(110, 6.5, 24), 1320, 0.2, -985),
    // Coastal Fuel Terminal (6 Cylindrical Storage Tanks + Containment Wall)
    ...[0, 1, 2, 3, 4, 5].map((ti) =>
      bakeTransformedGeo(
        new THREE.CylinderGeometry(11.5, 11.5, 14.5, 18),
        1064 + (ti % 2) * 28,
        7.25,
        -880 + Math.floor(ti / 2) * 34
      )
    ),
  ];
  helipads.push({ x: 1142, z: -580, halfW: 46, halfL: 380, y: 3.5 });
  helipads.push({ x: 1252, z: -840, halfW: 74, halfL: 16, y: 2.8 });
  helipads.push({ x: 1252, z: -580, halfW: 74, halfL: 16, y: 2.8 });
  helipads.push({ x: 1252, z: -320, halfW: 74, halfL: 16, y: 2.8 });
  helipads.push({ x: 1375, z: -790, halfW: 12, halfL: 210, y: 3.45 });
  colliders.push({ x: 1122, z: -720, hw: 14, hd: 46, h: 16.5 });
  colliders.push({ x: 1122, z: -440, hw: 14, hd: 46, h: 16.5 });
  colliders.push({ x: 1124, z: -580, hw: 11, hd: 11, h: 35 });
  for (let ti = 0; ti < 6; ti++) {
    colliders.push({
      x: 1064 + (ti % 2) * 28,
      z: -880 + Math.floor(ti / 2) * 34,
      hw: 11.5,
      hd: 11.5,
      h: 15,
    });
  }

  const mergedConcreteGeo = safeMerge(concreteGeos);
  const concreteStaticMesh = new THREE.Mesh(mergedConcreteGeo, concreteMat);
  concreteStaticMesh.castShadow = false;
  concreteStaticMesh.receiveShadow = false;
  concreteStaticMesh.frustumCulled = true;
  airportChunk.add(concreteStaticMesh);

  const glassGeos = [
    bakeTransformedGeo(new THREE.BoxGeometry(1.4, 11.5, 198), 345 - 24.2, 8.8, -20),
    bakeTransformedGeo(new THREE.CylinderGeometry(9.4, 6.2, 5.4, 8), 270, 46.8, 200),
    bakeTransformedGeo(new THREE.BoxGeometry(20, 4.6, 20), 1124, 33.8, -580),
  ];
  const mergedGlassGeo = safeMerge(glassGeos);
  const glassStaticMesh = new THREE.Mesh(mergedGlassGeo, cabGlassMat);
  glassStaticMesh.castShadow = false;
  glassStaticMesh.frustumCulled = true;
  airportChunk.add(glassStaticMesh);

  const terminalArchRoof = new THREE.CylinderGeometry(33, 33, 224, 16, 1, false, 0, Math.PI)
    .rotateZ(Math.PI / 2)
    .rotateY(Math.PI / 2);
  terminalArchRoof.scale(1, 0.24, 1);
  terminalArchRoof.translate(340, 18.2, -20);
  const terminalRoofGeos: THREE.BufferGeometry[] = [
    bakeTransformedGeo(new THREE.BoxGeometry(62, 1.8, 224), 340, 17.6, -20),
    terminalArchRoof,
    bakeTransformedGeo(new THREE.BoxGeometry(14, 3.2, 34), 348, 20.4, -60),
    bakeTransformedGeo(new THREE.BoxGeometry(14, 3.2, 34), 348, 20.4, 20),
    bakeTransformedGeo(new THREE.BoxGeometry(31, 2.4, 96), 1122, 14.6, -720, 0, 0, -0.06),
    bakeTransformedGeo(new THREE.BoxGeometry(31, 2.4, 96), 1122, 14.6, -440, 0, 0, -0.06),
    bakeTransformedGeo(new THREE.BoxGeometry(23, 2.0, 23), 1124, 36.6, -580),
  ];
  for (let i = 0; i < 5; i++) {
    const jz = -20 + (i - 2) * 38;
    terminalRoofGeos.push(bakeTransformedGeo(new THREE.BoxGeometry(22, 3.2, 3.6), 345 - 34, 6.2, jz));
  }
  const terminalRoofMesh = new THREE.Mesh(safeMerge(terminalRoofGeos), hangarRoofMat);
  terminalRoofMesh.castShadow = false;
  terminalRoofMesh.frustumCulled = true;
  airportChunk.add(terminalRoofMesh);

  // 6 High-Detail Lattice Port Gantry Cranes (with solid collision columns & booms)
  const portCraneMat = new THREE.MeshStandardMaterial({ color: 0xb9381f, roughness: 0.45, metalness: 0.42 });
  const craneParts: THREE.BufferGeometry[] = [
    bakeTransformedGeo(new THREE.BoxGeometry(2.1, 32, 2.1), -6.5, 16, -6.5),
    bakeTransformedGeo(new THREE.BoxGeometry(2.1, 32, 2.1), 6.5, 16, -6.5),
    bakeTransformedGeo(new THREE.BoxGeometry(2.1, 32, 2.1), -6.5, 16, 6.5),
    bakeTransformedGeo(new THREE.BoxGeometry(2.1, 32, 2.1), 6.5, 16, 6.5),
    bakeTransformedGeo(new THREE.BoxGeometry(16, 2.4, 16), 0, 14, 0),
    bakeTransformedGeo(new THREE.BoxGeometry(16, 2.6, 16), 0, 31, 0),
    bakeTransformedGeo(new THREE.BoxGeometry(46, 3.2, 5.2), 9.0, 33.5, 0),
    bakeTransformedGeo(new THREE.BoxGeometry(6.8, 5.2, 6.4), 14.0, 29.0, 0),
    bakeTransformedGeo(new THREE.BoxGeometry(1.8, 13, 1.8), -2.0, 39.5, 0),
    bakeTransformedGeo(new THREE.BoxGeometry(10, 6.5, 10), -11.0, 35.5, 0),
  ];
  const craneGeo = safeMerge(craneParts);
  const cranePlacements: [number, number, number][] = [
    [1182, 3.0, -840],
    [1262, 2.8, -840],
    [1182, 3.0, -580],
    [1262, 2.8, -580],
    [1182, 3.0, -320],
    [1262, 2.8, -320],
  ];
  const portCraneInst = new THREE.InstancedMesh(craneGeo, portCraneMat, cranePlacements.length);
  portCraneInst.castShadow = false;
  portCraneInst.frustumCulled = true;
  cranePlacements.forEach(([cx, cy, cz], idx) => {
    dummy.position.set(cx, cy, cz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    portCraneInst.setMatrixAt(idx, dummy.matrix);
    colliders.push({ x: cx, z: cz, hw: 8.5, hd: 8.5, h: cy + 44 });
  });
  portCraneInst.instanceMatrix.needsUpdate = true;
  portCraneInst.computeBoundingSphere();
  airportChunk.add(portCraneInst);

  // Neatly stacked Harbor Cargo Containers with solid stack colliders
  const containerSpecs: { x: number; y: number; z: number; hex: number; ry: number }[] = [];
  const containerPalette = [0x991b1b, 0x0369a1, 0x15803d, 0xb45309, 0x334155, 0x7c2d12];
  for (let row = 0; row < 12; row++) {
    const cz = -910 + row * 58;
    for (let col = 0; col < 4; col++) {
      const cx = 1152 + col * 6.2;
      const stackH = 2 + ((row * 3 + col) % 3);
      for (let tier = 0; tier < stackH; tier++) {
        containerSpecs.push({
          x: cx,
          y: 3.5 + tier * 2.9 + 1.45,
          z: cz,
          hex: containerPalette[(row + col + tier) % containerPalette.length],
          ry: 0,
        });
      }
      colliders.push({ x: cx, z: cz, hw: 2.2, hd: 6.4, h: 3.5 + stackH * 2.9 });
    }
  }
  const portContainerInst = new THREE.InstancedMesh(
    new THREE.BoxGeometry(3.4, 2.9, 12.2),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.25 }),
    containerSpecs.length
  );
  portContainerInst.castShadow = false;
  portContainerInst.frustumCulled = true;
  const contCol = new THREE.Color();
  containerSpecs.forEach((c, idx) => {
    dummy.position.set(c.x, c.y, c.z);
    dummy.rotation.set(0, c.ry, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    portContainerInst.setMatrixAt(idx, dummy.matrix);
    contCol.setHex(c.hex);
    portContainerInst.setColorAt(idx, contCol);
  });
  portContainerInst.instanceMatrix.needsUpdate = true;
  if (portContainerInst.instanceColor) portContainerInst.instanceColor.needsUpdate = true;
  portContainerInst.computeBoundingSphere();
  airportChunk.add(portContainerInst);

  const bridgeRedMat = new THREE.MeshLambertMaterial({ color: 0xc8232c });
  const bridgeCableMat = new THREE.MeshLambertMaterial({ color: 0xdbe3ec });
  const bridgeRoadMat = new THREE.MeshLambertMaterial({
    color: 0x1e2530,
    normalMap: textures.asphaltNormal,
    normalScale: new THREE.Vector2(0.4, 0.4),
  });

  const bridgeRedGeos: THREE.BufferGeometry[] = [
    bakeTransformedGeo(new THREE.BoxGeometry(1140, 2.6, 1.4), 1700, 32.2, -1400 - 13.0),
    bakeTransformedGeo(new THREE.BoxGeometry(1140, 2.6, 1.4), 1700, 32.2, -1400 + 13.0),
    ...lhCoords.map(([lx, ly, lz]) =>
      bakeTransformedGeo(new THREE.CylinderGeometry(2.9, 3.4, 8, 12), lx, ly + 17, lz)
    ),
  ];
  const bridgeCableGeos: THREE.BufferGeometry[] = [];
  const bridgeTowerXs = [1420, 1980];
  for (const tx of bridgeTowerXs) {
    bridgeRedGeos.push(bakeTransformedGeo(new THREE.BoxGeometry(6.8, 126, 5.2), tx, 71, -1400 - 13.8));
    bridgeRedGeos.push(bakeTransformedGeo(new THREE.BoxGeometry(6.8, 126, 5.2), tx, 71, -1400 + 13.8));
    bridgeRedGeos.push(bakeTransformedGeo(new THREE.BoxGeometry(5.6, 4.8, 28.0), tx, 24, -1400));
    bridgeRedGeos.push(bakeTransformedGeo(new THREE.BoxGeometry(5.2, 5.2, 28.0), tx, 74, -1400));
    bridgeRedGeos.push(bakeTransformedGeo(new THREE.BoxGeometry(5.2, 6.2, 28.0), tx, 124, -1400));
    colliders.push({ x: tx, z: -1400, hw: 5.5, hd: 16.5, h: 134 });
  }

  const bridgeCableY = (x: number): number => {
    if (x >= 1420 && x <= 1980) {
      const u = (x - 1700) / 280;
      return 39 + u * u * 93;
    }
    const towerX = x < 1420 ? 1420 : 1980;
    const anchorX = x < 1420 ? 1140 : 2260;
    const u = Math.min(1, Math.abs(x - towerX) / Math.abs(anchorX - towerX));
    return 132 - Math.pow(u, 0.82) * 97;
  };
  const segCount = 28;
  const xMinBr = 1140;
  const xMaxBr = 2260;
  const dxBr = (xMaxBr - xMinBr) / segCount;
  for (let i = 0; i < segCount; i++) {
    const x0 = xMinBr + i * dxBr;
    const x1 = x0 + dxBr;
    const y0 = bridgeCableY(x0);
    const y1 = bridgeCableY(x1);
    const xm = (x0 + x1) * 0.5;
    const ym = (y0 + y1) * 0.5;
    const len = Math.hypot(x1 - x0, y1 - y0);
    const ang = Math.atan2(y1 - y0, x1 - x0);
    for (const sideZ of [-13.8, 13.8]) {
      bridgeCableGeos.push(
        bakeTransformedGeo(new THREE.CylinderGeometry(0.65, 0.65, len + 0.6, 6), xm, ym, -1400 + sideZ, 0, 0, ang - Math.PI / 2)
      );
    }
  }
  for (let i = 1; i <= 26; i++) {
    const sx = 1158 + i * 40;
    const cy = bridgeCableY(sx);
    const h = Math.max(1.5, cy - 32.5);
    for (const sideZ of [-13.5, 13.5]) {
      bridgeCableGeos.push(
        bakeTransformedGeo(new THREE.CylinderGeometry(0.18, 0.18, h, 5), sx, 32.5 + h * 0.5, -1400 + sideZ)
      );
    }
  }
  const mergedBridgeRed = safeMerge(bridgeRedGeos);
  const bridgeRedMesh = new THREE.Mesh(mergedBridgeRed, bridgeRedMat);
  bridgeRedMesh.castShadow = false;
  bridgeRedMesh.receiveShadow = false;
  bridgeRedMesh.frustumCulled = true;

  const mergedBridgeCable = safeMerge(bridgeCableGeos);
  const bridgeCableMesh = new THREE.Mesh(mergedBridgeCable, bridgeCableMat);
  bridgeCableMesh.castShadow = false;
  bridgeCableMesh.frustumCulled = true;

  const bridgeDeckMesh = new THREE.Mesh(new THREE.BoxGeometry(1140, 2.2, 26), bridgeRoadMat);
  bridgeDeckMesh.position.set(1700, 31.5, -1400);
  bridgeDeckMesh.castShadow = false;
  bridgeDeckMesh.receiveShadow = false;
  bridgeDeckMesh.frustumCulled = true;

  const bridgeLampMat = new THREE.MeshLambertMaterial({
    color: 0xfef3c7,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.7,
  });
  nightGlowMats.push(bridgeLampMat);
  const bridgeLampInst = new THREE.InstancedMesh(new THREE.SphereGeometry(0.7, 6, 5), bridgeLampMat, 36);
  bridgeLampInst.castShadow = false;
  bridgeLampInst.frustumCulled = true;
  let blIdx = 0;
  for (let i = 0; i < 18; i++) {
    const lx = 1180 + i * 60;
    for (const sideZ of [-11.5, 11.5]) {
      dummy.position.set(lx, 36.2, -1400 + sideZ);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      bridgeLampInst.setMatrixAt(blIdx++, dummy.matrix);
    }
  }
  bridgeLampInst.instanceMatrix.needsUpdate = true;
  bridgeLampInst.computeBoundingSphere();

  const bridgeBeaconInst = new THREE.InstancedMesh(
    new THREE.SphereGeometry(1.3, 6, 5),
    new THREE.MeshBasicMaterial({ color: 0xef4444 }),
    4
  );
  bridgeBeaconInst.castShadow = false;
  bridgeBeaconInst.frustumCulled = true;
  let bbIdx = 0;
  for (const tx of bridgeTowerXs) {
    for (const sideZ of [-13.8, 13.8]) {
      dummy.position.set(tx, 135.5, -1400 + sideZ);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      bridgeBeaconInst.setMatrixAt(bbIdx++, dummy.matrix);
    }
  }
  bridgeBeaconInst.instanceMatrix.needsUpdate = true;
  bridgeBeaconInst.computeBoundingSphere();

  airportChunk.add(bridgeRedMesh, bridgeCableMesh, bridgeDeckMesh, bridgeLampInst, bridgeBeaconInst);
  helipads.push({ x: 1700, z: -1400, halfW: 565, halfL: 13, y: 32.6 });

  colliders.push({ x: 345, z: -20, hw: 26, hd: 108, h: 20 });
  colliders.push({ x: 270, z: 200, hw: 9, hd: 9, h: 52 });

  const towerCapAndCabsGeos: THREE.BufferGeometry[] = [
    bakeTransformedGeo(new THREE.CylinderGeometry(7.0, 9.6, 2.0, 12), 270, 50.0, 200),
  ];
  for (let i = 0; i < 5; i++) {
    const jz = -20 + (i - 2) * 38;
    towerCapAndCabsGeos.push(bakeTransformedGeo(new THREE.BoxGeometry(4.2, 4.0, 4.6), 345 - 45, 6.0, jz));
  }
  for (let i = 0; i < 4; i++) {
    towerCapAndCabsGeos.push(bakeTransformedGeo(new THREE.BoxGeometry(1.8, 0.85, 1.4), -35 - i * 4.2, 0.45, 110));
  }
  const towerRoofCap = new THREE.Mesh(safeMerge(towerCapAndCabsGeos), hangarWallMat);
  towerRoofCap.castShadow = false;
  towerRoofCap.frustumCulled = true;
  airportChunk.add(towerRoofCap);

  const radarDish = new THREE.Group();
  radarDish.position.set(270, 52.4, 200);
  const radarBar = new THREE.Mesh(
    new THREE.BoxGeometry(6.2, 1.0, 0.5),
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.5, roughness: 0.3 })
  );
  radarBar.castShadow = false;
  radarBar.frustumCulled = true;
  radarDish.add(radarBar);
  airportChunk.add(radarDish);

  const staticPropMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const staticPropCoords: [number, number, number, number, number, number, number, number][] = [
    [252, 0.9, 60, 2.2, 1.6, 4.2, 0x3c5266, 0],
    [256, 0.9, 68, 2.2, 1.6, 4.2, 0x3c5266, 0.25],
    [252, 0.9, 130, 2.4, 1.7, 4.6, 0x64748b, 0.5],
    [257, 0.9, 138, 2.4, 1.7, 4.6, 0x64748b, 0.75],
    [-345, 0.9, 55, 3.0, 1.8, 3.8, 0xa17e22, 0],
    [-345, 0.9, 65, 3.0, 1.8, 3.8, 0xa17e22, 0.25],
    [-345, 0.9, 195, 3.0, 1.8, 3.8, 0xa17e22, 0.5],
    [-345, 0.9, 205, 3.0, 1.8, 3.8, 0xa17e22, 0.75],
    [292, 0.9, 245, 2.8, 1.8, 4.8, 0x4a5240, 0],
    [292, 0.9, 257, 2.8, 1.8, 4.8, 0x4a5240, 0.25],
    [-238, 0.9, -20, 2.4, 1.6, 3.8, 0x4a5240, 0.5],
    [-238, 0.9, 45, 2.4, 1.6, 3.8, 0x4a5240, 0.75],
  ];
  for (let i = 0; i < 10; i++) {
    staticPropCoords.push([i < 5 ? 256 : -236, 1.05, -260 + (i % 5) * 95, 2.5, 1.9, 6.2, 0x9b6b1e, (i % 3) * 0.4]);
  }
  const truckGeo = safeMerge([
    bakeTransformedGeo(new THREE.BoxGeometry(1, 0.58, 1), 0, -0.18, 0),
    bakeTransformedGeo(new THREE.BoxGeometry(0.86, 0.48, 0.36), 0, 0.34, 0.28),
  ]);
  const staticPropInst = new THREE.InstancedMesh(truckGeo, staticPropMat, staticPropCoords.length);
  staticPropInst.castShadow = false;
  staticPropInst.frustumCulled = true;
  const propCol = new THREE.Color();
  staticPropCoords.forEach(([px, py, pz, sx, sy, sz, hex, ry], idx) => {
    dummy.position.set(px, py, pz);
    dummy.rotation.set(0, ry, 0);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    staticPropInst.setMatrixAt(idx, dummy.matrix);
    propCol.setHex(hex);
    staticPropInst.setColorAt(idx, propCol);
  });
  staticPropInst.instanceMatrix.needsUpdate = true;
  if (staticPropInst.instanceColor) staticPropInst.instanceColor.needsUpdate = true;
  staticPropInst.computeBoundingSphere();
  airportChunk.add(staticPropInst);

  const windsock = new THREE.Group();
  windsock.position.set(-44, 8.8, 220);
  const sock = new THREE.Mesh(
    new THREE.ConeGeometry(0.55, 3.4, 10, 1, true).rotateZ(Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0xf97316, side: THREE.DoubleSide, roughness: 0.7 })
  );
  sock.position.x = 1.7;
  sock.castShadow = false;
  sock.frustumCulled = true;
  windsock.add(sock);
  airportChunk.add(windsock);

  // 5. Colossal Precision Supercarrier Strike Group (~640m Nimitz/Ford-class)
  const carrierGroup = new THREE.Group();
  carrierGroup.position.set(2050, 0, 180);
  carrierChunk.add(carrierGroup);

  const wakeUniforms = {
    uTime: { value: 0 },
  };
  const shipWakeMat = new THREE.ShaderMaterial({
    uniforms: wakeUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        float along = 1.0 - vUv.y;
        float across = abs(vUv.x - 0.5) * 2.0;
        float vEdge = smoothstep(0.0, 0.14, across) * exp(-pow((across - along * 0.55) * 4.5, 2.0));
        float centerFoam = exp(-across * across * 9.0) * 0.65;
        float ripple = 0.72 + 0.28 * sin(along * 26.0 - uTime * 3.8);
        float fadeTail = (1.0 - smoothstep(0.15, 1.0, along)) * smoothstep(0.0, 0.08, along);
        float alpha = clamp((vEdge * 0.75 + centerFoam) * ripple * fadeTail, 0.0, 0.78);
        if (alpha < 0.015) discard;
        gl_FragColor = vec4(vec3(0.90, 0.96, 1.0), alpha);
      }
    `,
  });
  const carrierWakeMat = new THREE.ShaderMaterial({
    uniforms: wakeUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        float along = 1.0 - vUv.y;
        float across = abs(vUv.x - 0.5) * 2.0;
        float vEdge = exp(-pow((across - (0.18 + along * 0.52)) * 4.8, 2.0));
        float centerFoam = exp(-across * across * 7.5) * 0.58;
        float ripple = 0.74 + 0.26 * sin(along * 32.0 - uTime * 4.2);
        float fadeTail = (1.0 - smoothstep(0.12, 1.0, along)) * smoothstep(0.0, 0.06, along);
        float alpha = clamp((vEdge * 0.8 + centerFoam) * ripple * fadeTail, 0.0, 0.82);
        if (alpha < 0.015) discard;
        gl_FragColor = vec4(vec3(0.90, 0.96, 1.0), alpha);
      }
    `,
  });

  const hullMat = new THREE.MeshStandardMaterial({
    color: 0x263140,
    roughness: 0.48,
    metalness: 0.46,
    envMapIntensity: 1.45,
  });
  const hullRedMat = new THREE.MeshStandardMaterial({
    color: 0x6b211f,
    roughness: 0.62,
    metalness: 0.22,
  });
  const deckMat = new THREE.MeshStandardMaterial({
    map: textures.carrierDeck,
    normalMap: textures.asphaltNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: textures.asphaltRoughness,
    roughness: 0.48,
    metalness: 0.16,
    envMapIntensity: 1.38,
  });

  // Sculpted flared carrier hull + tapered bow + multi-tier island + phased-array radar + masts + elevators + JBD
  const carrierGeosHull: THREE.BufferGeometry[] = [
    // Deep lower waterline & hangar hull
    bakeTransformedGeo(new THREE.BoxGeometry(84, 21.8, 520), 0, 10.9, 12),
    // Tapered flared bow wedge + bulbous bow keel
    bakeTransformedGeo(new THREE.CylinderGeometry(18, 42, 118, 4).rotateY(Math.PI / 4).rotateX(-Math.PI / 2), 0, 12.2, -268),
    bakeTransformedGeo(new THREE.BoxGeometry(48, 17, 74), 0, 14.0, -276),
    // Port & Starboard overhanging sponsons & catwalks
    bakeTransformedGeo(new THREE.BoxGeometry(28, 6.2, 470), -52.5, 19.3, 28),
    bakeTransformedGeo(new THREE.BoxGeometry(24, 6.2, 500), 53.0, 19.3, 12),
    // 4 Deck-edge aircraft elevators (3 starboard, 1 port)
    bakeTransformedGeo(new THREE.BoxGeometry(24, 1.8, 34), 72, 22.1, -135),
    bakeTransformedGeo(new THREE.BoxGeometry(24, 1.8, 34), 72, 22.1, -92),
    bakeTransformedGeo(new THREE.BoxGeometry(24, 1.8, 34), 72, 22.1, 78),
    bakeTransformedGeo(new THREE.BoxGeometry(24, 1.8, 34), -72, 22.1, 130),
    // Massive Multi-Tier Carrier Island Superstructure (starboard aft)
    bakeTransformedGeo(new THREE.BoxGeometry(19, 28, 82), 54.0, 36.8, -18),
    bakeTransformedGeo(new THREE.BoxGeometry(15, 11, 52), 54.0, 53.5, -24),
    bakeTransformedGeo(new THREE.BoxGeometry(11, 9.0, 26), 54.0, 62.5, -26),
    // Phased-array SPY radar octagon faces on island
    bakeTransformedGeo(new THREE.BoxGeometry(15.6, 5.2, 5.2), 54.0, 48.0, -34, 0, 0.35, 0),
    bakeTransformedGeo(new THREE.BoxGeometry(15.6, 5.2, 5.2), 54.0, 48.0, -14, 0, -0.35, 0),
    // Lattice main mast + comms spires
    bakeTransformedGeo(new THREE.CylinderGeometry(1.1, 2.8, 24, 8), 54.0, 74.0, -24),
    bakeTransformedGeo(new THREE.CylinderGeometry(0.6, 1.4, 16, 6), 54.0, 68.0, -6),
    bakeTransformedGeo(new THREE.BoxGeometry(9.5, 1.4, 2.2), 54.0, 81.0, -24),
    // Island deck crane
    bakeTransformedGeo(new THREE.BoxGeometry(2.4, 10, 2.4), 56.0, 28.0, 42),
    bakeTransformedGeo(new THREE.BoxGeometry(2.0, 2.2, 24), 56.0, 35.0, 52, -0.25, 0, 0),
    // 4 Jet Blast Deflectors (JBDs) behind catapults
    bakeTransformedGeo(new THREE.BoxGeometry(14, 3.0, 1.1), -15, 24.1, -108, -0.45, 0, 0),
    bakeTransformedGeo(new THREE.BoxGeometry(14, 3.0, 1.1), 15, 24.1, -98, -0.45, 0, 0),
    bakeTransformedGeo(new THREE.BoxGeometry(13, 2.8, 1.1), -38, 24.1, 22, -0.45, 0.145, 0),
    bakeTransformedGeo(new THREE.BoxGeometry(13, 2.8, 1.1), -20, 24.1, 36, -0.45, 0.145, 0),
    // Optical Landing System (IFLOLS) tower
    bakeTransformedGeo(new THREE.BoxGeometry(2.6, 4.8, 2.0), -63.5, 25.4, 130),
  ];
  const mergedCarrierHull = safeMerge(carrierGeosHull);
  const carrierHullMesh = new THREE.Mesh(mergedCarrierHull, hullMat);
  carrierHullMesh.castShadow = false;
  carrierHullMesh.receiveShadow = false;
  carrierHullMesh.frustumCulled = true;

  const carrierBootStripe = new THREE.Mesh(new THREE.BoxGeometry(85.2, 3.2, 534), hullRedMat);
  carrierBootStripe.position.set(0, 1.2, 12);
  carrierBootStripe.frustumCulled = true;

  const flightDeck = new THREE.Mesh(new THREE.BoxGeometry(132, 1.8, 640), deckMat);
  flightDeck.position.set(0, 22.1, 0);
  flightDeck.castShadow = false;
  flightDeck.receiveShadow = false;
  flightDeck.frustumCulled = true;

  const angledStripMat = new THREE.MeshStandardMaterial({
    map: textures.runway,
    normalMap: textures.asphaltNormal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: textures.asphaltRoughness,
    roughness: 0.46,
    metalness: 0.14,
    envMapIntensity: 1.38,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const angledDeckStrip = new THREE.Mesh(new THREE.PlaneGeometry(58, 470), angledStripMat);
  angledDeckStrip.rotation.set(-Math.PI / 2, 0, 0.145);
  angledDeckStrip.position.set(-12, 23.03, 64);
  angledDeckStrip.castShadow = false;
  angledDeckStrip.receiveShadow = false;
  angledDeckStrip.frustumCulled = true;

  // 4 Steam Catapult Shuttle Tracks along bow & waist
  const catTrackGeo = safeMerge([
    bakeTransformedGeo(new THREE.BoxGeometry(0.95, 0.12, 135), -15, 23.05, -205),
    bakeTransformedGeo(new THREE.BoxGeometry(0.95, 0.12, 135), 15, 23.05, -195),
    bakeTransformedGeo(new THREE.BoxGeometry(0.95, 0.12, 125), -34, 23.05, -52, 0, 0.145, 0),
    bakeTransformedGeo(new THREE.BoxGeometry(0.95, 0.12, 125), -16, 23.05, -38, 0, 0.145, 0),
  ]);
  const catTrackMesh = new THREE.Mesh(
    catTrackGeo,
    new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.85, roughness: 0.25 })
  );

  const islandBridge = new THREE.Mesh(
    safeMerge([
      bakeTransformedGeo(new THREE.BoxGeometry(19.6, 5.2, 34), 54.0, 48.0, -22),
      bakeTransformedGeo(new THREE.BoxGeometry(15.6, 4.4, 22), 54.0, 56.5, -24),
    ]),
    cabGlassMat
  );
  islandBridge.castShadow = false;
  islandBridge.frustumCulled = true;

  // 4 Parked F-18 Deck Fighters on Carrier Starboard Bow & Aft Deck
  const carrierJetGeo = safeMerge([
    bakeTransformedGeo(new THREE.ConeGeometry(1.15, 16, 6).rotateX(-Math.PI / 2), 0, 1.35, 0),
    bakeTransformedGeo(new THREE.BoxGeometry(12.2, 0.28, 4.8), 0, 1.3, 1.8),
    bakeTransformedGeo(new THREE.BoxGeometry(0.24, 2.5, 2.2), -1.5, 2.3, 5.2, 0, 0, 0.26),
    bakeTransformedGeo(new THREE.BoxGeometry(0.24, 2.5, 2.2), 1.5, 2.3, 5.2, 0, 0, -0.26),
  ]);
  const carrierJetInst = new THREE.InstancedMesh(
    carrierJetGeo,
    new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.35, metalness: 0.65 }),
    4
  );
  const deckJetCoords: [number, number, number][] = [
    [45, -185, -2.5],
    [45, -145, -2.5],
    [44, 105, -0.65],
    [44, 150, -0.65],
  ];
  deckJetCoords.forEach(([jx, jz, jy], idx) => {
    dummy.position.set(jx, 23.02, jz);
    dummy.rotation.set(0, jy, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    carrierJetInst.setMatrixAt(idx, dummy.matrix);
  });
  carrierJetInst.instanceMatrix.needsUpdate = true;
  carrierJetInst.computeBoundingSphere();

  const carrierWakeMesh = new THREE.Mesh(new THREE.PlaneGeometry(210, 580).rotateX(-Math.PI / 2), carrierWakeMat);
  carrierWakeMesh.position.set(0, 0.18, 540);
  carrierWakeMesh.frustumCulled = true;
  carrierGroup.add(
    carrierHullMesh,
    carrierBootStripe,
    flightDeck,
    angledDeckStrip,
    catTrackMesh,
    islandBridge,
    carrierJetInst,
    carrierWakeMesh
  );

  const wireMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.88, roughness: 0.22 });
  const wireAnchorMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.4 });
  const localWireZ = [155, 182, 209, 236];
  const cableInst = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.2, 0.2, 68, 8).rotateZ(Math.PI / 2),
    wireMat,
    localWireZ.length
  );
  cableInst.castShadow = false;
  cableInst.frustumCulled = true;
  const anchorInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1.6, 0.55, 1.9), wireAnchorMat, localWireZ.length * 2);
  anchorInst.castShadow = false;
  anchorInst.frustumCulled = true;
  localWireZ.forEach((wz, wi) => {
    const wireCenterX = -10.5;
    dummy.position.set(wireCenterX, 23.14, wz);
    dummy.rotation.set(0, 0.145, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    cableInst.setMatrixAt(wi, dummy.matrix);
    [-34.5, 34.5].forEach((ax, ai) => {
      const cosA = Math.cos(0.145);
      const sinA = Math.sin(0.145);
      dummy.position.set(wireCenterX + ax * cosA, 23.12, wz - ax * sinA);
      dummy.updateMatrix();
      anchorInst.setMatrixAt(wi * 2 + ai, dummy.matrix);
    });
  });
  cableInst.instanceMatrix.needsUpdate = true;
  cableInst.computeBoundingSphere();
  anchorInst.instanceMatrix.needsUpdate = true;
  anchorInst.computeBoundingSphere();
  carrierGroup.add(cableInst, anchorInst);

  const carrierLightCoords: { x: number; y: number; z: number; hex: number; sx: number; sy?: number; sz?: number }[] = [];
  for (let lz = -302; lz <= 302; lz += 34) {
    carrierLightCoords.push({ x: -64.5, y: 23.22, z: lz, hex: 0xfef08a, sx: 1.2 });
    carrierLightCoords.push({ x: 64.5, y: 23.22, z: lz, hex: 0xfef08a, sx: 1.2 });
  }
  for (let k = 0; k < 15; k++) {
    const lz = 278 - k * 31;
    const lx = -12 - (lz - 64) * Math.sin(0.145);
    carrierLightCoords.push({ x: lx, y: 23.2, z: lz, hex: k < 2 ? 0x22c55e : 0x38bdf8, sx: 1.8 });
  }
  carrierLightCoords.push({ x: -26, y: 23.22, z: 306, hex: 0xef4444, sx: 2.8 });
  carrierLightCoords.push({ x: 6, y: 23.22, z: 306, hex: 0xef4444, sx: 2.8 });
  carrierLightCoords.push({ x: 54.0, y: 86.5, z: -24, hex: 0xef4444, sx: 2.0 });
  carrierLightCoords.push({ x: -63.5, y: 25.8, z: 130.8, hex: 0x22c55e, sx: 4.2, sy: 1.35, sz: 0.35 });
  carrierLightCoords.push({ x: -63.5, y: 25.8, z: 131.0, hex: 0xfacc15, sx: 1.3, sy: 3.2, sz: 0.85 });

  const carrierLightsInst = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1.0, 0.4, 1.5),
    new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }),
    carrierLightCoords.length
  );
  carrierLightsInst.castShadow = false;
  carrierLightsInst.frustumCulled = true;
  const clCol = new THREE.Color();
  carrierLightCoords.forEach((lc, idx) => {
    dummy.position.set(lc.x, lc.y, lc.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(lc.sx, lc.sy ?? 1, lc.sz ?? 1);
    dummy.updateMatrix();
    carrierLightsInst.setMatrixAt(idx, dummy.matrix);
    clCol.setHex(lc.hex).multiplyScalar(1.65);
    carrierLightsInst.setColorAt(idx, clCol);
  });
  carrierLightsInst.instanceMatrix.needsUpdate = true;
  if (carrierLightsInst.instanceColor) carrierLightsInst.instanceColor.needsUpdate = true;
  carrierLightsInst.computeBoundingSphere();
  carrierGroup.add(carrierLightsInst);

  const carrierHelipad: HelipadDeck = { x: 2050, z: 180, halfW: 66, halfL: 320, y: 23.0 };
  helipads.push(carrierHelipad);
  const carrierIslandCollider: BuildingCollider = { x: 2104, z: 162, hw: 10.5, hd: 41, h: 86 };
  colliders.push(carrierIslandCollider);
  const carrierMeta = {
    x: 2050,
    z: 180,
    dz: 0,
    halfW: 66,
    halfL: 320,
    deckY: 23.0,
    wireZ: localWireZ.map((wz) => 180 + wz),
  };

  // Sculpted Aegis Escort Destroyers (~175m) with solid dynamic colliders
  const escortCoords: [number, number][] = [
    [-390, -370],
    [410, -370],
  ];
  const dHullGeo = safeMerge([
    bakeTransformedGeo(new THREE.BoxGeometry(20, 10.2, 142), 0, 5.1, 6),
    bakeTransformedGeo(new THREE.CylinderGeometry(2.5, 10, 44, 4).rotateY(Math.PI / 4).rotateX(-Math.PI / 2), 0, 6.2, -74),
    bakeTransformedGeo(new THREE.CylinderGeometry(1.4, 3.8, 12, 8), 0, 11.4, -56),
    bakeTransformedGeo(new THREE.CylinderGeometry(0.65, 1.9, 22, 8), 0, 32.0, -18),
  ]);
  const dSuperGeo = safeMerge([
    bakeTransformedGeo(new THREE.BoxGeometry(14.5, 11.5, 58), 0, 15.2, -10),
    bakeTransformedGeo(new THREE.BoxGeometry(11.5, 7.5, 28), 0, 22.8, -18),
    bakeTransformedGeo(new THREE.BoxGeometry(6.5, 7.0, 10), 0, 16.0, 26),
  ]);
  const dHullInst = new THREE.InstancedMesh(dHullGeo, hullMat, escortCoords.length);
  const dSuperInst = new THREE.InstancedMesh(dSuperGeo, concreteMat, escortCoords.length);
  const dWakeInst = new THREE.InstancedMesh(new THREE.PlaneGeometry(54, 220).rotateX(-Math.PI / 2), shipWakeMat, escortCoords.length);
  dHullInst.castShadow = false;
  dSuperInst.castShadow = false;
  dWakeInst.castShadow = false;
  dHullInst.frustumCulled = true;
  dSuperInst.frustumCulled = true;
  dWakeInst.frustumCulled = true;
  const escortColliders: BuildingCollider[] = [];
  escortCoords.forEach(([dx, dz], idx) => {
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1);
    dummy.position.set(dx, 0, dz);
    dummy.updateMatrix();
    dHullInst.setMatrixAt(idx, dummy.matrix);
    dSuperInst.setMatrixAt(idx, dummy.matrix);
    dummy.position.set(dx, 0.16, dz + 185);
    dummy.updateMatrix();
    dWakeInst.setMatrixAt(idx, dummy.matrix);
    const ec: BuildingCollider = { x: 2050 + dx, z: 180 + dz, hw: 11.5, hd: 88, h: 36 };
    escortColliders.push(ec);
    shipColliders.push(ec);
  });
  dHullInst.instanceMatrix.needsUpdate = true;
  dSuperInst.instanceMatrix.needsUpdate = true;
  dWakeInst.instanceMatrix.needsUpdate = true;
  dHullInst.computeBoundingSphere();
  dSuperInst.computeBoundingSphere();
  dWakeInst.computeBoundingSphere();
  carrierGroup.add(dHullInst, dSuperInst, dWakeInst);

  // 6. Sleek Multi-Tier Stepped Coastal City Skyscrapers (Exact Solid Colliders)
  const cityPositions: { x: number; z: number; w: number; d: number; h: number; hue: number }[] = [];
  for (let i = 0; i < 64; i++) {
    const col = i % 8;
    const row = Math.floor(i / 8);
    let bx = 595 + col * 62 + (hash2(i, 1) - 0.5) * 16;
    let bz = -960 + row * 124 + (hash2(i, 2) - 0.5) * 24;
    const bw = 26 + hash2(i, 3) * 20;
    const bd = 26 + hash2(i, 4) * 20;
    const bh = 48 + Math.pow(hash2(i, 5), 1.32) * 192;
    if (Math.abs(bx - 820) < 48 + bw * 0.5 && Math.abs(bz + 240) < 48 + bd * 0.5) {
      bx += bx < 820 ? -64 : 64;
    }
    cityPositions.push({ x: bx, z: bz, w: bw, d: bd, h: bh, hue: i });
  }
  cityPositions.push({ x: 820, z: -240, w: 46, d: 46, h: 145, hue: 99 });

  // Multi-tier architectural tower geometry: podium + curtain-wall shaft + upper setback
  const bGeo = safeMerge([
    bakeTransformedGeo(new THREE.BoxGeometry(1.06, 0.14, 1.06), 0, -0.43, 0),
    bakeTransformedGeo(new THREE.BoxGeometry(0.92, 0.66, 0.92), 0, -0.04, 0),
    bakeTransformedGeo(new THREE.BoxGeometry(0.74, 0.22, 0.74), 0, 0.39, 0),
  ]);
  const bMat = new THREE.MeshStandardMaterial({
    map: textures.buildingFacade,
    emissiveMap: textures.buildingEmissive,
    emissive: 0xffe4b5,
    emissiveIntensity: 0.16,
    roughness: 0.28,
    metalness: 0.52,
    envMapIntensity: 1.5,
  });
  nightGlowMats.push(bMat);
  const cityMesh = new THREE.InstancedMesh(bGeo, bMat, cityPositions.length);
  cityMesh.castShadow = false;
  cityMesh.receiveShadow = false;
  cityMesh.frustumCulled = true;

  const roofCapMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.55 });
  const roofCapGeo = safeMerge([
    bakeTransformedGeo(new THREE.BoxGeometry(0.58, 1.0, 0.58), 0, 0, 0),
    bakeTransformedGeo(new THREE.BoxGeometry(0.28, 0.72, 0.28), 0.12, 0.8, 0.1),
    bakeTransformedGeo(new THREE.CylinderGeometry(0.02, 0.045, 2.1, 6), -0.1, 1.55, -0.08),
  ]);
  const roofCapInst = new THREE.InstancedMesh(roofCapGeo, roofCapMat, cityPositions.length - 1);
  roofCapInst.castShadow = false;
  roofCapInst.frustumCulled = true;

  const tallCount = cityPositions.filter((c, i) => i < cityPositions.length - 1 && c.h > 125).length;
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0xef4444, toneMapped: false });
  const beaconInst = new THREE.InstancedMesh(new THREE.SphereGeometry(0.95, 6, 5), beaconMat, Math.max(1, tallCount));
  beaconInst.castShadow = false;
  beaconInst.frustumCulled = true;

  const bCol = new THREE.Color();
  let beaconIdx = 0;
  cityPositions.forEach((bp, i) => {
    const isHero = i === cityPositions.length - 1;
    dummy.position.set(bp.x, bp.h * 0.5, bp.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(bp.w, bp.h, bp.d);
    dummy.updateMatrix();
    cityMesh.setMatrixAt(i, dummy.matrix);
    if (isHero) {
      bCol.setHex(0xd8dde4);
      colliders.push({ x: 820, z: -240, hw: 23, hd: 23, h: 144.5 });
    } else {
      bCol.setHSL(0.58 + hash2(bp.hue, 6) * 0.04, 0.12, 0.46 + hash2(bp.hue, 7) * 0.18);
      dummy.position.set(bp.x, bp.h + 2.2, bp.z);
      dummy.scale.set(bp.w, 4.4, bp.d);
      dummy.updateMatrix();
      roofCapInst.setMatrixAt(i, dummy.matrix);

      if (bp.h > 125 && beaconIdx < tallCount) {
        dummy.position.set(bp.x, bp.h + 11.4, bp.z);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        beaconInst.setMatrixAt(beaconIdx++, dummy.matrix);
      }
      colliders.push({ x: bp.x, z: bp.z, hw: bp.w * 0.49, hd: bp.d * 0.49, h: bp.h + 4.4 });
    }
    cityMesh.setColorAt(i, bCol);
  });
  cityMesh.instanceMatrix.needsUpdate = true;
  if (cityMesh.instanceColor) cityMesh.instanceColor.needsUpdate = true;
  cityMesh.computeBoundingSphere();
  roofCapInst.instanceMatrix.needsUpdate = true;
  roofCapInst.computeBoundingSphere();
  beaconInst.instanceMatrix.needsUpdate = true;
  beaconInst.computeBoundingSphere();
  cityChunk.add(cityMesh, roofCapInst, beaconInst);

  const hPad = new THREE.Mesh(
    new THREE.CylinderGeometry(17, 17, 1.2, 20),
    new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5, metalness: 0.3 })
  );
  hPad.position.set(820, 145.6, -240);
  hPad.castShadow = false;
  hPad.receiveShadow = false;
  hPad.frustumCulled = true;
  cityChunk.add(hPad);
  helipads.push({ x: 820, z: -240, halfW: 17, halfL: 17, y: 146.2 });

  // 7. Summit Citadel Spire & Alpine Cloud Ring (Trees, Boulders & Grass Tufts Removed per Spec)

  const citadelGroup = new THREE.Group();
  citadelGroup.position.set(-1580, 880, -4950);
  const citadelBody = new THREE.Mesh(
    safeMerge([
      bakeTransformedGeo(new THREE.CylinderGeometry(36, 52, 26, 8), 0, 13, 0),
      bakeTransformedGeo(new THREE.CylinderGeometry(20, 28, 36, 8), 0, 44, 0),
      bakeTransformedGeo(new THREE.CylinderGeometry(8, 15, 42, 8), 0, 82, 0),
      bakeTransformedGeo(new THREE.CylinderGeometry(2.0, 4.5, 64, 6), 0, 132, 0),
    ]),
    new THREE.MeshLambertMaterial({ color: 0x262d3b })
  );
  const citadelGlow = new THREE.Mesh(
    safeMerge([
      bakeTransformedGeo(new THREE.BoxGeometry(44, 4.5, 44), 0, 27, 0),
      bakeTransformedGeo(new THREE.BoxGeometry(24, 3.8, 24), 0, 62, 0),
      bakeTransformedGeo(new THREE.SphereGeometry(5.5, 10, 8), 0, 165, 0),
    ]),
    new THREE.MeshBasicMaterial({ color: 0xfb7185, toneMapped: false })
  );
  const citadelLaserMat = new THREE.MeshBasicMaterial({
    color: 0xff2b4e,
    transparent: true,
    opacity: 0.78,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const citadelLaser = new THREE.Mesh(
    new THREE.CylinderGeometry(1.1, 3.2, 1150, 8, 1, true).translate(0, 740, 0),
    citadelLaserMat
  );
  citadelGroup.add(citadelBody, citadelGlow, citadelLaser);
  natureChunk.add(citadelGroup);

  const mtnRingCount = 34;
  const mtnCloudRingInst = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({
      map: textures.cloudPuff,
      color: 0xdbe4f0,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    mtnRingCount
  );
  mtnCloudRingInst.frustumCulled = false;
  for (let i = 0; i < mtnRingCount; i++) {
    const ang = (i / mtnRingCount) * Math.PI * 2;
    const rad = 540 + (i % 3) * 140;
    const cx = -1580 + Math.cos(ang) * rad;
    const cz = -4950 + Math.sin(ang) * rad;
    const cy = 385 + (i % 4) * 58;
    _turbDummy.position.set(cx, cy, cz);
    _turbDummy.rotation.set(-Math.PI * 0.34, ang, 0);
    _turbDummy.scale.set(440 + (i % 3) * 120, 180 + (i % 2) * 60, 1);
    _turbDummy.updateMatrix();
    mtnCloudRingInst.setMatrixAt(i, _turbDummy.matrix);
  }
  mtnCloudRingInst.instanceMatrix.needsUpdate = true;
  natureChunk.add(mtnCloudRingInst);

  const waterfallUniforms = { uTime: { value: 0 } };
  const waterfallMat = new THREE.ShaderMaterial({
    uniforms: waterfallUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        float flow = fract(vUv.y * 3.0 + uTime * 1.45);
        float streak = sin(vUv.x * 28.0 + sin(vUv.y * 12.0 + uTime * 4.0)) * 0.5 + 0.5;
        float foam = smoothstep(0.15, 0.85, streak) * 0.72 + smoothstep(0.65, 1.0, flow) * 0.35;
        float edge = smoothstep(0.0, 0.16, vUv.x) * (1.0 - smoothstep(0.84, 1.0, vUv.x));
        float splash = (1.0 - smoothstep(0.0, 0.24, vUv.y)) * 0.9;
        float alpha = clamp((foam * 0.85 + splash) * edge, 0.0, 0.92);
        if (alpha < 0.02) discard;
        vec3 col = mix(vec3(0.55, 0.78, 0.92), vec3(0.95, 0.98, 1.0), clamp(foam + splash, 0.0, 1.0));
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  const waterfallMesh = new THREE.Mesh(new THREE.PlaneGeometry(42, 42), waterfallMat);
  waterfallMesh.position.set(1195, 16, 760 + Math.sin(1195 * 0.0032) * 95);
  waterfallMesh.rotation.set(-0.28, Math.PI / 2, 0);
  natureChunk.add(waterfallMesh);

  // 8. Offshore & Mountain Ridge Wind Turbines
  const turbMat = new THREE.MeshLambertMaterial({ color: 0xe2e8f0 });
  const turbCoords: [number, number, number][] = [
    [-580, Math.max(0, groundHeightAt(-580, -320)), -320],
    [-610, Math.max(0, groundHeightAt(-610, -680)), -680],
    [-640, Math.max(0, groundHeightAt(-640, -1040)), -1040],
    [-670, Math.max(0, groundHeightAt(-670, -1400)), -1400],
    [1460, Math.max(0, groundHeightAt(1460, -450)), -450],
    [1490, Math.max(0, groundHeightAt(1490, -780)), -780],
    [1520, Math.max(0, groundHeightAt(1520, -1100)), -1100],
    [1550, Math.max(0, groundHeightAt(1550, -1450)), -1450],
  ];
  const turbineMastInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.95, 1.85, 62, 10), turbMat, turbCoords.length);
  turbineMastInst.castShadow = false;
  turbineMastInst.frustumCulled = true;
  const bladeGeo = new THREE.BoxGeometry(1.15, 26, 0.38).translate(0, 13, 0);
  const turbineBladeInst = new THREE.InstancedMesh(bladeGeo, turbMat, turbCoords.length * 3);
  turbineBladeInst.castShadow = false;
  turbineBladeInst.frustumCulled = true;

  let turbineAngle = 0;
  turbCoords.forEach(([wx, wy, wz], ti) => {
    dummy.position.set(wx, wy + 31, wz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    turbineMastInst.setMatrixAt(ti, dummy.matrix);

    for (let b = 0; b < 3; b++) {
      dummy.position.set(wx, wy + 62, wz + 1.5);
      dummy.rotation.set(0, 0, (b * Math.PI * 2) / 3);
      dummy.updateMatrix();
      turbineBladeInst.setMatrixAt(ti * 3 + b, dummy.matrix);
    }
  });
  turbineMastInst.instanceMatrix.needsUpdate = true;
  turbineMastInst.computeBoundingSphere();
  turbineBladeInst.instanceMatrix.needsUpdate = true;
  turbineBladeInst.computeBoundingSphere();
  natureChunk.add(turbineMastInst, turbineBladeInst);

  // 8b. Coastal Lighthouses with Rotating Volumetric Light Beams
  const lhLanternInst = new THREE.InstancedMesh(
    new THREE.SphereGeometry(2.4, 10, 8),
    new THREE.MeshBasicMaterial({ color: 0xfef08a, toneMapped: false }),
    lhCoords.length
  );
  lhLanternInst.castShadow = false;
  lhLanternInst.frustumCulled = true;

  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xfef9c3,
    transparent: true,
    opacity: 0.14,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const beamConeGeo = new THREE.ConeGeometry(22, 320, 14, 1, true);
  beamConeGeo.translate(0, -160, 0);
  beamConeGeo.rotateX(-Math.PI / 2);
  const lhBeamInst = new THREE.InstancedMesh(beamConeGeo, beamMat, lhCoords.length * 2);
  lhBeamInst.castShadow = false;
  lhBeamInst.frustumCulled = false;
  const lhAngles = lhCoords.map((_, idx) => idx * 2.1);

  lhCoords.forEach(([lx, ly, lz], idx) => {
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1);
    dummy.position.set(lx, ly + 29.5, lz);
    dummy.updateMatrix();
    lhLanternInst.setMatrixAt(idx, dummy.matrix);

    dummy.rotation.set(0, lhAngles[idx], 0);
    dummy.updateMatrix();
    lhBeamInst.setMatrixAt(idx * 2, dummy.matrix);
    dummy.rotation.set(0, lhAngles[idx] + Math.PI, 0);
    dummy.updateMatrix();
    lhBeamInst.setMatrixAt(idx * 2 + 1, dummy.matrix);
  });
  lhLanternInst.instanceMatrix.needsUpdate = true;
  lhLanternInst.computeBoundingSphere();
  lhBeamInst.instanceMatrix.needsUpdate = true;
  natureChunk.add(lhLanternInst, lhBeamInst);

  // 8c. Large Detailed Moving Ocean Ships (180m-240m Frigates, Cruisers & Container Freighters) with Solid Colliders
  interface SeaVessel {
    x: number;
    baseZ: number;
    zMin: number;
    zMax: number;
    dir: 1 | -1;
    speed: number;
    scale: number;
    phase: number;
    isNaval: boolean;
    hullCollider: BuildingCollider;
    bridgeCollider: BuildingCollider;
  }
  const shipSeeds: [number, number, number, number, 1 | -1, number, number, number, boolean][] = [
    [1520, -2600, -4400, -1750, 1, 14.0, 1.15, 0.2, false],
    [1640, 1050, 580, 3500, -1, 12.5, 1.08, 1.4, true],
    [2520, 720, -600, 2900, 1, 15.5, 1.0, 2.1, false],
    [3580, -600, -3100, 1800, -1, 14.5, 1.25, 0.8, false],
    [1490, 2200, 820, 4100, 1, 16.5, 0.96, 3.1, true],
    [2320, -2950, -4700, -1980, -1, 13.0, 1.12, 1.9, false],
    [3920, -1900, -4100, 900, 1, 16.0, 1.32, 2.6, false],
    [2980, 1400, 200, 3600, -1, 15.0, 1.18, 0.5, true],
  ];
  const seaVessels: SeaVessel[] = shipSeeds.map(([x, baseZ, zMin, zMax, dir, speed, scale, phase, isNaval]) => {
    const hc: BuildingCollider = { x, z: baseZ, hw: 14 * scale, hd: 94 * scale, h: 12 * scale };
    const bc: BuildingCollider = { x, z: baseZ, hw: 11 * scale, hd: 22 * scale, h: 28 * scale };
    shipColliders.push(hc, bc);
    return { x, baseZ, zMin, zMax, dir, speed, scale, phase, isNaval, hullCollider: hc, bridgeCollider: bc };
  });

  // Sculpted 180m+ Ship Hull (tapered bow + flared main deck + transom stern + foredeck)
  const bigShipHullGeo = safeMerge([
    bakeTransformedGeo(new THREE.BoxGeometry(24, 11.5, 142), 0, 5.75, 10),
    bakeTransformedGeo(new THREE.CylinderGeometry(3.2, 12.2, 46, 4).rotateY(Math.PI / 4).rotateX(-Math.PI / 2), 0, 7.2, -78),
    bakeTransformedGeo(new THREE.BoxGeometry(18, 5.0, 26), 0, 12.0, -56),
  ]);
  // Multi-tier Bridge Superstructure + Smokestack Funnel + Lattice Mast
  const bigShipBridgeGeo = safeMerge([
    bakeTransformedGeo(new THREE.BoxGeometry(18.5, 12.0, 32), 0, 6.0, 0),
    bakeTransformedGeo(new THREE.BoxGeometry(22.0, 4.2, 12), 0, 13.5, -6),
    bakeTransformedGeo(new THREE.BoxGeometry(12.5, 5.5, 14), 0, 18.0, -2),
    bakeTransformedGeo(new THREE.CylinderGeometry(2.2, 2.8, 12, 10), 0, 17.5, 12),
    bakeTransformedGeo(new THREE.CylinderGeometry(0.65, 1.4, 16, 8), 0, 27.0, -3),
  ]);
  // Cargo Container / Naval Deck Superstructure Bays
  const bigShipCargoGeo = safeMerge([
    bakeTransformedGeo(new THREE.BoxGeometry(17.5, 7.2, 34), 0, 3.6, -24),
    bakeTransformedGeo(new THREE.BoxGeometry(17.5, 7.2, 34), 0, 3.6, 18),
  ]);

  const shipHullInst = new THREE.InstancedMesh(bigShipHullGeo, hullMat, seaVessels.length);
  const shipCabinInst = new THREE.InstancedMesh(
    bigShipBridgeGeo,
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.45, metalness: 0.25 }),
    seaVessels.length
  );
  const shipCargoInst = new THREE.InstancedMesh(
    bigShipCargoGeo,
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0.3 }),
    seaVessels.length
  );
  const shipWakeInst = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(66, 260).rotateX(-Math.PI / 2),
    shipWakeMat,
    seaVessels.length
  );
  [shipHullInst, shipCabinInst, shipCargoInst, shipWakeInst].forEach((m) => {
    m.castShadow = false;
    m.frustumCulled = false;
  });
  const cargoColors = [0x991b1b, 0x334155, 0xd97706, 0x0284c7, 0x475569, 0x0f766e, 0xc2410c, 0x334155];
  const shipCol = new THREE.Color();
  seaVessels.forEach((sv, idx) => {
    shipCol.setHex(sv.isNaval ? 0x3f4c5e : cargoColors[idx % cargoColors.length]);
    shipCargoInst.setColorAt(idx, shipCol);
  });
  if (shipCargoInst.instanceColor) shipCargoInst.instanceColor.needsUpdate = true;
  natureChunk.add(shipHullInst, shipCabinInst, shipCargoInst, shipWakeInst);

  // 9. Two-Layer Dramatic Stormy Cloudscape
  const clusterCount = 24;
  const puffsPerCluster = 4;
  const cloudUniforms = {
    uCloudTex: { value: textures.cloudPuff },
    uSunDir: { value: new THREE.Vector3(0.4, 0.6, -0.35).normalize() },
    uSunColor: { value: new THREE.Color(0xfff5db) },
    uTopColor: { value: new THREE.Color(0xf4f6f9) },
    uShadowColor: { value: new THREE.Color(0x5b6c82) },
    uFogColor: { value: new THREE.Color(0x7fb4e8) },
    uFogDensity: { value: 0.00012 },
    uCloudDrift: { value: new THREE.Vector2(0, 0) },
    uCloudScale: { value: 1.0 },
    uCloudDropY: { value: 0.0 },
    uOvercast: { value: 0.08 },
  };
  const cloudMat = new THREE.ShaderMaterial({
    uniforms: cloudUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: `
      uniform vec2 uCloudDrift;
      uniform float uCloudScale;
      uniform float uCloudDropY;
      varying vec2 vUv;
      varying float vDist;
      varying float vSunFacing;
      uniform vec3 uSunDir;

      void main() {
        vUv = uv;
        vec3 instPos = instanceMatrix[3].xyz;
        float sx = length(instanceMatrix[0].xyz) * uCloudScale;
        float sy = length(instanceMatrix[1].xyz) * (0.9 + uCloudScale * 0.18);

        vec2 drifted = mod(instPos.xz + uCloudDrift + 10000.0, 20000.0) - 10000.0;
        vec3 worldCenter = vec3(drifted.x, instPos.y - uCloudDropY, drifted.y);

        vec4 mvCenter = modelViewMatrix * vec4(worldCenter, 1.0);
        mvCenter.xy += position.xy * vec2(sx, sy);
        vDist = length(mvCenter.xyz);

        vec3 toCloud = normalize((modelMatrix * vec4(worldCenter, 1.0)).xyz - cameraPosition);
        vSunFacing = dot(toCloud, normalize(uSunDir));
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
    fragmentShader: `
      uniform sampler2D uCloudTex;
      uniform vec3 uSunColor;
      uniform vec3 uTopColor;
      uniform vec3 uShadowColor;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform float uOvercast;
      varying vec2 vUv;
      varying float vDist;
      varying float vSunFacing;

      void main() {
        vec4 tex = texture2D(uCloudTex, vUv);
        float edgeMask = (1.0 - smoothstep(0.34, 0.50, length(vUv - 0.5)));
        float alpha = tex.a * edgeMask * (0.76 + uOvercast * 0.16);
        if (alpha < 0.024) discard;

        float topGrad = smoothstep(0.14, 0.86, vUv.y);
        float silverLining = pow(max(0.0, vSunFacing), 3.6) * 0.34 * (1.0 - tex.a * 0.42);
        vec3 litTop = mix(uTopColor, uSunColor, 0.24);
        vec3 col = mix(uShadowColor, litTop, topGrad) + uSunColor * silverLining;

        float fogF = 1.0 - exp(-uFogDensity * uFogDensity * vDist * vDist);
        float farFade = 1.0 - smoothstep(10500.0, 16800.0, vDist);
        col = mix(col, uFogColor, clamp(fogF, 0.0, 0.78));
        gl_FragColor = vec4(col, alpha * farFade);
      }
    `,
  });
  const clouds = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 1),
    cloudMat,
    clusterCount * puffsPerCluster
  );
  const cloudClusters: { x: number; y: number; z: number; rx: number; ry: number }[] = [];
  let cIdx = 0;
  for (let i = 0; i < clusterCount; i++) {
    const cx = (hash2(i, 31) - 0.5) * 18000;
    const cz = (hash2(i, 37) - 0.5) * 18000 - 1500;
    const highLayer = i % 5 >= 3;
    const cy = highLayer
      ? 1540 + hash2(i, 41) * 500
      : 640 + hash2(i, 41) * 320;
    const baseW = highLayer ? 480 + hash2(i, 43) * 440 : 320 + hash2(i, 43) * 360;
    const baseH = highLayer ? 95 + hash2(i, 47) * 75 : 135 + hash2(i, 47) * 125;
    cloudClusters.push({ x: cx, y: cy, z: cz, rx: baseW * 0.58, ry: baseH * 0.68 });
    for (let p = 0; p < puffsPerCluster; p++) {
      const ang = p === 0 ? 0 : (p / (puffsPerCluster - 1)) * Math.PI * 2 + hash2(i, p * 7);
      const rad = p === 0 ? 0 : (0.28 + hash2(i + p, 19) * 0.28) * baseW;
      const offX = Math.cos(ang) * rad;
      const offZ = Math.sin(ang) * rad * 0.8;
      const offY = p === 0 ? baseH * 0.24 : (p % 2 === 0 ? 14 : -16);
      const puffScale = p === 0 ? 1.12 : 0.72 + hash2(i + p, 23) * 0.28;
      dummy.position.set(cx + offX, cy + offY, cz + offZ);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(baseW * puffScale, baseH * puffScale, 1);
      dummy.updateMatrix();
      clouds.setMatrixAt(cIdx++, dummy.matrix);
    }
  }
  clouds.instanceMatrix.needsUpdate = true;
  clouds.frustumCulled = false;
  root.add(clouds);

  // 9b. 4 Distant War-Torn Horizon Smoke Columns
  const SMOKE_SITES: [number, number, number, number][] = [
    [1246, 6.0, -860, 1.05],
    [-1480, Math.max(20, groundHeightAt(-1480, -2150)), -2150, 1.25],
    [760, 2.0, -1130, 0.95],
    [-1350, 34.0, 15200, 1.15],
  ];
  const PUFFS_PER_PLUME = 16;
  const horizonSmokeMat = new THREE.ShaderMaterial({
    uniforms: {
      uTex: { value: textures.cloudPuff },
      uFogColor: cloudUniforms.uFogColor,
      uFogDensity: cloudUniforms.uFogDensity,
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vDist;
      void main() {
        vUv = uv;
        vColor = instanceColor;
        vec3 wp = instanceMatrix[3].xyz;
        float sc = length(instanceMatrix[0].xyz);
        vec4 mvCenter = modelViewMatrix * vec4(wp, 1.0);
        mvCenter.xy += position.xy * sc;
        vDist = length(mvCenter.xyz);
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
    fragmentShader: `
      uniform sampler2D uTex;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vDist;
      void main() {
        vec4 tex = texture2D(uTex, vUv);
        float mask = (1.0 - smoothstep(0.24, 0.50, length(vUv - 0.5)));
        float alpha = tex.a * mask * 0.72;
        if (alpha < 0.02) discard;
        float fogF = 1.0 - exp(-uFogDensity * uFogDensity * vDist * vDist);
        vec3 col = mix(vColor, uFogColor, clamp(fogF * 0.85, 0.0, 0.82));
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  const horizonSmokeInst = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 1),
    horizonSmokeMat,
    SMOKE_SITES.length * PUFFS_PER_PLUME
  );
  horizonSmokeInst.castShadow = false;
  horizonSmokeInst.frustumCulled = false;
  const _smokeCol = new THREE.Color();
  for (let si = 0; si < SMOKE_SITES.length; si++) {
    for (let pi = 0; pi < PUFFS_PER_PLUME; pi++) {
      const age = pi / PUFFS_PER_PLUME;
      const shade = 0.08 + age * 0.09;
      _smokeCol.setRGB(shade, shade * 0.96, shade * 0.94);
      horizonSmokeInst.setColorAt(si * PUFFS_PER_PLUME + pi, _smokeCol);
    }
  }
  if (horizonSmokeInst.instanceColor) horizonSmokeInst.instanceColor.needsUpdate = true;
  root.add(horizonSmokeInst);

  // (Sky Rings Removed cleanly for unobstructed AAA skies)

  // 11. Destructible Ground Bombing Targets
  const targetCoords: [number, number][] = [
    [-420, -650],
    [-465, -700],
    [-420, -750],
    [-520, -1550],
    [-570, -1600],
    [-520, -1650],
    [2760, -1180],
    [2760, -1250],
  ];
  const padMat = new THREE.MeshLambertMaterial({ color: 0x334155 });
  const tankMat = new THREE.MeshLambertMaterial({ color: 0xb91c1c });
  const bandMat = new THREE.MeshLambertMaterial({ color: 0xeab308 });
  const padInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(8.5, 9.2, 0.7, 12), padMat, targetCoords.length);
  const tankInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(3.4, 3.4, 6.2, 12), tankMat, targetCoords.length);
  const bandInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(3.52, 3.52, 1.1, 12), bandMat, targetCoords.length);
  padInst.castShadow = false;
  tankInst.castShadow = false;
  bandInst.castShadow = false;
  padInst.frustumCulled = true;
  tankInst.frustumCulled = true;
  bandInst.frustumCulled = true;

  const targetHeights = targetCoords.map(([tx, tz]) => Math.max(0, groundHeightAt(tx, tz)));
  const targets: BombTarget[] = targetCoords.map(([tx, tz], id) => {
    const ty = targetHeights[id];
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1);
    dummy.position.set(tx, ty + 0.35, tz);
    dummy.updateMatrix();
    padInst.setMatrixAt(id, dummy.matrix);

    dummy.position.set(tx, ty + 3.8, tz);
    dummy.updateMatrix();
    tankInst.setMatrixAt(id, dummy.matrix);

    dummy.position.set(tx, ty + 4.2, tz);
    dummy.updateMatrix();
    bandInst.setMatrixAt(id, dummy.matrix);

    return {
      id,
      pos: new THREE.Vector3(tx, ty + 3.2, tz),
      radius: 17,
      destroyed: false,
    };
  });
  padInst.instanceMatrix.needsUpdate = true;
  padInst.computeBoundingSphere();
  tankInst.instanceMatrix.needsUpdate = true;
  tankInst.computeBoundingSphere();
  bandInst.instanceMatrix.needsUpdate = true;
  bandInst.computeBoundingSphere();
  natureChunk.add(padInst, tankInst, bandInst);

  function setTargetVisible(id: number, visible: boolean): void {
    const coords = targetCoords[id];
    if (!coords) return;
    const [tx, tz] = coords;
    const ty = targetHeights[id];
    _targetDummy.rotation.set(0, 0, 0);
    _targetDummy.scale.setScalar(visible ? 1 : 0);
    _targetDummy.position.set(tx, ty + 3.8, tz);
    _targetDummy.updateMatrix();
    tankInst.setMatrixAt(id, _targetDummy.matrix);
    _targetDummy.position.set(tx, ty + 4.2, tz);
    _targetDummy.updateMatrix();
    bandInst.setMatrixAt(id, _targetDummy.matrix);
    tankInst.instanceMatrix.needsUpdate = true;
    bandInst.instanceMatrix.needsUpdate = true;
  }

  let baseTopHex = 0x183e74;
  let baseHorHex = 0x6b9ed4;
  let baseSunInt = 1.28;
  let baseHemiInt = 0.72;
  let baseFogDensity = 0.000105;
  let isNightTod = false;
  let cloudDriftX = 0;
  let cloudDriftZ = 0;

  const baseTopColor = new THREE.Color(baseTopHex);
  const baseHorColor = new THREE.Color(baseHorHex);
  const overcastTopColor = new THREE.Color(0x1e293b);
  const overcastHorColor = new THREE.Color(0x526075);
  const nightOvercastTop = new THREE.Color(0x030712);
  const nightOvercastHor = new THREE.Color(0x0f172a);
  const dayCloudTop = new THREE.Color(0xf1f5f9);
  const stormCloudTop = new THREE.Color(0x64748b);
  const nightCloudTop = new THREE.Color(0x334155);
  const nightStormCloudTop = new THREE.Color(0x1e293b);
  const dayCloudShadow = new THREE.Color(0x5b6b82);
  const stormCloudShadow = new THREE.Color(0x283244);
  const nightCloudShadow = new THREE.Color(0x0f172a);

  function applyTimeOfDay(
    tod: TimeOfDay,
    targetScene: THREE.Scene,
    sun: THREE.DirectionalLight,
    hemi: THREE.HemisphereLight
  ) {
    baseTopHex = 0x0c3473;
    baseHorHex = 0x7fb4e8;
    let sunHex = 0xfff2d6;
    let sunPos: [number, number, number] = [340, 490, 220];
    baseSunInt = 1.65;
    let hemiSky = 0x87c6ff;
    let hemiGnd = 0x2c3024;
    baseHemiInt = 0.90;
    baseFogDensity = 0.000048;
    let nightGlow = 0.22;
    isNightTod = false;

    if (tod === 'dawn') {
      baseTopHex = 0x112b68;
      baseHorHex = 0xe58c52;
      sunHex = 0xffc87d;
      sunPos = [640, 118, -320];
      baseSunInt = 1.55;
      hemiSky = 0xfdba74;
      hemiGnd = 0x2d2a2e;
      baseHemiInt = 0.84;
      baseFogDensity = 0.00005;
      nightGlow = 0.72;
    } else if (tod === 'dusk') {
      baseTopHex = 0x07132b;
      baseHorHex = 0x3b638c;
      sunHex = 0xffae63;
      sunPos = [780, 108, -540];
      baseSunInt = 1.62;
      hemiSky = 0x7da4d4;
      hemiGnd = 0x111a26;
      baseHemiInt = 0.88;
      baseFogDensity = 0.000045;
      nightGlow = 1.45;
    } else if (tod === 'night') {
      baseTopHex = 0x020617;
      baseHorHex = 0x0c1936;
      sunHex = 0x93c5fd;
      sunPos = [240, 380, -320];
      baseSunInt = 0.65;
      hemiSky = 0x3b4d68;
      hemiGnd = 0x090d16;
      baseHemiInt = 0.58;
      baseFogDensity = 0.000055;
      nightGlow = 1.95;
      isNightTod = true;
    }

    baseTopColor.setHex(baseTopHex);
    baseHorColor.setHex(baseHorHex);

    skyUniforms.uTopColor.value.copy(baseTopColor);
    skyUniforms.uHorizonColor.value.copy(baseHorColor);
    skyUniforms.uSunColor.value.setHex(sunHex);
    skyUniforms.uSunDir.value.set(...sunPos).normalize();
    skyUniforms.uNightFactor.value = isNightTod ? 1.0 : tod === 'dusk' ? 0.42 : 0.0;

    skyMoonMesh.visible = tod === 'dusk' || tod === 'night' || tod === 'dawn';
    moonMat.opacity = tod === 'night' ? 1.0 : tod === 'dusk' ? 0.96 : 0.45;

    sunHaloMesh.position.copy(skyUniforms.uSunDir.value).multiplyScalar(5400);
    sunHaloMesh.lookAt(skyMesh.position);
    sunHaloUniforms.uColor.value.setHex(sunHex);
    sunHaloUniforms.uOpacity.value = isNightTod ? 0.34 : tod === 'noon' ? 0.92 : 1.18;

    beamMat.opacity = isNightTod ? 0.28 : tod === 'dawn' || tod === 'dusk' ? 0.21 : 0.075;

    cloudUniforms.uSunDir.value.copy(skyUniforms.uSunDir.value);
    cloudUniforms.uSunColor.value.setHex(sunHex);
    oceanUniforms.uOceanSunDir.value.copy(skyUniforms.uSunDir.value);
    oceanUniforms.uOceanSunColor.value.setHex(sunHex);
    oceanUniforms.uOceanHorizonColor.value.copy(baseHorColor);

    sun.color.setHex(sunHex);
    sun.position.set(...sunPos);
    sun.intensity = baseSunInt;
    hemi.color.setHex(hemiSky);
    hemi.groundColor.setHex(hemiGnd);
    hemi.intensity = baseHemiInt;

    if (targetScene.background instanceof THREE.Color) {
      targetScene.background.copy(baseHorColor);
    } else {
      targetScene.background = baseHorColor.clone();
    }
    if (targetScene.fog instanceof THREE.FogExp2) {
      targetScene.fog.color.copy(baseHorColor);
      targetScene.fog.density = baseFogDensity;
    } else {
      targetScene.fog = new THREE.FogExp2(baseHorHex, baseFogDensity);
    }
    for (const m of nightGlowMats) {
      m.emissiveIntensity = m === bMat ? nightGlow * 0.62 : nightGlow;
    }
    const edgeHex = tod === 'night' || tod === 'dusk' ? 0xfef08a : 0xe0f2fe;
    lightMat.color.setHex(edgeHex);
    lightMat.emissive.setHex(tod === 'night' || tod === 'dusk' ? 0xfbbf24 : 0xbae6fd);
    lightMat.emissiveIntensity = tod === 'night' || tod === 'dusk' ? 3.8 : 1.9;
  }

  function applyWeather(
    fogMul: number,
    cloudScale: number,
    overcast: number,
    windX: number,
    windZ: number,
    dt: number,
    elapsed: number,
    targetScene: THREE.Scene,
    sun: THREE.DirectionalLight,
    hemi: THREE.HemisphereLight
  ) {
    const oc = THREE.MathUtils.clamp(overcast, 0, 1);
    const targetTop = isNightTod ? nightOvercastTop : overcastTopColor;
    const targetHor = isNightTod ? nightOvercastHor : overcastHorColor;

    skyUniforms.uTopColor.value.copy(baseTopColor).lerp(targetTop, oc * 0.56);
    skyUniforms.uHorizonColor.value.copy(baseHorColor).lerp(targetHor, oc * 0.42);
    oceanUniforms.uOceanHorizonColor.value.copy(skyUniforms.uHorizonColor.value);
    oceanUniforms.uOceanTime.value = elapsed;
    wakeUniforms.uTime.value = elapsed;
    waterfallUniforms.uTime.value = elapsed;

    if (targetScene.background instanceof THREE.Color) {
      targetScene.background.copy(skyUniforms.uHorizonColor.value);
    }
    const activeFogDensity = baseFogDensity * THREE.MathUtils.clamp(fogMul, 0.7, 1.45);
    if (targetScene.fog instanceof THREE.FogExp2) {
      targetScene.fog.color.copy(skyUniforms.uHorizonColor.value);
      targetScene.fog.density = activeFogDensity;
    }

    sun.intensity = baseSunInt * (1 - oc * 0.28);
    hemi.intensity = baseHemiInt * (1 - oc * 0.14);
    sunHaloUniforms.uOpacity.value = (isNightTod ? 0.32 : 0.92) * (1 - oc * 0.54);

    const clDayTop = isNightTod ? nightCloudTop : dayCloudTop;
    const clStormTop = isNightTod ? nightStormCloudTop : stormCloudTop;
    const clShadow = isNightTod ? nightCloudShadow : dayCloudShadow;
    cloudUniforms.uTopColor.value.copy(clDayTop).lerp(clStormTop, oc);
    cloudUniforms.uShadowColor.value.copy(clShadow).lerp(stormCloudShadow, oc * 0.86);
    cloudUniforms.uFogColor.value.copy(skyUniforms.uHorizonColor.value);
    cloudUniforms.uFogDensity.value = activeFogDensity;
    cloudUniforms.uOvercast.value = oc;

    const cScale = THREE.MathUtils.clamp(cloudScale, 0.7, 1.32);
    cloudUniforms.uCloudScale.value = cScale;
    cloudUniforms.uCloudDropY.value = oc * 65;

    cloudDriftX = ((cloudDriftX + windX * 1.15 * dt) % 20000 + 20000) % 20000;
    cloudDriftZ = ((cloudDriftZ + windZ * 1.15 * dt) % 20000 + 20000) % 20000;
    cloudUniforms.uCloudDrift.value.set(cloudDriftX, cloudDriftZ);

    const windSpd = Math.hypot(windX, windZ);
    const windNorm = THREE.MathUtils.clamp(windSpd / 28, 0, 1);
    const targetYaw = Math.atan2(-windX, -windZ);
    windsock.rotation.y = targetYaw + Math.sin(elapsed * (2.2 + windNorm * 4.5)) * (0.06 + windNorm * 0.12);
    windsock.rotation.z =
      THREE.MathUtils.lerp(-0.52, 0.04, windNorm) +
      Math.sin(elapsed * (3.2 + windNorm * 8.0)) * (0.04 + windNorm * 0.09);

    const turbineSpin = dt * (0.75 + windSpd * 0.16);
    turbineAngle += turbineSpin;
    for (let ti = 0; ti < turbCoords.length; ti++) {
      const [wx, wy, wz] = turbCoords[ti];
      for (let b = 0; b < 3; b++) {
        _turbDummy.position.set(wx, wy + 62, wz + 1.5);
        _turbDummy.rotation.set(0, 0, turbineAngle + (b * Math.PI * 2) / 3);
        _turbDummy.scale.setScalar(1);
        _turbDummy.updateMatrix();
        turbineBladeInst.setMatrixAt(ti * 3 + b, _turbDummy.matrix);
      }
    }
    turbineBladeInst.instanceMatrix.needsUpdate = true;

    textures.waterNormal.offset.x = (textures.waterNormal.offset.x + (0.012 + windX * 0.0012) * dt) % 1;
    textures.waterNormal.offset.y = (textures.waterNormal.offset.y + (0.008 + windZ * 0.0012) * dt) % 1;
  }

  function update(dt: number, elapsed: number, focusX = 0, focusY = 80, focusZ = 0) {
    void focusX;
    void focusY;
    void focusZ;
    radarDish.rotation.y += dt * 1.4;

    // Keep sun halo & moon oriented cleanly toward sky center at 5400m
    sunHaloMesh.position.copy(skyUniforms.uSunDir.value).multiplyScalar(5400);
    sunHaloMesh.lookAt(skyMesh.position);
    if (skyMoonMesh.visible) {
      skyMoonMesh.lookAt(skyMesh.position);
    }

    // 1. Slow patrol cruise for the 640m Supercarrier Strike Group + Escort Colliders
    const prevZ = carrierMeta.z;
    const nextZ = 180 - 380 * (0.5 - 0.5 * Math.cos(elapsed * 0.016));
    carrierMeta.z = nextZ;
    carrierMeta.dz = nextZ - prevZ;
    carrierGroup.position.z = nextZ;
    carrierHelipad.z = nextZ;
    carrierIslandCollider.z = nextZ - 18;
    for (let wi = 0; wi < localWireZ.length; wi++) {
      carrierMeta.wireZ[wi] = nextZ + localWireZ[wi];
    }
    for (let ei = 0; ei < escortCoords.length; ei++) {
      escortColliders[ei].z = nextZ + escortCoords[ei][1];
    }

    // 2. Rotate coastal lighthouse beams smoothly
    _turbDummy.scale.setScalar(1);
    for (let li = 0; li < lhCoords.length; li++) {
      lhAngles[li] += dt * (0.85 + li * 0.12);
      const [lx, ly, lz] = lhCoords[li];
      _turbDummy.position.set(lx, ly + 29.5, lz);
      _turbDummy.rotation.set(0, lhAngles[li], 0);
      _turbDummy.updateMatrix();
      lhBeamInst.setMatrixAt(li * 2, _turbDummy.matrix);
      _turbDummy.rotation.set(0, lhAngles[li] + Math.PI, 0);
      _turbDummy.updateMatrix();
      lhBeamInst.setMatrixAt(li * 2 + 1, _turbDummy.matrix);
    }
    lhBeamInst.instanceMatrix.needsUpdate = true;

    // 3. Cruise large 180m-240m coastal & ocean ships + sync dynamic shipColliders
    for (let si = 0; si < seaVessels.length; si++) {
      const sv = seaVessels[si];
      const span = sv.zMax - sv.zMin;
      const tPos = ((elapsed * sv.speed + sv.phase * span) % (span * 2));
      const fwd = tPos < span;
      const curZ = fwd ? sv.zMin + tPos : sv.zMax - (tPos - span);
      const yaw = fwd ? Math.PI : 0;
      const bob = Math.sin(elapsed * 1.35 + sv.phase * 4.0) * 0.35;
      const roll = Math.sin(elapsed * 0.95 + sv.phase * 3.0) * 0.018;
      const dirSign = fwd ? 1 : -1;

      _turbDummy.rotation.set(0, yaw, roll);
      _turbDummy.scale.setScalar(sv.scale);
      _turbDummy.position.set(sv.x, bob, curZ);
      _turbDummy.updateMatrix();
      shipHullInst.setMatrixAt(si, _turbDummy.matrix);

      _turbDummy.position.set(sv.x, 11.5 * sv.scale + bob, curZ - dirSign * 42 * sv.scale);
      _turbDummy.updateMatrix();
      shipCabinInst.setMatrixAt(si, _turbDummy.matrix);

      _turbDummy.position.set(sv.x, 11.4 * sv.scale + bob, curZ + dirSign * 14 * sv.scale);
      _turbDummy.updateMatrix();
      shipCargoInst.setMatrixAt(si, _turbDummy.matrix);

      _turbDummy.rotation.set(0, yaw, 0);
      _turbDummy.position.set(sv.x, 0.15, curZ - dirSign * 210 * sv.scale);
      _turbDummy.updateMatrix();
      shipWakeInst.setMatrixAt(si, _turbDummy.matrix);

      sv.hullCollider.z = curZ;
      sv.bridgeCollider.z = curZ - dirSign * 42 * sv.scale;
    }
    shipHullInst.instanceMatrix.needsUpdate = true;
    shipCabinInst.instanceMatrix.needsUpdate = true;
    shipCargoInst.instanceMatrix.needsUpdate = true;
    shipWakeInst.instanceMatrix.needsUpdate = true;

    // 4. Sequenced "Rabbit" Strobe Pulse down ALS Approach Lights
    const seqRow = 8 - Math.floor((elapsed * 6.5) % 9);
    const breath = 0.88 + Math.sin(elapsed * 3.4) * 0.18;
    for (let i = 0; i < appCoords.length; i++) {
      if (i < 14) {
        appCol.copy(appBaseColors[i]).multiplyScalar(breath);
      } else {
        const az = appCoords[i].z;
        const row = Math.round((az - 420) / 42);
        const isRabbit = row === seqRow;
        appCol.copy(appBaseColors[i]).multiplyScalar(isRabbit ? 2.4 : 0.72);
      }
      approachInst.setColorAt(i, appCol);
    }
    if (approachInst.instanceColor) approachInst.instanceColor.needsUpdate = true;

    // 5. Animate 4 Distant War-Torn Black Smoke Columns
    let hIdx = 0;
    for (let si = 0; si < SMOKE_SITES.length; si++) {
      const [sx, sy, sz, plumeScale] = SMOKE_SITES[si];
      for (let pi = 0; pi < PUFFS_PER_PLUME; pi++) {
        const phase = ((elapsed * 0.16 + pi / PUFFS_PER_PLUME + si * 0.21) % 1);
        const riseY = sy + phase * 220 * plumeScale;
        const driftX = sx + phase * 65 * plumeScale + Math.sin(elapsed * 0.9 + pi + si) * (6 + phase * 18);
        const driftZ = sz - phase * 40 * plumeScale + Math.cos(elapsed * 0.7 + pi) * (6 + phase * 14);
        const puffW = (24 + phase * 82) * plumeScale;
        _turbDummy.position.set(driftX, riseY, driftZ);
        _turbDummy.rotation.set(0, 0, 0);
        _turbDummy.scale.setScalar(puffW);
        _turbDummy.updateMatrix();
        horizonSmokeInst.setMatrixAt(hIdx, _turbDummy.matrix);
        const sTone = 0.06 + phase * 0.08;
        _smokeCol.setRGB(sTone, sTone * 0.96, sTone * 0.94);
        horizonSmokeInst.setColorAt(hIdx, _smokeCol);
        hIdx++;
      }
    }
    horizonSmokeInst.instanceMatrix.needsUpdate = true;
    if (horizonSmokeInst.instanceColor) horizonSmokeInst.instanceColor.needsUpdate = true;
  }

  function sampleCloudDensity(wx: number, wy: number, wz: number): number {
    const scale = cloudUniforms.uCloudScale.value;
    const dropY = cloudUniforms.uCloudDropY.value;
    let maxD = 0;
    for (let i = 0; i < cloudClusters.length; i++) {
      const c = cloudClusters[i];
      const cy = c.y - dropY;
      const ry = c.ry * (0.9 + scale * 0.18) * 1.15;
      const dy = Math.abs(wy - cy) / ry;
      if (dy >= 1) continue;
      const cx = ((((c.x + cloudDriftX + 10000) % 20000) + 20000) % 20000) - 10000;
      const cz = ((((c.z + cloudDriftZ + 10000) % 20000) + 20000) % 20000) - 10000;
      const rx = c.rx * scale * 1.15;
      const dx = (wx - cx) / rx;
      const dz = (wz - cz) / rx;
      const d2 = dx * dx + dz * dz + dy * dy;
      if (d2 < 1) {
        const d = 1 - Math.sqrt(d2);
        if (d > maxD) maxD = d;
      }
    }
    return THREE.MathUtils.clamp(maxD * 1.45, 0, 1);
  }

  const highlandBase: AirfieldBounds = { x: -2900, y: 145, z: -3400, halfW: 38, halfL: 600 };
  const islandRunway: AirfieldBounds = { x: 2900, y: 14, z: -1400, halfW: 34, halfL: 460 };
  const northernAirstrip: AirfieldBounds = { x: -3200, y: 340, z: -16500, halfW: 40, halfL: 770 };
  const desertRadarBase: AirfieldBounds = { x: -1400, y: 32, z: 15500, halfW: 42, halfL: 690 };
  const canyonAirbase: AirfieldBounds = { x: -3600, y: 68, z: 5400, halfW: 40, halfL: 640 };
  const navalAirStation: AirfieldBounds = { x: 580, y: 12, z: 2850, halfW: 38, halfL: 600 };
  const airports: { nameAr: string; bounds: AirfieldBounds }[] = [
    { nameAr: 'المطار الرئيسي', bounds: { x: 0, y: 0, z: -1300, halfW: 54, halfL: 1700 } },
    { nameAr: 'قاعدة المرتفعات', bounds: highlandBase },
    { nameAr: 'مهبط الجزيرة', bounds: islandRunway },
    { nameAr: 'القاعدة الشمالية', bounds: northernAirstrip },
    { nameAr: 'قاعدة الصحراء', bounds: desertRadarBase },
    { nameAr: 'قاعدة الوادي الغربي', bounds: canyonAirbase },
    { nameAr: 'القاعدة البحرية الجنوبية', bounds: navalAirStation },
  ];

  return {
    root,
    radarDish,
    windsock,
    clouds,
    water,
    setOceanOrigin,
    skyMesh,
    skyUniforms,
    cloudUniforms,
    sampleCloudDensity,
    runwayLights,
    updatePapiLights,
    setTargetVisible,
    nightGlowMats,
    targets,
    helipads,
    colliders,
    shipColliders,
    carrier: carrierMeta,
    highlandBase,
    islandRunway,
    northernAirstrip,
    desertRadarBase,
    canyonAirbase,
    navalAirStation,
    airports,
    applyTimeOfDay,
    applyWeather,
    update,
  };
}
