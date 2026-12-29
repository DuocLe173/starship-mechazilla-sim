import * as THREE from 'three';

export interface PBRTextureSet {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

let cachedSteel304L: PBRTextureSet | null = null;
let cachedTPSTiles: PBRTextureSet | null = null;
let cachedGalvanizedSteel: PBRTextureSet | null = null;
let cachedConcreteFormwork: PBRTextureSet | null = null;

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
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  if (isColor) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

/**
 * Lazily-initialized, cached 512x512 PBR texture set for SpaceX 304L welded stainless steel:
 * - Circumferential horizontal ring weld seams every 64px with subtle heat-affected zones (HAZ)
 * - Faint vertical rolled-sheet panel sheen variation (staggered per ring)
 * - Fine circumferential brushed-metal micro-grain
 */
export function getSteel304LTextures(): PBRTextureSet | null {
  if (cachedSteel304L) return cachedSteel304L;
  if (typeof document === 'undefined') return null;

  const size = 512;
  const ringStep = 64; // 8 horizontal steel rings per 512px tile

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

  // Base bright 304L stainless steel tone
  colCtx.fillStyle = '#d6dde5';
  colCtx.fillRect(0, 0, size, size);

  // Base roughness map (Three.js multiplies material.roughness * roughnessMap.g)
  roughCtx.fillStyle = 'rgb(212, 212, 212)';
  roughCtx.fillRect(0, 0, size, size);

  // Base neutral bump height
  bumpCtx.fillStyle = 'rgb(128, 128, 128)';
  bumpCtx.fillRect(0, 0, size, size);

  // 1. Per-ring vertical rolled-sheet panel sheen variation + subtle oil-canning
  const rings = size / ringStep;
  const colsPerRing = 8;
  const colW = size / colsPerRing;

  for (let r = 0; r < rings; r++) {
    const y0 = r * ringStep;
    const ringToneShift = (hash2(r, 3.1) - 0.5) * 14;
    const xOffset = (r % 2) * (colW * 0.5);

    for (let c = -1; c <= colsPerRing; c++) {
      const px = c * colW + xOffset;
      const wrappedC = ((c % colsPerRing) + colsPerRing) % colsPerRing;
      const panelDelta = (hash2(wrappedC + 11, r + 7) - 0.5) * 16 + ringToneShift;

      const baseC = Math.round(212 + panelDelta);
      const cr = Math.min(242, Math.max(176, baseC - 2));
      const cg = Math.min(246, Math.max(182, baseC + 2));
      const cb = Math.min(252, Math.max(188, baseC + 7));
      colCtx.fillStyle = `rgb(${cr}, ${cg}, ${cb})`;
      colCtx.fillRect(px, y0, colW + 1, ringStep);

      // Subtle panel-to-panel roughness contrast (burnished vs matte rolled sheets)
      const roughVal = Math.round(196 + (hash2(wrappedC + 31, r + 19) - 0.5) * 38);
      roughCtx.fillStyle = `rgb(${roughVal}, ${roughVal}, ${roughVal})`;
      roughCtx.fillRect(px, y0, colW + 1, ringStep);

      // Subtle vertical weld seam between rolled sheets
      colCtx.fillStyle = 'rgba(110, 120, 132, 0.24)';
      colCtx.fillRect(px, y0, 1.5, ringStep);
      bumpCtx.fillStyle = 'rgb(142, 142, 142)';
      bumpCtx.fillRect(px, y0, 1.5, ringStep);
    }
  }

  // 2. Fine circumferential brushed-metal micro-grain (horizontal anisotropic streaks)
  for (let i = 0; i < 1400; i++) {
    const y = Math.floor(hash2(i, 1.7) * size);
    const x = Math.floor(hash2(i, 4.3) * size);
    const len = 18 + Math.floor(hash2(i, 9.1) * 96);
    const bright = hash2(i, 13.7) > 0.5;

    colCtx.fillStyle = bright ? 'rgba(255, 255, 255, 0.055)' : 'rgba(92, 104, 118, 0.05)';
    colCtx.fillRect(x, y, len, 1);
    if (x + len > size) colCtx.fillRect(x - size, y, len, 1);

    const bVal = bright ? 135 : 121;
    bumpCtx.fillStyle = `rgba(${bVal}, ${bVal}, ${bVal}, 0.45)`;
    bumpCtx.fillRect(x, y, len, 1);
    if (x + len > size) bumpCtx.fillRect(x - size, y, len, 1);

    const rVal = bright ? 190 : 232;
    roughCtx.fillStyle = `rgba(${rVal}, ${rVal}, ${rVal}, 0.28)`;
    roughCtx.fillRect(x, y, len, 1);
    if (x + len > size) roughCtx.fillRect(x - size, y, len, 1);
  }

  // 3. Circumferential horizontal ring weld seams every 64px (subtle HAZ band + bead)
  for (let r = 0; r < rings; r++) {
    const wy = r * ringStep;

    // Soft heat-affected zone (HAZ) slightly darker warm-slate band flanking the weld
    const hazGrad = colCtx.createLinearGradient(0, wy - 7, 0, wy + 7);
    hazGrad.addColorStop(0.0, 'rgba(96, 102, 110, 0.0)');
    hazGrad.addColorStop(0.32, 'rgba(92, 96, 104, 0.22)');
    hazGrad.addColorStop(0.5, 'rgba(72, 78, 88, 0.42)');
    hazGrad.addColorStop(0.68, 'rgba(92, 96, 104, 0.22)');
    hazGrad.addColorStop(1.0, 'rgba(96, 102, 110, 0.0)');
    colCtx.fillStyle = hazGrad;
    colCtx.fillRect(0, wy - 7, size, 14);
    if (wy === 0) {
      // Wrap top half of seam 0 to bottom edge for seamless vertical tiling
      const wrapGrad = colCtx.createLinearGradient(0, size - 7, 0, size);
      wrapGrad.addColorStop(0.0, 'rgba(96, 102, 110, 0.0)');
      wrapGrad.addColorStop(0.64, 'rgba(92, 96, 104, 0.22)');
      wrapGrad.addColorStop(1.0, 'rgba(72, 78, 88, 0.42)');
      colCtx.fillStyle = wrapGrad;
      colCtx.fillRect(0, size - 7, size, 7);
    }

    // Weld seam is slightly rougher (oxidized/matte bead)
    const rGrad = roughCtx.createLinearGradient(0, wy - 5, 0, wy + 5);
    rGrad.addColorStop(0.0, 'rgba(245, 245, 245, 0.0)');
    rGrad.addColorStop(0.5, 'rgba(250, 250, 250, 0.72)');
    rGrad.addColorStop(1.0, 'rgba(245, 245, 245, 0.0)');
    roughCtx.fillStyle = rGrad;
    roughCtx.fillRect(0, wy - 5, size, 10);

    // Subtle raised weld bead flanked by tiny bevel grooves in bumpMap
    bumpCtx.fillStyle = 'rgb(104, 104, 104)';
    bumpCtx.fillRect(0, wy - 3, size, 6);
    bumpCtx.fillStyle = 'rgb(168, 168, 168)';
    bumpCtx.fillRect(0, wy - 1, size, 2);
  }

  cachedSteel304L = {
    map: configureTexture(colCanvas, 2, 2.5, true),
    roughnessMap: configureTexture(roughCanvas, 2, 2.5, false),
    bumpMap: configureTexture(bumpCanvas, 2, 2.5, false),
  };
  return cachedSteel304L;
}

/**
 * Lazily-initialized, cached 512x512 PBR texture set for SpaceX black hexagonal
 * ceramic TPS heatshield tiles:
 * - Seamless tiled hexagonal grid with crisp dark grout joints
 * - Per-tile charcoal/graphite tonal and roughness variation (0.42..0.72 effective range)
 * - Raised beveled ceramic tile bump relief
 */
export function getTPSTileTextures(): PBRTextureSet | null {
  if (cachedTPSTiles) return cachedTPSTiles;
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

  // Deep matte grout background
  colCtx.fillStyle = '#090b0e';
  colCtx.fillRect(0, 0, size, size);

  roughCtx.fillStyle = 'rgb(245, 245, 245)';
  roughCtx.fillRect(0, 0, size, size);

  bumpCtx.fillStyle = 'rgb(24, 24, 24)';
  bumpCtx.fillRect(0, 0, size, size);

  // Seamless periodic hex tiling: 32 columns x 28 rows fits 512x512 cleanly
  const cols = 32;
  const rows = 28;
  const dx = size / cols; // 16.0 px
  const dy = size / rows; // 18.2857 px
  const hexRx = (dx / 1.5) * 0.93;
  const hexRy = (dy / Math.sqrt(3)) * 0.93;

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

      // Charcoal-graphite tile albedo with subtle tile-to-tile variation
      const base = Math.round(24 + hTone * 20);
      const tileFill = `rgb(${base}, ${base + 2}, ${base + 6})`;

      traceHex(colCtx, cx, cy, hexRx, hexRy);
      colCtx.fillStyle = tileFill;
      colCtx.fill();
      colCtx.strokeStyle = '#07090c';
      colCtx.lineWidth = 1.6;
      colCtx.stroke();

      // Roughness variation across tiles: ~0.68..1.00 in map -> ~0.42..0.62+ with material roughness 0.62
      // Plus darker scorched/matte tiles reaching up to 0.72 effective
      const rGray = Math.round(173 + hRough * 82);
      traceHex(roughCtx, cx, cy, hexRx, hexRy);
      roughCtx.fillStyle = `rgb(${rGray}, ${rGray}, ${rGray})`;
      roughCtx.fill();
      roughCtx.strokeStyle = 'rgb(248, 248, 248)';
      roughCtx.lineWidth = 1.8;
      roughCtx.stroke();

      // Raised ceramic tile profile with crisp dark grout trench
      const bTile = Math.round(206 + (hTone - 0.5) * 18);
      traceHex(bumpCtx, cx, cy, hexRx, hexRy);
      bumpCtx.fillStyle = `rgb(${bTile}, ${bTile}, ${bTile})`;
      bumpCtx.fill();
      bumpCtx.strokeStyle = 'rgb(18, 18, 18)';
      bumpCtx.lineWidth = 2.0;
      bumpCtx.stroke();
    }
  }

  cachedTPSTiles = {
    map: configureTexture(colCanvas, 4, 8, true),
    roughnessMap: configureTexture(roughCanvas, 4, 8, false),
    bumpMap: configureTexture(bumpCanvas, 4, 8, false),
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

  // Base industrial galvanized zinc-grey
  colCtx.fillStyle = '#aeb7c0';
  colCtx.fillRect(0, 0, size, size);

  roughCtx.fillStyle = 'rgb(208, 208, 208)';
  roughCtx.fillRect(0, 0, size, size);

  bumpCtx.fillStyle = 'rgb(128, 128, 128)';
  bumpCtx.fillRect(0, 0, size, size);

  // 1. Galvanized zinc spangle facets (angular matte/semi-bright crystal flecks)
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

    // Draw wrapped across tile edges for seamlessness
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

  // 2. Subtle Boca Chica coastal weathering & vertical rain-wash streaks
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
    map: configureTexture(colCanvas, 2, 4, true),
    roughnessMap: configureTexture(roughCanvas, 2, 4, false),
    bumpMap: configureTexture(bumpCanvas, 2, 4, false),
  };
  return cachedGalvanizedSteel;
}

