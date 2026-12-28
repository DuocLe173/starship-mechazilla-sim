import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import {
  SIM_CONSTANTS,
  type InspectablePartId,
  type SimSnapshot,
} from '../sim/types';

export interface StarbaseTerrainProps {
  snapshot: SimSnapshot;
  onSelectPart?: (id: InspectablePartId) => void;
}

const TERRAIN_VERTEX_SHADER = `
  varying vec3 vWorldPos;
  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPosition.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const TERRAIN_FRAGMENT_SHADER = `
  uniform float uTime;
  uniform float uAtmosphere;
  uniform vec3 uHorizonColor;
  varying vec3 vWorldPos;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 4; i++) {
      v += a * valueNoise(p);
      p = rot * p * 2.03 + vec2(17.1, 31.7);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec2 p = vWorldPos.xz;
    float dist = length(p);

    // Natural wavy Boca Chica shoreline (x = shoreX)
    float shoreNoise = (fbm(p * 0.0022) - 0.5) * 32.0;
    float shoreX = 240.0 + sin(p.y * 0.004) * 55.0 + sin(p.y * 0.011) * 20.0 + shoreNoise;
    float signedShore = p.x - shoreX; // < 0: land, > 0: Gulf of Mexico ocean

    // ===================== LAND: BOCA CHICA COASTAL DESERT PLAIN =====================
    float macroNoise = fbm(p * 0.0035);
    float midNoise = fbm(p * 0.018);
    float fineNoise = valueNoise(p * 0.14);

    // Sandy-tan desert base with subtle dune variation
    vec3 sandLight = vec3(0.75, 0.66, 0.53);
    vec3 sandMid   = vec3(0.62, 0.53, 0.40);
    vec3 sandDark  = vec3(0.51, 0.43, 0.32);
    vec3 landCol = mix(sandDark, sandMid, smoothstep(0.22, 0.72, macroNoise));
    landCol = mix(landCol, sandLight, smoothstep(0.45, 0.82, midNoise) * 0.65);

    // Subtle wind-swept dune ripples
    float duneRipple = sin(p.x * 0.032 + p.y * 0.014 + macroNoise * 5.0) * 0.5 + 0.5;
    landCol += (duneRipple - 0.5) * 0.05;

    // Dry coastal scrub grass patches
    float scrubMask = smoothstep(0.54, 0.74, fbm(p * 0.011 + vec2(4.2, -9.1)));
    scrubMask *= smoothstep(-25.0, -90.0, signedShore); // keep beach clear of scrub
    vec3 scrubCol = mix(vec3(0.42, 0.45, 0.29), vec3(0.49, 0.47, 0.31), fineNoise);
    landCol = mix(landCol, scrubCol, scrubMask * 0.58);

    // Fine surface grain near pad
    float detailFade = 1.0 - smoothstep(180.0, 900.0, dist);
    landCol += (fineNoise - 0.5) * 0.045 * detailFade;

    // Highway 4 access road running West along z ~ -55
    float roadCenterZ = -55.0 + sin(p.x * 0.0045) * 8.0 * smoothstep(-80.0, -350.0, p.x);
    float roadDistZ = abs(p.y - roadCenterZ);
    float roadActiveX = smoothstep(-35.0, -75.0, p.x) * (1.0 - smoothstep(2200.0, 3400.0, -p.x));
    float roadMask = (1.0 - smoothstep(4.8, 6.2, roadDistZ)) * roadActiveX;
    vec3 asphaltCol = vec3(0.32, 0.31, 0.29) + (fineNoise - 0.5) * 0.03;
    // Dashed yellow centerline
    float dash = step(0.45, fract(p.x * 0.06));
    float centerStripe = (1.0 - smoothstep(0.18, 0.36, roadDistZ)) * dash * roadActiveX;
    asphaltCol = mix(asphaltCol, vec3(0.88, 0.72, 0.18), centerStripe * 0.85);
    // Gravel shoulders
    float shoulderMask = (1.0 - smoothstep(6.0, 9.2, roadDistZ)) * roadActiveX * (1.0 - roadMask);
    landCol = mix(landCol, vec3(0.66, 0.61, 0.52), shoulderMask * 0.65);
    landCol = mix(landCol, asphaltCol, roadMask);

    // Sunlit Concrete Launch Pad Apron (dist < 95m around Stage 0)
    float padApronMask = 1.0 - smoothstep(78.0, 96.0, dist);
    vec3 concreteCol = vec3(0.71, 0.70, 0.67) + (midNoise - 0.5) * 0.04;
    // Subtle concrete expansion joints near pad
    vec2 gridUv = abs(fract(p * 0.08) - 0.5);
    float jointLine = 1.0 - smoothstep(0.47, 0.495, max(gridUv.x, gridUv.y));
    concreteCol *= 1.0 - (1.0 - jointLine) * 0.06 * detailFade;
    landCol = mix(landCol, concreteCol, padApronMask);

    // ===================== SHORELINE: BRIGHT SANDY BEACH + OCEAN SURF FOAM =====================
    float beachBand = smoothstep(-58.0, -14.0, signedShore) * (1.0 - smoothstep(0.0, 8.0, signedShore));
    vec3 brightBeach = vec3(0.84, 0.76, 0.62) + (fineNoise - 0.5) * 0.035;
    landCol = mix(landCol, brightBeach, beachBand * 0.88);

    // Wet sand right at water edge
    float wetSand = smoothstep(-9.0, 1.5, signedShore) * (1.0 - smoothstep(1.5, 6.0, signedShore));
    landCol = mix(landCol, vec3(0.64, 0.56, 0.44), wetSand * 0.55);

    // ===================== OCEAN: SUNLIT GULF OF MEXICO =====================
    float depthFactor = smoothstep(0.0, 420.0, signedShore);
    vec3 shallowWater = vec3(0.176, 0.427, 0.600); // #2d6d99
    vec3 deepWater    = vec3(0.114, 0.322, 0.478); // #1d527a
    vec3 oceanCol = mix(shallowWater, deepWater, depthFactor);

    // Animated wave shimmer
    float wave1 = sin(p.x * 0.085 - uTime * 1.15 + sin(p.y * 0.025) * 2.2);
    float wave2 = cos(p.x * 0.042 + p.y * 0.055 - uTime * 0.85);
    float waveNoise = valueNoise(p * 0.04 + vec2(-uTime * 0.18, uTime * 0.09));
    float shimmer = (wave1 * 0.35 + wave2 * 0.35 + (waveNoise - 0.5) * 0.6) * (1.0 - smoothstep(400.0, 4200.0, dist));
    oceanCol += vec3(0.045, 0.075, 0.095) * shimmer;

    // Subtle sunlit ocean specular glint toward sun (+X, +Z)
    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    vec3 sunDir = normalize(vec3(220.0, 260.0, 180.0));
    vec3 waveNormal = normalize(vec3(wave1 * 0.055, 1.0, wave2 * 0.055));
    vec3 halfVec = normalize(sunDir + viewDir);
    float spec = pow(max(dot(waveNormal, halfVec), 0.0), 48.0);
    oceanCol += vec3(0.42, 0.40, 0.34) * spec * (1.0 - smoothstep(300.0, 5500.0, dist));

    // Blend land -> ocean cleanly across shoreline
    float waterMask = smoothstep(-2.0, 5.5, signedShore);
    vec3 surfaceCol = mix(landCol, oceanCol, waterMask);

    // Rolling white surf foam line along shoreline
    float surfWave = sin(uTime * 1.35 + p.y * 0.022) * 2.8;
    float foamDist = abs(signedShore - (3.5 + surfWave));
    float foamLine = (1.0 - smoothstep(0.6, 5.2, foamDist)) * (0.65 + 0.35 * waveNoise);
    float secondaryFoam = (1.0 - smoothstep(0.5, 4.0, abs(signedShore - (15.0 + surfWave * 0.7)))) * 0.35 * waveNoise;
    surfaceCol = mix(surfaceCol, vec3(0.94, 0.97, 0.99), clamp(foamLine + secondaryFoam, 0.0, 0.88));

    // ===================== SEAMLESS ATMOSPHERIC HORIZON FADE =====================
    // Smoothly blends the circular horizon into the exact Sky Dome horizon color (#e8dcc6)
    float horizonFade = smoothstep(2400.0, 10200.0, dist);
    vec3 dayCol = mix(surfaceCol, uHorizonColor, horizonFade);

    // Scale cleanly to cosmic black as atmosphereFactor -> 0
    vec3 finalCol = dayCol * uAtmosphere;
    float alpha = smoothstep(0.06, 0.22, uAtmosphere);
    gl_FragColor = vec4(finalCol, alpha);
  }
