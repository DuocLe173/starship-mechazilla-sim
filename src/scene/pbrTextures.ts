import * as THREE from 'three';

export interface PBRTextureSet {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  normalMap?: THREE.CanvasTexture;
}

export type RealPBRSlug =
  | 'brushed_concrete_03'
  | 'metal_plate_02'
  | 'corrugated_iron_02'
  | 'box_profile_metal_sheet'
  | 'aerial_asphalt_01';

export interface RealPBRTextureSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
  aoMap: THREE.Texture;
}

let cachedSteel304L: PBRTextureSet | null = null;
let cachedTPSTiles: PBRTextureSet | null = null;
let cachedGalvanizedSteel: PBRTextureSet | null = null;
let cachedConcreteFormwork: PBRTextureSet | null = null;
let cachedSolarArray: PBRTextureSet | null = null;

const baseTextureCache = new Map<string, THREE.Texture>();
const baseTextureLoaded = new Set<string>();
const baseTextureClones = new Map<string, Set<THREE.Texture>>();
const realPBRCache = new Map<string, RealPBRTextureSet>();
let sharedTextureLoader: THREE.TextureLoader | null = null;

/** Deterministic pseudo-random helper in [0, 1) */
function hash2(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function configureTexture(
  canvas: HTMLCanvasElement,
  repeatX: number,
  repeatY: number,
  isColor: boolean,
  anisotropy = 4,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Synthesizes a seamless OpenGL (+Y) tangent-space normal map canvas from a grayscale height/bump canvas
 * using a 3x3 Sobel filter, optionally blending per-pixel micro-tilt offsets.
 */
function buildNormalCanvasFromBump(
  bumpCanvas: HTMLCanvasElement,
  strength: number,
  tiltCanvas?: HTMLCanvasElement,
): HTMLCanvasElement {
  const size = bumpCanvas.width;
  const outCanvas = document.createElement('canvas');
  outCanvas.width = size;
  outCanvas.height = size;
  const outCtx = outCanvas.getContext('2d');
  const bumpCtx = bumpCanvas.getContext('2d');
  if (!outCtx || !bumpCtx) return outCanvas;

  const src = bumpCtx.getImageData(0, 0, size, size).data;
  const tiltData = tiltCanvas?.getContext('2d')?.getImageData(0, 0, size, size).data;
  const dstImg = outCtx.createImageData(size, size);
  const dst = dstImg.data;
  const mask = size - 1;
  const isPow2 = (size & mask) === 0;

  const sampleH = (x: number, y: number): number => {
    const wx = isPow2 ? x & mask : ((x % size) + size) % size;
    const wy = isPow2 ? y & mask : ((y % size) + size) % size;
    return src[(wy * size + wx) * 4] / 255;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = sampleH(x - 1, y - 1);
      const t = sampleH(x, y - 1);
      const tr = sampleH(x + 1, y - 1);
      const l = sampleH(x - 1, y);
      const r = sampleH(x + 1, y);
      const bl = sampleH(x - 1, y + 1);
      const b = sampleH(x, y + 1);
      const br = sampleH(x + 1, y + 1);

      const dX = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dY = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;

      let nx = -dX;
      let ny = dY; // OpenGL +Y up
      let nz = 1.0;

      const idx = (y * size + x) * 4;
      if (tiltData) {
        // Encoded micro-angle per-tile normal tilt in RG channels around 128
        nx += (tiltData[idx] - 128) / 255;
        ny += (tiltData[idx + 1] - 128) / 255;
      }

      const invLen = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      dst[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }

  outCtx.putImageData(dstImg, 0, 0);
  return outCanvas;
}

/**
 * Loads and caches a single shared base THREE.Texture per URL so every repeat
 * variant shares the exact same underlying THREE.Source (HTMLImageElement).
 * Marks any pending clones with `needsUpdate = true` ONCE upon image load
 * (zero premature WebGL upload warnings).
 */
function getBaseTexture(url: string, isColor: boolean): THREE.Texture {
  const existing = baseTextureCache.get(url);
  if (existing) return existing;

  if (!sharedTextureLoader) {
    sharedTextureLoader = new THREE.TextureLoader();
  }

  const tex = sharedTextureLoader.load(url, () => {
    baseTextureLoaded.add(url);
    const clones = baseTextureClones.get(url);
    if (clones) {
      for (const cloned of clones) {
        cloned.needsUpdate = true;
      }
      clones.clear();
      baseTextureClones.delete(url);
    }
  });

  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 1);
  tex.anisotropy = 4;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;

  baseTextureCache.set(url, tex);
  return tex;
}

/**
 * Clones a cached base texture with custom UV repeat while sharing the exact
 * same underlying THREE.Source image buffer in GPU memory.
 */
function cloneWithRepeat(
  baseTex: THREE.Texture,
  url: string,
  repeatX: number,
  repeatY: number,
): THREE.Texture {
  const cloned = baseTex.clone();
  cloned.wrapS = THREE.RepeatWrapping;
  cloned.wrapT = THREE.RepeatWrapping;
  cloned.repeat.set(repeatX, repeatY);
  cloned.anisotropy = 4;

  if (baseTextureLoaded.has(url)) {
    cloned.needsUpdate = true;
  } else {
    // Texture.clone() bumps version to 1; reset to 0 until the shared image finishes loading
    cloned.version = 0;
    let pending = baseTextureClones.get(url);
    if (!pending) {
      pending = new Set<THREE.Texture>();
      baseTextureClones.set(url, pending);
    }
    pending.add(cloned);
  }
  return cloned;
}

/**
 * Non-blocking cached loader for real Poly Haven CC0 PBR texture sets in `/assets/pbr/<slug>/`.
 * - `diffuse.jpg`: sRGB color map
 * - `nor_gl.jpg`: OpenGL (+Y) linear normal map
 * - `arm.jpg`: linear packed R=AO, G=Roughness, B=Metalness (shared for `roughnessMap` & `aoMap`)
 * - Shares a single downloaded image source per URL across all repeat variants.
 */
export function getRealPBRTextures(
  slug: RealPBRSlug,
  repeatX = 1,
  repeatY = 1,
): RealPBRTextureSet | null {
  if (typeof window === 'undefined') return null;

  const key = `${slug}:${repeatX}:${repeatY}`;
  const existing = realPBRCache.get(key);
  if (existing) return existing;

  const base = `/assets/pbr/${slug}`;
  const diffuseUrl = `${base}/diffuse.jpg`;
  const normalUrl = `${base}/nor_gl.jpg`;
  const armUrl = `${base}/arm.jpg`;

  const baseMap = getBaseTexture(diffuseUrl, true);
  const baseNormal = getBaseTexture(normalUrl, false);
  const baseArm = getBaseTexture(armUrl, false);

  const isUnitRepeat = repeatX === 1 && repeatY === 1;
  const map = isUnitRepeat ? baseMap : cloneWithRepeat(baseMap, diffuseUrl, repeatX, repeatY);
  const normalMap = isUnitRepeat
    ? baseNormal
    : cloneWithRepeat(baseNormal, normalUrl, repeatX, repeatY);
  const arm = isUnitRepeat ? baseArm : cloneWithRepeat(baseArm, armUrl, repeatX, repeatY);

  const set: RealPBRTextureSet = {
    map,
    normalMap,
    roughnessMap: arm,
    aoMap: arm,
  };
  realPBRCache.set(key, set);
  return set;
}

/**
 * Lazily-initialized, cached 1024x1024 PBR texture set for SpaceX 304L welded stainless steel:
 * - 16 crisp circumferential welded steel ring courses with realistic bluish/amber heat-affected weld zones (HAZ)
 * - Subtle cold-rolled oil-canning sheen & panel-to-panel albedo/roughness variation
 * - Fine circumferential brushed-metal micro-grain & subtle flush inspection port hatches
 * - Sobel-synthesized OpenGL normalMap + bumpMap + calibrated roughnessMap for realistic sunlight & HDRI glints
 */
export function getSteel304LTextures(): PBRTextureSet | null {
  if (cachedSteel304L) return cachedSteel304L;
  if (typeof document === 'undefined') return null;

  const size = 1024;
  const ringStep = 64; // 16 crisp horizontal stainless steel rings per 1024px tile

  const colCanvas = document.createElement('canvas');
  colCanvas.width = size;
  colCanvas.height = size;
  const colCtx = colCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bumpCtx = bumpCanvas.getContext('2d');

  if (!colCtx || !roughCtx || !bumpCtx) return null;

  // Balanced medium-silver 304L cold-rolled stainless steel (reflects environment without chalky washout)
  colCtx.fillStyle = '#b4bec9';
  colCtx.fillRect(0, 0, size, size);

  // Calibrated base roughness (darker rgb(130..165) so metallic specular reflections glide smoothly across curved hull)
  roughCtx.fillStyle = 'rgb(148, 148, 148)';
  roughCtx.fillRect(0, 0, size, size);

  // Neutral bump baseline
  bumpCtx.fillStyle = 'rgb(128, 128, 128)';
  bumpCtx.fillRect(0, 0, size, size);

  const rings = size / ringStep;
  const colsPerRing = 8;
  const colW = size / colsPerRing;

  // 1. Per-ring rolled-sheet sheen variation, oil-canning wave undulations, and subtle vertical welds
  for (let r = 0; r < rings; r++) {
    const y0 = r * ringStep;
    const ringToneShift = (hash2(r, 3.1) - 0.5) * 12;
    const ringRoughShift = (hash2(r, 17.9) - 0.5) * 14;
    const xOffset = (r % 2) * (colW * 0.5);

    for (let c = -1; c <= colsPerRing; c++) {
      const px = c * colW + xOffset;
      const wrappedC = ((c % colsPerRing) + colsPerRing) % colsPerRing;
      const panelDelta = (hash2(wrappedC + 11, r + 7) - 0.5) * 10 + ringToneShift;

      const baseC = Math.round(184 + panelDelta);
      const cr = Math.min(206, Math.max(152, baseC - 4));
      const cg = Math.min(212, Math.max(158, baseC + 2));
      const cb = Math.min(220, Math.max(166, baseC + 10));
      colCtx.fillStyle = `rgb(${cr}, ${cg}, ${cb})`;
      colCtx.fillRect(px, y0, colW + 1, ringStep);

      // Subtle vertical oil-canning sheen gradient inside each rolled ring sheet
      const oilGrad = colCtx.createLinearGradient(0, y0, 0, y0 + ringStep);
      oilGrad.addColorStop(0.0, 'rgba(108, 120, 134, 0.07)');
      oilGrad.addColorStop(0.28, 'rgba(235, 242, 250, 0.045)');
      oilGrad.addColorStop(0.54, 'rgba(102, 114, 128, 0.035)');
      oilGrad.addColorStop(0.82, 'rgba(235, 242, 250, 0.04)');
      oilGrad.addColorStop(1.0, 'rgba(108, 120, 134, 0.07)');
      colCtx.fillStyle = oilGrad;
      colCtx.fillRect(px, y0, colW + 1, ringStep);

      // Subtle cold-rolled oil-canning height pillowing in bump map
      const bumpOil = bumpCtx.createLinearGradient(0, y0, 0, y0 + ringStep);
      bumpOil.addColorStop(0.0, 'rgba(118, 118, 118, 0.4)');
      bumpOil.addColorStop(0.5, 'rgba(138, 138, 138, 0.4)');
      bumpOil.addColorStop(1.0, 'rgba(118, 118, 118, 0.4)');
      bumpCtx.fillStyle = bumpOil;
      bumpCtx.fillRect(px, y0, colW + 1, ringStep);

      // Panel-to-panel roughness contrast strictly calibrated in rgb(130..165)
      const roughVal = Math.min(
        165,
        Math.max(130, Math.round(146 + ringRoughShift + (hash2(wrappedC + 31, r + 19) - 0.5) * 20)),
      );
      roughCtx.fillStyle = `rgb(${roughVal}, ${roughVal}, ${roughVal})`;
      roughCtx.fillRect(px, y0, colW + 1, ringStep);

      // Dramatically softened vertical sheet seam (no harsh dark brick/tile grid look)
      colCtx.fillStyle = 'rgba(105, 115, 128, 0.11)';
      colCtx.fillRect(px - 0.75, y0, 1.5, ringStep);
      colCtx.fillStyle = 'rgba(138, 124, 104, 0.05)';
      colCtx.fillRect(px - 2.5, y0, 5, ringStep);

      bumpCtx.fillStyle = 'rgb(122, 122, 122)';
      bumpCtx.fillRect(px - 1.2, y0, 2.4, ringStep);
      bumpCtx.fillStyle = 'rgb(138, 138, 138)';
      bumpCtx.fillRect(px - 0.5, y0, 1, ringStep);

      roughCtx.fillStyle = 'rgba(176, 176, 176, 0.32)';
      roughCtx.fillRect(px - 1.5, y0, 3, ringStep);
    }
  }

  // 2. Fine circumferential brushed stainless micro-grain (anisotropic horizontal streaks)
  for (let i = 0; i < 4800; i++) {
    const y = Math.floor(hash2(i, 1.7) * size);
    const x = Math.floor(hash2(i, 4.3) * size);
    const len = 28 + Math.floor(hash2(i, 9.1) * 165);
    const bright = hash2(i, 13.7) > 0.5;

    colCtx.fillStyle = bright ? 'rgba(245, 250, 255, 0.045)' : 'rgba(78, 90, 106, 0.045)';
    colCtx.fillRect(x, y, len, 1);
    if (x + len > size) colCtx.fillRect(x - size, y, len, 1);

    const bVal = bright ? 135 : 121;
    bumpCtx.fillStyle = `rgba(${bVal}, ${bVal}, ${bVal}, 0.38)`;
    bumpCtx.fillRect(x, y, len, 1);
    if (x + len > size) bumpCtx.fillRect(x - size, y, len, 1);

    const rVal = bright ? 128 : 164;
    roughCtx.fillStyle = `rgba(${rVal}, ${rVal}, ${rVal}, 0.24)`;
    roughCtx.fillRect(x, y, len, 1);
    if (x + len > size) roughCtx.fillRect(x - size, y, len, 1);
  }

  // 3. Circumferential horizontal ring weld seams with authentic bluish-violet & straw-amber HAZ
  for (let r = 0; r < rings; r++) {
    const wy = r * ringStep;

    const drawHAZBand = (centerY: number) => {
      const hazGrad = colCtx.createLinearGradient(0, centerY - 8, 0, centerY + 8);
      hazGrad.addColorStop(0.0, 'rgba(104, 114, 126, 0.0)');
      hazGrad.addColorStop(0.22, 'rgba(150, 128, 98, 0.18)'); // straw-amber outer heat tint
      hazGrad.addColorStop(0.38, 'rgba(88, 102, 134, 0.24)');  // subtle temper-blue inner HAZ
      hazGrad.addColorStop(0.5, 'rgba(60, 68, 78, 0.44)');     // crisp oxidized weld bead
      hazGrad.addColorStop(0.62, 'rgba(88, 102, 134, 0.24)');
      hazGrad.addColorStop(0.78, 'rgba(150, 128, 98, 0.18)');
      hazGrad.addColorStop(1.0, 'rgba(104, 114, 126, 0.0)');
      colCtx.fillStyle = hazGrad;
      colCtx.fillRect(0, centerY - 8, size, 16);

      // Slightly rougher oxidized weld zone in roughnessMap
      const rGrad = roughCtx.createLinearGradient(0, centerY - 5, 0, centerY + 5);
      rGrad.addColorStop(0.0, 'rgba(198, 198, 198, 0.0)');
      rGrad.addColorStop(0.5, 'rgba(208, 208, 208, 0.68)');
      rGrad.addColorStop(1.0, 'rgba(198, 198, 198, 0.0)');
      roughCtx.fillStyle = rGrad;
      roughCtx.fillRect(0, centerY - 5, size, 10);

      // Recessed weld valley + proud center bead in bumpMap
      bumpCtx.fillStyle = 'rgb(102, 102, 102)';
      bumpCtx.fillRect(0, centerY - 2.5, size, 5);
      bumpCtx.fillStyle = 'rgb(168, 168, 168)';
      bumpCtx.fillRect(0, centerY - 0.85, size, 1.7);
    };

    drawHAZBand(wy);
    if (wy === 0) {
      drawHAZBand(size);
    }
  }

  // 4. Subtle flush inspection hatches & sensor access panels (aerospace close-up realism)
  const hatches: ReadonlyArray<[number, number, number, number]> = [
    [180, 2 * ringStep + 18, 34, 24],
    [690, 5 * ringStep + 18, 40, 26],
    [340, 9 * ringStep + 20, 32, 22],
    [840, 13 * ringStep + 18, 38, 24],
  ];
  for (const [hx, hy, hw, hh] of hatches) {
    colCtx.fillStyle = 'rgba(156, 166, 178, 0.48)';
    colCtx.fillRect(hx, hy, hw, hh);
    colCtx.strokeStyle = 'rgba(66, 74, 84, 0.56)';
    colCtx.lineWidth = 1.6;
    colCtx.strokeRect(hx, hy, hw, hh);

    bumpCtx.strokeStyle = 'rgb(76, 76, 76)';
    bumpCtx.lineWidth = 2.0;
    bumpCtx.strokeRect(hx, hy, hw, hh);

    roughCtx.fillStyle = 'rgb(172, 172, 172)';
    roughCtx.fillRect(hx, hy, hw, hh);

    // 4 tiny corner recessed fastener rivets
    const rivets: ReadonlyArray<[number, number]> = [
      [hx + 4, hy + 4],
      [hx + hw - 4, hy + 4],
      [hx + 4, hy + hh - 4],
      [hx + hw - 4, hy + hh - 4],
    ];
    for (const [rx, ry] of rivets) {
      colCtx.fillStyle = 'rgba(54, 62, 72, 0.75)';
      colCtx.fillRect(rx - 1, ry - 1, 2, 2);
      bumpCtx.fillStyle = 'rgb(70, 70, 70)';
      bumpCtx.fillRect(rx - 1, ry - 1, 2, 2);
    }
  }

  const normalCanvas = buildNormalCanvasFromBump(bumpCanvas, 1.35);

  cachedSteel304L = {
    map: configureTexture(colCanvas, 2, 2.5, true, 4),
    roughnessMap: configureTexture(roughCanvas, 2, 2.5, false, 4),
    bumpMap: configureTexture(bumpCanvas, 2, 2.5, false, 4),
    normalMap: configureTexture(normalCanvas, 2, 2.5, false, 4),
  };
  return cachedSteel304L;
}

/**
 * Lazily-initialized, cached 1024x1024 PBR texture set for SpaceX interlocking
 * hexagonal silica ceramic TPS heatshield tiles (Flight 5/6 photoreal close-up grade):
 * - High-density seamless hexagonal grid with crisp recessed grout joints
 * - Per-tile micro-angle normal tilt & albedo/gloss variation (individual tiles glint separately!)
 * - Authentic subtle tan/white plasma oxidation & silicon-carbide streaking on occasional tiles
 */
export function getTPSTileTextures(): PBRTextureSet | null {
  if (cachedTPSTiles) return cachedTPSTiles;
  if (typeof document === 'undefined') return null;

  const size = 1024;

  const colCanvas = document.createElement('canvas');
  colCanvas.width = size;
  colCanvas.height = size;
  const colCtx = colCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bumpCtx = bumpCanvas.getContext('2d');

  // Encodes per-tile micro-angle normal tilt (R = dx, G = dy around 128) for realistic tile glint
  const tiltCanvas = document.createElement('canvas');
  tiltCanvas.width = size;
  tiltCanvas.height = size;
  const tiltCtx = tiltCanvas.getContext('2d');

  if (!colCtx || !roughCtx || !bumpCtx || !tiltCtx) return null;

  // Deep matte dark grout joints
  colCtx.fillStyle = '#07090c';
  colCtx.fillRect(0, 0, size, size);

  roughCtx.fillStyle = 'rgb(250, 250, 250)';
  roughCtx.fillRect(0, 0, size, size);

  bumpCtx.fillStyle = 'rgb(18, 18, 18)';
  bumpCtx.fillRect(0, 0, size, size);

  tiltCtx.fillStyle = 'rgb(128, 128, 128)';
  tiltCtx.fillRect(0, 0, size, size);

  // Seamless periodic hex tiling: 48 columns x 42 rows fits 1024x1024 cleanly
  const cols = 48;
  const rows = 42;
  const dx = size / cols;
  const dy = size / rows;
  const hexRx = (dx / 1.5) * 0.935;
  const hexRy = (dy / Math.sqrt(3)) * 0.935;

  const traceHex = (
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    rx: number,
    ry: number,
  ) => {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      const vx = cx + Math.cos(a) * rx;
      const vy = cy + Math.sin(a) * ry;
      if (i === 0) ctx.moveTo(vx, vy);
      else ctx.lineTo(vx, vy);
    }
    ctx.closePath();
  };

  for (let col = -1; col <= cols + 1; col++) {
    const wCol = ((col % cols) + cols) % cols;
    for (let row = -1; row <= rows + 1; row++) {
      const wRow = ((row % rows) + rows) % rows;
      const cx = col * dx;
      const cy = row * dy + (col % 2 !== 0 ? dy * 0.5 : 0);

      const hTone = hash2(wCol + 5, wRow + 13);
      const hRough = hash2(wCol + 41, wRow + 23);
      const hOx = hash2(wCol + 73, wRow + 59);
      const hTiltX = hash2(wCol + 101, wRow + 19);
      const hTiltY = hash2(wCol + 37, wRow + 89);

      // Base charcoal/graphite silica tile albedo with subtle fresh-vs-weathered tile variance
      let tr = Math.round(20 + hTone * 22);
      let tg = Math.round(22 + hTone * 23);
      let tb = Math.round(26 + hTone * 24);

      // Occasional subtle Flight 5/6 tan/white silicon-carbide thermal oxidation dusting
      if (hOx > 0.86) {
        const oxAmt = (hOx - 0.86) / 0.14;
        tr += Math.round(oxAmt * 24);
        tg += Math.round(oxAmt * 21);
        tb += Math.round(oxAmt * 16);
      } else if (hOx < 0.09) {
        // Fresh dark glazed replacement tile
        tr = Math.max(14, tr - 7);
        tg = Math.max(15, tg - 7);
        tb = Math.max(18, tb - 6);
      }

      traceHex(colCtx, cx, cy, hexRx, hexRy);
      colCtx.fillStyle = `rgb(${tr}, ${tg}, ${tb})`;
      colCtx.fill();

      // Subtle ceramic bevel highlight on tile top-left edge + recessed crisp dark grout
      colCtx.strokeStyle = hOx > 0.84 ? 'rgba(138, 128, 114, 0.34)' : '#06080b';
      colCtx.lineWidth = 1.9;
      colCtx.stroke();

      // High-contrast roughness per tile: glazed semi-gloss tiles (~115) vs matte chalky scorched tiles (~242)
      const rGray =
        hOx < 0.09
          ? Math.round(108 + hRough * 38)
          : Math.round(138 + hRough * 102 + (hOx > 0.86 ? 22 : 0));
      const clampedR = Math.min(248, rGray);
      traceHex(roughCtx, cx, cy, hexRx, hexRy);
      roughCtx.fillStyle = `rgb(${clampedR}, ${clampedR}, ${clampedR})`;
      roughCtx.fill();
      roughCtx.strokeStyle = 'rgb(252, 252, 252)';
      roughCtx.lineWidth = 2.2;
      roughCtx.stroke();

      // Raised beveled ceramic tile profile in bump map
      const bTile = Math.round(204 + (hTone - 0.5) * 24);
      traceHex(bumpCtx, cx, cy, hexRx, hexRy);
      bumpCtx.fillStyle = `rgb(${bTile}, ${bTile}, ${bTile})`;
      bumpCtx.fill();
      // Inner slightly higher flat face for crisp chamfered bevel under Sobel
      traceHex(bumpCtx, cx, cy, hexRx * 0.84, hexRy * 0.84);
      bumpCtx.fillStyle = `rgb(${Math.min(246, bTile + 18)}, ${Math.min(246, bTile + 18)}, ${Math.min(246, bTile + 18)})`;
      bumpCtx.fill();

      traceHex(bumpCtx, cx, cy, hexRx, hexRy);
      bumpCtx.strokeStyle = 'rgb(16, 16, 16)';
      bumpCtx.lineWidth = 2.4;
      bumpCtx.stroke();

      // Per-tile micro-angle tilt so individual hexagonal tiles catch sun/HDRI glints distinctly
      const tiltR = Math.round(128 + (hTiltX - 0.5) * 44);
      const tiltG = Math.round(128 + (hTiltY - 0.5) * 44);
      traceHex(tiltCtx, cx, cy, hexRx * 0.9, hexRy * 0.9);
      tiltCtx.fillStyle = `rgb(${tiltR}, ${tiltG}, 128)`;
      tiltCtx.fill();
    }
  }

  // Subtle plasma-flow vertical silica-dust & thermal oxidation streaks (like Flight 5/6 close-up photos)
  for (let i = 0; i < 65; i++) {
    const sx = hash2(i, 19.3) * size;
    const sy = hash2(i, 47.7) * size;
    const sw = 3 + hash2(i, 61.1) * 9;
    const sh = 45 + hash2(i, 83.3) * 140;
    const isLight = hash2(i, 99.1) > 0.35;

    const grad = colCtx.createLinearGradient(0, sy, 0, sy + sh);
    grad.addColorStop(0.0, 'rgba(175, 164, 148, 0.0)');
    grad.addColorStop(
      0.35,
      isLight ? 'rgba(178, 168, 152, 0.11)' : 'rgba(128, 110, 96, 0.10)',
    );
    grad.addColorStop(1.0, 'rgba(175, 164, 148, 0.0)');
    colCtx.fillStyle = grad;
    colCtx.fillRect(sx, sy, sw, sh);
    if (sy + sh > size) colCtx.fillRect(sx, sy - size, sw, sh);

    roughCtx.fillStyle = 'rgba(244, 244, 244, 0.18)';
    roughCtx.fillRect(sx, sy, sw, sh);
    if (sy + sh > size) roughCtx.fillRect(sx, sy - size, sw, sh);
  }

  const normalCanvas = buildNormalCanvasFromBump(bumpCanvas, 2.1, tiltCanvas);

  cachedTPSTiles = {
    map: configureTexture(colCanvas, 3.5, 7, true, 4),
    roughnessMap: configureTexture(roughCanvas, 3.5, 7, false, 4),
    bumpMap: configureTexture(bumpCanvas, 3.5, 7, false, 4),
    normalMap: configureTexture(normalCanvas, 3.5, 7, false, 4),
  };
  return cachedTPSTiles;
}

/**
 * Lazily-initialized, cached 256x256 PBR texture set for weathered galvanized
 * structural steel on the Mechazilla tower columns and Chopsticks Warren trusses.
 */
export function getGalvanizedSteelTextures(): PBRTextureSet | null {
  if (cachedGalvanizedSteel) return cachedGalvanizedSteel;
  if (typeof document === 'undefined') return null;

  const size = 256;

  const colCanvas = document.createElement('canvas');
  colCanvas.width = size;
  colCanvas.height = size;
  const colCtx = colCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bumpCtx = bumpCanvas.getContext('2d');

  if (!colCtx || !roughCtx || !bumpCtx) return null;

  colCtx.fillStyle = '#aeb7c0';
  colCtx.fillRect(0, 0, size, size);

  roughCtx.fillStyle = 'rgb(208, 208, 208)';
  roughCtx.fillRect(0, 0, size, size);

  bumpCtx.fillStyle = 'rgb(128, 128, 128)';
  bumpCtx.fillRect(0, 0, size, size);

  for (let i = 0; i < 420; i++) {
    const cx = hash2(i, 2.3) * size;
    const cy = hash2(i, 8.7) * size;
    const rad = 5 + hash2(i, 15.1) * 14;
    const sides = 4 + Math.floor(hash2(i, 21.9) * 3);
    const rot = hash2(i, 31.3) * Math.PI * 2;
    const delta = (hash2(i, 41.7) - 0.5) * 30;

    const shade = Math.round(176 + delta);
    const rough = Math.round(205 - delta * 1.15);
    const bump = Math.round(128 + delta * 0.65);

    const drawPoly = (ctx: CanvasRenderingContext2D, ox: number, oy: number, fill: string) => {
      ctx.beginPath();
      for (let s = 0; s < sides; s++) {
        const a = rot + (s / sides) * Math.PI * 2;
        const vx = cx + ox + Math.cos(a) * rad;
        const vy = cy + oy + Math.sin(a) * rad;
        if (s === 0) ctx.moveTo(vx, vy);
        else ctx.lineTo(vx, vy);
      }
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
    };

    const colFill = `rgba(${shade - 2}, ${shade + 2}, ${shade + 7}, 0.52)`;
    const roughFill = `rgba(${rough}, ${rough}, ${rough}, 0.55)`;
    const bumpFill = `rgba(${bump}, ${bump}, ${bump}, 0.5)`;

    for (const ox of [-size, 0, size]) {
      if (cx + ox < -rad || cx + ox > size + rad) continue;
      for (const oy of [-size, 0, size]) {
        if (cy + oy < -rad || cy + oy > size + rad) continue;
        drawPoly(colCtx, ox, oy, colFill);
        drawPoly(roughCtx, ox, oy, roughFill);
        drawPoly(bumpCtx, ox, oy, bumpFill);
      }
    }
  }

  for (let i = 0; i < 95; i++) {
    const x = hash2(i, 53.1) * size;
    const y = hash2(i, 61.7) * size;
    const w = 1.5 + hash2(i, 71.3) * 4.5;
    const h = 24 + hash2(i, 83.9) * 76;
    const isRustTint = hash2(i, 97.1) > 0.72;

    colCtx.fillStyle = isRustTint
      ? 'rgba(132, 102, 82, 0.14)'
      : 'rgba(72, 82, 92, 0.12)';
    colCtx.fillRect(x, y, w, h);
    if (y + h > size) colCtx.fillRect(x, y - size, w, h);

    roughCtx.fillStyle = 'rgba(242, 242, 242, 0.25)';
    roughCtx.fillRect(x, y, w, h);
    if (y + h > size) roughCtx.fillRect(x, y - size, w, h);
  }

  cachedGalvanizedSteel = {
    map: configureTexture(colCanvas, 2, 4, true, 4),
    roughnessMap: configureTexture(roughCanvas, 2, 4, false, 4),
    bumpMap: configureTexture(bumpCanvas, 2, 4, false, 4),
  };
  return cachedGalvanizedSteel;
}

/**
 * Lazily-initialized, cached 512x512 PBR texture set for cast-in-place industrial
 * concrete formwork (Stage 0 OLM legs & Mechazilla tower pedestal).
 */
export function getConcreteFormworkTextures(): PBRTextureSet | null {
  if (cachedConcreteFormwork) return cachedConcreteFormwork;
  if (typeof document === 'undefined') return null;

  const size = 512;

  const colCanvas = document.createElement('canvas');
  colCanvas.width = size;
  colCanvas.height = size;
  const colCtx = colCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bumpCtx = bumpCanvas.getContext('2d');

  if (!colCtx || !roughCtx || !bumpCtx) return null;

  colCtx.fillStyle = '#aba79f';
  colCtx.fillRect(0, 0, size, size);

  roughCtx.fillStyle = 'rgb(228, 228, 228)';
  roughCtx.fillRect(0, 0, size, size);

  bumpCtx.fillStyle = 'rgb(132, 132, 132)';
  bumpCtx.fillRect(0, 0, size, size);

  const rows = 4;
  const cols = 4;
  const panelH = size / rows;
  const panelW = size / cols;

  for (let r = 0; r < rows; r++) {
    const y0 = r * panelH;
    const liftShift = (hash2(r, 11.3) - 0.5) * 12;
    for (let c = 0; c < cols; c++) {
      const x0 = c * panelW;
      const delta = (hash2(c + 5, r + 17) - 0.5) * 14 + liftShift;
      const base = Math.round(168 + delta);
      colCtx.fillStyle = `rgb(${base + 2}, ${base}, ${base - 5})`;
      colCtx.fillRect(x0, y0, panelW, panelH);

      const rVal = Math.round(224 + (hash2(c + 23, r + 31) - 0.5) * 26);
      roughCtx.fillStyle = `rgb(${rVal}, ${rVal}, ${rVal})`;
      roughCtx.fillRect(x0, y0, panelW, panelH);

      colCtx.strokeStyle = 'rgba(72, 68, 62, 0.38)';
      colCtx.lineWidth = 2;
      colCtx.strokeRect(x0 + 0.5, y0 + 0.5, panelW - 1, panelH - 1);

      bumpCtx.strokeStyle = 'rgb(76, 76, 76)';
      bumpCtx.lineWidth = 2.5;
      bumpCtx.strokeRect(x0 + 0.5, y0 + 0.5, panelW - 1, panelH - 1);

      roughCtx.strokeStyle = 'rgb(248, 248, 248)';
      roughCtx.lineWidth = 2;
      roughCtx.strokeRect(x0 + 0.5, y0 + 0.5, panelW - 1, panelH - 1);

      const tieOffsets = [
        [0.25, 0.3],
        [0.75, 0.3],
        [0.25, 0.72],
        [0.75, 0.72],
      ];
      for (const [tx, ty] of tieOffsets) {
        const cx = x0 + panelW * tx;
        const cy = y0 + panelH * ty;

        colCtx.beginPath();
        colCtx.arc(cx, cy, 4.2, 0, Math.PI * 2);
        colCtx.fillStyle = 'rgba(62, 58, 54, 0.52)';
        colCtx.fill();

        bumpCtx.beginPath();
        bumpCtx.arc(cx, cy, 4.6, 0, Math.PI * 2);
        bumpCtx.fillStyle = 'rgb(52, 52, 52)';
        bumpCtx.fill();
      }
    }
  }

  for (let i = 0; i < 3200; i++) {
    const x = hash2(i, 3.7) * size;
    const y = hash2(i, 9.3) * size;
    const sz = 1 + hash2(i, 17.1) * 2.4;
    const dark = hash2(i, 29.9) > 0.45;

    colCtx.fillStyle = dark ? 'rgba(68, 64, 58, 0.16)' : 'rgba(232, 228, 220, 0.14)';
    colCtx.fillRect(x, y, sz, sz);

    const bVal = dark ? 106 : 152;
    bumpCtx.fillStyle = `rgba(${bVal}, ${bVal}, ${bVal}, 0.55)`;
    bumpCtx.fillRect(x, y, sz, sz);
  }

  for (let i = 0; i < 110; i++) {
    const x = hash2(i, 47.3) * size;
    const y = hash2(i, 59.1) * size;
    const w = 2 + hash2(i, 67.7) * 6.5;
    const h = 36 + hash2(i, 79.3) * 120;
    const soot = hash2(i, 89.7) > 0.65;

    colCtx.fillStyle = soot ? 'rgba(54, 52, 50, 0.12)' : 'rgba(98, 92, 82, 0.10)';
    colCtx.fillRect(x, y, w, h);
    if (y + h > size) colCtx.fillRect(x, y - size, w, h);

    roughCtx.fillStyle = 'rgba(246, 246, 246, 0.25)';
    roughCtx.fillRect(x, y, w, h);
    if (y + h > size) roughCtx.fillRect(x, y - size, w, h);
  }

  cachedConcreteFormwork = {
    map: configureTexture(colCanvas, 2, 2, true, 4),
    roughnessMap: configureTexture(roughCanvas, 2, 2, false, 4),
    bumpMap: configureTexture(bumpCanvas, 2, 2, false, 4),
  };
  return cachedConcreteFormwork;
}

/**
 * Lazily-initialized, cached 1024x1024 aerospace monocrystalline photovoltaic solar-array PBR texture set:
 * - Albedo: Deep monocrystalline silicon cells (#0b1f44 / #102a58) with subtle per-cell tint variation,
 *   crisp silver horizontal micro-fingers & vertical busbar collector lines (#b8c8dc), dark carbon-graphite
 *   cell perimeter seams (#060c18), and subtle gold-copper interconnect tabs at cell corners.
 * - Roughness: Glossy anti-reflective cover-glass cells (rgb 34..46) vs satin-matte silver busbars &
 *   dark aluminum module dividers (rgb 135..160).
 * - Normal (Sobel from height map) + Bump: Crisp recessed cell grid grooves & raised silver busbars.
 */
export function getSolarArrayTextures(): PBRTextureSet | null {
  if (cachedSolarArray) return cachedSolarArray;
  if (typeof document === 'undefined') return null;

  const size = 1024;
  const cols = 8;
  const rows = 12;
  const cellW = size / cols;
  const cellH = size / rows;

  const colCanvas = document.createElement('canvas');
  colCanvas.width = size;
  colCanvas.height = size;
  const colCtx = colCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bumpCtx = bumpCanvas.getContext('2d');

  if (!colCtx || !roughCtx || !bumpCtx) return null;

  // Base dark carbon-graphite backing substrate
  colCtx.fillStyle = '#060c18';
  colCtx.fillRect(0, 0, size, size);

  roughCtx.fillStyle = 'rgb(148, 148, 148)';
  roughCtx.fillRect(0, 0, size, size);

  bumpCtx.fillStyle = 'rgb(62, 62, 62)';
  bumpCtx.fillRect(0, 0, size, size);

  const seamPad = 3.2;

  for (let r = 0; r < rows; r++) {
    const y0 = r * cellH;
    for (let c = 0; c < cols; c++) {
      const x0 = c * cellW;
      const cx = x0 + seamPad;
      const cy = y0 + seamPad;
      const cw = cellW - seamPad * 2;
      const ch = cellH - seamPad * 2;

      // Subtle per-cell monocrystalline silicon reflectance tint variation (#0b1f44 .. #102a58)
      const h1 = hash2(c + 13.7, r + 29.3);
      const h2 = hash2(c + 41.1, r + 7.9);
      const cr = Math.round(11 + h1 * 6);
      const cg = Math.round(31 + h1 * 12 + (h2 - 0.5) * 4);
      const cb = Math.round(68 + h1 * 20 + (h2 - 0.5) * 6);

      // Slight anti-reflective diagonal sheen gradient inside each silicon wafer
      const cellGrad = colCtx.createLinearGradient(cx, cy, cx + cw, cy + ch);
      cellGrad.addColorStop(0.0, `rgb(${cr + 2}, ${cg + 4}, ${cb + 7})`);
      cellGrad.addColorStop(0.55, `rgb(${cr}, ${cg}, ${cb})`);
      cellGrad.addColorStop(1.0, `rgb(${Math.max(7, cr - 2)}, ${Math.max(22, cg - 3)}, ${Math.max(54, cb - 6)})`);
      colCtx.fillStyle = cellGrad;
      colCtx.fillRect(cx, cy, cw, ch);

      // Glossy anti-reflective cover-glass roughness in rgb(34..46)
      const cellRough = Math.round(34 + h2 * 12);
      roughCtx.fillStyle = `rgb(${cellRough}, ${cellRough}, ${cellRough})`;
      roughCtx.fillRect(cx, cy, cw, ch);

      // Raised smooth silicon wafer cover-glass surface in height map
      const cellHeight = Math.round(140 + (h1 - 0.5) * 8);
      bumpCtx.fillStyle = `rgb(${cellHeight}, ${cellHeight}, ${cellHeight})`;
      bumpCtx.fillRect(cx, cy, cw, ch);

      // Subtle chamfered corner notches characteristic of monocrystalline silicon ingots
      const notch = 4.5;
      colCtx.fillStyle = '#060c18';
      roughCtx.fillStyle = 'rgb(152, 152, 152)';
      bumpCtx.fillStyle = 'rgb(58, 58, 58)';
      const corners: Array<[number, number, number, number]> = [
        [cx, cy, 1, 1],
        [cx + cw, cy, -1, 1],
        [cx, cy + ch, 1, -1],
        [cx + cw, cy + ch, -1, -1],
      ];
      for (const [kx, ky, sx, sy] of corners) {
        colCtx.beginPath();
        colCtx.moveTo(kx, ky);
        colCtx.lineTo(kx + sx * notch, ky);
        colCtx.lineTo(kx, ky + sy * notch);
        colCtx.closePath();
        colCtx.fill();

        bumpCtx.beginPath();
        bumpCtx.moveTo(kx, ky);
        bumpCtx.lineTo(kx + sx * notch, ky);
        bumpCtx.lineTo(kx, ky + sy * notch);
        bumpCtx.closePath();
        bumpCtx.fill();
      }

      // Crisp thin metallic silver horizontal micro-fingers across cell
      const fingerCount = 9;
      colCtx.fillStyle = 'rgba(184, 200, 220, 0.36)';
      roughCtx.fillStyle = 'rgba(138, 138, 138, 0.55)';
      bumpCtx.fillStyle = 'rgb(152, 152, 152)';
      for (let f = 1; f <= fingerCount; f++) {
        const fy = cy + (f / (fingerCount + 1)) * ch;
        colCtx.fillRect(cx + 2, fy, cw - 4, 1.0);
        roughCtx.fillRect(cx + 2, fy, cw - 4, 1.0);
        bumpCtx.fillRect(cx + 2, fy, cw - 4, 1.0);
      }

      // 3 crisp vertical metallic silver busbar collector lines per cell (#b8c8dc)
      const busbarFracs = [0.22, 0.5, 0.78];
      for (const bf of busbarFracs) {
        const bx = cx + cw * bf - 1.1;
        colCtx.fillStyle = 'rgba(184, 200, 220, 0.82)';
        colCtx.fillRect(bx, cy, 2.2, ch);

        roughCtx.fillStyle = 'rgb(142, 142, 142)';
        roughCtx.fillRect(bx, cy, 2.2, ch);

        bumpCtx.fillStyle = 'rgb(168, 168, 168)';
        bumpCtx.fillRect(bx, cy, 2.2, ch);

        // Subtle gold-copper interconnect tabs at cell top/bottom busbar ends
        colCtx.fillStyle = '#c99738';
        colCtx.fillRect(bx - 0.8, cy - 1.5, 3.8, 3.6);
        colCtx.fillRect(bx - 0.8, cy + ch - 2.1, 3.8, 3.6);

        roughCtx.fillStyle = 'rgb(136, 136, 136)';
        roughCtx.fillRect(bx - 0.8, cy - 1.5, 3.8, 3.6);
        roughCtx.fillRect(bx - 0.8, cy + ch - 2.1, 3.8, 3.6);

        bumpCtx.fillStyle = 'rgb(176, 176, 176)';
        bumpCtx.fillRect(bx - 0.8, cy - 1.5, 3.8, 3.6);
        bumpCtx.fillRect(bx - 0.8, cy + ch - 2.1, 3.8, 3.6);
      }

      // Subtle gold-copper corner interconnect dots
      colCtx.fillStyle = 'rgba(210, 164, 68, 0.78)';
      colCtx.fillRect(cx + 2.5, cy + 2.5, 2.6, 2.6);
      colCtx.fillRect(cx + cw - 5.1, cy + ch - 5.1, 2.6, 2.6);
    }
  }

  // Dark aluminum module sub-frame dividers (every 4 cols & every 4 rows) for structural crispness
  for (let c = 0; c <= cols; c += 4) {
    const x = c === cols ? size - 4 : Math.max(0, c * cellW - 3);
    colCtx.fillStyle = '#070d18';
    colCtx.fillRect(x, 0, 6, size);
    roughCtx.fillStyle = 'rgb(156, 156, 156)';
    roughCtx.fillRect(x, 0, 6, size);
    bumpCtx.fillStyle = 'rgb(40, 40, 40)';
    bumpCtx.fillRect(x, 0, 6, size);
  }
  for (let r = 0; r <= rows; r += 4) {
    const y = r === rows ? size - 4 : Math.max(0, r * cellH - 3);
    colCtx.fillStyle = '#070d18';
    colCtx.fillRect(0, y, size, 6);
    roughCtx.fillStyle = 'rgb(156, 156, 156)';
    roughCtx.fillRect(0, y, size, 6);
    bumpCtx.fillStyle = 'rgb(40, 40, 40)';
    bumpCtx.fillRect(0, y, size, 6);
  }

  const normalCanvas = buildNormalCanvasFromBump(bumpCanvas, 2.35);

  cachedSolarArray = {
    map: configureTexture(colCanvas, 1, 1, true, 4),
    roughnessMap: configureTexture(roughCanvas, 1, 1, false, 4),
    bumpMap: configureTexture(bumpCanvas, 1, 1, false, 4),
    normalMap: configureTexture(normalCanvas, 1, 1, false, 4),
  };
  return cachedSolarArray;
}

let cachedReentryScorchTex: THREE.CanvasTexture | null = null;

/**
 * High-contrast procedural SpaceX cooled post-reentry scorch decal texture (BEFORE -> AFTER):
 * - Cooled dark charcoal soot & ash-grey silica oxidation (NO bright red/orange glow!)
 * - Crisp silvery-white / pale-ash hypersonic plasma flow streaks streaming along nosecone & belly seams
 * - Subtle dark weathered rust traces strictly at lower aft flap roots
 */
export function getReentryScorchTexture(): THREE.CanvasTexture | null {
  if (cachedReentryScorchTex) return cachedReentryScorchTex;
  if (typeof document === 'undefined') return null;

  const w = 512;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, w, h);

  // 1. Cooled dark charcoal carbon-soot & ash-grey plasma haze along windward belly
  const charGrad = ctx.createRadialGradient(w * 0.5, h * 0.62, w * 0.04, w * 0.5, h * 0.60, w * 0.56);
  charGrad.addColorStop(0.0, 'rgba(32, 35, 40, 0.78)');
  charGrad.addColorStop(0.45, 'rgba(58, 62, 68, 0.52)');
  charGrad.addColorStop(0.8, 'rgba(42, 46, 52, 0.24)');
  charGrad.addColorStop(1.0, 'rgba(20, 22, 26, 0.0)');
  ctx.fillStyle = charGrad;
  ctx.fillRect(0, h * 0.12, w, h * 0.88);

  // Very subtle dark weathered oxidized-iron trace strictly at lower aft skirt flanks (never bright red)
  const aftRust = ctx.createRadialGradient(w * 0.5, h * 0.84, w * 0.05, w * 0.5, h * 0.82, w * 0.42);
  aftRust.addColorStop(0.0, 'rgba(116, 58, 32, 0.42)');
  aftRust.addColorStop(0.55, 'rgba(78, 44, 28, 0.22)');
  aftRust.addColorStop(1.0, 'rgba(40, 26, 20, 0.0)');
  ctx.fillStyle = aftRust;
  ctx.fillRect(0, h * 0.58, w, h * 0.42);

  // 2. Deterministic hypersonic plasma ablation streaks (crisp ash-grey, silvery-white & dark charcoal)
  let seed = 10112026;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < 210; i++) {
    const sx = w * (0.08 + rand() * 0.84);
    const sy = h * (0.06 + rand() * 0.88);
    const len = 60 + rand() * 210;
    const width = 1.2 + rand() * 4.4;
    const drift = (sx - w * 0.5) * 0.09 + (rand() - 0.5) * 12;
    const tonePick = rand();

    const grad = ctx.createLinearGradient(sx, sy, sx + drift, sy - len);
    if (tonePick < 0.52) {
      // Silvery-white / pale-ash silica ablation streaks (Flight 11/12 signature!)
      const a = 0.26 + rand() * 0.48;
      grad.addColorStop(0.0, `rgba(214, 220, 228, ${a.toFixed(2)})`);
      grad.addColorStop(0.45, `rgba(156, 164, 174, ${(a * 0.65).toFixed(2)})`);
      grad.addColorStop(1.0, 'rgba(120, 128, 138, 0.0)');
    } else if (tonePick < 0.84) {
      // Dark carbonized charcoal soot streaks
      const a = 0.38 + rand() * 0.42;
      grad.addColorStop(0.0, `rgba(14, 16, 20, ${a.toFixed(2)})`);
      grad.addColorStop(0.5, `rgba(38, 42, 48, ${(a * 0.55).toFixed(2)})`);
      grad.addColorStop(1.0, 'rgba(24, 28, 34, 0.0)');
    } else {
      // Subtle muted dark burnt-umber oxidation streak
      const a = 0.22 + rand() * 0.30;
      grad.addColorStop(0.0, `rgba(132, 68, 38, ${a.toFixed(2)})`);
      grad.addColorStop(0.55, `rgba(82, 46, 30, ${(a * 0.5).toFixed(2)})`);
      grad.addColorStop(1.0, 'rgba(44, 28, 22, 0.0)');
    }

    ctx.strokeStyle = grad;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + drift, sy - len);
    ctx.stroke();
  }

  // 3. Subtle pale ash-grey thermal ablation patches near nosecone & mid-belly seams
  for (let i = 0; i < 28; i++) {
    const px = w * (0.14 + rand() * 0.72);
    const py = i < 14 ? h * (0.06 + rand() * 0.26) : h * (0.55 + rand() * 0.35);
    const pr = 8 + rand() * 22;
    const g = ctx.createRadialGradient(px, py, 2, px, py, pr);
    g.addColorStop(0.0, 'rgba(196, 202, 210, 0.42)');
    g.addColorStop(0.6, 'rgba(136, 144, 154, 0.18)');
    g.addColorStop(1.0, 'rgba(110, 118, 128, 0.0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, pr, 0, Math.PI * 2);
    ctx.fill();
  }

  cachedReentryScorchTex = configureTexture(canvas, 1, 1, true, 4);
  cachedReentryScorchTex.wrapS = THREE.ClampToEdgeWrapping;
  cachedReentryScorchTex.wrapT = THREE.ClampToEdgeWrapping;
  return cachedReentryScorchTex;
}