/**
 * Lazily-initialized, cached 512x512 PBR texture set for cast-in-place industrial
 * concrete formwork (Stage 0 OLM legs & Mechazilla tower pedestal):
 * - Horizontal pour-lift formwork panel seams and vertical board joints
 * - Recessed tie-rod cone dimples on a regular industrial grid
 * - Fine aggregate speckle, coastal salt/rain weathering streaks, and tactile bump/roughness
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

  // Base warm-grey Boca Chica structural concrete
  colCtx.fillStyle = '#aba79f';
  colCtx.fillRect(0, 0, size, size);

  roughCtx.fillStyle = 'rgb(228, 228, 228)';
  roughCtx.fillRect(0, 0, size, size);

  bumpCtx.fillStyle = 'rgb(132, 132, 132)';
  bumpCtx.fillRect(0, 0, size, size);

  // 1. Formwork panel tone variation (4 horizontal lifts x 4 vertical panels)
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

      // Subtle panel formwork seam grooves
      colCtx.strokeStyle = 'rgba(72, 68, 62, 0.38)';
      colCtx.lineWidth = 2;
      colCtx.strokeRect(x0 + 0.5, y0 + 0.5, panelW - 1, panelH - 1);

      bumpCtx.strokeStyle = 'rgb(76, 76, 76)';
      bumpCtx.lineWidth = 2.5;
      bumpCtx.strokeRect(x0 + 0.5, y0 + 0.5, panelW - 1, panelH - 1);

      roughCtx.strokeStyle = 'rgb(248, 248, 248)';
      roughCtx.lineWidth = 2;
      roughCtx.strokeRect(x0 + 0.5, y0 + 0.5, panelW - 1, panelH - 1);

      // Recessed tie-rod cone holes (2x2 per formwork panel)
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

  // 2. Fine mineral aggregate pores & sand-blasted surface grain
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

  // 3. Vertical coastal rain-wash & exhaust soot weathering streaks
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
    map: configureTexture(colCanvas, 2, 2, true),
    roughnessMap: configureTexture(roughCanvas, 2, 2, false),
    bumpMap: configureTexture(bumpCanvas, 2, 2, false),
  };
  return cachedConcreteFormwork;
}
