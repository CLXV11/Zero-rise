import * as THREE from 'three';

/**
 * Physically-motivated real-time water system.
 *
 * Layers (each one is functional, not decorative):
 *  1. Wind-driven multi-component Gerstner sea (8 waves, wind speed -> sea state, depth shoaling)
 *     evaluated identically on the GPU (vertex shader) and the CPU (heightAt) so gameplay physics
 *     (swimming, splashes, crashes) sees exactly the surface that is drawn.
 *  2. Geometry-clipmap mesh that follows the camera: dense near, sparse far, no popping.
 *  3. GPU height-field simulation (shallow-water wave equation, ping-pong half-float targets) in a
 *     toroidal window around the player: impacts, wakes of moving bodies, rain, reflection from the
 *     shoreline, depth-dependent wave speed, foam generation and decay.
 *  4. Physically based shading: Beer-Lambert absorption, depth colour, Fresnel, sky + planar
 *     reflections of real scene objects, sun glitter, subsurface scattering, caustics, foam, rain rings,
 *     underwater view with Snell's window.
 */

export const WATER_LEVEL = -0.45;
export type WaterQuality = 'low' | 'medium' | 'high' | 'ultra';

export interface WaterSharedUniforms {
  uOceanTime: THREE.IUniform<number>;
  uRenderOrigin: THREE.IUniform<THREE.Vector2>;
  uOceanSunDir: THREE.IUniform<THREE.Vector3>;
  uOceanSunColor: THREE.IUniform<THREE.Color>;
  uOceanHorizonColor: THREE.IUniform<THREE.Color>;
}

interface QualityPreset {
  levels: number;
  gridN: number;
  baseCell: number;
  waves: number;
  simN: number;
  simExtent: number;
  planarScale: number;
  fine: boolean;
}

const PRESETS: Record<WaterQuality, QualityPreset> = {
  low: { levels: 10, gridN: 32, baseCell: 2.4, waves: 5, simN: 0, simExtent: 0, planarScale: 0, fine: false },
  medium: { levels: 11, gridN: 40, baseCell: 1.5, waves: 6, simN: 128, simExtent: 128, planarScale: 0, fine: false },
  high: { levels: 12, gridN: 48, baseCell: 1.0, waves: 8, simN: 256, simExtent: 160, planarScale: 0.5, fine: true },
  ultra: { levels: 12, gridN: 64, baseCell: 0.75, waves: 8, simN: 384, simExtent: 192, planarScale: 0.75, fine: true },
};

// ---------------------------------------------------------------------------------------------
// Wave spectrum (shared by CPU and GPU). Per wave: wavelength, steepness, direction offset (rad).
// ---------------------------------------------------------------------------------------------
const WAVE_COUNT = 8;
const WAVE_LAMBDA = [140, 92, 58, 36, 22, 13, 7.4, 4.3];
const WAVE_STEEP = [0.045, 0.05, 0.055, 0.06, 0.07, 0.08, 0.09, 0.1];
const WAVE_DIR_OFFSET = [0.0, 0.32, -0.42, 0.7, -0.9, 1.1, -1.3, 1.55];
const WAVE_Q = 0.78;
const GRAVITY = 9.81;

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * Analytic bathymetry used for colour, transparency, wave shoaling, shore foam and the simulation
 * boundary. Mirrors the shape of groundHeightAt() (east coast, island, outer shelf) and adds a
 * *visual* deepening past the shelf so the open sea gets dark and blue instead of showing a
 * 10 m deep floor. Returns metres of water below the surface; negative = land.
 */
export function waterDepthAt(x: number, z: number): number {
  const eastC = smoothstep(1155, 1380, x);
  const westC = 1 - smoothstep(-37500, -32000, x);
  const northC = 1 - smoothstep(-38500, -33500, z);
  const southC = smoothstep(32000, 37500, z);
  const coastT = Math.max(eastC, westC, northC, southC);
  const dI = Math.hypot((x - 2900) / 720, (z + 1400) / 900);
  const isl = 1 - smoothstep(0.65, 1.12, dI);
  let base = Math.min(-0.45 + 11 * coastT, 10.55 - 38 * isl);
  const deepF = Math.max(
    smoothstep(1380, 5200, x),
    1 - smoothstep(-45000, -37500, x),
    1 - smoothstep(-46000, -38500, z),
    smoothstep(37500, 45500, z)
  );
  base += 55 * deepF * smoothstep(6, 10.5, base);
  return base;
}

const DEPTH_GLSL = /* glsl */ `
float wDepth(vec2 p) {
  float eastC = smoothstep(1155.0, 1380.0, p.x);
  float westC = 1.0 - smoothstep(-37500.0, -32000.0, p.x);
  float northC = 1.0 - smoothstep(-38500.0, -33500.0, p.y);
  float southC = smoothstep(32000.0, 37500.0, p.y);
  float coastT = max(max(eastC, westC), max(northC, southC));
  float dI = length((p - vec2(2900.0, -1400.0)) / vec2(720.0, 900.0));
  float isl = 1.0 - smoothstep(0.65, 1.12, dI);
  float base = min(-0.45 + 11.0 * coastT, 10.55 - 38.0 * isl);
  float deepF = max(max(smoothstep(1380.0, 5200.0, p.x), 1.0 - smoothstep(-45000.0, -37500.0, p.x)),
                    max(1.0 - smoothstep(-46000.0, -38500.0, p.y), smoothstep(37500.0, 45500.0, p.y)));
  base += 55.0 * deepF * smoothstep(6.0, 10.5, base);
  return base;
}
float wIslandDist(vec2 p) {
  return length((p - vec2(2900.0, -1400.0)) / vec2(720.0, 900.0));
}
`;

const NOISE_GLSL = /* glsl */ `
float wHash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float wVNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = wHash21(i);
  float b = wHash21(i + vec2(1.0, 0.0));
  float c = wHash21(i + vec2(0.0, 1.0));
  float d = wHash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float wFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * wVNoise(p);
    p = p * 2.03 + vec2(17.1, 9.2);
    a *= 0.5;
  }
  return v;
}
`;