`;

/**
 * Fast deterministic 3D value noise & FBM for seamless spherical planet textures
 * (zero polar pinching, zero UV seam at lon = ±PI).
 */
const PERM = new Uint8Array(512);
(() => {
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  let seed = 1337;
  for (let i = 255; i > 0; i--) {
    seed = (seed * 16807) % 2147483647;
    const j = seed % (i + 1);
    const tmp = p[i];
    p[i] = p[j];
    p[j] = tmp;
  }
  for (let i = 0; i < 512; i++) PERM[i] = p[i & 255];
})();

function hash3(ix: number, iy: number, iz: number): number {
  return PERM[(PERM[(PERM[ix & 255] + (iy & 255)) & 255] + (iz & 255)) & 255] / 255;
}

function noise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const n000 = hash3(ix, iy, iz);
  const n100 = hash3(ix + 1, iy, iz);
  const n010 = hash3(ix, iy + 1, iz);
  const n110 = hash3(ix + 1, iy + 1, iz);
  const n001 = hash3(ix, iy, iz + 1);
  const n101 = hash3(ix + 1, iy, iz + 1);
  const n011 = hash3(ix, iy + 1, iz + 1);
  const n111 = hash3(ix + 1, iy + 1, iz + 1);

  const nx00 = n000 + (n100 - n000) * ux;
  const nx10 = n010 + (n110 - n010) * ux;
  const nx01 = n001 + (n101 - n001) * ux;
  const nx11 = n011 + (n111 - n011) * ux;
  const nxy0 = nx00 + (nx10 - nx00) * uy;
  const nxy1 = nx01 + (nx11 - nx01) * uy;
  return nxy0 + (nxy1 - nxy0) * uz;
}

function fbm3(x: number, y: number, z: number, octaves = 4): number {
  let value = 0;
  let amp = 0.52;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    value += amp * noise3(x * freq, y * freq, z * freq);
    freq *= 2.08;
    amp *= 0.48;
  }
  return value;
}

function smoothstepJS(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function lerpJS(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Photorealistic 2048x1024 procedural Blue Marble Earth texture + matching
 * 2048x1024 Roughness/Specular map (glossy sun-glinting oceans, matte continents).
 */
function createBlueMarbleEarthTextures(): {
  albedoMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} | null {
  if (typeof document === 'undefined') return null;
  const width = 1024;
  const height = 512;

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = width;
  albedoCanvas.height = height;
  const albedoCtx = albedoCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = width;
  roughCanvas.height = height;
  const roughCtx = roughCanvas.getContext('2d');

  if (!albedoCtx || !roughCtx) return null;

  const albedoImg = albedoCtx.createImageData(width, height);
  const roughImg = roughCtx.createImageData(width, height);
  const aData = albedoImg.data;
  const rData = roughImg.data;

  // Macro continental lobes (lon in rad [-PI, PI], lat in rad [-PI/2, PI/2])
  // Inspired by North America (Gulf of Mexico / Texas), South America, Europe/Africa, Eurasia, Australia
  const lobes = [
    // North America & Central America
    { lon: -1.78, lat: 0.72, rLon: 0.56, rLat: 0.36, w: 0.68 },
    { lon: -1.52, lat: 0.52, rLon: 0.34, rLat: 0.22, w: 0.52 },
    { lon: -1.85, lat: 0.38, rLon: 0.22, rLat: 0.16, w: 0.44 },
    { lon: -1.52, lat: 0.22, rLon: 0.14, rLat: 0.11, w: 0.38 },
    // Gulf of Mexico indentation (negative lobe carves the coastal bay!)
    { lon: -1.56, lat: 0.42, rLon: 0.15, rLat: 0.11, w: -0.42 },
    // Greenland
    { lon: -0.72, lat: 1.24, rLon: 0.24, rLat: 0.16, w: 0.55 },
    // South America
    { lon: -1.04, lat: -0.18, rLon: 0.26, rLat: 0.34, w: 0.65 },
    { lon: -1.16, lat: -0.58, rLon: 0.15, rLat: 0.3, w: 0.52 },
    // Africa & Arabia
    { lon: 0.32, lat: 0.24, rLon: 0.38, rLat: 0.28, w: 0.68 },
    { lon: 0.44, lat: -0.24, rLon: 0.24, rLat: 0.34, w: 0.64 },
    { lon: 0.82, lat: 0.42, rLon: 0.22, rLat: 0.18, w: 0.52 },
    // Europe & Eurasia
    { lon: 0.36, lat: 0.88, rLon: 0.42, rLat: 0.22, w: 0.58 },
    { lon: 1.48, lat: 0.82, rLon: 0.82, rLat: 0.34, w: 0.68 },
    { lon: 1.78, lat: 0.42, rLon: 0.42, rLat: 0.24, w: 0.56 },
    // Australia
    { lon: 2.34, lat: -0.44, rLon: 0.28, rLat: 0.2, w: 0.58 },
  ];

  // Precompute cos/sin lookup tables for speed
  const cosLon = new Float32Array(width);
  const sinLon = new Float32Array(width);
  const lonArr = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const lon = (x / width) * Math.PI * 2 - Math.PI;
    lonArr[x] = lon;
    cosLon[x] = Math.cos(lon);
    sinLon[x] = Math.sin(lon);
  }

  for (let y = 0; y < height; y++) {
    const v = y / (height - 1);
    const lat = (0.5 - v) * Math.PI; // +PI/2 (north) .. -PI/2 (south)
    const absLatDeg = Math.abs((lat * 180) / Math.PI);
    const cosLat = Math.cos(lat);
    const sinLat = Math.sin(lat);

    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const sx = cosLat * cosLon[x];
      const sy = sinLat;
      const sz = cosLat * sinLon[x];

      // Macro continental field
      let macro = -0.34;
      const lon = lonArr[x];
      for (let k = 0; k < lobes.length; k++) {
        const l = lobes[k];
        let dLon = lon - l.lon;
        if (dLon > Math.PI) dLon -= Math.PI * 2;
        else if (dLon < -Math.PI) dLon += Math.PI * 2;
        const dx = dLon / l.rLon;
        const dy = (lat - l.lat) / l.rLat;
        const d2 = dx * dx + dy * dy;
        if (d2 < 3.2) {
          macro += l.w * Math.exp(-d2 * 1.15);
        }
      }

      // Multi-octave spherical FBM coastline & relief noise
      const fbmCoast = fbm3(sx * 3.1 + 4.2, sy * 3.1 - 1.7, sz * 3.1 + 2.8, 4);
      const detail = noise3(sx * 14.5 - 3.1, sy * 14.5 + 2.4, sz * 14.5 - 5.2);
      const elev = macro + (fbmCoast - 0.5) * 0.62 + (detail - 0.5) * 0.08;

      // Polar ice cap mask (|lat| > 72 deg with jagged organic edge)
      const iceThreshold = 72.0 + (fbmCoast - 0.5) * 8.5;
      const polarIce = smoothstepJS(iceThreshold - 2.5, iceThreshold + 3.0, absLatDeg);

      let r: number;
      let g: number;
      let b: number;
      let rough: number;

      if (polarIce > 0.55) {
        // Bright sunlit polar ice cap
        const iceShade = 0.92 + detail * 0.08;
        r = 232 * iceShade;
        g = 243 * iceShade;
        b = 255 * iceShade;
        rough = 165; // semi-matte snow/ice (~0.65)
      } else if (elev < 0) {
        // Ocean bathymetry: #07254e abyssal -> #0e437a mid -> #1b6ca8 & #2fa4c7 luminous turquoise coastal shelves
        const shelf = smoothstepJS(-0.14, 0.0, elev);
        const midOcean = smoothstepJS(-0.46, -0.1, elev);
        const ultraCoast = smoothstepJS(-0.042, 0.0, elev);

        // Abyssal (#07254e: 7,37,78) -> Mid (#0e437a: 14,67,122)
        r = lerpJS(7, 14, midOcean);
        g = lerpJS(37, 67, midOcean);
        b = lerpJS(78, 122, midOcean);

        // Mid -> Coastal shelf (#1b6ca8: 27,108,168)
        r = lerpJS(r, 27, shelf * 0.85);
        g = lerpJS(g, 108, shelf * 0.85);
        b = lerpJS(b, 168, shelf * 0.85);

        // Shallow turquoise shoals (#2fa4c7: 47,164,199), boosted in tropical/subtropical latitudes
        const tropBoost = 1.0 - smoothstepJS(22, 55, absLatDeg) * 0.55;
        const turq = ultraCoast * tropBoost;
        r = lerpJS(r, 47, turq);
        g = lerpJS(g, 164, turq);
        b = lerpJS(b, 199, turq);

        // Subtle oceanic current variation
        const cur = (detail - 0.5) * 10;
        r += cur * 0.5;
        g += cur * 0.8;
        b += cur;

        // Glossy ocean roughness for realistic sun glint (0.20..0.28 -> 50..72)
        rough = lerpJS(52, 74, shelf);
      } else {
        // Organic Landmass Biomes
        const moisture = fbm3(sx * 4.4 - 6.1, sy * 4.4 + 3.3, sz * 4.4 - 1.9, 3);
        // Subtropical arid belt (Sahara / Texas / Arabia / Outback around 16..36 deg)
        const desertBand =
          smoothstepJS(10, 22, absLatDeg) * (1.0 - smoothstepJS(32, 46, absLatDeg));
        const aridity = smoothstepJS(0.32, 0.68, desertBand * 0.82 + (0.62 - moisture) * 0.65);

        // Tropical forest (#285430: 40,84,48) -> Olive plains (#4f703f: 79,112,63)
        const tempMix = smoothstepJS(8, 42, absLatDeg) * 0.7 + (1.0 - moisture) * 0.35;
        r = lerpJS(40, 79, Math.min(1, tempMix));
        g = lerpJS(84, 112, Math.min(1, tempMix));
        b = lerpJS(48, 63, Math.min(1, tempMix));

        // Sunlit golden desert (#c4a878: 196,168,120)
        r = lerpJS(r, 196, aridity);
        g = lerpJS(g, 168, aridity);
        b = lerpJS(b, 120, aridity);

        // High mountain ridges & snow peaks
        const mountain = smoothstepJS(0.24, 0.44, elev);
        r = lerpJS(r, 126, mountain * 0.65);
        g = lerpJS(g, 118, mountain * 0.65);
        b = lerpJS(b, 108, mountain * 0.65);

        const snowPeak = smoothstepJS(0.4, 0.56, elev);
        r = lerpJS(r, 228, snowPeak * 0.85);
        g = lerpJS(g, 236, snowPeak * 0.85);
        b = lerpJS(b, 245, snowPeak * 0.85);

        // Fine terrain micro-contrast
        const micro = (detail - 0.5) * 24;
        r += micro;
        g += micro * 0.95;
        b += micro * 0.85;

        // Matte continents (roughness ~ 0.84..0.94 -> 214..240)
        rough = lerpJS(216, 242, aridity * 0.5 + mountain * 0.5);
      }

      // Soft transition into polar ice edge
      if (polarIce > 0.02 && polarIce <= 0.55) {
        const t = polarIce / 0.55;
        r = lerpJS(r, 236, t);
        g = lerpJS(g, 244, t);
        b = lerpJS(b, 254, t);
        rough = lerpJS(rough, 168, t);
      }

      aData[idx] = Math.max(0, Math.min(255, r));
      aData[idx + 1] = Math.max(0, Math.min(255, g));
      aData[idx + 2] = Math.max(0, Math.min(255, b));
      aData[idx + 3] = 255;

      const rv = Math.max(0, Math.min(255, rough));
      rData[idx] = rv;
      rData[idx + 1] = rv;
      rData[idx + 2] = rv;
      rData[idx + 3] = 255;
    }
  }

  albedoCtx.putImageData(albedoImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);

  const albedoMap = new THREE.CanvasTexture(albedoCanvas);
  albedoMap.wrapS = THREE.RepeatWrapping;
  albedoMap.wrapT = THREE.ClampToEdgeWrapping;
  albedoMap.colorSpace = THREE.SRGBColorSpace;
  albedoMap.anisotropy = 8;
  albedoMap.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.ClampToEdgeWrapping;
  roughnessMap.anisotropy = 8;
  roughnessMap.needsUpdate = true;

  return { albedoMap, roughnessMap };
}

/**
 * High-detail 2048x1024 crisp white swirling orbital cloud sphere texture:
 * Trade-wind streaks + realistic spiral cyclone/hurricane swirls with soft feathered alpha.
 */
function createCloudLayerTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const width = 1024;
  const height = 512;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(width, height);
  const data = img.data;

  // 6 spiral cyclone / hurricane weather systems in (lon, lat) space
  const cyclones = [
    { lon: -1.48, lat: 0.44, radius: 0.24, spin: 3.8 }, // Gulf / Atlantic hurricane
    { lon: -2.25, lat: -0.35, radius: 0.28, spin: -3.4 }, // South Pacific cyclone
    { lon: -0.45, lat: 0.82, radius: 0.3, spin: 3.5 }, // North Atlantic extratropical swirl
    { lon: 1.15, lat: -0.52, radius: 0.26, spin: -3.6 }, // Indian Ocean cyclone
    { lon: 2.18, lat: 0.34, radius: 0.25, spin: 4.0 }, // West Pacific typhoon
    { lon: 0.62, lat: 0.96, radius: 0.28, spin: 3.2 }, // Eurasian weather front
  ];

  const lonArr = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    lonArr[x] = (x / width) * Math.PI * 2 - Math.PI;
  }

  for (let y = 0; y < height; y++) {
    const v = y / (height - 1);
    const lat = (0.5 - v) * Math.PI;
    const absLat = Math.abs(lat);

    // Trade-wind / jet-stream latitude envelope (ITCZ + mid-latitude storm tracks)
    const itcz = Math.exp(-Math.pow((lat - 0.08) / 0.22, 2)) * 0.22;
    const midLat = Math.exp(-Math.pow((absLat - 0.78) / 0.34, 2)) * 0.26;
    const bandBoost = itcz + midLat;

    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      let lon = lonArr[x];
      let wLat = lat;
      let cycloneBoost = 0;

      // Apply spiral vortex domain warp near cyclones
      for (let c = 0; c < cyclones.length; c++) {
        const cyc = cyclones[c];
        let dLon = lon - cyc.lon;
        if (dLon > Math.PI) dLon -= Math.PI * 2;
        else if (dLon < -Math.PI) dLon += Math.PI * 2;
        const dLat = wLat - cyc.lat;
        const r2 = dLon * dLon + dLat * dLat;
        const maxR2 = cyc.radius * cyc.radius * 2.4;
        if (r2 < maxR2) {
          const dist = Math.sqrt(r2);
          const falloff = Math.exp(-r2 / (cyc.radius * cyc.radius * 0.45));
          const twist = cyc.spin * falloff;
          const ct = Math.cos(twist);
          const st = Math.sin(twist);
          const rLon = dLon * ct - dLat * st;
          const rLat = dLon * st + dLat * ct;
          lon = cyc.lon + rLon;
          wLat = Math.max(-1.55, Math.min(1.55, cyc.lat + rLat));
          // Clear tiny eye at very center, bright dense eyewall around it
          const eyeMask = smoothstepJS(0.014, 0.045, dist);
          cycloneBoost += falloff * eyeMask * 0.48;
        }
      }

      const wCosLat = Math.cos(wLat);
      const sx = wCosLat * Math.cos(lon);
      const sy = Math.sin(wLat);
      const sz = wCosLat * Math.sin(lon);

      // Stretched zonal trade-wind coordinates (elongated along longitude)
      const warp = fbm3(sx * 2.8 + 7.1, sy * 5.2 - 2.3, sz * 2.8 + 4.4, 3);
      const cloudField =
        fbm3(
          sx * 3.4 + (warp - 0.5) * 1.45,
          sy * 6.8 + (warp - 0.5) * 0.95,
          sz * 3.4 - (warp - 0.5) * 1.45,
          4,
        ) +
        bandBoost +
        cycloneBoost;

      const wispy = smoothstepJS(0.56, 0.88, cloudField);
      const alpha = Math.max(0, Math.min(255, Math.round(wispy * 242)));

      data[idx] = 250;
      data[idx + 1] = 253;
      data[idx + 2] = 255;
      data[idx + 3] = alpha;
    }
  }

  ctx.putImageData(img, 0, 0);

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

/* ============================================================================
 * TRUE GLSL RAYLEIGH ATMOSPHERIC SCATTERING RIM SHADERS (radius 1762 & 1790)
 * Brilliant azure-sky-blue (#38bdf8) -> luminous cyan-white horizon (#e0f4ff)
 * on the sunlit limb, fading naturally into pure space black on the dark side.
 * ========================================================================== */
const RAYLEIGH_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

// Thin front-side atmospheric limb haze hugging Earth's curvature (radius = 1762)
const RAYLEIGH_FRONT_FRAGMENT = /* glsl */ `
  uniform vec3 uSunDir;
  uniform float uOpacity;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    float rim = pow(1.0 - max(dot(N, V), 0.0), 3.4);
    float sunLit = smoothstep(-0.25, 0.65, dot(N, normalize(uSunDir)));

    vec3 azureBlue = vec3(0.22, 0.74, 0.97);     // #38bdf8
    vec3 horizonWhite = vec3(0.88, 0.96, 1.0);   // #e0f4ff
    vec3 col = mix(azureBlue, horizonWhite, pow(rim, 1.35));

    float alpha = rim * sunLit * 0.88 * uOpacity;
    if (alpha < 0.002) discard;
    gl_FragColor = vec4(col * (1.05 + rim * 0.45), alpha);
  }
