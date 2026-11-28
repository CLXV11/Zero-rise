import * as THREE from 'three';

export interface WorldTextures {
  runway: THREE.CanvasTexture;
  apron: THREE.CanvasTexture;
  grass: THREE.CanvasTexture;
  terrainDetailNormal: THREE.CanvasTexture;
  terrainRockBump: THREE.CanvasTexture;
  asphaltNormal: THREE.CanvasTexture;
  asphaltRoughness: THREE.CanvasTexture;
  aircraftPanelNormal: THREE.CanvasTexture;
  aircraftPanelRoughness: THREE.CanvasTexture;
  airlinerBody: THREE.CanvasTexture;
  buildingFacade: THREE.CanvasTexture;
  buildingRoughness: THREE.CanvasTexture;
  buildingEmissive: THREE.CanvasTexture;
  carrierDeck: THREE.CanvasTexture;
  jetMetal: THREE.CanvasTexture;
  stealthRam: THREE.CanvasTexture;
  camoBlue: THREE.CanvasTexture;
  waterNormal: THREE.CanvasTexture;
  cloudPuff: THREE.CanvasTexture;
  hangarWingCrest: THREE.CanvasTexture;
  fullMoon: THREE.CanvasTexture;
}

/**
 * Tileable value noise (periodic lattice, quintic interpolation). Used for ground/asphalt relief so
 * the surface has irregular, natural micro-detail instead of a regular sine lattice, which reads as
 * a crawling cross-hatch moire pattern on runways and terrain.
 */