// ---------------------------------------------------------------------------------------------
// Water surface shaders
// ---------------------------------------------------------------------------------------------
const WATER_VERT = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
uniform float uTime;
uniform vec2 uRenderOrigin;
uniform vec4 uWaveA[8];
uniform vec4 uWaveB[8];
uniform float uAmpScale;
uniform vec2 uCamXZ;
uniform sampler2D uSim;
uniform vec2 uSimCenter;
uniform float uSimExtent;
uniform float uSimOn;
uniform mat4 uReflMatrix;
varying vec3 vWorld;      // render space position (before camera)
varying vec2 vWorldXZ;    // simulation-world xz
varying vec3 vWaveN;
varying float vFold;
varying float vWaveH;
varying vec4 vReflUv;
${DEPTH_GLSL}

void main() {
  vec4 wp4 = modelMatrix * vec4(position, 1.0);
  vec2 p = wp4.xz + uRenderOrigin;
  float depth = wDepth(p);
  float shoal = clamp(depth * 0.5, 0.0, 1.0);
  float camDist = length(p - uCamXZ);

  vec3 disp = vec3(0.0);
  vec3 n = vec3(0.0, 1.0, 0.0);
  float fold = 0.0;
  for (int i = 0; i < 8; i++) {
    vec4 A = uWaveA[i];
    vec4 B = uWaveB[i];
    if (A.w <= 0.0) continue;
    float lambda = 6.2831853 / A.z;
    float lod = 1.0 - smoothstep(lambda * 3.0, lambda * 7.0, camDist);
    float amp = A.w * uAmpScale * shoal * mix(1.0, lod, step(lambda, 120.0));
    float th = A.z * dot(A.xy, p) - B.x * uTime + B.z;
    float s = sin(th);
    float c = cos(th);
    disp.xz += B.y * amp * A.xy * c;
    disp.y += amp * s;
    n.xz -= A.xy * A.z * amp * c;
    n.y -= B.y * A.z * amp * s;
    fold += B.y * A.z * amp * s;
  }

  float simH = 0.0;
  #ifdef WATER_SIM
    vec2 rel = (p - uSimCenter) / uSimExtent;
    float edge = max(abs(rel.x), abs(rel.y)) * 2.0;
    float simFade = (1.0 - smoothstep(0.78, 0.98, edge)) * uSimOn * shoal;
    simH = texture2D(uSim, fract(p / uSimExtent)).r * simFade;
  #endif
  disp.y += simH;

  vec3 world = vec3(wp4.x + disp.x, ${WATER_LEVEL.toFixed(2)} + disp.y, wp4.z + disp.z);
  vWorld = world;
  vWorldXZ = p;
  vWaveN = normalize(n);
  vFold = fold;
  vWaveH = disp.y;
  vReflUv = uReflMatrix * vec4(world, 1.0);
  vec4 mvPosition = viewMatrix * vec4(world, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const WATER_FRAG = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uHorizon;
uniform vec3 uZenith;
uniform float uNight;
uniform float uOvercast;
uniform float uWindSpeed;
uniform float uRain;
uniform float uWhitecap;
uniform sampler2D uDetailN;
uniform sampler2D uSim;
uniform vec2 uSimCenter;
uniform float uSimExtent;
uniform float uSimTexel;
uniform float uSimOn;
uniform sampler2D uReflTex;
uniform float uPlanarOn;
uniform vec2 uCamXZ;
varying vec3 vWorld;
varying vec2 vWorldXZ;
varying vec3 vWaveN;
varying float vFold;
varying float vWaveH;
varying vec4 vReflUv;
${DEPTH_GLSL}
${NOISE_GLSL}

vec3 skyColor(vec3 d) {
  float h = clamp(d.y, 0.0, 1.0);
  vec3 col = mix(uHorizon, uZenith, pow(h, 0.55));
  float sd = max(dot(d, normalize(uSunDir)), 0.0);
  col += uSunColor * (pow(sd, 18.0) * 0.35) * (1.0 - uOvercast * 0.85);
  col = mix(col, uHorizon * 0.8, uOvercast * 0.5);
  return col;
}

float causticPattern(vec2 p, float t) {
  vec2 q = p;
  float c = 0.0;
  for (int i = 0; i < 3; i++) {
    q += vec2(sin(q.y * 1.37 + t * 0.9), cos(q.x * 1.21 - t * 0.8)) * 0.55;
    c += abs(sin(q.x * 2.1) + sin(q.y * 2.3)) * 0.5;
  }
  c = c / 3.0;
  return pow(clamp(1.0 - c, 0.0, 1.0), 3.0);
}

vec2 rainRings(vec2 p, float t, float intensity) {
  vec2 g = p * 1.8;
  vec2 id = floor(g);
  vec2 f = fract(g) - 0.5;
  float h = wHash21(id);
  float ph = fract(t * 0.85 + h * 7.13);
  vec2 c = (vec2(wHash21(id + 7.7), wHash21(id + 3.1)) - 0.5) * 0.5;
  vec2 dv = f - c;
  float d = length(dv);
  float r = ph * 0.46;
  float ring = exp(-pow((d - r) * 16.0, 2.0)) * (1.0 - ph) * step(h, intensity);
  return normalize(dv + 1e-4) * ring * sin((d - r) * 52.0);
}

void main() {
  vec2 p = vWorldXZ;
  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / max(dist, 1e-3);
  vec3 L = normalize(uSunDir);
  float sunUp = smoothstep(-0.04, 0.16, L.y);
  float sunVis = sunUp * (1.0 - uOvercast * 0.82);
  float depth = wDepth(p);
  float islD = wIslandDist(p);
  if (depth < -0.3 && islD > 1.35) discard;

  float nearFade = 1.0 - smoothstep(30.0, 320.0, dist);
  float midFade = 1.0 - smoothstep(250.0, 2200.0, dist);
  float wnd = clamp(uWindSpeed / 22.0, 0.0, 1.0);

  // ---- surface normal: Gerstner + detail maps + simulation gradient + rain rings
  vec3 nG = normalize(vWaveN);
  vec2 d1 = texture2D(uDetailN, p * 0.043 + vec2(uTime * 0.021, uTime * 0.013)).xy * 2.0 - 1.0;
  vec2 d2 = texture2D(uDetailN, p * 0.17 + vec2(-uTime * 0.034, uTime * 0.027)).xy * 2.0 - 1.0;
  vec2 d3 = texture2D(uDetailN, p * 0.71 + vec2(uTime * 0.06, -uTime * 0.05)).xy * 2.0 - 1.0;
  vec2 detail = d1 * 0.20 + d2 * 0.16 * midFade + d3 * 0.12 * nearFade * (0.5 + wnd);
  detail *= (0.6 + 1.5 * wnd);
  vec2 simGrad = vec2(0.0);
  float simFoam = 0.0;
  #ifdef WATER_SIM
    vec2 rel = (p - uSimCenter) / uSimExtent;
    float edge = max(abs(rel.x), abs(rel.y)) * 2.0;
    float sFade = (1.0 - smoothstep(0.78, 0.98, edge)) * uSimOn;
    if (sFade > 0.001) {
      vec2 suv = fract(p / uSimExtent);
      float hL = texture2D(uSim, suv - vec2(uSimTexel, 0.0)).r;
      float hR = texture2D(uSim, suv + vec2(uSimTexel, 0.0)).r;
      float hD = texture2D(uSim, suv - vec2(0.0, uSimTexel)).r;
      float hU = texture2D(uSim, suv + vec2(0.0, uSimTexel)).r;
      float texM = uSimExtent * uSimTexel;
      simGrad = vec2(hR - hL, hU - hD) / (2.0 * texM) * sFade;
      simFoam = texture2D(uSim, suv).b * sFade;
    }
  #endif
  #ifdef WATER_FINE
    float rainI = uRain;
    if (rainI > 0.02) {
      vec2 rr = rainRings(p, uTime, rainI) * (1.0 - smoothstep(20.0, 75.0, dist));
      detail += rr * 0.55 * rainI;
    }
  #endif
  vec3 N = normalize(vec3(nG.x + detail.x - simGrad.x * 1.6, nG.y, nG.z + detail.y - simGrad.y * 1.6));
  if (!gl_FrontFacing) N = -N;
  float NdV = clamp(dot(N, V), 0.0, 1.0);

  // ---- UNDERSIDE (camera below the surface looking up)
  if (!gl_FrontFacing) {
    float cosUp = clamp(V.y * -1.0, 0.0, 1.0);
    float window = smoothstep(0.62, 0.82, cosUp);
    vec3 deepC = vec3(0.012, 0.085, 0.115) * (0.35 + 0.65 * sunUp);
    vec3 skyThrough = skyColor(normalize(vec3(-V.x * 1.33, max(cosUp, 0.02), -V.z * 1.33))) * 0.85;
    vec3 under = mix(deepC, skyThrough, window);
    under += uSunColor * pow(max(dot(-V, L), 0.0), 40.0) * 0.6 * sunVis;
    gl_FragColor = vec4(under, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }

  // ---- Fresnel (Schlick, water F0 = 0.02)
  float fres = 0.02 + 0.98 * pow(1.0 - NdV, 5.0);
  fres = clamp(fres, 0.0, 1.0);

  // ---- reflection: analytic sky, replaced by real planar reflection of the scene when enabled
  vec3 R = reflect(-V, N);
  R.y = abs(R.y);
  vec3 refl = skyColor(R);
  #ifdef WATER_PLANAR
    if (uPlanarOn > 0.5) {
      vec2 ruv = vReflUv.xy / vReflUv.w;
      ruv += N.xz * (0.16 / (1.0 + dist * 0.006));
      ruv = clamp(ruv, vec2(0.002), vec2(0.998));
      vec3 planar = texture2D(uReflTex, ruv).rgb;
      float pf = 1.0 - smoothstep(1500.0, 6500.0, dist);
      refl = mix(refl, planar, pf);
    }
  #endif

  // ---- body colour: Beer-Lambert absorption through depth, scattering tint, sandy bed in shallows
  vec3 irr = uSunColor * sunVis * 0.85 + uHorizon * 0.55 + uZenith * 0.25;
  irr *= mix(1.0, 0.16, uNight);
  float path = max(depth, 0.0) / max(V.y, 0.18);
  vec3 absorb = vec3(0.46, 0.072, 0.034);
  vec3 trans = exp(-absorb * path * 0.9);
  vec3 bedC = vec3(0.62, 0.55, 0.4);
  float coastalMix = 1.0 - smoothstep(0.0, 9.0, depth);
  vec3 scatterShallow = vec3(0.045, 0.30, 0.31);
  vec3 scatterDeep = vec3(0.006, 0.060, 0.135);
  vec3 scatter = mix(scatterDeep, scatterShallow, clamp(coastalMix * 0.9 + (1.0 - smoothstep(0.0, 40.0, depth)) * 0.2, 0.0, 1.0));
  float swellPatch = wFbm(p * 0.0021 + 3.7) - 0.5;
  scatter = mix(scatter, scatter * vec3(0.8, 1.15, 1.05), swellPatch * 0.7);
  float scatterAmt = 1.0 - exp(-0.16 * path);
  vec3 body = scatter * irr * scatterAmt;
  vec3 bed = bedC * irr * 0.62 * trans * (1.0 - scatterAmt * 0.6);
  float caust = 0.0;
  #ifdef WATER_FINE
    caust = causticPattern(p * 0.62, uTime) * sunVis * exp(-depth * 0.55) * (1.0 - smoothstep(80.0, 400.0, dist));
  #endif
  bed *= 1.0 + caust * 1.6;
  vec3 lit = body + bed * (1.0 - smoothstep(2.0, 9.0, depth));
  // subsurface glow in thin crests when the sun is behind the wave
  float sss = pow(clamp(dot(V, -L), 0.0, 1.0), 3.0) * clamp(vWaveH * 0.35 + 0.35, 0.0, 1.0) * sunVis;
  lit += vec3(0.04, 0.34, 0.30) * sss * 0.6 * smoothstep(0.0, 0.4, wnd + 0.25);

  float aBody = 1.0 - exp(-0.62 * depth);
  aBody = clamp(aBody, 0.0, 1.0);
  aBody = max(aBody, 0.46 * step(-0.3, depth));

  vec3 premul = fres * refl + (1.0 - fres) * aBody * lit;
  float alpha = fres + (1.0 - fres) * aBody;

  // ---- sun glitter (roughness grows with distance to prevent shimmer)
  vec3 H = normalize(L + V);
  float ndh = max(dot(N, H), 0.0);
  float expo = mix(900.0, 70.0, smoothstep(150.0, 5500.0, dist));
  float glint = pow(ndh, expo) * (expo + 8.0) * 0.045 + pow(ndh, 60.0) * 0.07;
  vec3 spec = uSunColor * glint * sunVis * fres * 3.2 + uSunColor * glint * sunVis * 0.25;
  premul += spec;
  alpha = max(alpha, clamp(dot(spec, vec3(0.33)), 0.0, 1.0));

  // ---- foam: breaking crests (Gerstner fold), wind whitecaps, shoreline surf, simulated disturbance
  float pat = wFbm(p * 0.33 + vec2(uTime * 0.03, -uTime * 0.02)) * 0.62 + wFbm(p * 1.9 - vec2(uTime * 0.05, uTime * 0.04)) * 0.38;
  float foamAmt = 0.0;
  float crest = smoothstep(0.30 - uWhitecap * 0.22, 0.62 - uWhitecap * 0.2, vFold + (pat - 0.5) * 0.25) * uWhitecap;
  foamAmt += crest * 0.85;
  float shoreBand = 1.0 - smoothstep(0.0, 1.5, depth);
  float surf = 0.5 + 0.5 * sin(depth * 5.5 - uTime * 1.7 + wFbm(p * 0.05) * 6.0);
  float surfLine = smoothstep(0.25, 0.9, surf) * (1.0 - smoothstep(0.4, 4.5, depth)) * (0.35 + 0.65 * (0.4 + wnd));
  foamAmt += max(shoreBand * 0.85, surfLine * 0.6) * step(-0.3, depth);
  foamAmt += simFoam;
  float foamMask = smoothstep(1.0 - clamp(foamAmt, 0.0, 1.0) * 1.15, 1.0 - clamp(foamAmt, 0.0, 1.0) * 1.15 + 0.3, pat + foamAmt * 0.35);
  foamMask *= clamp(foamAmt * 2.0, 0.0, 1.0);
  vec3 foamCol = (uSunColor * sunVis * 0.55 + uHorizon * 0.55 + uZenith * 0.2) * vec3(0.92, 0.97, 1.0);
  foamCol *= mix(1.0, 0.18, uNight);
  premul = premul * (1.0 - foamMask) + foamCol * foamMask;
  alpha = alpha * (1.0 - foamMask) + foamMask;

  // ---- fog (applied on the straight colour then premultiplied again)
  float fogF = 0.0;
  #ifdef USE_FOG
    #ifdef FOG_EXP2
      fogF = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
    #else
      fogF = smoothstep(fogNear, fogFar, vFogDepth);
    #endif
  #endif
  vec3 straight = premul / max(alpha, 1e-3);
  #ifdef USE_FOG
    straight = mix(straight, fogColor, fogF);
  #endif
  premul = straight * alpha;

  gl_FragColor = vec4(premul, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// ---------------------------------------------------------------------------------------------
// Height-field simulation shader (shallow water wave equation on a toroidal window)
// ---------------------------------------------------------------------------------------------
const SIM_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const SIM_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uState;
uniform vec2 uCenter;
uniform float uExtent;
uniform float uTexel;
uniform float uDt;
uniform float uSeed;
uniform float uRainP;
uniform float uRainAmp;
uniform vec4 uImp[16];
uniform vec4 uMov[8];
uniform vec4 uMovDir[8];
varying vec2 vUv;
${DEPTH_GLSL}
float sHash(vec2 p) {
  p = fract(p * vec2(443.897, 441.423));
  p += dot(p, p + 19.19);
  return fract(p.x * p.y);
}
void main() {
  vec4 s = texture2D(uState, vUv);
  float h = s.r;
  float hp = s.g;
  float foam = s.b;
  float hL = texture2D(uState, vUv - vec2(uTexel, 0.0)).r;
  float hR = texture2D(uState, vUv + vec2(uTexel, 0.0)).r;
  float hD = texture2D(uState, vUv - vec2(0.0, uTexel)).r;
  float hU = texture2D(uState, vUv + vec2(0.0, uTexel)).r;
  float lap = hL + hR + hD + hU - 4.0 * h;

  vec2 uvC = fract(uCenter / uExtent);
  vec2 rel = fract(vUv - uvC + 0.5) - 0.5;
  vec2 wp = uCenter + rel * uExtent;
  float dx = uExtent * uTexel;
  float depth = wDepth(wp);

  float c2 = clamp(GRAVITY_C * max(depth, 0.0), 0.35, 49.0);
  float k = c2 * uDt * uDt / (dx * dx);
  float hn = 2.0 * h - hp + k * lap;
  hn += 0.012 * lap;
  hn *= 0.9972;

  float vel = abs(h - hp);
  float genFoam = smoothstep(0.012, 0.09, vel) * 0.55;
  float inj = 0.0;

  for (int i = 0; i < 16; i++) {
    vec4 im = uImp[i];
    if (im.w == 0.0) continue;
    vec2 r = wp - im.xy;
    float f = exp(-dot(r, r) / (im.z * im.z));
    hn += im.w * f;
    inj += im.w * f;
    genFoam = max(genFoam, f * min(1.0, abs(im.w) * 1.2));
  }
  for (int i = 0; i < 8; i++) {
    vec4 mv = uMov[i];
    if (mv.w == 0.0) continue;
    vec2 r = wp - mv.xy;
    float f = exp(-dot(r, r) / (mv.z * mv.z));
    vec2 dir = uMovDir[i].xy;
    float ahead = dot(r, dir);
    float bow = exp(-pow((ahead - mv.z * 0.9) / (mv.z * 0.7), 2.0)) * exp(-dot(r - dir * ahead, r - dir * ahead) / (mv.z * mv.z));
    float src = mv.w * (f * 1.0 - bow * 0.9) * uDt;
    hn += src;
    inj += src;
    genFoam = max(genFoam, f * clamp(abs(mv.w) * 0.35, 0.0, 0.8) * uMovDir[i].z);
  }

  float rr = sHash(gl_FragCoord.xy + vec2(uSeed * 17.31, uSeed * 5.77));
  if (rr < uRainP) {
    float drop = uRainAmp * (0.6 + 0.8 * sHash(gl_FragCoord.yx + uSeed));
    hn -= drop;
    inj -= drop;
  }

  if (depth < 0.25) {
    genFoam = max(genFoam, smoothstep(0.0, 0.05, abs(hn)) * 0.6);
    hn = 0.0;
    h = 0.0;
    inj = 0.0;
  }

  float edge = max(abs(rel.x), abs(rel.y)) * 2.0;
  float sponge = smoothstep(0.80, 1.0, edge);
  hn *= 1.0 - sponge * 0.6;

  foam = max(foam * pow(0.5, uDt / 5.5), genFoam);
  foam *= 1.0 - sponge * 0.7;
  gl_FragColor = vec4(clamp(hn, -6.0, 6.0), clamp(h + inj, -6.0, 6.0), clamp(foam, 0.0, 1.0), 1.0);
}
`.replace(/GRAVITY_C/g, GRAVITY.toFixed(2));

// ---------------------------------------------------------------------------------------------
// Underwater particles (sediment + bubbles), only visible when the camera is submerged
// ---------------------------------------------------------------------------------------------
const PART_VERT = /* glsl */ `
uniform float uTime;
uniform vec3 uCam;
attribute vec4 aSeed;
varying float vA;
void main() {
  vec3 off = (aSeed.xyz - 0.5) * 2.0 * 26.0;
  off.y += uTime * (0.25 + aSeed.w * 0.9);
  off = mod(off + 26.0, 52.0) - 26.0;
  off.x += sin(uTime * 0.4 + aSeed.w * 12.0) * 0.8;
  vec3 world = uCam + off;
  vec4 mv = viewMatrix * vec4(world, 1.0);
  gl_Position = projectionMatrix * mv;
  float d = -mv.z;
  gl_PointSize = clamp((aSeed.w * 6.0 + 2.0) * 90.0 / max(d, 1.0), 1.0, 9.0);
  vA = (1.0 - smoothstep(10.0, 26.0, length(off))) * (0.25 + aSeed.w * 0.5);
}
`;
const PART_FRAG = /* glsl */ `
uniform vec3 uTint;
varying float vA;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  if (d > 0.5) discard;
  gl_FragColor = vec4(uTint, vA * (1.0 - d * 1.6));
}
`;

interface Mover {
  x: number;
  z: number;
  r: number;
  s: number;
  dx: number;
  dz: number;
  foam: number;
}

export class WaterSystem {
  public readonly root = new THREE.Group();
  public quality: WaterQuality;
  public simSupported = false;

  private preset: QualityPreset;
  private shared: WaterSharedUniforms;
  private detailNormal: THREE.Texture;
  private levelMeshes: THREE.Mesh[] = [];
  private levelMats: THREE.ShaderMaterial[] = [];
  private baseUniforms!: Record<string, THREE.IUniform>;
  private waveA = Array.from({ length: 8 }, () => new THREE.Vector4());
  private waveB = Array.from({ length: 8 }, () => new THREE.Vector4());
  private windAngle = 0.6;
  private windSpeed = 6;
  private seaScale = 0.3;
  private whitecap = 0;
  private rain = 0;
  private overcast = 0;
  private time = 0;

  // simulation
  private rtA: THREE.WebGLRenderTarget | null = null;
  private rtB: THREE.WebGLRenderTarget | null = null;
  private simScene = new THREE.Scene();
  private simCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private simMat: THREE.ShaderMaterial | null = null;
  private simMesh: THREE.Mesh | null = null;
  private simAccum = 0;
  private simCenter = new THREE.Vector2();
  private simFrame = 0;
  private impacts: { x: number; z: number; r: number; s: number }[] = [];
  private movers: Mover[] = [];

  // planar reflection
  private reflRT: THREE.WebGLRenderTarget | null = null;
  private reflCam = new THREE.PerspectiveCamera();
  private reflMatrix = new THREE.Matrix4();
  private reflPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -WATER_LEVEL);
  private reflActive = false;
  private _v1 = new THREE.Vector3();
  private _v2 = new THREE.Vector3();
  private _v3 = new THREE.Vector3();
  private _m = new THREE.Matrix4();

  // underwater
  private particles: THREE.Points | null = null;
  private partUniforms = {
    uTime: { value: 0 },
    uCam: { value: new THREE.Vector3() },
    uTint: { value: new THREE.Color(0.55, 0.78, 0.8) },
  };
  public cameraSubmerged = false;
  public cameraSurfaceY = WATER_LEVEL;

  constructor(shared: WaterSharedUniforms, detailNormal: THREE.Texture, quality: WaterQuality) {
    this.shared = shared;
    this.detailNormal = detailNormal;
    this.quality = quality;
    this.preset = PRESETS[quality];
    this.root.name = 'WaterSystem';
    this.updateWaveSet(0);
    this.buildSurface();
  }

  // -------------------------------------------------------------------------------------------
  // Construction
  // -------------------------------------------------------------------------------------------
  private defines(): Record<string, string> {
    const d: Record<string, string> = {};
    if (this.preset.simN > 0) d.WATER_SIM = '1';
    if (this.preset.planarScale > 0) d.WATER_PLANAR = '1';
    if (this.preset.fine) d.WATER_FINE = '1';
    return d;
  }

  private buildGrid(n: number, cell: number, holeCells: number): THREE.BufferGeometry {
    const verts: number[] = [];
    const idx: number[] = [];
    const half = n / 2;
    for (let iz = 0; iz <= n; iz++) {
      for (let ix = 0; ix <= n; ix++) {
        verts.push((ix - half) * cell, 0, (iz - half) * cell);
      }
    }
    const holeMin = half - holeCells / 2;
    const holeMax = half + holeCells / 2;
    for (let iz = 0; iz < n; iz++) {
      for (let ix = 0; ix < n; ix++) {
        if (holeCells > 0 && ix >= holeMin && ix < holeMax && iz >= holeMin && iz < holeMax) continue;
        const a = iz * (n + 1) + ix;
        const b = a + 1;
        const c = a + (n + 1);
        const d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    g.setIndex(idx);
    return g;
  }

  private buildSurface(): void {
    const sh = this.shared;
    const fogU = THREE.UniformsUtils.clone(THREE.UniformsLib.fog);
    this.baseUniforms = {
      ...fogU,
      uTime: { value: 0 },
      uRenderOrigin: sh.uRenderOrigin,
      uWaveA: { value: this.waveA },
      uWaveB: { value: this.waveB },
      uAmpScale: { value: 1 },
      uCamXZ: { value: new THREE.Vector2() },
      uSim: { value: null },
      uSimCenter: { value: this.simCenter },
      uSimExtent: { value: Math.max(1, this.preset.simExtent) },
      uSimTexel: { value: this.preset.simN > 0 ? 1 / this.preset.simN : 0.01 },
      uSimOn: { value: 0 },
      uReflMatrix: { value: this.reflMatrix },
      uReflTex: { value: null },
      uPlanarOn: { value: 0 },
      uSunDir: sh.uOceanSunDir,
      uSunColor: sh.uOceanSunColor,
      uHorizon: sh.uOceanHorizonColor,
      uZenith: { value: new THREE.Color(0x10356e) },
      uNight: { value: 0 },
      uOvercast: { value: 0 },
      uWindSpeed: { value: 6 },
      uRain: { value: 0 },
      uWhitecap: { value: 0 },
      uDetailN: { value: this.detailNormal },
    };

    const { levels, gridN, baseCell } = this.preset;
    for (let i = 0; i < levels; i++) {
      const cell = baseCell * Math.pow(2, i);
      const hole = i === 0 ? 0 : gridN / 2 - 4;
      const geo = this.buildGrid(gridN, cell, hole);
      const mat = new THREE.ShaderMaterial({
        vertexShader: WATER_VERT,
        fragmentShader: WATER_FRAG,
        uniforms: { ...this.baseUniforms },
        defines: this.defines(),
        transparent: true,
        depthWrite: true,
        side: THREE.DoubleSide,
        fog: true,
        blending: THREE.CustomBlending,
        blendEquation: THREE.AddEquation,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        blendSrcAlpha: THREE.OneFactor,
        blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
        polygonOffset: true,
        polygonOffsetFactor: i * 1.5,
        polygonOffsetUnits: i * 1.5,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = -100 + i;
      mesh.userData.cell = cell;
      mesh.matrixAutoUpdate = true;
      this.root.add(mesh);
      this.levelMeshes.push(mesh);
      this.levelMats.push(mat);
    }

    // submerged particles
    const count = 260;
    const seeds = new Float32Array(count * 4);
    for (let i = 0; i < count * 4; i++) seeds[i] = Math.random();
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3));
    pg.setAttribute('aSeed', new THREE.Float32BufferAttribute(seeds, 4));
    const pm = new THREE.ShaderMaterial({
      vertexShader: PART_VERT,
      fragmentShader: PART_FRAG,
      uniforms: this.partUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    this.particles = new THREE.Points(pg, pm);
    this.particles.frustumCulled = false;
    this.particles.visible = false;
    this.particles.renderOrder = 50;
    this.root.add(this.particles);
  }

  /** Link the dynamic sky uniforms so reflections follow time-of-day. */
  public bindSky(sky: { uTopColor: THREE.IUniform<THREE.Color>; uNightFactor: THREE.IUniform<number> }): void {
    this.baseUniforms.uZenith = sky.uTopColor;
    this.baseUniforms.uNight = sky.uNightFactor;
    for (const m of this.levelMats) {
      m.uniforms.uZenith = sky.uTopColor;
      m.uniforms.uNight = sky.uNightFactor;
    }
  }

  /** Create GPU resources that need the renderer. Safe to call once. */
  public attachRenderer(renderer: THREE.WebGLRenderer): void {
    const hasFloat = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
    if (this.preset.simN > 0 && hasFloat) {
      const mk = () =>
        new THREE.WebGLRenderTarget(this.preset.simN, this.preset.simN, {
          type: THREE.HalfFloatType,
          format: THREE.RGBAFormat,
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
          wrapS: THREE.RepeatWrapping,
          wrapT: THREE.RepeatWrapping,
          depthBuffer: false,
          stencilBuffer: false,
          generateMipmaps: false,
        });
      this.rtA = mk();
      this.rtB = mk();
      const impArr = Array.from({ length: 16 }, () => new THREE.Vector4());
      const movArr = Array.from({ length: 8 }, () => new THREE.Vector4());
      const movDir = Array.from({ length: 8 }, () => new THREE.Vector4());
      this.simMat = new THREE.ShaderMaterial({
        vertexShader: SIM_VERT,
        fragmentShader: SIM_FRAG,
        uniforms: {
          uState: { value: null },
          uCenter: { value: this.simCenter },
          uExtent: { value: this.preset.simExtent },
          uTexel: { value: 1 / this.preset.simN },
          uDt: { value: 1 / 60 },
          uSeed: { value: 0 },
          uRainP: { value: 0 },
          uRainAmp: { value: 0.02 },
          uImp: { value: impArr },
          uMov: { value: movArr },
          uMovDir: { value: movDir },
        },
        depthTest: false,
        depthWrite: false,
      });
      this.simMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.simMat);
      this.simMesh.frustumCulled = false;
      this.simScene.add(this.simMesh);
      // clear both targets
      const prevRT = renderer.getRenderTarget();
      const prevClear = renderer.getClearColor(new THREE.Color());
      const prevAlpha = renderer.getClearAlpha();
      renderer.setClearColor(0x000000, 1);
      for (const rt of [this.rtA, this.rtB]) {
        renderer.setRenderTarget(rt);
        renderer.clear(true, false, false);
      }
      renderer.setRenderTarget(prevRT);
      renderer.setClearColor(prevClear, prevAlpha);
      this.simSupported = true;
    } else {
      this.simSupported = false;
      for (const m of this.levelMats) {
        delete (m.defines as Record<string, string>).WATER_SIM;
        m.needsUpdate = true;
      }
    }

    if (this.preset.planarScale > 0) {
      this.reflRT = new THREE.WebGLRenderTarget(16, 16, {
        type: hasFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: true,
        generateMipmaps: false,
      });
      for (const m of this.levelMats) m.uniforms.uReflTex = { value: this.reflRT.texture };
    }
  }

  // -------------------------------------------------------------------------------------------
  // Wave parameters (shared CPU / GPU)
  // -------------------------------------------------------------------------------------------
  private updateWaveSet(dt: number): void {
    // wave-direction low-pass so sudden wind shifts do not teleport the waves
    void dt;
    for (let i = 0; i < WAVE_COUNT; i++) {
      const lambda = WAVE_LAMBDA[i];
      const k = (2 * Math.PI) / lambda;
      const ang = this.windAngle + WAVE_DIR_OFFSET[i];
      const amp = WAVE_STEEP[i] / k;
      const enabled = i < this.preset.waves;
      const omega = Math.sqrt(GRAVITY * k);
      const phase = i * 2.399963 + 0.5;
      this.waveA[i].set(Math.cos(ang), Math.sin(ang), k, enabled ? amp : 0);
      this.waveB[i].set(omega, WAVE_Q, phase, 0);
    }
  }

  /** Feed environment state (wind m/s vector, overcast 0..1, rain 0..1). */
  public setEnvironment(windX: number, windZ: number, overcast: number, rain: number, dt: number): void {
    const spd = Math.hypot(windX, windZ);
    const targetAngle = spd > 0.4 ? Math.atan2(windZ, windX) : this.windAngle;
    let da = targetAngle - this.windAngle;
    da = Math.atan2(Math.sin(da), Math.cos(da));
    this.windAngle += da * (1 - Math.exp(-0.08 * dt));
    this.windSpeed += (spd - this.windSpeed) * (1 - Math.exp(-0.15 * dt));
    // significant wave height model, game-scaled: calm ~0.15 m, gale ~3.4 m
    const hs = 0.2 + 0.0055 * this.windSpeed * this.windSpeed;
    const target = Math.min(1.45, Math.max(0.12, hs / 2.3));
    this.seaScale += (target - this.seaScale) * (1 - Math.exp(-0.2 * dt));
    this.whitecap += (THREE.MathUtils.smoothstep(this.windSpeed, 7, 16) - this.whitecap) * (1 - Math.exp(-0.3 * dt));
    this.overcast += (overcast - this.overcast) * (1 - Math.exp(-0.4 * dt));
    this.rain += (rain - this.rain) * (1 - Math.exp(-0.5 * dt));
  }

  // -------------------------------------------------------------------------------------------
  // CPU surface queries (exact mirror of the vertex shader, without the GPU simulation layer)
  // -------------------------------------------------------------------------------------------
  /** World-space surface height (y) at simulation-world (x, z). */
  public heightAt(x: number, z: number): number {
    const depth = waterDepthAt(x, z);
    if (depth < 0) return WATER_LEVEL;
    const shoal = Math.min(1, Math.max(0, depth * 0.5));
    // find Lagrangian source point so horizontal Gerstner displacement is accounted for
    let px = x;
    let pz = z;
    for (let it = 0; it < 2; it++) {
      let dx = 0;
      let dz = 0;
      for (let i = 0; i < WAVE_COUNT; i++) {
        const a = this.waveA[i];
        if (a.w <= 0) continue;
        const b = this.waveB[i];
        const th = a.z * (a.x * px + a.y * pz) - b.x * this.time + b.z;
        const c = Math.cos(th) * b.y * a.w * this.seaScale * shoal;
        dx += a.x * c;
        dz += a.y * c;
      }
      px = x - dx;
      pz = z - dz;
    }
    let y = 0;
    for (let i = 0; i < WAVE_COUNT; i++) {
      const a = this.waveA[i];
      if (a.w <= 0) continue;
      const b = this.waveB[i];
      const th = a.z * (a.x * px + a.y * pz) - b.x * this.time + b.z;
      y += a.w * this.seaScale * shoal * Math.sin(th);
    }
    return WATER_LEVEL + y;
  }

  /** Is (x,z) over open water (not land)? */
  public isWaterAt(x: number, z: number): boolean {
    return waterDepthAt(x, z) > 0.15;
  }

  public get seaState(): number {
    return this.seaScale;
  }

  // -------------------------------------------------------------------------------------------
  // Interaction API
  // -------------------------------------------------------------------------------------------
  /** One-shot disturbance (object entering water, explosion, rain splash). strength in metres. */
  public addImpact(x: number, z: number, radius: number, strength: number): void {
    if (this.impacts.length >= 16) this.impacts.shift();
    this.impacts.push({ x, z, r: Math.max(0.4, radius), s: strength });
  }

  /** Per-frame moving body. strength: metres/second of displacement; dir = unit travel direction. */
  public addMover(x: number, z: number, radius: number, strength: number, dirX: number, dirZ: number, foam = 1): void {
    if (this.movers.length >= 8) return;
    this.movers.push({ x, z, r: Math.max(0.5, radius), s: strength, dx: dirX, dz: dirZ, foam });
  }

  /** True if (x,z) is inside the high-detail simulation window. */
  public inSimWindow(x: number, z: number): boolean {
    if (!this.simSupported) return false;
    const e = this.preset.simExtent * 0.46;
    return Math.abs(x - this.simCenter.x) < e && Math.abs(z - this.simCenter.y) < e;
  }

  // -------------------------------------------------------------------------------------------
  // Per-frame update
  // -------------------------------------------------------------------------------------------
  public update(
    renderer: THREE.WebGLRenderer,
    dt: number,
    elapsed: number,
    cam: THREE.PerspectiveCamera,
    renderOrigin: THREE.Vector3,
    focusX: number,
    focusZ: number
  ): void {
    this.time = elapsed;
    this.updateWaveSet(dt);
    const camX = cam.position.x + renderOrigin.x;
    const camZ = cam.position.z + renderOrigin.z;

    for (let i = 0; i < this.levelMeshes.length; i++) {
      const mesh = this.levelMeshes[i];
      const cell = mesh.userData.cell as number;
      const snap = cell * 2;
      mesh.position.set(Math.round(camX / snap) * snap, 0, Math.round(camZ / snap) * snap);
      const u = this.levelMats[i].uniforms;
      u.uTime.value = elapsed;
      u.uAmpScale.value = this.seaScale;
      u.uCamXZ.value.set(camX, camZ);
      u.uOvercast.value = this.overcast;
      u.uWindSpeed.value = this.windSpeed;
      u.uRain.value = this.rain;
      u.uWhitecap.value = this.whitecap;
    }

    // underwater state
    const surf = this.heightAt(camX, camZ);
    this.cameraSurfaceY = surf;
    const wasSub = this.cameraSubmerged;
    this.cameraSubmerged = cam.position.y < surf - 0.04 && this.isWaterAt(camX, camZ);
    if (this.particles) {
      this.particles.visible = this.cameraSubmerged;
      if (this.cameraSubmerged) {
        this.partUniforms.uTime.value = elapsed;
        this.partUniforms.uCam.value.copy(cam.position);
      }
    }
    void wasSub;

    if (this.simSupported && this.simMat && this.rtA && this.rtB) {
      this.stepSimulation(renderer, dt, focusX, focusZ);
    } else {
      this.impacts.length = 0;
      this.movers.length = 0;
    }
  }

  private stepSimulation(renderer: THREE.WebGLRenderer, dt: number, focusX: number, focusZ: number): void {
    const simMat = this.simMat!;
    const N = this.preset.simN;
    const texM = this.preset.simExtent / N;
    // snap window centre to whole texels so scrolling never resamples (no blur, no swimming)
    this.simCenter.set(Math.round(focusX / texM) * texM, Math.round(focusZ / texM) * texM);
    for (const m of this.levelMats) {
      m.uniforms.uSimOn.value = 1;
      m.uniforms.uSim.value = this.rtA!.texture;
    }

    const FIXED = 1 / 60;
    this.simAccum = Math.min(this.simAccum + dt, FIXED * 3);
    const u = simMat.uniforms;
    const imp = u.uImp.value as THREE.Vector4[];
    const mov = u.uMov.value as THREE.Vector4[];
    const movDir = u.uMovDir.value as THREE.Vector4[];

    const prevRT = renderer.getRenderTarget();
    const prevAuto = renderer.autoClear;
    renderer.autoClear = false;
    let firstStep = true;
    while (this.simAccum >= FIXED) {
      this.simAccum -= FIXED;
      for (let i = 0; i < 16; i++) {
        const e = firstStep ? this.impacts[i] : undefined;
        if (e) imp[i].set(e.x, e.z, e.r, e.s);
        else imp[i].set(0, 0, 1, 0);
      }
      for (let i = 0; i < 8; i++) {
        const m = this.movers[i];
        if (m) {
          mov[i].set(m.x, m.z, m.r, m.s);
          movDir[i].set(m.dx, m.dz, m.foam, 0);
        } else {
          mov[i].set(0, 0, 1, 0);
          movDir[i].set(0, 0, 0, 0);
        }
      }
      u.uDt.value = FIXED;
      u.uSeed.value = (this.simFrame++ % 997) + 1;
      // rain: expected drops per second inside the window -> per-texel per-step probability
      const dropsPerSec = this.rain * 900;
      u.uRainP.value = (dropsPerSec * FIXED) / (N * N);
      u.uRainAmp.value = 0.018 + this.rain * 0.012;
      u.uState.value = this.rtA!.texture;
      renderer.setRenderTarget(this.rtB!);
      renderer.render(this.simScene, this.simCam);
      const t = this.rtA!;
      this.rtA = this.rtB;
      this.rtB = t;
      firstStep = false;
    }
    renderer.setRenderTarget(prevRT);
    renderer.autoClear = prevAuto;
    for (const m of this.levelMats) m.uniforms.uSim.value = this.rtA!.texture;
    this.impacts.length = 0;
    this.movers.length = 0;
  }

  // -------------------------------------------------------------------------------------------
  // Planar reflection of the actual scene (objects, terrain, sky, clouds)
  // -------------------------------------------------------------------------------------------
  public renderReflection(renderer: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.PerspectiveCamera): void {
    const on = !!this.reflRT && !this.cameraSubmerged && cam.position.y > WATER_LEVEL + 0.4 && cam.position.y < 900;
    for (const m of this.levelMats) m.uniforms.uPlanarOn.value = on ? 1 : 0;
    if (!on || !this.reflRT) return;

    const dbs = new THREE.Vector2();
    renderer.getDrawingBufferSize(dbs);
    const w = Math.max(64, Math.floor(dbs.x * this.preset.planarScale));
    const h = Math.max(64, Math.floor(dbs.y * this.preset.planarScale));
    if (this.reflRT.width !== w || this.reflRT.height !== h) this.reflRT.setSize(w, h);

    const wy = WATER_LEVEL;
    cam.updateMatrixWorld();
    const camPos = this._v1.setFromMatrixPosition(cam.matrixWorld);
    const mir = this.reflCam;
    mir.position.set(camPos.x, 2 * wy - camPos.y, camPos.z);
    // forward vector reflected about the plane
    const fwd = this._v2.set(0, 0, -1).transformDirection(cam.matrixWorld);
    const look = this._v3.set(camPos.x + fwd.x, 2 * wy - (camPos.y + fwd.y), camPos.z + fwd.z);
    const up = this._m.extractRotation(cam.matrixWorld);
    const upV = new THREE.Vector3(0, 1, 0).applyMatrix4(up);
    mir.up.set(upV.x, -upV.y, upV.z);
    mir.lookAt(look);
    mir.fov = cam.fov;
    mir.aspect = cam.aspect;
    mir.near = cam.near;
    mir.far = Math.min(cam.far, 30000);
    mir.updateProjectionMatrix();
    mir.updateMatrixWorld();

    this.reflMatrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    this.reflMatrix.multiply(mir.projectionMatrix);
    this.reflMatrix.multiply(mir.matrixWorldInverse);

    const prevRT = renderer.getRenderTarget();
    const prevClip = renderer.clippingPlanes;
    const prevShadowAuto = renderer.shadowMap.autoUpdate;
    const prevNeeds = renderer.shadowMap.needsUpdate;
    this.root.visible = false;
    this.reflPlane.set(new THREE.Vector3(0, 1, 0), -wy + 0.05);
    renderer.clippingPlanes = [this.reflPlane];
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = false;
    renderer.setRenderTarget(this.reflRT);
    renderer.clear();
    renderer.render(scene, mir);
    renderer.setRenderTarget(prevRT);
    renderer.clippingPlanes = prevClip;
    renderer.shadowMap.autoUpdate = prevShadowAuto;
    renderer.shadowMap.needsUpdate = prevNeeds;
    this.root.visible = true;
  }

  public dispose(): void {
    for (const m of this.levelMeshes) m.geometry.dispose();
    for (const m of this.levelMats) m.dispose();
    this.rtA?.dispose();
    this.rtB?.dispose();
    this.reflRT?.dispose();
    this.simMat?.dispose();
    this.simMesh?.geometry.dispose();
    if (this.particles) {
      this.particles.geometry.dispose();
      (this.particles.material as THREE.Material).dispose();
    }
    this.root.removeFromParent();
  }
}

export function resolveWaterQuality(isSoftwareGl: boolean, isTouch: boolean): WaterQuality {
  try {
    const q = new URLSearchParams(window.location.search).get('water');
    if (q === 'low' || q === 'medium' || q === 'high' || q === 'ultra') return q;
  } catch {
    /* ignore */
  }
  if (isSoftwareGl) return 'low';
  if (isTouch) return 'medium';
  return 'high';
}