`;

// Outer Rayleigh scattering halo (radius = 1790, THREE.BackSide)
const RAYLEIGH_BACK_FRAGMENT = /* glsl */ `
  uniform vec3 uSunDir;
  uniform float uOpacity;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    // On BackSide shell, N points outward from Earth center; rim peaks along horizon limb
    float viewGrazing = 1.0 - max(dot(-N, V), 0.0);
    float rim = pow(clamp(viewGrazing, 0.0, 1.0), 3.4);
    // Soft outer fade right at the outer silhouette of r = 1790 so there is never a hard ring edge
    float outerSoft = smoothstep(0.0, 0.34, max(dot(-N, V), 0.0));
    float sunLit = smoothstep(-0.25, 0.65, dot(N, normalize(uSunDir)));

    vec3 azureBlue = vec3(0.22, 0.74, 0.97);     // #38bdf8
    vec3 horizonWhite = vec3(0.88, 0.96, 1.0);   // #e0f4ff
    vec3 col = mix(azureBlue, horizonWhite, smoothstep(0.35, 0.9, rim));

    float alpha = rim * outerSoft * sunLit * 1.15 * uOpacity;
    if (alpha < 0.002) discard;
    gl_FragColor = vec4(col * 1.25, alpha);
  }
`;

interface CloudCluster {
  x: number;
  y: number;
  z: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  opacity: number;
  puffs: Array<{ dx: number; dy: number; dz: number; r: number }>;
}

export const StarbaseTerrain: React.FC<StarbaseTerrainProps> = ({
  snapshot,
  onSelectPart,
}) => {
  const terrainMatRef = useRef<THREE.ShaderMaterial>(null);
  const delugeRingRef = useRef<THREE.MeshBasicMaterial>(null);
  const loxMistRingRef = useRef<THREE.MeshBasicMaterial>(null);
  const loxMistPlumeRef = useRef<THREE.MeshBasicMaterial>(null);
  const flareFlameRef = useRef<THREE.MeshBasicMaterial>(null);
  const cloudsGroupRef = useRef<THREE.Group>(null);
  const earthGroupRef = useRef<THREE.Group>(null);
  const cloudSphereRef = useRef<THREE.Mesh>(null);

  const earthTextures = useMemo(() => createBlueMarbleEarthTextures(), []);
  const cloudTexture = useMemo(() => createCloudLayerTexture(), []);

  const rayleighFrontMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: RAYLEIGH_VERTEX_SHADER,
        fragmentShader: RAYLEIGH_FRONT_FRAGMENT,
        uniforms: {
          uSunDir: { value: new THREE.Vector3(220, 260, 180).normalize() },
          uOpacity: { value: 1.0 },
        },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.FrontSide,
        toneMapped: false,
      }),
    [],
  );

  const rayleighBackMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: RAYLEIGH_VERTEX_SHADER,
        fragmentShader: RAYLEIGH_BACK_FRAGMENT,
        uniforms: {
          uSunDir: { value: new THREE.Vector3(220, 260, 180).normalize() },
          uOpacity: { value: 1.0 },
        },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.BackSide,
        toneMapped: false,
      }),
    [],
  );

  useEffect(() => {
    return () => {
      earthTextures?.albedoMap.dispose();
      earthTextures?.roughnessMap.dispose();
      cloudTexture?.dispose();
      rayleighFrontMat.dispose();
      rayleighBackMat.dispose();
    };
  }, [earthTextures, cloudTexture, rayleighFrontMat, rayleighBackMat]);

  const terrainUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uAtmosphere: { value: 1.0 },
      uHorizonColor: { value: new THREE.Color('#e8dcc6') },
    }),
    [],
  );

  // 36 realistic high coastal cumulus cloud clusters at y = 650..1350m, radial dist = 550..3800m
  const skyClouds = useMemo<CloudCluster[]>(() => {
    const clusters: CloudCluster[] = [];
    for (let i = 0; i < 36; i++) {
      const angle = (i / 36) * Math.PI * 2 + (i % 7) * 0.19;
      const dist = 550 + ((i * 211 + 137) % 3250); // 550m..3800m (never over tower)
      const y = 650 + ((i * 83 + 41) % 700); // 650m..1350m realistic coastal cumulus altitude
      const scaleX = 1.4 + (i % 6) * 0.2; // 1.4..2.4
      const scaleY = 0.22 + (i % 5) * 0.03; // 0.22..0.34 flattened vertically
      const scaleZ = 1.4 + ((i + 3) % 6) * 0.2; // 1.4..2.4
      const opacity = 0.48 + (i % 5) * 0.035; // 0.48..0.62 soft sunlit translucent
      const puffs = [
        { dx: 0, dy: 0, dz: 0, r: 44 },
        { dx: 36, dy: -3, dz: 10, r: 36 },
        { dx: -38, dy: -4, dz: -8, r: 38 },
        { dx: 16, dy: 10, dz: -14, r: 30 },
        { dx: -15, dy: 8, dz: 18, r: 28 },
      ];
      clusters.push({
        x: Math.cos(angle) * dist,
        y,
        z: Math.sin(angle) * dist,
        scaleX,
        scaleY,
        scaleZ,
        opacity,
        puffs,
      });
    }
    return clusters;
  }, []);

  // 6 tapered OLM support pillars in a hexagonal ring around (0, 0, 0)
  const olmPillars = useMemo(() => {
    const list: Array<{ x: number; z: number; angle: number }> = [];
    const radius = 7.4;
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2 + Math.PI / 6;
      list.push({
        x: Math.cos(angle) * radius,
        z: Math.sin(angle) * radius,
        angle,
      });
    }
    return list;
  }, []);

  // 20 Articulated Hold-Down Clamps arranged radially around radius 4.8m on OLM launch ring
  const holdDownClamps = useMemo(() => {
    const list: Array<{ x: number; z: number; angle: number }> = [];
    const r = 4.8;
    for (let i = 0; i < 20; i++) {
      const angle = (i / 20) * Math.PI * 2;
      list.push({
        x: Math.cos(angle) * r,
        z: Math.sin(angle) * r,
        angle,
      });
    }
    return list;
  }, []);

  // Cryo Tank Farm vertical LOX / CH4 storage towers
  const cryoTowers = useMemo(
    () => [
      { x: -68, z: -50, h: 31, r: 4.1 },
      { x: -80, z: -50, h: 31, r: 4.1 },
      { x: -92, z: -50, h: 31, r: 4.1 },
      { x: -68, z: -66, h: 28, r: 3.9 },
      { x: -80, z: -66, h: 28, r: 3.9 },
      { x: -92, z: -66, h: 28, r: 3.9 },
    ],
    [],
  );

  // Perimeter light towers around Stage 0
  const lightTowers = useMemo(
    () => [
      { x: 46, z: -48, rotY: -2.4 },
      { x: 46, z: 48, rotY: 2.4 },
      { x: -54, z: 48, rotY: 0.7 },
      { x: -54, z: -32, rotY: -0.7 },
    ],
    [],
  );

  const atm = THREE.MathUtils.clamp(snapshot.atmosphereFactor, 0, 1);

  useFrame(({ clock }, delta) => {
    const t = clock.getElapsedTime();

    if (terrainMatRef.current) {
      terrainMatRef.current.uniforms.uTime.value = t;
      terrainMatRef.current.uniforms.uAtmosphere.value = atm;
    }

    if (cloudsGroupRef.current) {
      cloudsGroupRef.current.rotation.y = t * 0.004;
    }

    if (delugeRingRef.current) {
      const deluge = snapshot.waterDelugeIntensity;
      const pulse = 0.86 + Math.sin(t * 24) * 0.14;
      delugeRingRef.current.opacity = THREE.MathUtils.clamp(deluge * 0.92 * pulse, 0, 0.95);
    }

    if (loxMistRingRef.current) {
      loxMistRingRef.current.opacity = 0.24 + Math.sin(t * 1.9) * 0.08;
    }
    if (loxMistPlumeRef.current) {
      loxMistPlumeRef.current.opacity = 0.14 + Math.cos(t * 1.4) * 0.05;
    }

    if (flareFlameRef.current) {
      flareFlameRef.current.opacity = 0.8 + Math.sin(t * 16) * 0.18;
    }

    if (earthGroupRef.current) {
      earthGroupRef.current.rotation.y += delta * 0.0042;
    }
    if (cloudSphereRef.current) {
      cloudSphereRef.current.rotation.y += delta * 0.0072;
    }
  });

  // 100% MUTUAL EXCLUSION between Ground / Starbase World and Space / Orbital Earth World
  const isSpaceWorld = snapshot.atmosphereFactor < 0.35;
  // Smooth fade-in of Earth & Rayleigh atmosphere as vehicle crosses atmosphereFactor 0.34 -> 0.22
  const earthOpacity = THREE.MathUtils.clamp(
    (0.34 - snapshot.atmosphereFactor) / (0.34 - 0.22),
    0,
    1,
  );
  const delugeIntensity = snapshot.waterDelugeIntensity;
  const clampOpen = THREE.MathUtils.clamp(snapshot.holdDownClampOpen, 0, 1);
  // 0.08 rad tilts inward gripping Booster's base ring; -0.65 rad pivots outward releasing Booster
  const clampTilt = THREE.MathUtils.lerp(0.08, -0.65, clampOpen);

  // Smooth altitude motion (no static cut!)
  let earthY = -1980;
  if (snapshot.phase === 'MAX_Q_SPACE') {
    earthY = -1820 - snapshot.phaseProgress * 160;
  } else if (
    snapshot.phase === 'BOOSTER_BOOSTBACK' ||
    snapshot.phase === 'SHIP_REENTRY'
  ) {
    earthY = -1980 + snapshot.phaseProgress * 220;
  }

  rayleighFrontMat.uniforms.uOpacity.value = earthOpacity;
  rayleighBackMat.uniforms.uOpacity.value = earthOpacity;

  return (
    <group>
      {/* ===================== UNIFIED 22 KM CIRCULAR COASTAL TERRAIN + OCEAN (GROUND WORLD ONLY) ===================== */}
      {!isSpaceWorld && (
        <group>
          {/* Single circular horizon mesh — ZERO square edges, ZERO coplanar Z-fighting */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
            <circleGeometry args={[11000, 96]} />
            <shaderMaterial
              ref={terrainMatRef}
              vertexShader={TERRAIN_VERTEX_SHADER}
              fragmentShader={TERRAIN_FRAGMENT_SHADER}
              uniforms={terrainUniforms}
              transparent={false}
              depthWrite={true}
            />
          </mesh>

          {/* 36 High Coastal Cumulus Cloud Clusters (y = 650..1350m, radial dist = 550..3800m) */}
          <group ref={cloudsGroupRef}>
            {skyClouds.map((cluster, idx) => (
              <group
                key={idx}
                position={[cluster.x, cluster.y, cluster.z]}
                scale={[cluster.scaleX, cluster.scaleY, cluster.scaleZ]}
              >
                {cluster.puffs.map((p, pIdx) => (
                  <mesh key={pIdx} position={[p.dx, p.dy, p.dz]}>
                    <sphereGeometry args={[p.r, 12, 10]} />
                    <meshStandardMaterial
                      color="#fbfdff"
                      roughness={0.96}
                      metalness={0.0}
                      transparent
                      opacity={cluster.opacity}
                      depthWrite={false}
                    />
                  </mesh>
                ))}
              </group>
            ))}
          </group>

          {/* Raised Stage 0 OLM Concrete Foundation Slab (solid 3D slab, top at y = 0.6m) */}
          <mesh position={[-8, 0.3, 0]} receiveShadow>
            <boxGeometry args={[62, 0.6, 56]} />
            <meshStandardMaterial color="#bebbb2" roughness={0.84} metalness={0.06} />
          </mesh>

          {/* Safety Perimeter Curb Markings on Top of Raised Foundation (y = 0.64m) */}
          <mesh position={[23.0, 0.64, 0]}>
            <boxGeometry args={[0.5, 0.08, 56]} />
            <meshStandardMaterial color="#eab308" roughness={0.55} />
          </mesh>
          <mesh position={[-8, 0.64, 28.0]}>
            <boxGeometry args={[62, 0.08, 0.5]} />
            <meshStandardMaterial color="#eab308" roughness={0.55} />
          </mesh>
          <mesh position={[-8, 0.64, -28.0]}>
            <boxGeometry args={[62, 0.08, 0.5]} />
            <meshStandardMaterial color="#eab308" roughness={0.55} />
          </mesh>

          {/* ===================== ORBITAL LAUNCH MOUNT (OLM) AT (0, 0, 0) ===================== */}
          <group position={[0, 0, 0]}>
            {/* Reinforced OLM Concrete Plinth (sits cleanly atop y = 0.6m slab) */}
            <mesh position={[0, 0.9, 0]} receiveShadow>
              <cylinderGeometry args={[12.8, 14.0, 0.6, 24]} />
              <meshStandardMaterial color="#b0ada5" roughness={0.84} metalness={0.08} />
            </mesh>

            {/* Water-Cooled Steel Flame Deflector Plate */}
            <mesh position={[0, 1.38, 0]} receiveShadow>
              <cylinderGeometry args={[8.8, 9.6, 0.42, 24]} />
              <meshStandardMaterial
                color="#8a96a3"
                metalness={0.68}
                roughness={0.32}
                emissive="#bae6fd"
                emissiveIntensity={delugeIntensity * 0.35}
              />
            </mesh>

            {/* Bright White-Blue Water Deluge Spray Ring */}
            {delugeIntensity > 0.02 && (
              <group position={[0, 1.85, 0]}>
                <mesh rotation={[-Math.PI / 2, 0, 0]}>
                  <ringGeometry args={[2.2, 11.2, 36]} />
                  <meshBasicMaterial
                    ref={delugeRingRef}
                    color={[1.5, 1.9, 2.3]}
                    toneMapped={false}
                    transparent
                    opacity={0.78}
                    blending={THREE.AdditiveBlending}
                    depthWrite={false}
                    side={THREE.DoubleSide}
                  />
                </mesh>
                <mesh position={[0, 2.4, 0]}>
                  <cylinderGeometry args={[8.2, 4.4, 4.8, 24, 1, true]} />
                  <meshBasicMaterial
                    color={[1.35, 1.75, 2.15]}
                    toneMapped={false}
                    transparent
                    opacity={delugeIntensity * 0.5}
                    blending={THREE.AdditiveBlending}
                    depthWrite={false}
                    side={THREE.DoubleSide}
                  />
                </mesh>
              </group>
            )}

            {/* 6 Tapered Concrete & Steel OLM Support Legs */}
            {olmPillars.map((p, i) => (
              <group key={i} position={[p.x, 0, p.z]} rotation={[0, -p.angle, 0]}>
                <mesh position={[0, 0.6 + (SIM_CONSTANTS.OLM_DECK_Y - 1.2) * 0.5, 0]} castShadow receiveShadow>
                  <cylinderGeometry args={[1.25, 1.85, SIM_CONSTANTS.OLM_DECK_Y - 1.2, 12]} />
                  <meshStandardMaterial color="#c4c0b8" roughness={0.72} metalness={0.18} />
                </mesh>
                <mesh position={[-1.05, 0.6 + (SIM_CONSTANTS.OLM_DECK_Y - 1.4) * 0.5, 0]} castShadow>
                  <boxGeometry args={[0.45, SIM_CONSTANTS.OLM_DECK_Y - 1.8, 1.8]} />
                  <meshStandardMaterial color="#6e7a87" metalness={0.62} roughness={0.36} />
                </mesh>
              </group>
            ))}

            {/* 22m High Steel Orbital Launch Table Ring & 20 Articulated Hold-Down Clamps (Clickable) */}
            <group
              onClick={(e) => {
                e.stopPropagation();
                onSelectPart?.('holddown20');
              }}
              onPointerOver={(e) => {
                e.stopPropagation();
                document.body.style.cursor = 'pointer';
              }}
              onPointerOut={() => {
                document.body.style.cursor = 'auto';
              }}
            >
              <mesh position={[0, SIM_CONSTANTS.OLM_DECK_Y - 1.3, 0]} castShadow receiveShadow>
                <cylinderGeometry args={[9.6, 9.8, 2.8, 28, 1, true]} />
                <meshStandardMaterial
                  color="#7c8794"
                  metalness={0.62}
                  roughness={0.36}
                  side={THREE.DoubleSide}
                />
              </mesh>
              <mesh
                position={[0, SIM_CONSTANTS.OLM_DECK_Y + 0.12, 0]}
                rotation={[-Math.PI / 2, 0, 0]}
                receiveShadow
              >
                <ringGeometry args={[4.85, 9.7, 32]} />
                <meshStandardMaterial color="#9aa4b0" metalness={0.58} roughness={0.38} />
              </mesh>
              <mesh position={[0, SIM_CONSTANTS.OLM_DECK_Y - 1.3, 0]} rotation={[Math.PI / 2, 0, 0]}>
                <torusGeometry args={[9.75, 0.52, 10, 32]} />
                <meshStandardMaterial color="#aeb8c4" metalness={0.65} roughness={0.32} />
              </mesh>

              {/* 20 Articulated Steel Hold-Down Clamp Arms around radius 4.8m */}
              {holdDownClamps.map((c, i) => (
                <group
                  key={`clamp-${i}`}
                  position={[c.x, SIM_CONSTANTS.OLM_DECK_Y + 0.14, c.z]}
                  rotation={[0, -c.angle, 0]}
                >
                  {/* Fixed Base Hinge Clevis */}
                  <mesh position={[0.12, 0.16, 0]} castShadow>
                    <boxGeometry args={[0.58, 0.34, 0.54]} />
                    <meshStandardMaterial color="#5c6774" metalness={0.7} roughness={0.34} />
                  </mesh>
                  {/* Articulated Pivoting Clamp Arm: +0.08 rad grips inward, -0.65 rad pivots outward */}
                  <group position={[0, 0.22, 0]} rotation={[0, 0, clampTilt]}>
                    <mesh position={[0, 0.62, 0]} castShadow>
                      <boxGeometry args={[0.36, 1.32, 0.44]} />
                      <meshStandardMaterial color="#cfd7e0" metalness={0.76} roughness={0.26} />
                    </mesh>
                    {/* Inward-facing clamping jaw gripping Booster base ring */}
                    <mesh position={[-0.22, 1.18, 0]} castShadow>
                      <boxGeometry args={[0.36, 0.28, 0.48]} />
                      <meshStandardMaterial color="#d99b26" metalness={0.7} roughness={0.28} />
                    </mesh>
                  </group>
                </group>
              ))}
            </group>

            {/* Subtle Standby Cryogenic LOX Mist Ring before Liftoff */}
            {!snapshot.hasLaunched && (
              <group position={[0, SIM_CONSTANTS.OLM_DECK_Y + 0.45, 0]}>
                <mesh rotation={[-Math.PI / 2, 0, 0]}>
                  <ringGeometry args={[4.4, 8.6, 36]} />
                  <meshBasicMaterial
                    ref={loxMistRingRef}
                    color="#e0f2fe"
                    transparent
                    opacity={0.26}
                    depthWrite={false}
                    side={THREE.DoubleSide}
                  />
                </mesh>
                <mesh position={[0, -1.35, 0]}>
                  <cylinderGeometry args={[6.4, 9.2, 3.2, 28, 1, true]} />
                  <meshBasicMaterial
                    ref={loxMistPlumeRef}
                    color="#f0f9ff"
                    transparent
                    opacity={0.16}
                    depthWrite={false}
                    side={THREE.DoubleSide}
                  />
                </mesh>
              </group>
            )}
          </group>

          {/* ===================== BRIGHT WHITE CRYO TANK FARM ===================== */}
          <group>
            {/* Raised Tank Farm Concrete Pad (solid 3D slab, top at y = 0.5m) */}
            <mesh position={[-80, 0.25, -62]} receiveShadow>
              <boxGeometry args={[50, 0.5, 50]} />
              <meshStandardMaterial color="#b4b1a9" roughness={0.86} metalness={0.05} />
            </mesh>

            {/* 6 Bright White Vertical LOX / CH4 Storage Towers (#e8ecef) */}
            {cryoTowers.map((t, idx) => (
              <group key={idx} position={[t.x, 0.5, t.z]}>
                <mesh position={[0, 1.5, 0]} castShadow receiveShadow>
                  <cylinderGeometry args={[t.r + 0.25, t.r + 0.35, 3, 18]} />
                  <meshStandardMaterial color="#9ea6b0" roughness={0.78} />
                </mesh>
                <mesh position={[0, 3 + t.h / 2, 0]} castShadow receiveShadow>
                  <cylinderGeometry args={[t.r, t.r, t.h, 20]} />
                  <meshStandardMaterial color="#e8ecef" metalness={0.18} roughness={0.34} />
                </mesh>
                <mesh position={[0, 3 + t.h, 0]} castShadow>
                  <sphereGeometry args={[t.r, 18, 12, 0, Math.PI * 2, 0, Math.PI / 2]} />
                  <meshStandardMaterial color="#f2f5f7" metalness={0.2} roughness={0.3} />
                </mesh>
              </group>
            ))}

            {/* 2 Horizontal Subcooler Tanks */}
            {[-78, -84].map((tz, i) => (
              <group key={i} position={[-76, 3.6, tz]}>
                <mesh rotation={[0, 0, Math.PI / 2]} castShadow>
                  <cylinderGeometry args={[2.1, 2.1, 18, 16]} />
                  <meshStandardMaterial color="#e8ecef" metalness={0.25} roughness={0.3} />
                </mesh>
                <mesh position={[-9, 0, 0]}>
                  <sphereGeometry args={[2.1, 14, 10]} />
                  <meshStandardMaterial color="#e8ecef" metalness={0.25} roughness={0.3} />
                </mesh>
                <mesh position={[9, 0, 0]}>
                  <sphereGeometry args={[2.1, 14, 10]} />
                  <meshStandardMaterial color="#e8ecef" metalness={0.25} roughness={0.3} />
                </mesh>
              </group>
            ))}

            {/* Spherical Water Deluge Storage Tank */}
            <group position={[-62, 0.5, -79]}>
              <mesh position={[0, 5.5, 0]} castShadow>
                <cylinderGeometry args={[0.9, 1.2, 11, 12]} />
                <meshStandardMaterial color="#a6b0ba" metalness={0.55} roughness={0.38} />
              </mesh>
              <mesh position={[0, 12.5, 0]} castShadow>
                <sphereGeometry args={[5.4, 20, 16]} />
                <meshStandardMaterial color="#e8ecef" metalness={0.22} roughness={0.32} />
              </mesh>
            </group>

            {/* Cryo Flare Stack */}
            <group position={[-98, 0, -82]}>
              <mesh position={[0, 16, 0]} castShadow>
                <cylinderGeometry args={[0.32, 0.65, 32, 10]} />
                <meshStandardMaterial color="#9aa4b0" metalness={0.62} roughness={0.36} />
              </mesh>
              <mesh position={[0, 33.1, 0]}>
                <coneGeometry args={[0.75, 2.4, 10]} />
                <meshBasicMaterial
                  ref={flareFlameRef}
                  color={[2.5, 1.2, 0.3]}
                  toneMapped={false}
                  transparent
                  opacity={0.85}
                  blending={THREE.AdditiveBlending}
                  depthWrite={false}
                />
              </mesh>
            </group>
          </group>

          {/* ===================== PERIMETER LIGHT TOWERS ===================== */}
          {lightTowers.map((lt, idx) => (
            <group key={idx} position={[lt.x, 0, lt.z]} rotation={[0, lt.rotY, 0]}>
              <mesh position={[0, 14, 0]} castShadow>
                <cylinderGeometry args={[0.25, 0.5, 28, 8]} />
                <meshStandardMaterial color="#b4bec8" metalness={0.6} roughness={0.36} />
              </mesh>
              <mesh position={[0, 28.4, 0]}>
                <boxGeometry args={[0.6, 1.4, 4.2]} />
                <meshStandardMaterial color="#73808e" metalness={0.6} roughness={0.4} />
              </mesh>
            </group>
          ))}
        </group>
      )}

      {/* ===================== PHOTOREALISTIC BLUE MARBLE 3D EARTH (SPACE WORLD ONLY) ===================== */}
      {isSpaceWorld && (
        <group position={[0, earthY, -320]}>
          <group ref={earthGroupRef} rotation={[0.24, -0.58, 0.14]}>
            {/* Blue Marble Earth Surface with matching Glossy Ocean / Matte Continent Roughness Map */}
            <mesh>
              <sphereGeometry args={[1750, 96, 64]} />
              <meshStandardMaterial
                color="#ffffff"
                map={earthTextures?.albedoMap}
                roughnessMap={earthTextures?.roughnessMap}
                roughness={1.0}
                metalness={0.08}
                emissive="#092447"
                emissiveIntensity={0.22 * earthOpacity}
                transparent={earthOpacity < 0.99}
                opacity={earthOpacity}
              />
            </mesh>

            {/* High-Detail Swirling Orbital Cloud Layer Sphere (radius = 1756) */}
            <mesh ref={cloudSphereRef}>
              <sphereGeometry args={[1756, 72, 48]} />
              <meshStandardMaterial
                map={cloudTexture ?? undefined}
                color="#ffffff"
                emissive="#dff0ff"
                emissiveIntensity={0.18 * earthOpacity}
                transparent
                opacity={0.9 * earthOpacity}
                roughness={0.88}
                depthWrite={false}
              />
            </mesh>
          </group>

          {/* Thin Front-Side Rayleigh Atmospheric Limb Haze (radius = 1762) */}
          <mesh material={rayleighFrontMat}>
            <sphereGeometry args={[1762, 72, 48]} />
          </mesh>

          {/* True GLSL Rayleigh Atmospheric Scattering Outer Rim Halo (radius = 1790, BackSide) */}
          <mesh material={rayleighBackMat}>
            <sphereGeometry args={[1790, 72, 48]} />
          </mesh>
        </group>
      )}
    </group>
  );
};

export default StarbaseTerrain;