function makeTileNoise(cells: number, seed: number): (u: number, v: number) => number {
  let st = (seed * 2654435761) >>> 0;
  const lat = new Float32Array(cells * cells);
  for (let i = 0; i < lat.length; i++) {
    st = (st * 1664525 + 1013904223) >>> 0;
    lat[i] = st / 4294967296;
  }
  const q = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  return (u: number, v: number) => {
    const x = (((u % 1) + 1) % 1) * cells;
    const y = (((v % 1) + 1) % 1) * cells;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = q(x - x0);
    const fy = q(y - y0);
    const x1 = (x0 + 1) % cells;
    const y1 = (y0 + 1) % cells;
    const a = lat[y0 * cells + x0];
    const b = lat[y0 * cells + x1];
    const c = lat[y1 * cells + x0];
    const d = lat[y1 * cells + x1];
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
}

function makeNormalFromHeight(
  size: number,
  heightAt: (u: number, v: number) => number,
  strength: number,
  repeatX: number,
  repeatY: number,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d')!;
  const img = g.createImageData(size, size);
  const data = img.data;
  const h = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      h[y * size + x] = heightAt(x / size, v);
    }
  }

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = (h[y * size + xp] - h[y * size + xm]) * strength;
      const dy = (h[yp * size + x] - h[ym * size + x]) * strength;
      const inv = 1 / Math.hypot(-dx, -dy, 1.0);
      const idx = (y * size + x) * 4;
      data[idx] = Math.round(((-dx * inv) * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round(((-dy * inv) * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round(((1.0 * inv) * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function createProceduralTextures(maxAnisotropy: number): WorldTextures {
  // Deterministic PRNG for clean, repeatable surface detail
  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // 1. Weathered Tactical Runway Asphalt Texture (512x1024) with heavy tire touchdown skid marks & crisp markings
  const rc = document.createElement('canvas');
  rc.width = 512;
  rc.height = 1024;
  const rg = rc.getContext('2d')!;
  rg.fillStyle = '#12151c';
  rg.fillRect(0, 0, 512, 1024);

  // Fine asphalt aggregate grit + subtle concrete seam joints + longitudinal tar repairs
  for (let i = 0; i < 18000; i++) {
    const shade = 18 + Math.floor(rand() * 24);
    rg.fillStyle = `rgb(${shade},${shade + 2},${shade + 5})`;
    rg.fillRect(rand() * 512, rand() * 1024, 2, 2);
  }
  rg.strokeStyle = 'rgba(8, 10, 14, 0.42)';
  rg.lineWidth = 2;
  for (let y = 0; y < 1024; y += 64) {
    rg.beginPath();
    rg.moveTo(0, y);
    rg.lineTo(512, y);
    rg.stroke();
  }
  rg.strokeStyle = 'rgba(10, 12, 16, 0.35)';
  rg.lineWidth = 1.5;
  for (let i = 0; i < 18; i++) {
    const sx = 32 + rand() * 448;
    const sy = rand() * 900;
    rg.beginPath();
    rg.moveTo(sx, sy);
    rg.lineTo(sx + (rand() - 0.5) * 18, sy + 40 + rand() * 90);
    rg.stroke();
  }

  // Realistic layered tire skid marks & rubber buildup along wheel tracks + centerline wear
  for (let i = 0; i < 84; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const tx = 256 + side * (30 + (rand() - 0.5) * 38);
    const ty = rand() * 880;
    const len = 75 + rand() * 230;
    const alpha = 0.1 + rand() * 0.25;
    const grad = rg.createLinearGradient(tx, ty, tx, ty + len);
    grad.addColorStop(0, 'rgba(7, 9, 12, 0)');
    grad.addColorStop(0.18, `rgba(7, 9, 12, ${alpha})`);
    grad.addColorStop(0.7, `rgba(9, 11, 15, ${alpha * 0.72})`);
    grad.addColorStop(1, 'rgba(7, 9, 12, 0)');
    rg.fillStyle = grad;
    rg.fillRect(tx - 2.5, ty, 3 + rand() * 4.5, len);
  }
  // Broad heavy landing zone rubber darkening
  const rubberL = rg.createLinearGradient(168, 0, 234, 0);
  rubberL.addColorStop(0, 'rgba(8, 10, 14, 0)');
  rubberL.addColorStop(0.5, 'rgba(8, 10, 14, 0.52)');
  rubberL.addColorStop(1, 'rgba(8, 10, 14, 0)');
  rg.fillStyle = rubberL;
  rg.fillRect(168, 0, 66, 1024);

  const rubberR = rg.createLinearGradient(278, 0, 344, 0);
  rubberR.addColorStop(0, 'rgba(8, 10, 14, 0)');
  rubberR.addColorStop(0.5, 'rgba(8, 10, 14, 0.52)');
  rubberR.addColorStop(1, 'rgba(8, 10, 14, 0)');
  rg.fillStyle = rubberR;
  rg.fillRect(278, 0, 66, 1024);

  // Crisp edge lines, centerline dashes & weathered aiming markers
  rg.fillStyle = '#d4d8df';
  rg.fillRect(16, 0, 10, 1024);
  rg.fillRect(486, 0, 10, 1024);
  for (let y = 24; y < 1024; y += 128) {
    rg.fillRect(249, y, 14, 74);
  }
  // Subtle dirt/gravel shoulder along very edges
  rg.fillStyle = 'rgba(62, 56, 46, 0.45)';
  rg.fillRect(0, 0, 14, 1024);
  rg.fillRect(498, 0, 14, 1024);

  const runway = new THREE.CanvasTexture(rc);
  runway.colorSpace = THREE.SRGBColorSpace;
  runway.wrapS = runway.wrapT = THREE.RepeatWrapping;
  runway.anisotropy = maxAnisotropy;

  // 2. Deeper Concrete Apron Grid Texture (with expansion joints & subtle oil/tire stains)
  const ac = document.createElement('canvas');
  ac.width = 256;
  ac.height = 256;
  const ag = ac.getContext('2d')!;
  ag.fillStyle = '#404650';
  ag.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 3800; i++) {
    const v = 52 + Math.floor(rand() * 24);
    ag.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    ag.fillRect(rand() * 256, rand() * 256, 2, 2);
  }
  ag.strokeStyle = 'rgba(14,17,24,0.62)';
  ag.lineWidth = 2;
  for (let p = 0; p <= 256; p += 64) {
    ag.beginPath();
    ag.moveTo(p, 0);
    ag.lineTo(p, 256);
    ag.stroke();
    ag.beginPath();
    ag.moveTo(0, p);
    ag.lineTo(256, p);
    ag.stroke();
  }
  for (let i = 0; i < 10; i++) {
    const ox = rand() * 256;
    const oy = rand() * 256;
    const rad = 10 + rand() * 18;
    const og = ag.createRadialGradient(ox, oy, 1, ox, oy, rad);
    og.addColorStop(0, 'rgba(14, 17, 22, 0.26)');
    og.addColorStop(1, 'rgba(14, 17, 22, 0)');
    ag.fillStyle = og;
    ag.fillRect(ox - rad, oy - rad, rad * 2, rad * 2);
  }
  const apron = new THREE.CanvasTexture(ac);
  apron.colorSpace = THREE.SRGBColorSpace;
  apron.wrapS = apron.wrapT = THREE.RepeatWrapping;
  apron.anisotropy = maxAnisotropy;

  // 3. Lush Organic Meadow & Turf Terrain Albedo Detail Texture (512x512, smooth multi-octave grass grain)
  const gc = document.createElement('canvas');
  gc.width = 512;
  gc.height = 512;
  const gg = gc.getContext('2d')!;
  gg.fillStyle = '#aebf94';
  gg.fillRect(0, 0, 512, 512);
  // Soft organic turf sweeps (no blocky square blotches)
  for (let i = 0; i < 160; i++) {
    const bx = rand() * 512;
    const by = rand() * 512;
    const br = 24 + rand() * 54;
    const gShade = 158 + Math.floor(rand() * 48);
    const rShade = Math.round(gShade * 0.86);
    const bShade = Math.round(gShade * 0.72);
    const bg = gg.createRadialGradient(bx, by, 4, bx, by, br);
    bg.addColorStop(0, `rgba(${rShade}, ${gShade}, ${bShade}, 0.22)`);
    bg.addColorStop(1, `rgba(${rShade}, ${gShade}, ${bShade}, 0)`);
    gg.fillStyle = bg;
    gg.fillRect(bx - br, by - br, br * 2, br * 2);
  }
  // Fine directional grass blade micro-strokes for natural meadow texture at low altitude
  for (let i = 0; i < 11000; i++) {
    const gx = rand() * 512;
    const gy = rand() * 512;
    const gTone = 144 + Math.floor(rand() * 68);
    gg.strokeStyle = `rgba(${Math.round(gTone * 0.84)}, ${gTone}, ${Math.round(gTone * 0.68)}, 0.30)`;
    gg.lineWidth = 1.2;
    gg.beginPath();
    gg.moveTo(gx, gy);
    gg.lineTo(gx + (rand() - 0.5) * 3.2, gy - 2.5 - rand() * 4.5);
    gg.stroke();
  }
  const grass = new THREE.CanvasTexture(gc);
  grass.colorSpace = THREE.SRGBColorSpace;
  grass.wrapS = grass.wrapT = THREE.RepeatWrapping;
  grass.repeat.set(220, 220);
  grass.anisotropy = maxAnisotropy;

  // 3b. High-Frequency 512x512 Terrain Rock & Cliff Normal + Bump Maps (linear NoColorSpace)
  const tau = Math.PI * 2;
  const rkN1 = makeTileNoise(8, 11);
  const rkN2 = makeTileNoise(16, 23);
  const rkN3 = makeTileNoise(48, 37);
  const rkN4 = makeTileNoise(128, 41);
  const rockHeightAt = (u: number, v: number) => {
    const broad = (rkN1(u, v) - 0.5) * 0.5;
    const ridge = (1 - Math.abs(rkN2(u, v) * 2 - 1)) * 0.2 - 0.1;
    const detail = (rkN3(u, v) - 0.5) * 0.22 + (rkN4(u, v) - 0.5) * 0.1;
    return broad + ridge + detail;
  };
  const terrainDetailNormal = makeNormalFromHeight(512, rockHeightAt, 2.25, 340, 340, maxAnisotropy);

  const rockBumpCanvas = document.createElement('canvas');
  rockBumpCanvas.width = 512;
  rockBumpCanvas.height = 512;
  const rbg = rockBumpCanvas.getContext('2d')!;
  const rbImg = rbg.createImageData(512, 512);
  for (let y = 0; y < 512; y++) {
    const v = y / 512;
    for (let x = 0; x < 512; x++) {
      const val = THREE.MathUtils.clamp(Math.round((rockHeightAt(x / 512, v) * 0.65 + 0.5) * 255), 0, 255);
      const idx = (y * 512 + x) * 4;
      rbImg.data[idx] = val;
      rbImg.data[idx + 1] = val;
      rbImg.data[idx + 2] = val;
      rbImg.data[idx + 3] = 255;
    }
  }
  rbg.putImageData(rbImg, 0, 0);
  const terrainRockBump = new THREE.CanvasTexture(rockBumpCanvas);
  terrainRockBump.colorSpace = THREE.NoColorSpace;
  terrainRockBump.wrapS = terrainRockBump.wrapT = THREE.RepeatWrapping;
  terrainRockBump.repeat.set(340, 340);
  terrainRockBump.anisotropy = maxAnisotropy;

  // 3c. 512x512 Runway & Tarmac Micro-Grain Normal + Roughness Maps (roughness ~0.45 for wet specular glint)
  const asN1 = makeTileNoise(96, 51);
  const asN2 = makeTileNoise(192, 53);
  const asN3 = makeTileNoise(384, 59);
  const asphaltNormal = makeNormalFromHeight(
    512,
    (u, v) => {
      const grain = (asN1(u, v) - 0.5) * 0.36 + (asN2(u, v) - 0.5) * 0.24 + (asN3(u, v) - 0.5) * 0.12;
      const crack =
        Math.exp(-Math.pow(Math.sin(tau * (u * 3 + Math.sin(tau * v * 2) * 0.15)), 2) * 180) * -0.22;
      const seam = Math.exp(-Math.pow(((v * 6) % 1) - 0.5, 2) * 320) * -0.34;
      return grain + crack + seam;
    },
    1.65,
    8,
    180,
    maxAnisotropy
  );

  const arc = document.createElement('canvas');
  arc.width = 512;
  arc.height = 512;
  const arg = arc.getContext('2d')!;
  arg.fillStyle = '#737373'; // ~0.45 base asphalt roughness
  arg.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 14000; i++) {
    const shade = 88 + Math.floor(rand() * 64);
    arg.fillStyle = `rgb(${shade},${shade},${shade})`;
    arg.fillRect(rand() * 512, rand() * 512, 2, 2);
  }
  // Damp tire-polished runway tracks (darker roughness = glossier reflections)
  for (const laneX of [190, 322]) {
    const lg = arg.createLinearGradient(laneX - 42, 0, laneX + 42, 0);
    lg.addColorStop(0, 'rgba(65,65,65,0)');
    lg.addColorStop(0.5, 'rgba(54,54,54,0.65)');
    lg.addColorStop(1, 'rgba(65,65,65,0)');
    arg.fillStyle = lg;
    arg.fillRect(laneX - 42, 0, 84, 512);
  }
  arg.strokeStyle = 'rgba(210,210,210,0.45)';
  arg.lineWidth = 2;
  for (let y = 0; y < 512; y += 64) {
    arg.beginPath();
    arg.moveTo(0, y);
    arg.lineTo(512, y);
    arg.stroke();
  }
  const asphaltRoughness = new THREE.CanvasTexture(arc);
  asphaltRoughness.colorSpace = THREE.NoColorSpace;
  asphaltRoughness.wrapS = asphaltRoughness.wrapT = THREE.RepeatWrapping;
  asphaltRoughness.repeat.set(1, 3400 / 72);
  asphaltRoughness.anisotropy = maxAnisotropy;

  // 3d. 512x512 Aircraft Aluminum Skin Panel-Line, Access Hatch & Flush Rivet Normal + Roughness Maps
  const aircraftPanelNormal = makeNormalFromHeight(
    512,
    (u, v) => {
      const gx = (u * 8) % 1;
      const gy = (v * 8) % 1;
      const seamX = Math.exp(-Math.pow(Math.min(gx, 1 - gx) * 64, 2));
      const seamY = Math.exp(-Math.pow(Math.min(gy, 1 - gy) * 64, 2));
      const seam = -0.55 * Math.max(seamX, seamY);
      // Flush rivet dot pattern along panel borders
      const rivetSpacing = (u * 64) % 1;
      const nearBorder = Math.min(gy, 1 - gy) < 0.08 ? 1 : 0;
      const rivet = nearBorder * Math.exp(-Math.pow((rivetSpacing - 0.5) * 6, 2)) * 0.24;
      const grain = Math.sin(tau * (u * 37 + v * 11)) * 0.03;
      return seam + rivet + grain;
    },
    1.9,
    2,
    2,
    maxAnisotropy
  );

  const aprc = document.createElement('canvas');
  aprc.width = 512;
  aprc.height = 512;
  const aprg = aprc.getContext('2d')!;
  aprg.fillStyle = '#404040'; // ~0.25 sleek aerospace roughness
  aprg.fillRect(0, 0, 512, 512);
  for (let py = 0; py < 512; py += 64) {
    for (let px = 0; px < 512; px += 64) {
      const v = 54 + Math.floor(rand() * 26);
      aprg.fillStyle = `rgb(${v},${v},${v})`;
      aprg.fillRect(px + 2, py + 2, 60, 60);
    }
  }
  aprg.strokeStyle = '#9e9e9e';
  aprg.lineWidth = 2;
  for (let p = 0; p < 512; p += 64) {
    aprg.beginPath();
    aprg.moveTo(p, 0);
    aprg.lineTo(p, 512);
    aprg.stroke();
    aprg.beginPath();
    aprg.moveTo(0, p);
    aprg.lineTo(512, p);
    aprg.stroke();
  }
  const aircraftPanelRoughness = new THREE.CanvasTexture(aprc);
  aircraftPanelRoughness.colorSpace = THREE.NoColorSpace;
  aircraftPanelRoughness.wrapS = aircraftPanelRoughness.wrapT = THREE.RepeatWrapping;
  aircraftPanelRoughness.repeat.set(2, 2);
  aircraftPanelRoughness.anisotropy = maxAnisotropy;

  // 4. Airliner Fuselage Texture (crisp windows + navy/amber cheatline)
  const bc = document.createElement('canvas');
  bc.width = 512;
  bc.height = 128;
  const bg = bc.getContext('2d')!;
  bg.fillStyle = '#e8edf2';
  bg.fillRect(0, 0, 512, 128);
  bg.fillStyle = '#94a3b8';
  bg.fillRect(0, 82, 512, 46);
  bg.fillStyle = '#172554';
  bg.fillRect(0, 68, 512, 8);
  bg.fillStyle = '#d97706';
  bg.fillRect(0, 76, 512, 3);
  bg.fillStyle = '#0f172a';
  for (let x = 24; x < 488; x += 14) {
    bg.beginPath();
    bg.roundRect(x, 42, 7, 11, 3);
    bg.fill();
  }
  const airlinerBody = new THREE.CanvasTexture(bc);
  airlinerBody.colorSpace = THREE.SRGBColorSpace;
  airlinerBody.anisotropy = maxAnisotropy;

  // 5. Sharp Glass Skyscraper Curtain-Wall Facade + Paired Roughness & Interior Emissive Maps
  const fc = document.createElement('canvas');
  fc.width = 512;
  fc.height = 1024;
  const fg = fc.getContext('2d')!;

  const frc = document.createElement('canvas');
  frc.width = 512;
  frc.height = 1024;
  const frg = frc.getContext('2d')!;

  const fec = document.createElement('canvas');
  fec.width = 512;
  fec.height = 1024;
  const feg = fec.getContext('2d')!;

  fg.fillStyle = '#141c2b';
  fg.fillRect(0, 0, 512, 1024);
  frg.fillStyle = '#d8d8d8'; // matte concrete/aluminum mullions (roughness ~0.85)
  frg.fillRect(0, 0, 512, 1024);
  feg.fillStyle = '#000000';
  feg.fillRect(0, 0, 512, 1024);

  for (let y = 8; y < 1014; y += 32) {
    // Structural spandrel band between floors
    fg.fillStyle = '#1d283b';
    fg.fillRect(0, y + 22, 512, 8);
    frg.fillStyle = '#999999';
    frg.fillRect(0, y + 22, 512, 8);

    for (let x = 8; x < 504; x += 32) {
      const r = rand();
      const litWarm = r > 0.78;
      const skyBlue = !litWarm && r > 0.36;

      // Specular glass gradient inside each window pane
      const wg = fg.createLinearGradient(x, y, x + 24, y + 20);
      if (litWarm) {
        wg.addColorStop(0, '#b9935a');
        wg.addColorStop(1, '#6f5530');
      } else if (skyBlue) {
        wg.addColorStop(0, '#456882');
        wg.addColorStop(1, '#1f3649');
      } else {
        wg.addColorStop(0, '#273547');
        wg.addColorStop(1, '#121a26');
      }
      fg.fillStyle = wg;
      fg.fillRect(x, y, 24, 20);

      // Subtle vertical window mullion sheen highlight
      fg.fillStyle = 'rgba(200, 228, 255, 0.16)';
      fg.fillRect(x + 2, y + 2, 4, 16);

      // Mirror-smooth roughness (~0.10) on glass panes for crisp sun & sky glints
      frg.fillStyle = '#1a1a1a';
      frg.fillRect(x, y, 24, 20);

      // Selective interior warm office lights for dusk/night depth
      if (litWarm) {
        feg.fillStyle = r > 0.89 ? '#ffdca0' : '#b88642';
        feg.fillRect(x + 2, y + 2, 20, 16);
      } else if (r > 0.64) {
        feg.fillStyle = '#244763';
        feg.fillRect(x + 2, y + 2, 20, 16);
      }
    }
  }
  const buildingFacade = new THREE.CanvasTexture(fc);
  buildingFacade.colorSpace = THREE.SRGBColorSpace;
  buildingFacade.wrapS = buildingFacade.wrapT = THREE.RepeatWrapping;
  buildingFacade.anisotropy = maxAnisotropy;

  const buildingRoughness = new THREE.CanvasTexture(frc);
  buildingRoughness.colorSpace = THREE.NoColorSpace;
  buildingRoughness.wrapS = buildingRoughness.wrapT = THREE.RepeatWrapping;
  buildingRoughness.anisotropy = maxAnisotropy;

  const buildingEmissive = new THREE.CanvasTexture(fec);
  buildingEmissive.colorSpace = THREE.SRGBColorSpace;
  buildingEmissive.wrapS = buildingEmissive.wrapT = THREE.RepeatWrapping;
  buildingEmissive.anisotropy = maxAnisotropy;

  // 6. Aircraft Carrier Flight Deck Texture (dark non-skid steel + tire tracks + crisp deck markings)
  const cc = document.createElement('canvas');
  cc.width = 256;
  cc.height = 512;
  const cg = cc.getContext('2d')!;
  cg.fillStyle = '#252c37';
  cg.fillRect(0, 0, 256, 512);
  for (let i = 0; i < 3400; i++) {
    const v = 32 + Math.floor(rand() * 18);
    cg.fillStyle = `rgb(${v},${v + 3},${v + 8})`;
    cg.fillRect(rand() * 256, rand() * 512, 2, 2);
  }
  cg.fillStyle = 'rgba(8, 10, 14, 0.35)';
  cg.fillRect(96, 20, 64, 420);
  cg.fillStyle = '#eab308';
  cg.fillRect(10, 0, 5, 512);
  cg.fillRect(241, 0, 5, 512);
  cg.fillStyle = '#e2e8f0';
  for (let y = 16; y < 512; y += 64) {
    cg.fillRect(124, y, 8, 36);
  }
  cg.fillStyle = '#dc2626';
  cg.fillRect(30, 0, 4, 512);
  const carrierDeck = new THREE.CanvasTexture(cc);
  carrierDeck.colorSpace = THREE.SRGBColorSpace;
  carrierDeck.anisotropy = maxAnisotropy;

  // 7. Aerospace Jet Metal Panel-Line & Rivet Texture
  const jc = document.createElement('canvas');
  jc.width = 256;
  jc.height = 256;
  const jg = jc.getContext('2d')!;
  jg.fillStyle = '#8b95a5';
  jg.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 1200; i++) {
    const v = 122 + Math.floor(rand() * 22);
    jg.fillStyle = `rgba(${v},${v + 4},${v + 9},0.26)`;
    jg.fillRect(rand() * 256, rand() * 256, 4, 4);
  }
  jg.strokeStyle = 'rgba(26,34,48,0.52)';
  jg.lineWidth = 1.5;
  for (let p = 0; p < 256; p += 32) {
    jg.beginPath();
    jg.moveTo(p, 0);
    jg.lineTo(p, 256);
    jg.stroke();
    jg.beginPath();
    jg.moveTo(0, p);
    jg.lineTo(256, p);
    jg.stroke();
  }
  jg.fillStyle = 'rgba(51,65,85,0.42)';
  jg.fillRect(42, 42, 22, 18);
  jg.fillRect(172, 138, 28, 16);
  const jetMetal = new THREE.CanvasTexture(jc);
  jetMetal.colorSpace = THREE.SRGBColorSpace;
  jetMetal.wrapS = jetMetal.wrapT = THREE.RepeatWrapping;
  jetMetal.repeat.set(2, 2);
  jetMetal.anisotropy = maxAnisotropy;

  // 8. Dark Stealth RAM Coating Texture
  const sc = document.createElement('canvas');
  sc.width = 256;
  sc.height = 256;
  const sg = sc.getContext('2d')!;
  sg.fillStyle = '#252b35';
  sg.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 1200; i++) {
    const v = 30 + Math.floor(rand() * 18);
    sg.fillStyle = `rgba(${v},${v + 3},${v + 7},0.45)`;
    sg.fillRect(rand() * 256, rand() * 256, 3, 3);
  }
  sg.strokeStyle = 'rgba(71,85,105,0.45)';
  sg.lineWidth = 2;
  for (let y = 16; y < 256; y += 64) {
    sg.beginPath();
    for (let x = 0; x <= 256; x += 32) {
      sg.lineTo(x, y + (x % 64 === 0 ? -7 : 7));
    }
    sg.stroke();
  }
  const stealthRam = new THREE.CanvasTexture(sc);
  stealthRam.colorSpace = THREE.SRGBColorSpace;
  stealthRam.wrapS = stealthRam.wrapT = THREE.RepeatWrapping;
  stealthRam.repeat.set(2, 2);
  stealthRam.anisotropy = maxAnisotropy;

  // 9. Splinter Camo Blue Texture (Su-35S Flanker-E)
  const cmc = document.createElement('canvas');
  cmc.width = 256;
  cmc.height = 256;
  const cmg = cmc.getContext('2d')!;
  cmg.fillStyle = '#4e6f8c';
  cmg.fillRect(0, 0, 256, 256);
  cmg.fillStyle = '#36485c';
  cmg.beginPath();
  cmg.moveTo(0, 40);
  cmg.lineTo(130, 0);
  cmg.lineTo(180, 110);
  cmg.lineTo(40, 150);
  cmg.closePath();
  cmg.fill();
  cmg.fillStyle = '#6f95b5';
  cmg.beginPath();
  cmg.moveTo(140, 120);
  cmg.lineTo(256, 90);
  cmg.lineTo(256, 230);
  cmg.lineTo(110, 256);
  cmg.closePath();
  cmg.fill();
  cmg.strokeStyle = 'rgba(15,23,42,0.32)';
  cmg.lineWidth = 1.5;
  for (let p = 0; p < 256; p += 32) {
    cmg.beginPath();
    cmg.moveTo(p, 0);
    cmg.lineTo(p, 256);
    cmg.stroke();
  }
  const camoBlue = new THREE.CanvasTexture(cmc);
  camoBlue.colorSpace = THREE.SRGBColorSpace;
  camoBlue.wrapS = camoBlue.wrapT = THREE.RepeatWrapping;
  camoBlue.anisotropy = maxAnisotropy;

  // 10. Multi-Octave Tangent-Space Ocean Swell & Ripple Normal Map (linear NoColorSpace)
  const waterNormal = makeNormalFromHeight(
    256,
    (u, v) =>
      Math.sin(tau * (u * 3 + v * 2)) * 0.28 +
      Math.cos(tau * (u * 6 - v * 4)) * 0.2 +
      Math.sin(tau * (u * 11 + v * 9)) * 0.11 +
      Math.cos(tau * (u * 17 - v * 15)) * 0.06 +
      Math.cos(tau * (v * 4 - u * 2)) * 0.22,
    1.38,
    78,
    132,
    maxAnisotropy
  );

  // 11. Soft Volumetric-Style Cumulus Cloud Puff Billboard Texture (radial multi-lobe density)
  const clc = document.createElement('canvas');
  clc.width = 256;
  clc.height = 256;
  const clg = clc.getContext('2d')!;
  clg.clearRect(0, 0, 256, 256);
  const lobes: [number, number, number, number][] = [
    [128, 128, 102, 0.58],
    [88, 134, 70, 0.44],
    [168, 132, 72, 0.44],
    [128, 92, 66, 0.48],
    [104, 108, 54, 0.36],
    [152, 110, 52, 0.36],
    [128, 148, 76, 0.34],
  ];
  for (const [lx, ly, lr, la] of lobes) {
    const cgGrad = clg.createRadialGradient(lx, ly, lr * 0.08, lx, ly, lr);
    cgGrad.addColorStop(0, `rgba(255, 255, 255, ${la})`);
    cgGrad.addColorStop(0.55, `rgba(246, 250, 255, ${la * 0.62})`);
    cgGrad.addColorStop(1, 'rgba(235, 244, 255, 0)');
    clg.fillStyle = cgGrad;
    clg.beginPath();
    clg.arc(lx, ly, lr, 0, Math.PI * 2);
    clg.fill();
  }
  const cloudPuff = new THREE.CanvasTexture(clc);
  cloudPuff.colorSpace = THREE.SRGBColorSpace;
  cloudPuff.anisotropy = maxAnisotropy;

  // 12. Military Hangar Facade Winged Crest Banner (silver winged blade insignia on dark matte steel)
  const hbc = document.createElement('canvas');
  hbc.width = 512;
  hbc.height = 512;
  const hbg = hbc.getContext('2d')!;
  hbg.fillStyle = '#0c1018';
  hbg.fillRect(0, 0, 512, 512);
  hbg.strokeStyle = 'rgba(148, 163, 184, 0.22)';
  hbg.lineWidth = 4;
  hbg.strokeRect(14, 14, 484, 484);

  hbg.save();
  hbg.translate(256, 256);
  for (const side of [-1, 1]) {
    hbg.save();
    hbg.scale(side, 1);
    const feathers = [
      [18, -42, 155, -118, 218, -76, 128, -50, 26, -22],
      [20, -18, 174, -52, 206, -18, 134, -4, 26, 8],
      [20, 14, 158, 16, 182, 42, 118, 44, 24, 30],
      [18, 38, 130, 68, 142, 92, 88, 84, 18, 54],
      [14, 62, 96, 106, 106, 130, 62, 110, 14, 74],
    ];
    for (const [x1, y1, cx1, cy1, x2, y2, cx2, cy2, x3, y3] of feathers) {
      hbg.beginPath();
      hbg.moveTo(x1, y1);
      hbg.quadraticCurveTo(cx1, cy1, x2, y2);
      hbg.quadraticCurveTo(cx2, cy2, x3, y3);
      hbg.closePath();
      const wg = hbg.createLinearGradient(x1, y1, x2, y2);
      wg.addColorStop(0, '#f8fafc');
      wg.addColorStop(0.55, '#cbd5e1');
      wg.addColorStop(1, '#64748b');
      hbg.fillStyle = wg;
      hbg.fill();
    }
    hbg.restore();
  }
  hbg.beginPath();
  hbg.moveTo(0, 178);
  hbg.lineTo(18, 36);
  hbg.lineTo(26, -30);
  hbg.lineTo(66, -38);
  hbg.lineTo(66, -54);
  hbg.lineTo(20, -54);
  hbg.lineTo(16, -104);
  hbg.lineTo(30, -110);
  hbg.lineTo(0, -142);
  hbg.lineTo(-30, -110);
  hbg.lineTo(-16, -104);
  hbg.lineTo(-20, -54);
  hbg.lineTo(-66, -54);
  hbg.lineTo(-66, -38);
  hbg.lineTo(-26, -30);
  hbg.lineTo(-18, 36);
  hbg.closePath();
  hbg.fillStyle = '#f1f5f9';
  hbg.fill();
  hbg.restore();
  const hangarWingCrest = new THREE.CanvasTexture(hbc);
  hangarWingCrest.colorSpace = THREE.SRGBColorSpace;
  hangarWingCrest.anisotropy = maxAnisotropy;

  // 13. Full Moon Textured Disc (soft lunar maria & silver-white luminescence)
  const mc = document.createElement('canvas');
  mc.width = 256;
  mc.height = 256;
  const mg = mc.getContext('2d')!;
  mg.clearRect(0, 0, 256, 256);
  const outerHalo = mg.createRadialGradient(128, 128, 52, 128, 128, 126);
  outerHalo.addColorStop(0, 'rgba(235, 244, 255, 0.55)');
  outerHalo.addColorStop(0.45, 'rgba(203, 222, 248, 0.16)');
  outerHalo.addColorStop(1, 'rgba(180, 208, 245, 0)');
  mg.fillStyle = outerHalo;
  mg.fillRect(0, 0, 256, 256);

  mg.save();
  mg.beginPath();
  mg.arc(128, 128, 66, 0, Math.PI * 2);
  mg.clip();
  const moonGrad = mg.createRadialGradient(112, 108, 10, 128, 128, 72);
  moonGrad.addColorStop(0, '#ffffff');
  moonGrad.addColorStop(0.65, '#e8eef7');
  moonGrad.addColorStop(1, '#bcc9db');
  mg.fillStyle = moonGrad;
  mg.fillRect(58, 58, 140, 140);

  // Realistic lunar maria & craters
  const maria: [number, number, number, number][] = [
    [104, 106, 22, 0.22],
    [142, 96, 18, 0.20],
    [146, 134, 24, 0.18],
    [116, 144, 15, 0.16],
    [92, 128, 12, 0.14],
    [130, 118, 11, 0.12],
  ];
  for (const [mx, my, mr, ma] of maria) {
    const cg = mg.createRadialGradient(mx, my, 2, mx, my, mr);
    cg.addColorStop(0, `rgba(118, 134, 158, ${ma})`);
    cg.addColorStop(1, 'rgba(118, 134, 158, 0)');
    mg.fillStyle = cg;
    mg.beginPath();
    mg.arc(mx, my, mr, 0, Math.PI * 2);
    mg.fill();
  }
  mg.restore();
  const fullMoon = new THREE.CanvasTexture(mc);
  fullMoon.colorSpace = THREE.SRGBColorSpace;
  fullMoon.anisotropy = maxAnisotropy;

  return {
    runway,
    apron,
    grass,
    terrainDetailNormal,
    terrainRockBump,
    asphaltNormal,
    asphaltRoughness,
    aircraftPanelNormal,
    aircraftPanelRoughness,
    airlinerBody,
    buildingFacade,
    buildingRoughness,
    buildingEmissive,
    carrierDeck,
    jetMetal,
    stealthRam,
    camoBlue,
    waterNormal,
    cloudPuff,
    hangarWingCrest,
    fullMoon,
  };
}
