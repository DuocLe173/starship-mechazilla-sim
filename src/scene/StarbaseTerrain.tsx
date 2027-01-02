import React, { Suspense, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useTexture } from '@react-three/drei';
import * as THREE from 'three';
import {
  SIM_CONSTANTS,
  type InspectablePartId,
  type SimSnapshot,
  type TimeOfDay,
} from '../sim/types';
import { getSeamlessNoiseTexture } from './noiseTexture';
import { StarbaseProps } from './StarbaseProps';
import { usePartHighlight } from './usePartHighlight';

export interface StarbaseTerrainProps {
  snapshot: SimSnapshot;
  timeOfDay?: TimeOfDay;
  focusedLivePart?: InspectablePartId | null;
  onSelectPart?: (id: InspectablePartId) => void;
}

interface TerrainLightingPreset {
  horizon: string;
  skyMid: string;
  skyZenith: string;
  sunDir: [number, number, number];
  sunLight: [number, number, number];
  skyFill: [number, number, number];
  glint: [number, number, number];
  waterShallow: [number, number, number];
  waterDeep: [number, number, number];
  nightFactor: number;
  stormFactor: number;
}

const TERRAIN_LIGHTING_PRESETS: Record<string, TerrainLightingPreset> = {
  // Ban ngày trong lành — Crisp Photographic Coastal Daylight (pure linear HDR -> AgX)
  dawn: {
    horizon: '#cfe7ff',
    skyMid: '#64a8e8',
    skyZenith: '#1f66b8',
    sunDir: [240, 220, 170],
    sunLight: [1.95, 1.84, 1.66],
    skyFill: [0.16, 0.26, 0.44],
    glint: [1.85, 1.72, 1.48],
    waterShallow: [0.016, 0.18, 0.23],
    waterDeep: [0.003, 0.028, 0.092],
    nightFactor: 0.0,
    stormFactor: 0.0,
  },
  // Hoàng hôn rực rỡ — Rich Dramatic Sunset (warm amber sun + deep cool-indigo shadow fill)
  golden: {
    horizon: '#ff9c63',
    skyMid: '#c46d7a',
    skyZenith: '#233368',
    sunDir: [280, 62, 165],
    sunLight: [2.45, 1.18, 0.46],
    skyFill: [0.09, 0.085, 0.16],
    glint: [2.25, 1.12, 0.42],
    waterShallow: [0.018, 0.095, 0.125],
    waterDeep: [0.003, 0.012, 0.042],
    nightFactor: 0.0,
    stormFactor: 0.0,
  },
  // Ban đêm sáng trăng — Dark Moonlit Coastal Night (linear deep blue fill + dim cool moonlight)
  night: {
    horizon: '#1b3154',
    skyMid: '#0f1f3a',
    skyZenith: '#060d1c',
    sunDir: [-210, 115, -170],
    sunLight: [0.10, 0.14, 0.22],
    skyFill: [0.012, 0.020, 0.036],
    glint: [0.42, 0.54, 0.72],
    waterShallow: [0.003, 0.012, 0.028],
    waterDeep: [0.001, 0.004, 0.012],
    nightFactor: 1.0,
    stormFactor: 0.0,
  },
  // Giông bão ven biển — Rain-Soaked Coastal Storm (seamless #435060 horizon, wet pad & choppy slate Gulf)
  storm: {
    horizon: '#435060',
    skyMid: '#2a3646',
    skyZenith: '#182230',
    sunDir: [200, 140, 150],
    sunLight: [0.34, 0.40, 0.48],
    skyFill: [0.065, 0.088, 0.125],
    glint: [0.55, 0.66, 0.80],
    waterShallow: [0.008, 0.052, 0.062],
    waterDeep: [0.002, 0.011, 0.024],
    nightFactor: 0.0,
    stormFactor: 1.0,
  },
};

const TERRAIN_PBR_PATHS = {
  sand: {
    diffuse: '/assets/pbr/coast_sand_01/diffuse.jpg',
    normal: '/assets/pbr/coast_sand_01/nor_gl.jpg',
    arm: '/assets/pbr/coast_sand_01/arm.jpg',
  },
  marsh: {
    diffuse: '/assets/pbr/aerial_grass_rock/diffuse.jpg',
    normal: '/assets/pbr/aerial_grass_rock/nor_gl.jpg',
    arm: '/assets/pbr/aerial_grass_rock/arm.jpg',
  },
  concrete: {
    diffuse: '/assets/pbr/brushed_concrete_03/diffuse.jpg',
    normal: '/assets/pbr/brushed_concrete_03/nor_gl.jpg',
    arm: '/assets/pbr/brushed_concrete_03/arm.jpg',
  },
} as const;

function createSolidDataTexture(
  r: number,
  g: number,
  b: number,
  a: number,
  colorSpace: THREE.ColorSpace,
): THREE.DataTexture {
  const data = new Uint8Array([r, g, b, a]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.colorSpace = colorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

function configureLoadedPbrTexture(
  tex: THREE.Texture,
  colorSpace: THREE.ColorSpace,
  repeatX = 1,
  repeatY = 1,
): THREE.Texture {
  tex.colorSpace = colorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 4;
  tex.generateMipmaps = true;
  tex.repeat.set(repeatX, repeatY);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Radially-graded circular terrain disk in the XZ plane (facing +Y) so coastal
 * dunes have smooth 3D vertex elevation near Starbase while stretching 22 km
 * to the horizon with zero square edges and a single draw call.
 */
function createCoastalDiskGeometry(
  maxRadius = 11000,
  angularSegments = 96,
  radialRings = 44,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // Center vertex (index 0)
  positions.push(0, 0, 0);
  normals.push(0, 1, 0);
  uvs.push(0.5, 0.5);

  for (let rIdx = 1; rIdx <= radialRings; rIdx++) {
    const t = rIdx / radialRings;
    // Concentrate rings near Starbase (100m - 1200m) for crisp 3D dunes
    const radius = maxRadius * Math.pow(t, 2.35);
    for (let aIdx = 0; aIdx < angularSegments; aIdx++) {
      const theta = (aIdx / angularSegments) * Math.PI * 2;
      const x = Math.cos(theta) * radius;
      const z = Math.sin(theta) * radius;
      positions.push(x, 0, z);
      normals.push(0, 1, 0);
      uvs.push(0.5 + x / (maxRadius * 2), 0.5 + z / (maxRadius * 2));
    }
  }

  // Center fan (CCW viewed from +Y -> normal +Y)
  for (let aIdx = 0; aIdx < angularSegments; aIdx++) {
    const next = (aIdx + 1) % angularSegments;
    indices.push(0, 1 + next, 1 + aIdx);
  }

  // Concentric quads
  for (let rIdx = 1; rIdx < radialRings; rIdx++) {
    const ringStart = 1 + (rIdx - 1) * angularSegments;
    const nextRingStart = 1 + rIdx * angularSegments;
    for (let aIdx = 0; aIdx < angularSegments; aIdx++) {
      const next = (aIdx + 1) % angularSegments;
      const i00 = ringStart + aIdx;
      const i01 = ringStart + next;
      const i10 = nextRingStart + aIdx;
      const i11 = nextRingStart + next;
      indices.push(i00, i11, i10);
      indices.push(i00, i01, i11);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeBoundingSphere();
  return geom;
}

const TERRAIN_VERTEX_SHADER = `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  uniform sampler2D uNoiseTex;
  varying vec3 vWorldPos;
  varying float vElevation;

  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vec2 p = worldPosition.xz;
    float dist = length(p);
    float elev = 0.0;

    // Real 3D coastal dune elevation ONLY outside launch apron (dist > 115m) and inland (signedShore < -25m)
    if (dist > 115.0) {
      vec4 nMacro = texture2D(uNoiseTex, p * 0.00085);
      vec4 nDune  = texture2D(uNoiseTex, p * 0.0024 + vec2(0.19, -0.27));

      float shoreNoise = (nMacro.r - 0.5) * 42.0;
      float shoreX = 240.0 + sin(p.y * 0.004) * 55.0 + sin(p.y * 0.011) * 20.0 + shoreNoise;
      float signedShore = p.x - shoreX;

      float apronClear = smoothstep(115.0, 215.0, dist);
      float inlandClear = smoothstep(-25.0, -88.0, signedShore);

      // Keep Highway 4, Tank Farm, Mega Bay, High Bay, Rocket Garden & tidal lagoon basins 100% flat
      float roadCenterZ = -55.0 + sin(p.x * 0.0045) * 8.0 * (1.0 - smoothstep(-350.0, -80.0, p.x));
      float roadActive = (1.0 - smoothstep(-116.0, -106.0, p.x)) * (1.0 - smoothstep(2200.0, 3400.0, -p.x));
      float roadClear = 1.0 - (1.0 - smoothstep(12.0, 30.0, abs(p.y - roadCenterZ))) * roadActive;
      float tankFarmClear     = smoothstep(42.0, 74.0, length(p - vec2(-80.0, -84.0)));
      float megaBayClear      = smoothstep(52.0, 92.0, length(p - vec2(-165.0, -110.0)));
      float highBayClear      = smoothstep(38.0, 68.0, length(p - vec2(-218.0, -112.0)));
      float rocketGardenClear = smoothstep(28.0, 52.0, length(p - vec2(-135.0, -82.0)));
      float starfactoryClear  = smoothstep(58.0, 88.0, length((p - vec2(-320.0, -135.0)) * vec2(0.82, 1.35)));
      float lagoonFlat        = 1.0 - smoothstep(0.46, 0.62, nMacro.g);
      float farFade = 1.0 - smoothstep(4200.0, 8800.0, dist);

      float duneMask = apronClear * inlandClear * roadClear * tankFarmClear * megaBayClear * highBayClear * rocketGardenClear * starfactoryClear * lagoonFlat * farFade;
      float duneShape = max(0.0, nMacro.r * 0.62 + nDune.r * 0.38 - 0.36);
      elev = duneShape * 8.5 * duneMask;
      worldPosition.y += elev;
    }

    vElevation = elev;
    vWorldPos = worldPosition.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
    #include <logdepthbuf_vertex>
  }
`;

const TERRAIN_FRAGMENT_SHADER = `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform float uTime;
  uniform float uAtmosphere;
  uniform float uScorch;
  uniform float uFireGlow;
  uniform float uNightFactor;
  uniform float uStormFactor;
  uniform vec3 uHorizonColor;
  uniform vec3 uSkyMidColor;
  uniform vec3 uSkyZenithColor;
  uniform vec3 uSunDir;
  uniform vec3 uSunLightColor;
  uniform vec3 uSkyFillColor;
  uniform vec3 uGlintColor;
  uniform vec3 uWaterShallow;
  uniform vec3 uWaterDeep;
  uniform sampler2D uNoiseTex;
  uniform sampler2D uSandDiffuse;
  uniform sampler2D uSandNormal;
  uniform sampler2D uSandArm;
  uniform sampler2D uMarshDiffuse;
  uniform sampler2D uMarshNormal;
  uniform sampler2D uMarshArm;
  uniform sampler2D uConcreteDiffuse;
  uniform sampler2D uConcreteNormal;
  uniform sampler2D uConcreteArm;
  varying vec3 vWorldPos;
  varying float vElevation;

  vec3 safeNorm(vec3 v) {
    float l = length(v);
    return l > 1e-5 ? v / l : vec3(0.0, 1.0, 0.0);
  }

  vec2 safeNorm2(vec2 v) {
    float l = length(v);
    return l > 1e-5 ? v / l : vec2(1.0, 0.0);
  }

  struct PbrSample {
    vec3 albedo;
    vec3 normal;
    float ao;
    float roughness;
  };

  // Dual-scale rotated UV anti-tiling on albedo + single-fetch ARM & distance-culled normal (~55% less texture bandwidth)
  PbrSample samplePbrAntiTile(
    sampler2D diffTex,
    sampler2D normTex,
    sampler2D armTex,
    vec2 p,
    float fineScale,
    float macroNoise,
    float dist
  ) {
    vec2 uvA = p * fineScale;
    // Non-orthogonal ~37 deg rotation + irrational scale ratio 0.273 eliminates repeating patterns
    mat2 rotB = mat2(0.7986, -0.6018, 0.6018, 0.7986);
    vec2 uvB = (rotB * p) * (fineScale * 0.273) + vec2(0.37, 0.71);

    float distShift = smoothstep(130.0, 1050.0, dist);
    float wB = clamp(0.24 + 0.44 * smoothstep(0.22, 0.78, macroNoise) + 0.34 * distShift, 0.16, 0.88);

    vec3 colA = texture2D(diffTex, uvA).rgb;
    vec3 colB = texture2D(diffTex, uvB).rgb;
    vec3 albedo = mix(colA, colB, wB);

    // Sample ARM once at uvA
    vec3 arm = texture2D(armTex, uvA).rgb;

    // Sample normal once at uvA and skip completely beyond 850m (zero pop via smooth fade to flat +Y)
    vec3 sampledNormal = vec3(0.0, 1.0, 0.0);
    if (dist <= 850.0) {
      vec3 nA = texture2D(normTex, uvA).xyz * 2.0 - 1.0;
      float normDetailFade = 1.0 - smoothstep(320.0, 850.0, dist);
      vec2 nXY = nA.xy * normDetailFade;
      sampledNormal = safeNorm(vec3(nXY.x, max(nA.z, 0.15), nXY.y));
    }

    PbrSample res;
    res.albedo = albedo;
    res.normal = sampledNormal;
    res.ao = clamp(arm.r, 0.22, 1.0);
    res.roughness = clamp(arm.g, 0.08, 0.98);
    return res;
  }

  // Cook-Torrance GGX Microfacet Specular BRDF
  float distributionGGX(float NdotH, float roughness) {
    float a = roughness * roughness;
    float a2 = a * a;
    float denom = NdotH * NdotH * (a2 - 1.0) + 1.0;
    return a2 / max(3.14159265 * denom * denom, 0.0001);
  }

  float geometrySchlickGGX(float NdotX, float roughness) {
    float r = roughness + 1.0;
    float k = (r * r) / 8.0;
    return NdotX / max(NdotX * (1.0 - k) + k, 0.0001);
  }

  vec3 evalGGXSpecular(vec3 N, vec3 V, vec3 L, float roughness, vec3 F0) {
    vec3 H = safeNorm(V + L);
    float NdotL = max(dot(N, L), 0.0);
    float NdotV = max(dot(N, V), 0.001);
    float NdotH = max(dot(N, H), 0.0);
    float VdotH = max(dot(V, H), 0.0);

    float D = distributionGGX(NdotH, roughness);
    float G = geometrySchlickGGX(NdotV, roughness) * geometrySchlickGGX(NdotL, roughness);
    vec3 F = F0 + (1.0 - F0) * pow(max(1.0 - VdotH, 0.0), 5.0);
    return (D * G * F) / max(4.0 * NdotV * NdotL, 0.001) * NdotL;
  }

  // Sky dome reflection helper in linear HDR space matching StarbaseScene SKY_FRAGMENT_SHADER
  vec3 sampleSkyReflection(vec3 reflDir, vec3 sunDir) {
    float reflH = clamp(reflDir.y, 0.0, 1.0);
    vec3 skyRefl = mix(uHorizonColor, uSkyMidColor, smoothstep(0.0, 0.26, reflH));
    skyRefl = mix(skyRefl, uSkyZenithColor, smoothstep(0.22, 0.78, reflH));
    float reflSun = max(dot(reflDir, sunDir), 0.0);
    vec3 scatterCol = mix(uGlintColor * 0.24, vec3(0.04, 0.08, 0.16), uNightFactor);
    skyRefl += scatterCol * pow(reflSun, 7.0);
    return skyRefl;
  }

  // 4-octave analytic trochoidal Gerstner wave height + Nyquist-filtered partial derivatives
  vec3 evalGerstnerWaves(vec2 p, float t, float shoalAtten, float pxFootprint, float dist) {
    vec2 grad = vec2(0.0);
    float h = 0.0;

    // Wave 1: Primary Gulf of Mexico swell rolling shoreward (WNW)
    vec2 d1 = normalize(vec2(-0.92, 0.39));
    float k1 = 0.108;
    float nyq1 = exp(-k1 * pxFootprint * 1.85) * exp(-dist * 0.00055 * k1);
    float a1 = 0.42 * shoalAtten * nyq1;
    float ph1 = dot(d1, p) * k1 - t * 1.15;
    h += (sin(ph1) + 0.18 * nyq1 * sin(2.0 * ph1)) * a1;
    grad += d1 * (cos(ph1) + 0.36 * nyq1 * cos(2.0 * ph1)) * a1 * k1;

    // Wave 2: Secondary oblique cross-swell
    vec2 d2 = normalize(vec2(-0.78, -0.62));
    float k2 = 0.205;
    float nyq2 = exp(-k2 * pxFootprint * 1.85) * exp(-dist * 0.00055 * k2);
    float a2 = 0.26 * shoalAtten * nyq2;
    float ph2 = dot(d2, p) * k2 - t * 1.52;
    h += (sin(ph2) + 0.14 * nyq2 * sin(2.0 * ph2)) * a2;
    grad += d2 * (cos(ph2) + 0.28 * nyq2 * cos(2.0 * ph2)) * a2 * k2;

    // Wave 3: Wind-driven coastal chop
    vec2 d3 = normalize(vec2(-0.54, 0.84));
    float k3 = 0.43;
    float nyq3 = exp(-k3 * pxFootprint * 1.85) * exp(-dist * 0.00055 * k3);
    float a3 = 0.14 * (0.45 + 0.55 * shoalAtten) * nyq3;
    float ph3 = dot(d3, p) * k3 - t * 2.15;
    h += sin(ph3) * a3;
    grad += d3 * cos(ph3) * a3 * k3;

    // Wave 4: Short steep wavelets
    vec2 d4 = normalize(vec2(-0.96, -0.28));
    float k4 = 0.86;
    float nyq4 = exp(-k4 * pxFootprint * 1.85) * exp(-dist * 0.00055 * k4);
    float a4 = 0.065 * (0.35 + 0.65 * shoalAtten) * nyq4;
    float ph4 = dot(d4, p) * k4 - t * 3.05;
    h += sin(ph4) * a4;
    grad += d4 * cos(ph4) * a4 * k4;

    return vec3(grad.x, grad.y, clamp(h * 0.55 + 0.5, 0.0, 1.0));
  }

  vec2 hash22(vec2 p) {
    p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
    return fract(sin(p) * 43758.5453);
  }

  // Fast Zero-NaN dual-layer expanding concentric raindrop ripples on flooded concrete puddles
  vec2 evalRainRipples(vec2 p, float t) {
    vec2 grad = vec2(0.0);

    // Grid 1: primary raindrop impacts
    vec2 uv1 = p * 0.55;
    vec2 cell1 = floor(uv1);
    vec2 f1 = fract(uv1);
    vec2 h1 = hash22(cell1);
    vec2 c1 = vec2(0.22) + h1 * 0.56;
    float ph1 = fract(t * 1.15 + h1.x * 1.7 + h1.y * 0.9);
    vec2 diff1 = f1 - c1;
    float d1 = length(diff1);
    vec2 dir1 = d1 > 1e-4 ? diff1 / d1 : vec2(0.0);
    float env1 = exp(-d1 * 6.5) * (1.0 - ph1) * smoothstep(0.0, 0.08, ph1);
    float wave1 = sin((d1 - ph1 * 0.72) * 32.0) * smoothstep(0.48, 0.06, d1);
    grad += dir1 * wave1 * env1;

    // Grid 2: staggered offset layer for organic overlapping raindrop rings
    vec2 uv2 = p * 0.74 + vec2(0.53, 0.37);
    vec2 cell2 = floor(uv2);
    vec2 f2 = fract(uv2);
    vec2 h2 = hash22(cell2 + vec2(17.3, 31.7));
    vec2 c2 = vec2(0.22) + h2 * 0.56;
    float ph2 = fract(t * 1.32 + h2.y * 1.9 + h2.x * 0.7 + 0.41);
    vec2 diff2 = f2 - c2;
    float d2 = length(diff2);
    vec2 dir2 = d2 > 1e-4 ? diff2 / d2 : vec2(0.0);
    float env2 = exp(-d2 * 6.5) * (1.0 - ph2) * smoothstep(0.0, 0.08, ph2);
    float wave2 = sin((d2 - ph2 * 0.72) * 32.0) * smoothstep(0.48, 0.06, d2);
    grad += dir2 * wave2 * env2 * 0.85;

    return grad;
  }

  // Cellular Voronoi lacy sea-foam web (0 inside bubbles, 1 along foam filaments)
  float voronoiFoamWeb(vec2 x) {
    vec2 n = floor(x);
    vec2 f = fract(x);
    float d1 = 8.0;
    float d2 = 8.0;
    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        vec2 g = vec2(float(i), float(j));
        vec2 o = hash22(n + g);
        vec2 r = g + o - f;
        float d = dot(r, r);
        if (d < d1) {
          d2 = d1;
          d1 = d;
        } else if (d < d2) {
          d2 = d;
        }
      }
    }
    float edge = sqrt(d2) - sqrt(d1);
    return 1.0 - smoothstep(0.03, 0.24, edge);
  }

  void main() {
    vec2 p = vWorldPos.xz;
    float dist = length(p);
    vec3 viewDir = safeNorm(cameraPosition - vWorldPos);
    vec3 sunDir = safeNorm(uSunDir);

    // Hardware-sampled macro/mid noise for shoreline, biome variation & anti-tiling weights
    vec4 nMacro = texture2D(uNoiseTex, p * 0.00085);
    vec4 nMid   = texture2D(uNoiseTex, p * 0.0046 + vec2(0.31, -0.17));

    // Natural wavy Boca Chica shoreline (x = shoreX — matches vertex shader & StarbaseProps!)
    float shoreNoise = (nMacro.r - 0.5) * 42.0 + (nMid.r - 0.5) * 12.0;
    float shoreX = 240.0 + sin(p.y * 0.004) * 55.0 + sin(p.y * 0.011) * 20.0 + shoreNoise;
    float signedShore = p.x - shoreX; // < 0: land, > 0: Gulf of Mexico ocean

    float waterMask = smoothstep(-2.4, 5.2, signedShore);
    float detailFade = 1.0 - smoothstep(180.0, 1450.0, dist);
    float horizonT = smoothstep(950.0, 6800.0, dist);
    float horizonFade = pow(horizonT, 1.35);

    vec3 landCol = vec3(0.0);
    vec3 oceanCol = vec3(0.0);

    // ===================== BRANCH 1: MULTI-SPLAT REAL PBR BOCA CHICA TERRAIN =====================
    if (waterMask < 0.995) {
      float macroNoise = nMacro.r;
      float midNoise   = nMid.r;
      float fineNoise  = nMid.g;

      // ---- 1A. Compute Biome Masks First (so we only sample active PBR textures!) ----
      // Highway 4 access road running West along z ~ -55 (starts strictly at x <= -106)
      float roadCenterZ = -55.0 + sin(p.x * 0.0045) * 8.0 * (1.0 - smoothstep(-350.0, -80.0, p.x));
      float roadDistZ = abs(p.y - roadCenterZ);
      float roadActiveX = (1.0 - smoothstep(-116.0, -106.0, p.x)) * (1.0 - smoothstep(2200.0, 3400.0, -p.x));
      float roadMask = (1.0 - smoothstep(4.8, 6.2, roadDistZ)) * roadActiveX;
      float shoulderMask = (1.0 - smoothstep(6.0, 10.2, roadDistZ)) * roadActiveX * (1.0 - roadMask);

      // Starbase Production Site industrial pads (Mega Bay, High Bay, Rocket Garden, Tank Farm, Starfactory)
      float megaPad        = 1.0 - smoothstep(38.0, 56.0, length(p - vec2(-165.0, -110.0)));
      float highPad        = 1.0 - smoothstep(26.0, 44.0, length(p - vec2(-218.0, -112.0)));
      float gardenPad      = 1.0 - smoothstep(18.0, 32.0, length(p - vec2(-135.0, -82.0)));
      float tankPad        = 1.0 - smoothstep(32.0, 46.0, length(p - vec2(-80.0, -84.0)));
      float starfactoryPad = 1.0 - smoothstep(54.0, 72.0, length((p - vec2(-320.0, -135.0)) * vec2(0.82, 1.35)));
      float prodSiteMask   = clamp(max(max(max(megaPad, highPad), max(gardenPad, tankPad)), starfactoryPad), 0.0, 1.0);

      // Stage 0 Concrete Launch Pad Apron (dist < 95m) + organic crushed-gravel transition berm (88m..114m)
      float padEdgeNoise = (midNoise - 0.5) * 7.5;
      float padApronMask = 1.0 - smoothstep(78.0, 95.0, dist + padEdgeNoise * 0.5);
      float padGravelBerm = (1.0 - smoothstep(90.0, 114.0, dist + padEdgeNoise)) * (1.0 - padApronMask);
      float engineeredZone = clamp(padApronMask + prodSiteMask + roadMask + shoulderMask, 0.0, 1.0);

      // Coastal Beach Sand Strip (-52m..+6m) with organic dune edge + coastal dune grass buffer
      float beachJitter = (midNoise - 0.5) * 14.0 + (fineNoise - 0.5) * 4.5;
      float beachBand = smoothstep(-52.0 + beachJitter, -16.0 + beachJitter * 0.35, signedShore)
        * (1.0 - smoothstep(0.0, 7.5, signedShore));
      float duneGrassBand = smoothstep(-60.0 + beachJitter, -44.0 + beachJitter * 0.5, signedShore)
        * (1.0 - smoothstep(-34.0 + beachJitter * 0.4, -20.0, signedShore));
      float grassTuft = smoothstep(0.32, 0.72, midNoise * 0.58 + fineNoise * 0.42);

      // Dry sandy-mud salt-flat margins inland across the Rio Grande delta
      float clayFlatMask = smoothstep(0.45, 0.64, nMacro.g) * (1.0 - smoothstep(0.62, 0.76, nMacro.g))
        * smoothstep(-56.0, -135.0, signedShore) * (1.0 - engineeredZone);

      // Generous Explicit Lagoon Exclusion Mask: ZERO lagoon bleed onto Stage 0, Highway 4, Tank Farm or Factories
      float exclStage0 = smoothstep(135.0, 160.0, dist);
      float hwyCorridorActive = 1.0 - smoothstep(-60.0, -40.0, p.x);
      float exclHighway4 = 1.0 - (1.0 - smoothstep(24.0, 36.0, roadDistZ)) * hwyCorridorActive;
      // Production & Tank Farm industrial zone box: x in [-410, -45], z in [-215, -30] + smooth 20m outer feather
      vec2 qProdBox = abs(p - vec2(-227.5, -122.5)) - vec2(182.5, 92.5);
      float prodBoxDist = length(max(qProdBox, vec2(0.0))) + min(max(qProdBox.x, qProdBox.y), 0.0);
      float exclProdZone = smoothstep(0.0, 20.0, prodBoxDist);
      float lagoonExcludeMask = exclStage0 * exclHighway4 * exclProdZone;

      // Crisp Shallow Tidal Lagoons & South Bay Channels (strictly out in wild Boca Chica wetlands)
      float lagoonRaw = nMacro.g * 0.76 + nMid.r * 0.24;
      float lagoonZone = smoothstep(-68.0, -125.0, signedShore)
        * (1.0 - smoothstep(0.05, 0.35, engineeredZone))
        * lagoonExcludeMask;
      float lagoonMask = smoothstep(0.565, 0.625, lagoonRaw) * lagoonZone;
      float lagoonBank = smoothstep(0.495, 0.568, lagoonRaw) * (1.0 - lagoonMask) * lagoonZone;

      // Determine active PBR texture weights so we skip unneeded texture fetches
      float concreteNeed = clamp(padApronMask + prodSiteMask + roadMask, 0.0, 1.0);
      float sandNeed = clamp(beachBand + clayFlatMask + padGravelBerm + shoulderMask, 0.0, 1.0);
      float marshNeed = clamp(1.0 - max(padApronMask, beachBand * 0.96) + duneGrassBand, 0.0, 1.0);

      // ---- 1B. Sample Real Poly Haven PBR Maps with Anti-Tiling Dual-Scale Rotation ----
      PbrSample marshPbr;
      marshPbr.albedo = vec3(0.07, 0.11, 0.04);
      marshPbr.normal = vec3(0.0, 1.0, 0.0);
      marshPbr.ao = 0.85;
      marshPbr.roughness = 0.88;
      if (marshNeed > 0.01) {
        marshPbr = samplePbrAntiTile(uMarshDiffuse, uMarshNormal, uMarshArm, p, 0.062, macroNoise, dist);
        // Rich photographic Boca Chica coastal marsh greens/olives vs drier coastal scrub (linear space)
        vec3 lushTint = vec3(0.68, 0.98, 0.62);
        vec3 dryScrubTint = vec3(1.02, 0.94, 0.74);
        vec3 marshMacroTint = mix(lushTint, dryScrubTint, smoothstep(0.28, 0.76, macroNoise * 0.65 + midNoise * 0.35));
        // Subtle sunlit dune crest lift & moist swale darkening from real 3D elevation
        float elevLift = 0.90 + clamp(vElevation * 0.042, 0.0, 0.24);
        marshPbr.albedo *= marshMacroTint * elevLift;
      }

      PbrSample sandPbr;
      sandPbr.albedo = vec3(0.36, 0.30, 0.21);
      sandPbr.normal = vec3(0.0, 1.0, 0.0);
      sandPbr.ao = 0.90;
      sandPbr.roughness = 0.86;
      if (sandNeed > 0.01) {
        sandPbr = samplePbrAntiTile(uSandDiffuse, uSandNormal, uSandArm, p, 0.095, midNoise, dist);
        // Warm realistic Boca Chica sandy tan in linear HDR (rich contrast, zero milky wash-out)
        float sandMacro = 0.90 + 0.18 * smoothstep(0.20, 0.82, macroNoise);
        sandPbr.albedo *= vec3(1.24, 1.16, 1.02) * sandMacro;
      }

      PbrSample concPbr;
      concPbr.albedo = vec3(0.22, 0.21, 0.20);
      concPbr.normal = vec3(0.0, 1.0, 0.0);
      concPbr.ao = 0.90;
      concPbr.roughness = 0.84;
      if (concreteNeed > 0.01) {
        concPbr = samplePbrAntiTile(uConcreteDiffuse, uConcreteNormal, uConcreteArm, p, 0.115, midNoise, dist);
        // Realistic dark-grey weathered Stage 0 poured industrial concrete in linear HDR
        concPbr.albedo *= vec3(1.26, 1.27, 1.30);
      }

      // ---- 1C. Blend Biomes Cleanly (Albedo + Tangent Normal + AO + Roughness) ----
      vec3 albedo = marshPbr.albedo;
      vec3 texNormal = marshPbr.normal;
      float ao = marshPbr.ao;
      float roughness = marshPbr.roughness;

      // Inland sandy-mud salt flats
      if (clayFlatMask > 0.01) {
        float cf = clayFlatMask * 0.68;
        albedo = mix(albedo, sandPbr.albedo * vec3(0.76, 0.72, 0.65), cf);
        texNormal = safeNorm(mix(texNormal, sandPbr.normal, cf));
        ao = mix(ao, sandPbr.ao, cf);
        roughness = mix(roughness, mix(sandPbr.roughness, 0.62, 0.35), cf);
      }

      // Damp dark tidal mud banks ringing inland lagoons
      if (lagoonBank > 0.01) {
        albedo = mix(albedo, albedo * vec3(0.36, 0.40, 0.30), lagoonBank * 0.78);
        roughness = mix(roughness, 0.32, lagoonBank * 0.75);
      }

      // Coastal beach sand strip
      if (beachBand > 0.01) {
        float bb = beachBand * 0.96;
        albedo = mix(albedo, sandPbr.albedo, bb);
        texNormal = safeNorm(mix(texNormal, sandPbr.normal, bb));
        ao = mix(ao, sandPbr.ao, bb);
        roughness = mix(roughness, sandPbr.roughness, bb);
      }

      // Coastal dune grass tufts anchoring the back-beach dunes
      if (duneGrassBand > 0.01) {
        float dg = duneGrassBand * grassTuft * 0.85;
        albedo = mix(albedo, marshPbr.albedo * vec3(0.84, 1.05, 0.78), dg);
        texNormal = safeNorm(mix(texNormal, marshPbr.normal, dg));
        ao = mix(ao, marshPbr.ao, dg);
        roughness = mix(roughness, marshPbr.roughness, dg);
      }

      // Crushed-limestone gravel berm around Stage 0 launch apron & Highway 4 shoulders
      float gravelMask = clamp(padGravelBerm * 0.82 + shoulderMask * 0.84, 0.0, 1.0);
      if (gravelMask > 0.01) {
        vec3 gravelCol = sandPbr.albedo * vec3(0.84, 0.85, 0.86);
        albedo = mix(albedo, gravelCol, gravelMask);
        texNormal = safeNorm(mix(texNormal, sandPbr.normal, gravelMask));
        ao = mix(ao, sandPbr.ao, gravelMask);
        roughness = mix(roughness, max(sandPbr.roughness, 0.86), gravelMask);
      }

      // Production Site weathered concrete compound
      if (prodSiteMask > 0.01) {
        float pm = prodSiteMask * 0.94;
        albedo = mix(albedo, concPbr.albedo * 0.88, pm);
        texNormal = safeNorm(mix(texNormal, concPbr.normal, pm));
        ao = mix(ao, concPbr.ao, pm);
        roughness = mix(roughness, concPbr.roughness, pm);
      }

      // Stage 0 Launch Pad Concrete Apron with poured slab expansion joints
      if (padApronMask > 0.01) {
        vec3 padConcrete = concPbr.albedo;
        vec2 gridUv = abs(fract(p * 0.08) - 0.5);
        float jointLine = 1.0 - smoothstep(0.472, 0.495, max(gridUv.x, gridUv.y));
        padConcrete *= 1.0 - (1.0 - jointLine) * 0.14 * detailFade;
        // Subtle radial blast weathering around OLM
        float padWear = 1.0 - smoothstep(14.0, 48.0, dist);
        padConcrete *= 1.0 - padWear * 0.16;

        albedo = mix(albedo, padConcrete, padApronMask);
        texNormal = safeNorm(mix(texNormal, concPbr.normal, padApronMask));
        ao = mix(ao, concPbr.ao * (0.85 + 0.15 * jointLine), padApronMask);
        roughness = mix(roughness, clamp(concPbr.roughness + padWear * 0.08, 0.35, 0.96), padApronMask);
      }

      // Highway 4 weathered asphalt & crisp yellow dashed centerline
      if (roadMask > 0.01) {
        vec3 asphaltCol = concPbr.albedo * vec3(0.24, 0.25, 0.27);
        float dash = step(0.45, fract(p.x * 0.06));
        float centerStripe = (1.0 - smoothstep(0.18, 0.34, roadDistZ)) * dash * roadActiveX;
        asphaltCol = mix(asphaltCol, vec3(0.86, 0.54, 0.05), centerStripe * 0.90);
        albedo = mix(albedo, asphaltCol, roadMask);
        texNormal = safeNorm(mix(texNormal, concPbr.normal, roadMask));
        ao = mix(ao, concPbr.ao, roadMask);
        roughness = mix(roughness, 0.78, roadMask);
      }

      // Dynamic OLM exhaust scorch char & soot darkening during ignition/liftoff
      float scorchChar = (1.0 - smoothstep(10.0, 38.0, dist)) * (0.65 + 0.35 * midNoise) * uScorch;
      if (scorchChar > 0.005) {
        albedo = mix(albedo, vec3(0.015, 0.013, 0.012), clamp(scorchChar * 0.90, 0.0, 0.90));
        roughness = mix(roughness, 0.95, clamp(scorchChar, 0.0, 1.0));
      }

      // Glossy Wet Beach Sand along the active Gulf swash zone (roughness ~ 0.14 + Fresnel sky reflection!)
      float swashPulse = sin(uTime * 1.15 + p.y * 0.022 + midNoise * 3.8) * 2.4;
      float wetSand = smoothstep(-14.0 + (nMid.g - 0.5) * 4.2 + swashPulse * 0.45, 2.2, signedShore)
        * (1.0 - smoothstep(2.2, 6.8, signedShore));
      if (wetSand > 0.005) {
        albedo *= mix(1.0, 0.36, wetSand);
        roughness = mix(roughness, 0.14, wetSand);
      }

      // Saigon-Drive Storm Wetness: Damp Concrete (roughness 0.34) vs. Flooded Mirror Puddles (roughness 0.04)
      float wetConcreteMask = clamp(padApronMask + prodSiteMask * 0.85 + roadMask, 0.0, 1.0) * uStormFactor;
      float puddleMask = 0.0;
      if (uStormFactor > 0.01) {
        puddleMask = smoothstep(0.42, 0.56, nMacro.r * 0.55 + nMid.g * 0.45) * wetConcreteMask;
        // Desaturate & cool-tint coastal marsh/sand slightly to harmonize with overcast slate storm sky
        float landLuma = dot(albedo, vec3(0.299, 0.587, 0.114));
        vec3 stormyLandTint = vec3(landLuma) * vec3(0.84, 0.90, 0.98);
        albedo = mix(albedo, stormyLandTint, uStormFactor * (1.0 - concreteNeed) * 0.44);
        albedo *= mix(1.0, 0.76, uStormFactor * (1.0 - concreteNeed));
        albedo *= mix(1.0, 0.68, uStormFactor * concreteNeed);
        albedo *= mix(1.0, 0.74, puddleMask);
        roughness = mix(roughness, roughness * 0.68, uStormFactor * (1.0 - concreteNeed));
        float stormConcreteRough = mix(0.32, 0.04, puddleMask);
        roughness = mix(roughness, stormConcreteRough, wetConcreteMask);
      }

      // ---- 1D. Combine Macro Dune Relief Slope + Blended Tangent-Space PBR Normal ----
      vec2 gradM = (nMacro.ba * 2.0 - 1.0);
      vec2 gradF = (nMid.ba * 2.0 - 1.0);
      float reliefStrength = 0.72 * (1.0 - smoothstep(900.0, 5200.0, dist) * 0.65);
      float flatEngineered = clamp(engineeredZone + lagoonMask + wetSand * 0.85, 0.0, 1.0);
      vec2 macroSlope = (gradM * 0.65 + gradF * 0.35) * reliefStrength * (1.0 - flatEngineered * 0.94);

      float pbrBumpStrength = mix(0.88, 0.22, wetSand) * (1.0 - lagoonMask * 0.95) * (1.0 - puddleMask * 0.92);
      vec3 finalNormal = safeNorm(vec3(
        -macroSlope.x + texNormal.x * pbrBumpStrength,
        max(texNormal.y, 0.25),
        -macroSlope.y + texNormal.z * pbrBumpStrength
      ));

      // ---- 1E. Physically-Based Linear Lighting (Sun/Moon + GGX Specular + Hemisphere Sky Bounce + AO) ----
      float NdotL = max(dot(finalNormal, sunDir), 0.0);
      vec3 F0 = vec3(0.04);
      vec3 specGGX = evalGGXSpecular(finalNormal, viewDir, sunDir, roughness, F0) * uSunLightColor;

      // Hemisphere sky-to-ground ambient bounce modulated by real Poly Haven AO
      vec3 groundBounce = uSkyFillColor * vec3(0.46, 0.42, 0.36);
      float hemiMix = finalNormal.y * 0.5 + 0.5;
      vec3 ambientLight = mix(groundBounce, uSkyFillColor, hemiMix) * (0.42 + 0.58 * ao);

      // Diffuse + subtle wrap for natural coastal sand & marsh bounce
      float wrapNdotL = max((dot(finalNormal, sunDir) + 0.12) / 1.12, 0.0);
      vec3 diffuseLight = uSunLightColor * (NdotL * 0.82 + wrapNdotL * 0.22) * (0.45 + 0.55 * ao);

      vec3 landLinear = albedo * (ambientLight + diffuseLight) + specGGX * mix(0.55, 1.15, max(wetSand, puddleMask));

      // Warm sodium / industrial LED floodlight pools on Stage 0, Production Site & Highway 4 at Night
      if (uNightFactor > 0.05) {
        float stage0Pool = exp(-pow(dist / 62.0, 2.0));
        float tankPool = exp(-pow(length(p - vec2(-80.0, -84.0)) / 42.0, 2.0));
        float megaPool = exp(-pow(length(p - vec2(-165.0, -110.0)) / 54.0, 2.0));
        float hwyLampBeat = 0.38 + 0.62 * pow(0.5 + 0.5 * cos(p.x * 0.13), 3.0);
        float hwyPool = exp(-pow(roadDistZ / 13.5, 2.0)) * roadActiveX * hwyLampBeat;
        vec3 floodCol = vec3(1.15, 0.78, 0.38) * stage0Pool
          + vec3(0.42, 0.52, 0.68) * (tankPool + megaPool * 0.85)
          + vec3(1.05, 0.68, 0.28) * hwyPool * 0.72;
        landLinear += albedo * floodCol * uNightFactor;
      }

      // Glowing thermal ember core + live 33-Raptor orange firelight bounce across Stage 0 apron
      float emberCore = (1.0 - smoothstep(2.0, 16.5, dist)) * (0.6 + 0.4 * fineNoise) * uScorch;
      landLinear += vec3(1.45, 0.30, 0.04) * emberCore * 0.72;
      if (uFireGlow > 0.01) {
        float fireApronR = dist / 52.0;
        float fireApronPool = exp(-(fireApronR * fireApronR)) * uFireGlow;
        float wetBoost = 1.0 + wetConcreteMask * 0.75;
        landLinear += albedo * vec3(2.4, 0.95, 0.26) * fireApronPool * 0.78 * wetBoost;
      }

      // Pure linear HDR output (native AgX tone mapping + sRGB encode applied at fragment end)
      landCol = landLinear;

      // Glossy Wet-Sand & Damp Concrete Film Schlick Fresnel Sky Reflection
      float dampConcreteMask = wetConcreteMask * (1.0 - puddleMask);
      float wetFilmMask = clamp(max(wetSand, dampConcreteMask * 0.42), 0.0, 1.0);
      if (wetFilmMask > 0.005) {
        vec3 wetNormal = safeNorm(mix(vec3(0.0, 1.0, 0.0), finalNormal, 0.32));
        float wetNdotV = max(dot(wetNormal, viewDir), 0.0);
        float wetOneMinus = max(1.0 - wetNdotV, 0.0);
        float wetFresnel = 0.03 + 0.97 * pow(wetOneMinus, 4.6);
        vec3 wetRefl = sampleSkyReflection(reflect(-viewDir, wetNormal), sunDir);
        landCol = mix(landCol, wetRefl, wetFilmMask * clamp(wetFresnel * 0.78, 0.0, 0.82));
      }

      // Saigon-Drive Flooded Concrete Puddles: Live Concentric Raindrop Ripples + Crisp Schlick Fresnel Reflections
      if (puddleMask > 0.005) {
        float rippleDistFade = 1.0 - smoothstep(140.0, 280.0, dist);
        vec2 rippleGrad = rippleDistFade > 0.005 ? evalRainRipples(p, uTime) * 0.16 * rippleDistFade : vec2(0.0);
        vec3 puddleNormal = safeNorm(vec3(-rippleGrad.x, 1.0, -rippleGrad.y));

        float pNdotV = max(dot(puddleNormal, viewDir), 0.0);
        float pOm = max(1.0 - pNdotV, 0.0);
        float pOm2 = pOm * pOm;
        float puddleFresnel = 0.04 + 0.96 * (pOm2 * pOm2 * pOm);

        vec3 puddleRefl = sampleSkyReflection(reflect(-viewDir, puddleNormal), sunDir);
        // Specular sparkle catching the expanding raindrop wave crests
        vec3 rippleSpec = evalGGXSpecular(puddleNormal, viewDir, sunDir, 0.055, vec3(0.04)) * uGlintColor * 0.95;
        puddleRefl += min(rippleSpec, vec3(2.4));

        // Warm tower floodlight & production site reflections shimmering on wet concrete puddles
        float s0R = dist / 58.0;
        float towerLampRefl = exp(-(s0R * s0R)) * (0.62 + 0.38 * clamp(length(rippleGrad) * 6.0, 0.0, 1.0));
        vec2 prodR = (p - vec2(-165.0, -110.0)) / 56.0;
        float prodLampRefl = exp(-dot(prodR, prodR)) * 0.55;
        puddleRefl += vec3(0.95, 0.66, 0.34) * towerLampRefl * 0.40
          + vec3(0.58, 0.72, 0.92) * prodLampRefl * 0.28;

        // Fiery orange reflection in flooded Stage 0 puddles when 33 Raptor engines ignite
        float activeFire = max(uScorch * 0.55, uFireGlow);
        if (activeFire > 0.01) {
          float fireR = dist / 64.0;
          float fireReflMask = exp(-(fireR * fireR)) * activeFire;
          float ripSparkle = 0.75 + 0.55 * clamp(length(rippleGrad) * 6.0, 0.0, 1.0);
          puddleRefl += vec3(3.1, 0.92, 0.18) * (fireReflMask * 1.15 * ripSparkle + emberCore * 0.95);
        }

        landCol = mix(landCol, puddleRefl, puddleMask * clamp(0.32 + puddleFresnel * 0.64, 0.0, 0.95));
      }

      // Realistic Dark Coastal Olive-Blue Inland Tidal Lagoons (Nyquist-damped ripples + physical Fresnel)
      if (lagoonMask > 0.005) {
        float lagoonFootprint = max(length(fwidth(p)), 0.05);
        float lagoonNyq = exp(-0.22 * lagoonFootprint) * detailFade;
        mat2 lRot = mat2(0.82, -0.57, 0.57, 0.82);
        vec2 lRip1 = (texture2D(uNoiseTex, p * 0.035 + vec2(uTime * 0.014, -uTime * 0.009)).ba * 2.0 - 1.0);
        vec2 lRip2 = (texture2D(uNoiseTex, (lRot * p) * 0.085 + vec2(-uTime * 0.018, uTime * 0.013)).ba * 2.0 - 1.0);
        vec2 lSlope = (lRip1 * 0.6 + lRip2 * 0.4) * 0.095 * lagoonNyq;
        vec3 lagoonNormal = safeNorm(vec3(-lSlope.x, 1.0, -lSlope.y));

        float lNdotV = max(dot(lagoonNormal, viewDir), 0.0);
        float lFresnel = 0.02 + 0.98 * pow(max(1.0 - lNdotV, 0.0), 5.0);
        vec3 lSkyRefl = sampleSkyReflection(reflect(-viewDir, lagoonNormal), sunDir) * 0.72;

        // Deep brackish coastal olive-blue delta lagoon body (never flat baby-blue or mauve paint)
        vec3 lagoonBody = mix(vec3(0.010, 0.028, 0.032), vec3(0.001, 0.004, 0.008), uNightFactor);
        vec3 lagoonFloorLinear = mix(albedo * 0.22, lagoonBody, 0.74) * (ambientLight + diffuseLight * 0.45) + lagoonBody * 0.35;
        vec3 lagoonCol = mix(lagoonFloorLinear, lSkyRefl, clamp(lFresnel * 0.82, 0.0, 0.88));

        // Crisp GGX sun/moon specular sparkle on flat tidal lagoon water (pure linear HDR)
        float lagoonRough = mix(0.085, 0.28, smoothstep(180.0, 1400.0, dist));
        vec3 lGlint = evalGGXSpecular(lagoonNormal, viewDir, sunDir, lagoonRough, vec3(0.02)) * uGlintColor * 0.85;
        lagoonCol += min(lGlint, vec3(3.2)) * (1.0 - horizonFade * 0.65);

        landCol = mix(landCol, lagoonCol, lagoonMask);
      }
    }

    // ===================== BRANCH 2: PHOTOREAL GULF OF MEXICO OCEAN =====================
    if (waterMask > 0.005) {
      // Screen-space world footprint for strict per-octave Nyquist anti-aliasing (ZERO Moiré rings!)
      float pxFootprint = max(length(fwidth(p)), 0.05);

      // Shoaling attenuation: swells smooth gently right against the beach
      float shoalAtten = smoothstep(0.0, 28.0, signedShore);
      float distWaveFade = 1.0 - smoothstep(800.0, 5800.0, dist) * 0.68;

      // 2A. 4-Octave Analytic Trochoidal Gerstner Wave Normals (choppier & faster in coastal storm)
      float stormWaveSpeed = 1.0 + uStormFactor * 0.42;
      float stormChopBoost = 1.0 + uStormFactor * 0.58;
      vec3 gerstner = evalGerstnerWaves(p, uTime * stormWaveSpeed, 0.35 + 0.65 * shoalAtten, pxFootprint, dist);

      // 2B. Rotated Mid-Frequency Noise Swell + Nyquist-Filtered Fine Capillary Ripple Normals
      mat2 swellRot = mat2(0.866, -0.500, 0.500, 0.866);
      mat2 chopRot  = mat2(0.643,  0.766, -0.766, 0.643);
      vec4 w1 = texture2D(uNoiseTex, (swellRot * p) * 0.0038 + vec2(-uTime * 0.015, uTime * 0.007));
      vec4 w2 = texture2D(uNoiseTex, (chopRot  * p) * 0.0125 + vec2(uTime * 0.022, -uTime * 0.017));

      float nyqW1 = exp(-0.16 * pxFootprint * 1.45) * exp(-dist * 0.00018);
      float nyqW2 = exp(-0.52 * pxFootprint * 1.65) * exp(-dist * 0.00042);

      vec2 capGrad = vec2(0.0);
      float capFade = (1.0 - smoothstep(180.0, 900.0, dist)) * exp(-1.6 * pxFootprint * 1.85);
      if (capFade > 0.01) {
        vec2 capN1 = texture2D(uSandNormal, p * 0.048 + vec2(-uTime * 0.032, uTime * 0.019)).xy * 2.0 - 1.0;
        vec2 capN2 = texture2D(uSandNormal, (chopRot * p) * 0.115 + vec2(uTime * 0.044, -uTime * 0.028)).xy * 2.0 - 1.0;
        capGrad = (capN1 * 0.58 + capN2 * 0.42) * 0.22 * capFade;
      }

      float waveHeight = gerstner.z * 0.52 + w1.r * 0.32 + w2.g * 0.16;
      vec2 noiseGrad = ((w1.ba * 2.0 - 1.0) * 0.55 * nyqW1 + (w2.ba * 2.0 - 1.0) * 0.45 * nyqW2) * 0.38;
      vec2 totalSlope = (gerstner.xy * 0.85 + noiseGrad) * stormChopBoost * distWaveFade + capGrad;
      vec3 waveNormal = safeNorm(vec3(-totalSlope.x, 1.0, -totalSlope.y));

      // 2C. Beer-Lambert Coastal Depth Absorption (Sandy Turquoise-Teal -> Gulf Emerald -> Deep Navy)
      float sandbarUndul = (nMacro.r - 0.5) * 1.35 + (nMid.r - 0.5) * 0.55;
      float depthMeters = max(0.0, signedShore * 0.095 + sandbarUndul + (waveHeight - 0.5) * 0.35);
      // Real coastal optical absorption: red attenuates fast, green/turquoise penetrates mid, blue deepest
      vec3 beerTrans = exp(-vec3(0.46, 0.145, 0.072) * depthMeters);

      // Lit submerged sandy seabed visible in shallow translucent Boca Chica surf (linear HDR)
      vec3 seabedLinear = vec3(0.36, 0.31, 0.21) * (uSkyFillColor * 0.65 + uSunLightColor * 0.62);
      float deepMix = smoothstep(0.4, 24.0, depthMeters);
      vec3 gulfVolume = mix(uWaterShallow, uWaterDeep, deepMix);
      // Subtle translucent turquoise-jade coastal shelf scatter near shore
      vec3 shallowTurquoise = uWaterShallow * vec3(1.12, 1.42, 1.34) * (0.45 + 0.55 * (1.0 - uNightFactor));
      vec3 waterLinear = mix(gulfVolume, shallowTurquoise, smoothstep(7.5, 0.5, depthMeters) * 0.52);
      waterLinear = mix(waterLinear, seabedLinear * vec3(0.88, 1.02, 0.98), beerTrans * vec3(0.84, 0.76, 0.64));

      // Backlit Subsurface Scattering (SSS) glow through sunlit Gerstner wave crests
      float sssDir = pow(max(dot(viewDir, safeNorm(-sunDir + waveNormal * 0.45)), 0.0), 4.0);
      float crestThin = smoothstep(0.48, 0.88, waveHeight) * (1.0 - uNightFactor * 0.88);
      vec3 sssCol = vec3(0.03, 0.28, 0.26) * uSunLightColor * sssDir * crestThin * 0.75;
      waterLinear += sssCol;

      // Subtle offshore wind-blown whitecap foam flecks on steepest Gerstner crests (stronger in storm)
      float offshoreCrest = smoothstep(mix(0.76, 0.66, uStormFactor), 0.94, waveHeight) * smoothstep(22.0, 95.0, signedShore) * (1.0 - horizonFade) * nyqW2;
      float whitecapNoise = smoothstep(0.42, 0.78, w2.r * 0.6 + w1.g * 0.4);
      vec3 foamLitLinear = vec3(0.78, 0.80, 0.82) * (uSkyFillColor * 0.65 + uSunLightColor * 0.68);
      waterLinear = mix(waterLinear, foamLitLinear, offshoreCrest * whitecapNoise * mix(0.34, 0.62, uStormFactor));

      // 2D. Schlick Fresnel Sky Reflection in pure linear HDR (grazing angles melt seamlessly into horizon sky!)
      float NdotV = max(dot(waveNormal, viewDir), 0.0);
      float fresnel = 0.02 + 0.98 * pow(max(1.0 - NdotV, 0.0), 5.0);
      vec3 skyReflect = sampleSkyReflection(reflect(-viewDir, waveNormal), sunDir);
      oceanCol = mix(waterLinear, skyReflect, clamp(fresnel * 0.90 + 0.03, 0.0, 0.96));

      // 2E. Toksvig / Distance-Roughness Anti-Aliased Dual-Lobe GGX Sun Glint & Moonlight Shimmer (pure linear HDR)
      float aaDistSpread = smoothstep(140.0, 1800.0, dist);
      float aaFootprintSpread = smoothstep(0.6, 12.0, pxFootprint);
      float aaSpread = clamp(max(aaDistSpread, aaFootprintSpread * 0.75), 0.0, 1.0);
      float baseRough = mix(0.058, 0.048, uNightFactor);
      float roughSharp = mix(baseRough, 0.36, aaSpread);
      float roughBroad = mix(0.24, 0.46, aaSpread);

      vec3 ggxSharp = evalGGXSpecular(waveNormal, viewDir, sunDir, roughSharp, vec3(0.02));
      vec3 ggxBroad = evalGGXSpecular(waveNormal, viewDir, sunDir, roughBroad, vec3(0.02));

      // Smoothly attenuate micro-facet sparkle noise with distance so far glint shimmers organically
      float sparkleAmt = 1.0 - aaSpread * 0.75;
      float facetSparkle = mix(1.0, 0.60 + 0.85 * smoothstep(0.32, 0.80, w1.g * 0.45 + w2.r * 0.55), sparkleAmt);
      vec3 glintTint = mix(uGlintColor, vec3(0.55, 0.70, 0.92), uNightFactor);
      vec3 glintLinear = glintTint * (
        ggxSharp * mix(1.65, 1.15, uNightFactor) * facetSparkle +
        ggxBroad * mix(0.36, 0.22, uNightFactor)
      );
      float glintHorizonAtten = 1.0 - smoothstep(1800.0, 6600.0, dist) * 0.68;
      oceanCol += min(glintLinear * glintHorizonAtten, vec3(3.8));
    }

    vec3 surfaceCol = mix(landCol, oceanCol, waterMask);

    // ===================== 3. ORGANIC MULTI-BAND BREAKING SHORE SURF FOAM (VORONOI + FBM LACY WEB) =====================
    if (signedShore > -14.0 && signedShore < 52.0 && dist < 4200.0) {
      float surfWarp = (nMid.r - 0.5) * 9.0 + (nMacro.r - 0.5) * 12.0;
      float coastBreak = nMid.r * 0.55 + nMid.g * 0.45;
      float longshoreSet = 0.62 + 0.38 * sin(p.y * 0.013 + nMacro.r * 5.2);

      // Animated shoreward-propagating surf wave sets (non-uniform along coastline!)
      float phase1 = uTime * 1.18 + p.y * 0.019 + coastBreak * 3.8;
      float phase2 = uTime * 0.92 - p.y * 0.014 + coastBreak * 3.4 + 2.3;
      float phase3 = uTime * 0.74 + p.y * 0.011 + nMacro.r * 4.6 + 4.1;

      float wave1Pos = 2.4 + sin(phase1) * 3.6 + surfWarp * 0.42;
      float wave2Pos = 15.5 + sin(phase2) * 4.2 + surfWarp * 0.68;
      float wave3Pos = 31.0 + sin(phase3) * 4.8 + surfWarp * 0.85;

      // Asymmetric breaking profiles: sharp leading foam lip, trailing aerated tail (x*x avoids ANGLE pow(neg,2.0) NaN!)
      float d1 = signedShore - wave1Pos;
      float d1Pos = max(d1, 0.0) * 0.45;
      float d1Neg = min(d1, 0.0) * 0.30;
      float band1 = exp(-(d1Pos * d1Pos)) * exp(-(d1Neg * d1Neg));
      float d2 = signedShore - wave2Pos;
      float d2Pos = max(d2, 0.0) * 0.34;
      float d2Neg = min(d2, 0.0) * 0.24;
      float band2 = exp(-(d2Pos * d2Pos)) * exp(-(d2Neg * d2Neg)) * longshoreSet;
      float d3 = signedShore - wave3Pos;
      float d3Pos = max(d3, 0.0) * 0.26;
      float d3Neg = min(d3, 0.0) * 0.22;
      float band3 = exp(-(d3Pos * d3Pos)) * exp(-(d3Neg * d3Neg)) * (0.45 + 0.55 * smoothstep(0.35, 0.78, nMacro.g));

      // Receding swash lacy trail left on wet beach behind primary wave
      float swashTrail = smoothstep(-7.5 + surfWarp * 0.3, 1.5 + surfWarp * 0.3, signedShore)
        * (1.0 - smoothstep(2.0 + surfWarp * 0.3, 12.0 + surfWarp * 0.3, signedShore))
        * (0.35 + 0.35 * sin(phase1 - 0.8));

      // Voronoi cellular sea-foam web distorted by flowing FBM noise
      vec2 foamUv = p * 0.24 + vec2(-uTime * 0.09, uTime * 0.03) + (nMid.rg - 0.5) * 1.4;
      float microFbm = texture2D(uNoiseTex, p * 0.055 + vec2(-uTime * 0.014, uTime * 0.008)).g;
      float lacyWeb = 0.65;
      if (dist < 1400.0) {
        float vor = voronoiFoamWeb(foamUv);
        lacyWeb = mix(microFbm, vor * 0.72 + microFbm * 0.38, 1.0 - smoothstep(450.0, 1400.0, dist));
      } else {
        lacyWeb = microFbm;
      }

      float rawFoam = clamp(band1 * 0.98 + band2 * 0.68 + band3 * 0.38 + swashTrail * 0.42, 0.0, 1.0);
      // Dense frothy whitewater at breaking crest; dissolves into delicate lacy web at lower density
      float foamThreshold = mix(0.62, 0.14, rawFoam);
      float foamAlpha = smoothstep(foamThreshold, foamThreshold + 0.30, lacyWeb + rawFoam * 0.52) * rawFoam;
      foamAlpha *= 1.0 - smoothstep(1000.0, 4200.0, dist);
      foamAlpha = clamp(foamAlpha, 0.0, 0.90);

      // Physically shaded sea-foam in pure linear HDR (warm sunlit white in Day, gold at Sunset, dark silver at Night)
      vec3 foamShadedLinear = vec3(0.84, 0.86, 0.86) * (uSkyFillColor * 0.75 + uSunLightColor * 0.64);
      surfaceCol = mix(surfaceCol, foamShadedLinear, foamAlpha);
    }

    // ===================== 4. SEAMLESS AERIAL PERSPECTIVE HORIZON (LINEAR MATCH TO SKY DOME) =====================
    vec2 horizDirXZ = safeNorm2(p);
    float azimDot = max(dot(horizDirXZ, safeNorm2(sunDir.xz)), 0.0);
    float lowSun = 1.0 - smoothstep(0.18, 0.45, sunDir.y);
    vec3 horizonTarget = uHorizonColor;
    if (uNightFactor < 0.5) {
      horizonTarget += uGlintColor * 0.14 * pow(azimDot, 3.0) * (0.25 + 0.45 * lowSun) * (1.0 - uStormFactor * 0.85);
    }
    // Soft distant rain-haze blend in Storm mode so wetlands & ocean melt seamlessly into stormy sky
    float stormHaze = smoothstep(240.0, 1750.0, dist) * 0.88 * uStormFactor;
    float finalHorizonFade = clamp(max(horizonFade, stormHaze), 0.0, 1.0);
    vec3 dayCol = mix(surfaceCol, horizonTarget, finalHorizonFade);

    vec3 finalCol = clamp(dayCol * uAtmosphere, vec3(0.0), vec3(16.0));
    float alpha = smoothstep(0.06, 0.22, uAtmosphere);
    gl_FragColor = vec4(finalCol, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <logdepthbuf_fragment>
  }
`;

const OLM_SCORCH_VERTEX_SHADER = `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec2 vLocalXZ;
  void main() {
    vLocalXZ = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    #include <logdepthbuf_vertex>
  }
`;

const OLM_SCORCH_FRAGMENT_SHADER = `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform float uScorch;
  uniform sampler2D uNoiseTex;
  varying vec2 vLocalXZ;

  void main() {
    float r = length(vLocalXZ);
    float radial = 1.0 - smoothstep(5.5, 22.0, r);
    if (radial < 0.004 || uScorch < 0.004) discard;

    vec4 n = texture2D(uNoiseTex, vLocalXZ * 0.045 + vec2(0.21, -0.14));
    float blastStreak = 0.62 + 0.38 * n.r;
    float charMask = clamp(radial * blastStreak * uScorch * 0.86, 0.0, 0.88);
    float ember = (1.0 - smoothstep(1.5, 11.5, r)) * (0.55 + 0.45 * n.g) * uScorch;

    vec3 col = clamp(vec3(0.035, 0.032, 0.030) + vec3(1.15, 0.28, 0.04) * ember * 0.75, vec3(0.0), vec3(16.0));
    gl_FragColor = vec4(col, charMask);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <logdepthbuf_fragment>
  }
`;

/* ============================================================================
 * TRUE GLSL RAYLEIGH ATMOSPHERIC SCATTERING RIM SHADERS (radius * 1.009 & * 1.024)
 * Brilliant azure-sky-blue (#38bdf8) -> luminous cyan-white horizon (#e0f4ff)
 * on the sunlit limb, fading naturally into pure space black on the dark side.
 * ========================================================================== */
const EARTH_RADIUS = 1750;
const EARTH_CLOUD_RADIUS = EARTH_RADIUS * 1.006;
const EARTH_RAYLEIGH_INNER_RADIUS = EARTH_RADIUS * 1.009;
const EARTH_RAYLEIGH_OUTER_RADIUS = EARTH_RADIUS * 1.024;

const RAYLEIGH_VERTEX_SHADER = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  vec3 safeNorm(vec3 v) {
    float l = length(v);
    return l > 1e-5 ? v / l : vec3(0.0, 1.0, 0.0);
  }
  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vWorldNormal = safeNorm(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
    #include <logdepthbuf_vertex>
  }
`;

// Thin front-side atmospheric limb haze hugging Earth's curvature (radius * 1.009)
const RAYLEIGH_FRONT_FRAGMENT = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform vec3 uSunDir;
  uniform float uOpacity;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  vec3 safeNorm(vec3 v) {
    float l = length(v);
    return l > 1e-5 ? v / l : vec3(0.0, 1.0, 0.0);
  }

  void main() {
    vec3 N = safeNorm(vWorldNormal);
    vec3 V = safeNorm(cameraPosition - vWorldPos);
    float rim = pow(clamp(1.0 - max(dot(N, V), 0.0), 0.0, 1.0), 3.4);
    float sunLit = smoothstep(-0.25, 0.65, dot(N, safeNorm(uSunDir)));

    vec3 azureBlue = vec3(0.22, 0.74, 0.97);     // #38bdf8
    vec3 horizonWhite = vec3(0.88, 0.96, 1.0);   // #e0f4ff
    vec3 col = mix(azureBlue, horizonWhite, pow(rim, 1.35));

    float alpha = rim * sunLit * 0.88 * uOpacity;
    if (alpha < 0.002) discard;
    gl_FragColor = vec4(clamp(col * (1.05 + rim * 0.45), vec3(0.0), vec3(1.8)), alpha);
    #include <logdepthbuf_fragment>
  }
`;

// Outer Rayleigh scattering halo (radius * 1.024, THREE.BackSide)
const RAYLEIGH_BACK_FRAGMENT = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform vec3 uSunDir;
  uniform float uOpacity;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  vec3 safeNorm(vec3 v) {
    float l = length(v);
    return l > 1e-5 ? v / l : vec3(0.0, 1.0, 0.0);
  }

  void main() {
    vec3 N = safeNorm(vWorldNormal);
    vec3 V = safeNorm(cameraPosition - vWorldPos);
    // On BackSide shell, N points outward from Earth center; rim peaks along horizon limb
    float viewGrazing = 1.0 - max(dot(-N, V), 0.0);
    float rim = pow(clamp(viewGrazing, 0.0, 1.0), 3.4);
    // Soft outer fade right at the outer silhouette so there is never a hard ring edge
    float outerSoft = smoothstep(0.0, 0.34, max(dot(-N, V), 0.0));
    float sunLit = smoothstep(-0.25, 0.65, dot(N, safeNorm(uSunDir)));

    vec3 azureBlue = vec3(0.22, 0.74, 0.97);     // #38bdf8
    vec3 horizonWhite = vec3(0.88, 0.96, 1.0);   // #e0f4ff
    vec3 col = mix(azureBlue, horizonWhite, smoothstep(0.35, 0.9, rim));

    float alpha = rim * outerSoft * sunLit * 1.15 * uOpacity;
    if (alpha < 0.002) discard;
    gl_FragColor = vec4(clamp(col * 1.25, vec3(0.0), vec3(1.8)), alpha);
    #include <logdepthbuf_fragment>
  }
`;

const EARTH_SURFACE_VERTEX_SHADER = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  vec3 safeNorm(vec3 v) {
    float l = length(v);
    return l > 1e-5 ? v / l : vec3(0.0, 1.0, 0.0);
  }
  void main() {
    vUv = uv;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vWorldNormal = safeNorm(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
    #include <logdepthbuf_vertex>
  }
`;

const EARTH_SURFACE_FRAGMENT_SHADER = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform sampler2D uDayTex;
  uniform sampler2D uNightTex;
  uniform sampler2D uSpecTex;
  uniform vec3 uSunDir;
  uniform float uOpacity;
  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  vec3 safeNorm(vec3 v) {
    float l = length(v);
    return l > 1e-5 ? v / l : vec3(0.0, 1.0, 0.0);
  }

  void main() {
    vec3 N = safeNorm(vWorldNormal);
    vec3 V = safeNorm(cameraPosition - vWorldPos);
    vec3 L = safeNorm(uSunDir);

    vec3 dayTex = texture2D(uDayTex, vUv).rgb;
    vec3 nightTex = texture2D(uNightTex, vUv).rgb;
    float specMask = texture2D(uSpecTex, vUv).r;

    float ndotl = dot(N, L);
    float dayFactor = smoothstep(-0.08, 0.18, ndotl);
    float nightFactor = 1.0 - smoothstep(-0.14, 0.08, ndotl);

    // Rich NASA Blue Marble contrast + subtle deep sapphire ocean saturation
    vec3 richDay = pow(max(dayTex, vec3(0.0)), vec3(1.18)) * 1.15;
    float luma = dot(richDay, vec3(0.299, 0.587, 0.114));
    vec3 sapphireOcean = mix(vec3(luma), richDay, 1.24) * vec3(0.84, 0.96, 1.16);
    richDay = mix(richDay, sapphireOcean, specMask * 0.72);

    // Crisp sunlit hemisphere with genuinely low night-side ambient floor (0.025)
    float diffuse = max(ndotl, 0.0);
    vec3 dayCol = richDay * (0.025 + diffuse * 1.18);

    // Ocean specular glint on sunlit hemisphere
    vec3 H = safeNorm(L + V);
    float spec = pow(max(dot(N, H), 0.0), 42.0) * specMask * smoothstep(0.0, 0.25, ndotl);
    dayCol += vec3(0.62, 0.78, 1.0) * spec * 0.58;

    // Shadow hemisphere: dark orbital night surface + crisp golden NASA Black Marble city lights
    vec3 cityLights = pow(max(nightTex, vec3(0.0)), vec3(1.06)) * vec3(1.85, 1.26, 0.62) * 1.85;
    vec3 nightCol = richDay * 0.014 + vec3(0.002, 0.005, 0.012) + cityLights * nightFactor;

    vec3 finalCol = mix(nightCol, dayCol, dayFactor);

    // Subtle warm sunset-orange terminator line along the day/night boundary
    float termD = (ndotl - 0.01) * 11.5;
    float terminator = exp(-(termD * termD));
    finalCol += vec3(0.95, 0.42, 0.16) * terminator * 0.34;

    // Subtle orbital limb atmospheric bounce
    float limb = pow(clamp(1.0 - max(dot(N, V), 0.0), 0.0, 1.0), 3.6);
    finalCol += vec3(0.18, 0.56, 0.92) * limb * smoothstep(-0.2, 0.5, ndotl) * 0.36;

    finalCol = clamp(finalCol, vec3(0.0), vec3(16.0));
    gl_FragColor = vec4(finalCol, uOpacity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <logdepthbuf_fragment>
  }
`;

const EARTH_CLOUD_FRAGMENT_SHADER = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform sampler2D uCloudsTex;
  uniform vec3 uSunDir;
  uniform float uOpacity;
  varying vec2 vUv;
  varying vec3 vWorldNormal;

  vec3 safeNorm(vec3 v) {
    float l = length(v);
    return l > 1e-5 ? v / l : vec3(0.0, 1.0, 0.0);
  }

  void main() {
    vec4 cSample = texture2D(uCloudsTex, vUv);
    float cloudVal = cSample.a * dot(cSample.rgb, vec3(0.299, 0.587, 0.114));
    // Crisp alpha threshold eliminates milky grey fog veil over clear oceans
    float cloudMask = smoothstep(0.18, 0.78, cloudVal);
    float alpha = cloudMask * 0.92 * uOpacity;
    if (alpha < 0.004) discard;

    vec3 N = safeNorm(vWorldNormal);
    vec3 L = safeNorm(uSunDir);
    float ndotl = dot(N, L);
    float sunLit = smoothstep(-0.14, 0.24, ndotl);
    float cloudTermD = (ndotl - 0.01) * 10.5;
    float terminator = exp(-(cloudTermD * cloudTermD));

    vec3 cloudCol = mix(vec3(0.012, 0.018, 0.032), vec3(1.08, 1.10, 1.14), sunLit);
    cloudCol += vec3(0.95, 0.48, 0.20) * terminator * 0.28;

    cloudCol = clamp(cloudCol, vec3(0.0), vec3(16.0));
    gl_FragColor = vec4(cloudCol, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <logdepthbuf_fragment>
  }
`;

const NASA_EARTH_TEXTURES = {
  map: '/assets/earth_day_2048.jpg',
  nightMap: '/assets/earth_night_2048.jpg',
  normalMap: '/assets/earth_normal_2048.jpg',
  specularMap: '/assets/earth_specular_2048.jpg',
  cloudsMap: '/assets/earth_clouds_1024.png',
} as const;

useTexture.preload(NASA_EARTH_TEXTURES.map);
useTexture.preload(NASA_EARTH_TEXTURES.nightMap);
useTexture.preload(NASA_EARTH_TEXTURES.normalMap);
useTexture.preload(NASA_EARTH_TEXTURES.specularMap);
useTexture.preload(NASA_EARTH_TEXTURES.cloudsMap);

interface SpaceWorldEarthProps {
  earthY: number;
  earthOpacity: number;
  rayleighFrontMat: THREE.ShaderMaterial;
  rayleighBackMat: THREE.ShaderMaterial;
}

const SpaceWorldEarth: React.FC<SpaceWorldEarthProps> = ({
  earthY,
  earthOpacity,
  rayleighFrontMat,
  rayleighBackMat,
}) => {
  const earthGroupRef = useRef<THREE.Group>(null);
  const cloudSphereRef = useRef<THREE.Mesh>(null);

  const [dayMap, nightMap, normalMap, specularMap, cloudsMap] = useTexture([
    NASA_EARTH_TEXTURES.map,
    NASA_EARTH_TEXTURES.nightMap,
    NASA_EARTH_TEXTURES.normalMap,
    NASA_EARTH_TEXTURES.specularMap,
    NASA_EARTH_TEXTURES.cloudsMap,
  ]);

  useEffect(() => {
    dayMap.colorSpace = THREE.SRGBColorSpace;
    dayMap.anisotropy = 4;
    dayMap.needsUpdate = true;

    nightMap.colorSpace = THREE.SRGBColorSpace;
    nightMap.anisotropy = 4;
    nightMap.needsUpdate = true;

    normalMap.anisotropy = 4;
    normalMap.needsUpdate = true;

    specularMap.anisotropy = 4;
    specularMap.needsUpdate = true;

    cloudsMap.colorSpace = THREE.NoColorSpace;
    cloudsMap.anisotropy = 4;
    cloudsMap.needsUpdate = true;
  }, [dayMap, nightMap, normalMap, specularMap, cloudsMap]);

  const earthSurfaceMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: EARTH_SURFACE_VERTEX_SHADER,
        fragmentShader: EARTH_SURFACE_FRAGMENT_SHADER,
        uniforms: {
          uDayTex: { value: dayMap },
          uNightTex: { value: nightMap },
          uSpecTex: { value: specularMap },
          uSunDir: { value: new THREE.Vector3(260, 115, 190).normalize() },
          uOpacity: { value: 1.0 },
        },
        transparent: true,
        depthWrite: true,
        toneMapped: true,
      }),
    [dayMap, nightMap, specularMap],
  );

  const earthCloudMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: EARTH_SURFACE_VERTEX_SHADER,
        fragmentShader: EARTH_CLOUD_FRAGMENT_SHADER,
        uniforms: {
          uCloudsTex: { value: cloudsMap },
          uSunDir: { value: new THREE.Vector3(260, 115, 190).normalize() },
          uOpacity: { value: 1.0 },
        },
        transparent: true,
        depthWrite: false,
        toneMapped: true,
      }),
    [cloudsMap],
  );

  useEffect(() => {
    return () => {
      earthSurfaceMat.dispose();
      earthCloudMat.dispose();
    };
  }, [earthSurfaceMat, earthCloudMat]);

  earthSurfaceMat.uniforms.uOpacity.value = earthOpacity;
  earthCloudMat.uniforms.uOpacity.value = earthOpacity;

  useFrame((_, delta) => {
    if (earthGroupRef.current) {
      earthGroupRef.current.rotation.y += delta * 0.0042;
    }
    if (cloudSphereRef.current) {
      cloudSphereRef.current.rotation.y += delta * 0.0068;
    }
  });

  return (
    <group position={[0, earthY, -320]}>
      <group ref={earthGroupRef} rotation={[0.24, -0.58, 0.14]}>
        {/* Real NASA Blue Marble Day/Night Earth Surface with Glowing City Lights Terminator */}
        <mesh material={earthSurfaceMat}>
          <sphereGeometry args={[EARTH_RADIUS, 96, 64]} />
        </mesh>

        {/* Crisp NASA Global Cloud Layer Sphere (radius * 1.006, sharp alpha threshold, zero fog veil) */}
        <mesh ref={cloudSphereRef} material={earthCloudMat}>
          <sphereGeometry args={[EARTH_CLOUD_RADIUS, 72, 48]} />
        </mesh>
      </group>

      {/* Thin Front-Side Rayleigh Atmospheric Limb Haze (radius * 1.009) */}
      <mesh material={rayleighFrontMat}>
        <sphereGeometry args={[EARTH_RAYLEIGH_INNER_RADIUS, 72, 48]} />
      </mesh>

      {/* True GLSL Rayleigh Atmospheric Scattering Outer Rim Halo (radius * 1.024, BackSide) */}
      <mesh material={rayleighBackMat}>
        <sphereGeometry args={[EARTH_RAYLEIGH_OUTER_RADIUS, 72, 48]} />
      </mesh>
    </group>
  );
};

export const StarbaseTerrain: React.FC<StarbaseTerrainProps> = ({
  snapshot,
  timeOfDay = 'golden',
  focusedLivePart = null,
  onSelectPart,
}) => {
  const terrainMatRef = useRef<THREE.ShaderMaterial>(null);
  const olmScorchMatRef = useRef<THREE.ShaderMaterial>(null);
  const holdDownRef = useRef<THREE.Group>(null);
  usePartHighlight(holdDownRef, focusedLivePart === 'holddown20');
  const delugeRingRef = useRef<THREE.MeshBasicMaterial>(null);
  const loxMistRingRef = useRef<THREE.MeshBasicMaterial>(null);
  const loxMistPlumeRef = useRef<THREE.MeshBasicMaterial>(null);
  const flareCoreRef = useRef<THREE.MeshBasicMaterial>(null);
  const flareOuterRef = useRef<THREE.MeshBasicMaterial>(null);
  const flarePlumeGroupRef = useRef<THREE.Group>(null);
  const scatterMeshRef = useRef<THREE.InstancedMesh>(null);
  const scorchRef = useRef(0);

  const lightingPreset = TERRAIN_LIGHTING_PRESETS[timeOfDay as string] ?? TERRAIN_LIGHTING_PRESETS.golden;
  const isNight = (timeOfDay as string) === 'night';
  const isDawn = (timeOfDay as string) === 'dawn';
  const isStorm = (timeOfDay as string) === 'storm';
  const isStormRef = useRef(isStorm);
  isStormRef.current = isStorm;

  const terrainDiskGeom = useMemo(() => createCoastalDiskGeometry(11000, 120, 56), []);

  // Synchronous 1x1 fallback textures so shader compiles on frame 0 with zero white flash or Suspense stall
  const fallbackPbr = useMemo(
    () => ({
      sandDiffuse: createSolidDataTexture(168, 152, 122, 255, THREE.SRGBColorSpace),
      marshDiffuse: createSolidDataTexture(92, 114, 58, 255, THREE.SRGBColorSpace),
      concreteDiffuse: createSolidDataTexture(138, 132, 122, 255, THREE.SRGBColorSpace),
      flatNormal: createSolidDataTexture(128, 128, 255, 255, THREE.NoColorSpace),
      defaultArm: createSolidDataTexture(245, 218, 0, 255, THREE.NoColorSpace),
    }),
    [],
  );

  // Dedicated real PBR MeshStandardMaterials for shadow-receiving Stage 0 concrete slabs, OLM plinth & pillars
  const concreteSlabMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#e5e2da',
        roughness: 0.92,
        metalness: 0.04,
        aoMapIntensity: 0.85,
        normalScale: new THREE.Vector2(1.25, 1.25),
      }),
    [],
  );

  const concreteDetailMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#dbd8cf',
        roughness: 0.9,
        metalness: 0.06,
        aoMapIntensity: 0.88,
        normalScale: new THREE.Vector2(1.35, 1.35),
      }),
    [],
  );

  const olmScorchUniforms = useMemo(
    () => ({
      uScorch: { value: 0.0 },
      uNoiseTex: { value: getSeamlessNoiseTexture() },
    }),
    [],
  );

  useEffect(() => {
    return () => {
      terrainDiskGeom.dispose();
      fallbackPbr.sandDiffuse.dispose();
      fallbackPbr.marshDiffuse.dispose();
      fallbackPbr.concreteDiffuse.dispose();
      fallbackPbr.flatNormal.dispose();
      fallbackPbr.defaultArm.dispose();
      concreteSlabMat.dispose();
      concreteDetailMat.dispose();
    };
  }, [terrainDiskGeom, fallbackPbr, concreteSlabMat, concreteDetailMat]);

  const rayleighFrontMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: RAYLEIGH_VERTEX_SHADER,
        fragmentShader: RAYLEIGH_FRONT_FRAGMENT,
        uniforms: {
          uSunDir: { value: new THREE.Vector3(260, 115, 190).normalize() },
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
          uSunDir: { value: new THREE.Vector3(260, 115, 190).normalize() },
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
      rayleighFrontMat.dispose();
      rayleighBackMat.dispose();
    };
  }, [rayleighFrontMat, rayleighBackMat]);

  const terrainUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uAtmosphere: { value: 1.0 },
      uScorch: { value: 0.0 },
      uFireGlow: { value: 0.0 },
      uNightFactor: { value: lightingPreset.nightFactor },
      uStormFactor: { value: lightingPreset.stormFactor },
      uHorizonColor: { value: new THREE.Color(lightingPreset.horizon) },
      uSkyMidColor: { value: new THREE.Color(lightingPreset.skyMid) },
      uSkyZenithColor: { value: new THREE.Color(lightingPreset.skyZenith) },
      uSunDir: { value: new THREE.Vector3(...lightingPreset.sunDir).normalize() },
      uSunLightColor: { value: new THREE.Vector3(...lightingPreset.sunLight) },
      uSkyFillColor: { value: new THREE.Vector3(...lightingPreset.skyFill) },
      uGlintColor: { value: new THREE.Vector3(...lightingPreset.glint) },
      uWaterShallow: { value: new THREE.Vector3(...lightingPreset.waterShallow) },
      uWaterDeep: { value: new THREE.Vector3(...lightingPreset.waterDeep) },
      uNoiseTex: { value: getSeamlessNoiseTexture() },
      uSandDiffuse: { value: fallbackPbr.sandDiffuse as THREE.Texture },
      uSandNormal: { value: fallbackPbr.flatNormal as THREE.Texture },
      uSandArm: { value: fallbackPbr.defaultArm as THREE.Texture },
      uMarshDiffuse: { value: fallbackPbr.marshDiffuse as THREE.Texture },
      uMarshNormal: { value: fallbackPbr.flatNormal as THREE.Texture },
      uMarshArm: { value: fallbackPbr.defaultArm as THREE.Texture },
      uConcreteDiffuse: { value: fallbackPbr.concreteDiffuse as THREE.Texture },
      uConcreteNormal: { value: fallbackPbr.flatNormal as THREE.Texture },
      uConcreteArm: { value: fallbackPbr.defaultArm as THREE.Texture },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Non-blocking Poly Haven CC0 PBR texture loader (zero Suspense freeze, clean disposal on unmount)
  useEffect(() => {
    let disposed = false;
    const loader = new THREE.TextureLoader();
    const loadedTextures: THREE.Texture[] = [];

    const loadMap = (
      url: string,
      colorSpace: THREE.ColorSpace,
      onReady: (tex: THREE.Texture) => void,
    ) => {
      loader.load(url, (tex) => {
        if (disposed) {
          tex.dispose();
          return;
        }
        configureLoadedPbrTexture(tex, colorSpace, 1, 1);
        loadedTextures.push(tex);
        onReady(tex);
      });
    };

    const assignTerrainUniform = (
      key:
        | 'uSandDiffuse'
        | 'uSandNormal'
        | 'uSandArm'
        | 'uMarshDiffuse'
        | 'uMarshNormal'
        | 'uMarshArm'
        | 'uConcreteDiffuse'
        | 'uConcreteNormal'
        | 'uConcreteArm',
      tex: THREE.Texture,
    ) => {
      terrainUniforms[key].value = tex;
      if (terrainMatRef.current) {
        terrainMatRef.current.uniforms[key].value = tex;
      }
    };

    loadMap(TERRAIN_PBR_PATHS.sand.diffuse, THREE.SRGBColorSpace, (tex) =>
      assignTerrainUniform('uSandDiffuse', tex),
    );
    loadMap(TERRAIN_PBR_PATHS.sand.normal, THREE.NoColorSpace, (tex) =>
      assignTerrainUniform('uSandNormal', tex),
    );
    loadMap(TERRAIN_PBR_PATHS.sand.arm, THREE.NoColorSpace, (tex) =>
      assignTerrainUniform('uSandArm', tex),
    );

    loadMap(TERRAIN_PBR_PATHS.marsh.diffuse, THREE.SRGBColorSpace, (tex) =>
      assignTerrainUniform('uMarshDiffuse', tex),
    );
    loadMap(TERRAIN_PBR_PATHS.marsh.normal, THREE.NoColorSpace, (tex) =>
      assignTerrainUniform('uMarshNormal', tex),
    );
    loadMap(TERRAIN_PBR_PATHS.marsh.arm, THREE.NoColorSpace, (tex) =>
      assignTerrainUniform('uMarshArm', tex),
    );

    loadMap(TERRAIN_PBR_PATHS.concrete.diffuse, THREE.SRGBColorSpace, (tex) => {
      assignTerrainUniform('uConcreteDiffuse', tex);
      const slabMap = configureLoadedPbrTexture(tex.clone(), THREE.SRGBColorSpace, 7, 7);
      const detailMap = configureLoadedPbrTexture(tex.clone(), THREE.SRGBColorSpace, 3, 3);
      loadedTextures.push(slabMap, detailMap);
      concreteSlabMat.map = slabMap;
      concreteSlabMat.needsUpdate = true;
      concreteDetailMat.map = detailMap;
      concreteDetailMat.needsUpdate = true;
    });
    loadMap(TERRAIN_PBR_PATHS.concrete.normal, THREE.NoColorSpace, (tex) => {
      assignTerrainUniform('uConcreteNormal', tex);
      const slabNor = configureLoadedPbrTexture(tex.clone(), THREE.NoColorSpace, 7, 7);
      const detailNor = configureLoadedPbrTexture(tex.clone(), THREE.NoColorSpace, 3, 3);
      loadedTextures.push(slabNor, detailNor);
      concreteSlabMat.normalMap = slabNor;
      concreteSlabMat.needsUpdate = true;
      concreteDetailMat.normalMap = detailNor;
      concreteDetailMat.needsUpdate = true;
    });
    loadMap(TERRAIN_PBR_PATHS.concrete.arm, THREE.NoColorSpace, (tex) => {
      assignTerrainUniform('uConcreteArm', tex);
      const slabArm = configureLoadedPbrTexture(tex.clone(), THREE.NoColorSpace, 7, 7);
      const detailArm = configureLoadedPbrTexture(tex.clone(), THREE.NoColorSpace, 3, 3);
      loadedTextures.push(slabArm, detailArm);
      concreteSlabMat.roughnessMap = slabArm;
      concreteSlabMat.aoMap = slabArm;
      concreteSlabMat.roughness = isStormRef.current ? 0.2 : 1.0;
      concreteSlabMat.needsUpdate = true;
      concreteDetailMat.roughnessMap = detailArm;
      concreteDetailMat.aoMap = detailArm;
      concreteDetailMat.roughness = isStormRef.current ? 0.2 : 1.0;
      concreteDetailMat.needsUpdate = true;
    });

    return () => {
      disposed = true;
      concreteSlabMat.map = null;
      concreteSlabMat.normalMap = null;
      concreteSlabMat.roughnessMap = null;
      concreteSlabMat.aoMap = null;
      concreteDetailMat.map = null;
      concreteDetailMat.normalMap = null;
      concreteDetailMat.roughnessMap = null;
      concreteDetailMat.aoMap = null;
      for (const tex of loadedTextures) {
        tex.dispose();
      }
    };
  }, [terrainUniforms, concreteSlabMat, concreteDetailMat]);

  // Single-draw-call InstancedMesh scatter (52 instances: safety bollards & Highway 4 barriers;
  // coastal palms, mesquite shrubs, Starfactory, Starbase Village, crane & vehicles live in StarbaseProps)
  const scatterInstances = useMemo(() => {
    const items: Array<{
      pos: [number, number, number];
      scale: [number, number, number];
      rotY: number;
      color: string;
    }> = [];

    // 1) 26 concrete jersey road barriers lining Highway 4 (z ~ -55, strictly west of x = -106)
    for (let i = 0; i < 13; i++) {
      const bx = -112 - i * 16;
      const roadZ = -55 + Math.sin(bx * 0.0045) * 8 * THREE.MathUtils.smoothstep(-bx, 80, 350);
      items.push({
        pos: [bx, 0.52, roadZ + 7.4],
        scale: [3.6, 1.05, 0.65],
        rotY: 0,
        color: '#b8b4aa',
      });
      items.push({
        pos: [bx - 4, 0.52, roadZ - 7.4],
        scale: [3.6, 1.05, 0.65],
        rotY: 0,
        color: '#b2aea4',
      });
    }

    // 2) 26 high-visibility safety bollards around Stage 0 apron & Tank Farm (-80, 0, -84)
    for (let i = 0; i < 16; i++) {
      const angle = (i / 16) * Math.PI * 2;
      const bx = Math.cos(angle) * 34;
      const bz = Math.sin(angle) * 34;
      items.push({
        pos: [bx, 0.68, bz],
        scale: [0.32, 1.32, 0.32],
        rotY: angle,
        color: i % 2 === 0 ? '#eab308' : '#f97316',
      });
    }
    for (let i = 0; i < 10; i++) {
      const bx = -54 - (i % 5) * 12;
      const bz = i < 5 ? -60 : -108;
      items.push({
        pos: [bx, 0.68, bz],
        scale: [0.32, 1.28, 0.32],
        rotY: 0,
        color: '#eab308',
      });
    }

    return items;
  }, []);

  // Populate single InstancedMesh matrices & colors whenever surface world is mounted
  const isSpaceWorld = snapshot.atmosphereFactor < 0.35;

  useEffect(() => {
    const mesh = scatterMeshRef.current;
    if (!mesh || isSpaceWorld) return;
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    scatterInstances.forEach((item, idx) => {
      dummy.position.set(item.pos[0], item.pos[1], item.pos[2]);
      dummy.rotation.set(0, item.rotY, 0);
      dummy.scale.set(item.scale[0], item.scale[1], item.scale[2]);
      dummy.updateMatrix();
      mesh.setMatrixAt(idx, dummy.matrix);
      col.set(item.color);
      mesh.setColorAt(idx, col);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [scatterInstances, isSpaceWorld]);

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

  // Cryo Tank Farm vertical LOX / CH4 storage towers (centered at (-80, 0, -84), well north of Highway 4)
  const cryoTowers = useMemo(
    () => [
      { x: -68, z: -72, h: 31, r: 4.1 },
      { x: -80, z: -72, h: 31, r: 4.1 },
      { x: -92, z: -72, h: 31, r: 4.1 },
      { x: -68, z: -88, h: 28, r: 3.9 },
      { x: -80, z: -88, h: 28, r: 3.9 },
      { x: -92, z: -88, h: 28, r: 3.9 },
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

  // Darken & wet-gloss raised Stage 0 OLM concrete slabs in Storm mode to match rain-slicked apron
  useEffect(() => {
    concreteSlabMat.color.set(isStorm ? '#6b747e' : '#e5e2da');
    concreteSlabMat.roughness = isStorm ? 0.20 : concreteSlabMat.roughnessMap ? 1.0 : 0.92;
    concreteSlabMat.envMapIntensity = isStorm ? 1.35 : 1.0;
    concreteDetailMat.color.set(isStorm ? '#6b747e' : '#dbd8cf');
    concreteDetailMat.roughness = isStorm ? 0.20 : concreteDetailMat.roughnessMap ? 1.0 : 0.9;
    concreteDetailMat.envMapIntensity = isStorm ? 1.35 : 1.0;
  }, [isStorm, concreteSlabMat, concreteDetailMat]);

  useFrame(({ clock }, delta) => {
    const t = clock.getElapsedTime();
    const dt = Math.min(delta, 0.05);

    // Imperatively drive dynamic pad scorch mark from booster/ship pad thrust
    const boosterPadThrust =
      snapshot.booster.visible && snapshot.booster.pos.y < 140
        ? snapshot.booster.throttle * (1 - snapshot.booster.pos.y / 140)
        : 0;
    const shipPadThrust =
      snapshot.ship.visible && snapshot.ship.pos.y < 140
        ? snapshot.ship.throttle * (1 - snapshot.ship.pos.y / 140)
        : 0;
    const padHeatInput = Math.max(boosterPadThrust, shipPadThrust);

    if (!snapshot.hasLaunched) {
      scorchRef.current = THREE.MathUtils.lerp(scorchRef.current, 0, dt * 3.0);
    } else if (padHeatInput > 0.05) {
      scorchRef.current = Math.min(1.0, scorchRef.current + padHeatInput * dt * 0.95);
    } else {
      scorchRef.current = Math.max(0.18, scorchRef.current - dt * 0.045);
    }

    if (terrainMatRef.current) {
      const u = terrainMatRef.current.uniforms;
      u.uTime.value = t;
      u.uAtmosphere.value = atm;
      u.uScorch.value = scorchRef.current;
      u.uFireGlow.value = snapshot.hasLaunched ? THREE.MathUtils.clamp(padHeatInput * 1.15, 0, 1.2) : 0.0;
      u.uNightFactor.value = lightingPreset.nightFactor;
      u.uStormFactor.value = lightingPreset.stormFactor;
      u.uHorizonColor.value.set(lightingPreset.horizon);
      u.uSkyMidColor.value.set(lightingPreset.skyMid);
      u.uSkyZenithColor.value.set(lightingPreset.skyZenith);
      u.uSunDir.value.set(lightingPreset.sunDir[0], lightingPreset.sunDir[1], lightingPreset.sunDir[2]).normalize();
      u.uSunLightColor.value.set(lightingPreset.sunLight[0], lightingPreset.sunLight[1], lightingPreset.sunLight[2]);
      u.uSkyFillColor.value.set(lightingPreset.skyFill[0], lightingPreset.skyFill[1], lightingPreset.skyFill[2]);
      u.uGlintColor.value.set(lightingPreset.glint[0], lightingPreset.glint[1], lightingPreset.glint[2]);
      u.uWaterShallow.value.set(lightingPreset.waterShallow[0], lightingPreset.waterShallow[1], lightingPreset.waterShallow[2]);
      u.uWaterDeep.value.set(lightingPreset.waterDeep[0], lightingPreset.waterDeep[1], lightingPreset.waterDeep[2]);
    }

    if (olmScorchMatRef.current) {
      olmScorchMatRef.current.uniforms.uScorch.value = scorchRef.current;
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

    if (flareCoreRef.current) {
      flareCoreRef.current.opacity = 0.85 + Math.sin(t * 19) * 0.14;
    }
    if (flareOuterRef.current) {
      flareOuterRef.current.opacity = 0.42 + Math.cos(t * 13) * 0.12;
    }
    if (flarePlumeGroupRef.current) {
      const flickerY = 1.0 + Math.sin(t * 15) * 0.16 + Math.cos(t * 23) * 0.08;
      flarePlumeGroupRef.current.scale.set(1.0 + Math.sin(t * 11) * 0.08, flickerY, 1.0);
      flarePlumeGroupRef.current.rotation.z = Math.sin(t * 5.2) * 0.12;
    }
  });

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

  const megaBayGlow = isNight ? 2.6 : isStorm ? 1.15 : isDawn ? 0.08 : 0.55;
  const towerLampGlow = isNight ? 3.4 : isStorm ? 1.45 : isDawn ? 0.10 : 0.85;

  return (
    <group>
      {/* ===================== UNIFIED 22 KM CIRCULAR COASTAL TERRAIN + OCEAN (GROUND WORLD ONLY) ===================== */}
      {!isSpaceWorld && (
        <group>
          {/* Radially-graded circular horizon mesh — real 3D coastal dunes, ZERO square edges */}
          <mesh geometry={terrainDiskGeom} position={[0, 0, 0]} receiveShadow>
            <shaderMaterial
              ref={terrainMatRef}
              vertexShader={TERRAIN_VERTEX_SHADER}
              fragmentShader={TERRAIN_FRAGMENT_SHADER}
              uniforms={terrainUniforms}
              transparent={false}
              depthWrite={true}
              toneMapped={true}
            />
          </mesh>

          {/* Single-draw-call InstancedMesh: Coastal Scrub, Safety Bollards & Highway 4 Barriers */}
          <instancedMesh
            ref={scatterMeshRef}
            args={[undefined, undefined, scatterInstances.length]}
            receiveShadow
          >
            <cylinderGeometry args={[0.45, 0.56, 1.0, 6]} />
            <meshStandardMaterial roughness={0.86} metalness={0.08} />
          </instancedMesh>

          {/* Raised Stage 0 OLM Concrete Foundation Slab (Real Poly Haven brushed_concrete_03 PBR, top at y = 0.6m) */}
          <mesh position={[-8, 0.3, 0]} receiveShadow material={concreteSlabMat}>
            <boxGeometry args={[62, 0.6, 56]} />
          </mesh>

          {/* Dynamic OLM Blast Scorch & Thermal Ember Decal on Top of Stage 0 Concrete Slab */}
          <mesh position={[0, 0.614, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <circleGeometry args={[22.5, 40]} />
            <shaderMaterial
              ref={olmScorchMatRef}
              vertexShader={OLM_SCORCH_VERTEX_SHADER}
              fragmentShader={OLM_SCORCH_FRAGMENT_SHADER}
              uniforms={olmScorchUniforms}
              transparent
              depthWrite={false}
              toneMapped={true}
              polygonOffset
              polygonOffsetFactor={-1}
            />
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
            {/* Reinforced OLM Concrete Plinth (Real brushed_concrete_03 PBR, sits cleanly atop y = 0.6m slab) */}
            <mesh position={[0, 0.9, 0]} receiveShadow material={concreteDetailMat}>
              <cylinderGeometry args={[12.8, 14.0, 0.6, 24]} />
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
                <mesh position={[0, 0.6 + (SIM_CONSTANTS.OLM_DECK_Y - 1.2) * 0.5, 0]} castShadow receiveShadow material={concreteDetailMat}>
                  <cylinderGeometry args={[1.25, 1.85, SIM_CONSTANTS.OLM_DECK_Y - 1.2, 12]} />
                </mesh>
                <mesh position={[-1.05, 0.6 + (SIM_CONSTANTS.OLM_DECK_Y - 1.4) * 0.5, 0]} castShadow>
                  <boxGeometry args={[0.45, SIM_CONSTANTS.OLM_DECK_Y - 1.8, 1.8]} />
                  <meshStandardMaterial color="#6e7a87" metalness={0.62} roughness={0.36} />
                </mesh>
              </group>
            ))}

            {/* 22m High Steel Orbital Launch Table Ring & 20 Articulated Hold-Down Clamps (Clickable) */}
            <group
              ref={holdDownRef}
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

          {/* ===================== BRIGHT WHITE CRYO TANK FARM (-80, 0, -84) ===================== */}
          <group>
            {/* Raised Tank Farm Concrete Pad (Real brushed_concrete_03 PBR, top at y = 0.5m, north of Highway 4) */}
            <mesh position={[-80, 0.25, -84]} receiveShadow material={concreteSlabMat}>
              <boxGeometry args={[50, 0.5, 48]} />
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
            {[-100, -106].map((tz, i) => (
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
            <group position={[-62, 0.5, -101]}>
              <mesh position={[0, 5.5, 0]} castShadow>
                <cylinderGeometry args={[0.9, 1.2, 11, 12]} />
                <meshStandardMaterial color="#a6b0ba" metalness={0.55} roughness={0.38} />
              </mesh>
              <mesh position={[0, 12.5, 0]} castShadow>
                <sphereGeometry args={[5.4, 20, 16]} />
                <meshStandardMaterial color="#e8ecef" metalness={0.22} roughness={0.32} />
              </mesh>
            </group>

            {/* Elevated White Insulated Cryo Transfer Pipes connecting Tank Farm (-80, -84) to OLM Launch Pad */}
            <group>
              {/* Leg 1: East-West dual cryo lines along z = -66 from Tank Farm (-68) to (-16) */}
              {[-65.2, -66.8].map((pz, idx) => (
                <mesh key={`pipe-ew-${idx}`} position={[-42, 4.4, pz]} rotation={[0, 0, Math.PI / 2]} castShadow>
                  <cylinderGeometry args={[0.52, 0.52, 52, 12]} />
                  <meshStandardMaterial color="#eef2f6" metalness={0.2} roughness={0.32} />
                </mesh>
              ))}
              {/* Leg 2: North-South dual cryo lines along x = -16 from (-66) to OLM (-9) */}
              {[-15.2, -16.8].map((px, idx) => (
                <mesh key={`pipe-ns-${idx}`} position={[px, 4.4, -37.5]} rotation={[Math.PI / 2, 0, 0]} castShadow>
                  <cylinderGeometry args={[0.52, 0.52, 57, 12]} />
                  <meshStandardMaterial color="#eef2f6" metalness={0.2} roughness={0.32} />
                </mesh>
              ))}
              {/* Steel Pipe-Rack Support Stanchions */}
              {[-60, -46, -32, -18].map((sx, idx) => (
                <mesh key={`stanchion-ew-${idx}`} position={[sx, 2.2, -66]}>
                  <boxGeometry args={[0.45, 4.4, 3.0]} />
                  <meshStandardMaterial color="#6e7a87" metalness={0.6} roughness={0.4} />
                </mesh>
              ))}
              {[-56, -42, -28, -14].map((sz, idx) => (
                <mesh key={`stanchion-ns-${idx}`} position={[-16, 2.2, sz]}>
                  <boxGeometry args={[3.0, 4.4, 0.45]} />
                  <meshStandardMaterial color="#6e7a87" metalness={0.6} roughness={0.4} />
                </mesh>
              ))}
            </group>

            {/* Cryo Flare Stack with Soft Glowing Additive Flame Plume */}
            <group position={[-98, 0, -104]}>
              <mesh position={[0, 16, 0]} castShadow>
                <cylinderGeometry args={[0.32, 0.65, 32, 10]} />
                <meshStandardMaterial color="#9aa4b0" metalness={0.62} roughness={0.36} />
              </mesh>
              <group ref={flarePlumeGroupRef} position={[0, 32.1, 0]}>
                {/* Inner white-gold flame core */}
                <mesh position={[0, 1.3, 0]}>
                  <sphereGeometry args={[0.75, 12, 10]} />
                  <meshBasicMaterial
                    ref={flareCoreRef}
                    color={[3.0, 1.95, 0.72]}
                    toneMapped={false}
                    transparent
                    opacity={0.9}
                    blending={THREE.AdditiveBlending}
                    depthWrite={false}
                  />
                </mesh>
                {/* Rising soft orange-amber flame plume */}
                <mesh position={[0, 2.6, 0]} scale={[0.95, 2.1, 0.95]}>
                  <sphereGeometry args={[1.15, 12, 10]} />
                  <meshBasicMaterial
                    ref={flareOuterRef}
                    color={[2.4, 0.88, 0.22]}
                    toneMapped={false}
                    transparent
                    opacity={0.48}
                    blending={THREE.AdditiveBlending}
                    depthWrite={false}
                  />
                </mesh>
                {/* Soft outer warm atmospheric flare halo */}
                <mesh position={[0, 2.2, 0]} scale={[1.8, 2.6, 1.8]}>
                  <sphereGeometry args={[1.5, 10, 8]} />
                  <meshBasicMaterial
                    color={[1.6, 0.48, 0.12]}
                    toneMapped={false}
                    transparent
                    opacity={isNight ? 0.28 : 0.14}
                    blending={THREE.AdditiveBlending}
                    depthWrite={false}
                  />
                </mesh>
              </group>
            </group>
          </group>

          {/* ===================== STARBASE FACTORY: MEGA BAY ASSEMBLY BUILDING ===================== */}
          <group position={[-165, 0, -110]}>
            {/* Concrete Assembly Apron */}
            <mesh position={[0, 0.3, 0]} receiveShadow material={concreteSlabMat}>
              <boxGeometry args={[64, 0.6, 68]} />
            </mesh>
            {/* Main 104m High-Bay Steel Structure */}
            <mesh position={[0, 52.3, 0]} castShadow receiveShadow>
              <boxGeometry args={[44, 104, 48]} />
              <meshStandardMaterial color="#343f4c" metalness={0.45} roughness={0.5} />
            </mesh>
            {/* Roof Bridge-Crane Penthouse */}
            <mesh position={[0, 106.8, 0]} castShadow>
              <boxGeometry args={[34, 5.2, 36]} />
              <meshStandardMaterial color="#485564" metalness={0.5} roughness={0.42} />
            </mesh>
            {/* Reflective Dark Glass Front Bay Facing Stage 0 (+X side) */}
            <mesh position={[22.15, 52, 0]}>
              <boxGeometry args={[0.3, 94, 36]} />
              <meshStandardMaterial
                color="#1c2f44"
                metalness={0.88}
                roughness={0.14}
                emissive="#ffbe6b"
                emissiveIntensity={megaBayGlow * 0.22}
              />
            </mesh>
            {/* Horizontal Warm Glowing Interior / Facade Window Strips */}
            {[20, 42, 64, 86, 98].map((wy, idx) => (
              <group key={`mb-win-${idx}`}>
                <mesh position={[22.35, wy, 0]}>
                  <boxGeometry args={[0.18, 2.2, 34]} />
                  <meshStandardMaterial
                    color="#ffe2b3"
                    emissive="#ffba5c"
                    emissiveIntensity={megaBayGlow}
                    roughness={0.25}
                  />
                </mesh>
                <mesh position={[0, wy, 24.18]}>
                  <boxGeometry args={[36, 2.0, 0.18]} />
                  <meshStandardMaterial
                    color="#ffe2b3"
                    emissive="#ffba5c"
                    emissiveIntensity={megaBayGlow * 0.85}
                    roughness={0.25}
                  />
                </mesh>
              </group>
            ))}
            {/* External Vertical Structural Steel Ribs */}
            {[-20, -10, 0, 10, 20].map((rz, idx) => (
              <mesh key={`mb-rib-x-${idx}`} position={[22.4, 52.3, rz]}>
                <boxGeometry args={[1.1, 104, 1.0]} />
                <meshStandardMaterial color="#596675" metalness={0.62} roughness={0.36} />
              </mesh>
            ))}
            {[-18, -6, 6, 18].map((rx, idx) => (
              <mesh key={`mb-rib-z-${idx}`} position={[rx, 52.3, 24.3]}>
                <boxGeometry args={[1.0, 104, 1.0]} />
                <meshStandardMaterial color="#596675" metalness={0.62} roughness={0.36} />
              </mesh>
            ))}
            {/* Aviation Red Corner Obstruction Beacons on Roof */}
            {[
              [21, 105.2, 23],
              [21, 105.2, -23],
              [-21, 105.2, 23],
              [-21, 105.2, -23],
            ].map(([bx, by, bz], idx) => (
              <mesh key={`mb-beacon-${idx}`} position={[bx, by, bz]}>
                <sphereGeometry args={[0.65, 8, 8]} />
                <meshBasicMaterial color={[2.8, 0.25, 0.18]} toneMapped={false} />
              </mesh>
            ))}
          </group>

          {/* ===================== STARBASE HIGH BAY (81m TALL WITH TOP OBSERVATION BAR) ===================== */}
          <group position={[-218, 0, -112]}>
            {/* Concrete Foundation Pad */}
            <mesh position={[0, 0.28, 0]} receiveShadow material={concreteSlabMat}>
              <boxGeometry args={[38, 0.56, 38]} />
            </mesh>
            {/* Main 81m Dark-Steel High Bay Structure */}
            <mesh position={[0, 40.8, 0]} castShadow receiveShadow>
              <boxGeometry args={[26, 81, 26]} />
              <meshStandardMaterial color="#2b3542" metalness={0.48} roughness={0.48} />
            </mesh>
            {/* Iconic Top Observation Bar / Glass Deck (y = 75..79m) Glowing Warm at Night */}
            <mesh position={[0, 77.2, 0]}>
              <boxGeometry args={[26.6, 4.2, 26.6]} />
              <meshStandardMaterial
                color="#1c2f44"
                metalness={0.86}
                roughness={0.14}
                emissive="#ffbe68"
                emissiveIntensity={isNight ? 2.1 : isDawn ? 0.15 : 0.45}
              />
            </mesh>
            {/* Upper Observation Roof Overhang & Steel Crown */}
            <mesh position={[0, 81.9, 0]} castShadow>
              <boxGeometry args={[28.2, 1.4, 28.2]} />
              <meshStandardMaterial color="#4a5766" metalness={0.55} roughness={0.38} />
            </mesh>
            {/* External Vertical Structural Steel Columns */}
            {[-12.6, 0, 12.6].map((rz, idx) => (
              <mesh key={`hb-rib-x-${idx}`} position={[13.25, 40.8, rz]}>
                <boxGeometry args={[0.9, 81, 0.9]} />
                <meshStandardMaterial color="#556372" metalness={0.62} roughness={0.36} />
              </mesh>
            ))}
            {/* Glowing Interior Bay Door Seam Facing East (+X) */}
            <mesh position={[13.15, 34, 0]}>
              <boxGeometry args={[0.25, 62, 15]} />
              <meshStandardMaterial
                color="#1a2736"
                metalness={0.78}
                roughness={0.22}
                emissive="#ffbb66"
                emissiveIntensity={megaBayGlow * 0.25}
              />
            </mesh>
            {/* Aviation Red Corner Beacons on High Bay Roof */}
            {[
              [13.4, 83.1, 13.4],
              [13.4, 83.1, -13.4],
              [-13.4, 83.1, 13.4],
              [-13.4, 83.1, -13.4],
            ].map(([bx, by, bz], idx) => (
              <mesh key={`hb-beacon-${idx}`} position={[bx, by, bz]}>
                <sphereGeometry args={[0.55, 8, 8]} />
                <meshBasicMaterial color={[2.8, 0.25, 0.18]} toneMapped={false} />
              </mesh>
            ))}
          </group>

          {/* ===================== STARBASE ROCKET GARDEN (2 RETIRED VERTICAL DISPLAY HULLS) ===================== */}
          <group position={[-135, 0, -82]}>
            {/* Concrete Display Pad along Highway 4 */}
            <mesh position={[0, 0.24, 0]} receiveShadow material={concreteSlabMat}>
              <boxGeometry args={[32, 0.48, 22]} />
            </mesh>

            {/* Display Hull 1: Retired Silver Starship Upper Stage (SN-series ~48m) */}
            <group position={[-7, 0.48, 0]}>
              {/* Steel Display Stand Pedestal */}
              <mesh position={[0, 1.4, 0]} castShadow>
                <cylinderGeometry args={[4.4, 4.9, 2.8, 18]} />
                <meshStandardMaterial color="#586370" metalness={0.55} roughness={0.45} />
              </mesh>
              {/* 304L Stainless Steel Hull Cylinder */}
              <mesh position={[0, 18.8, 0]} castShadow receiveShadow>
                <cylinderGeometry args={[4.1, 4.1, 32, 20]} />
                <meshStandardMaterial color="#d8dee4" metalness={0.86} roughness={0.24} />
              </mesh>
              {/* Conical Ogive Nosecone */}
              <mesh position={[0, 41.3, 0]} castShadow>
                <coneGeometry args={[4.1, 13, 20]} />
                <meshStandardMaterial color="#dfe5eb" metalness={0.88} roughness={0.22} />
              </mesh>
              {/* Aft Aero Flaps */}
              <mesh position={[0, 8.8, 4.8]} castShadow>
                <boxGeometry args={[0.35, 9.5, 2.8]} />
                <meshStandardMaterial color="#2b3138" metalness={0.5} roughness={0.42} />
              </mesh>
              <mesh position={[0, 8.8, -4.8]} castShadow>
                <boxGeometry args={[0.35, 9.5, 2.8]} />
                <meshStandardMaterial color="#2b3138" metalness={0.5} roughness={0.42} />
              </mesh>
              {/* Forward Aero Flaps */}
              <mesh position={[0, 38.0, 3.3]} rotation={[0.18, 0, 0]} castShadow>
                <boxGeometry args={[0.3, 5.2, 2.0]} />
                <meshStandardMaterial color="#2b3138" metalness={0.5} roughness={0.42} />
              </mesh>
              <mesh position={[0, 38.0, -3.3]} rotation={[-0.18, 0, 0]} castShadow>
                <boxGeometry args={[0.3, 5.2, 2.0]} />
                <meshStandardMaterial color="#2b3138" metalness={0.5} roughness={0.42} />
              </mesh>
              {/* Night Ground Uplight Glow Ring */}
              {isNight && (
                <mesh position={[0, 0.2, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                  <ringGeometry args={[4.8, 6.2, 24]} />
                  <meshBasicMaterial
                    color={[1.6, 1.85, 2.2]}
                    toneMapped={false}
                    transparent
                    opacity={0.42}
                    blending={THREE.AdditiveBlending}
                    depthWrite={false}
                  />
                </mesh>
              )}
            </group>

            {/* Display Hull 2: Retired Silver Super Heavy Booster / Test Tank (~38m) */}
            <group position={[7.5, 0.48, 0]}>
              <mesh position={[0, 1.4, 0]} castShadow>
                <cylinderGeometry args={[4.4, 4.9, 2.8, 18]} />
                <meshStandardMaterial color="#586370" metalness={0.55} roughness={0.45} />
              </mesh>
              <mesh position={[0, 20.4, 0]} castShadow receiveShadow>
                <cylinderGeometry args={[4.1, 4.1, 35.2, 20]} />
                <meshStandardMaterial color="#cfd6dd" metalness={0.84} roughness={0.26} />
              </mesh>
              {/* Dark Steel Interstage Ring at Top */}
              <mesh position={[0, 39.2, 0]} castShadow>
                <cylinderGeometry args={[4.15, 4.15, 2.6, 20]} />
                <meshStandardMaterial color="#2d343d" metalness={0.62} roughness={0.38} />
              </mesh>
              {isNight && (
                <mesh position={[0, 0.2, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                  <ringGeometry args={[4.8, 6.2, 24]} />
                  <meshBasicMaterial
                    color={[1.6, 1.85, 2.2]}
                    toneMapped={false}
                    transparent
                    opacity={0.42}
                    blending={THREE.AdditiveBlending}
                    depthWrite={false}
                  />
                </mesh>
              )}
            </group>
          </group>

          {/* ===================== INSTANCED COASTAL VEGETATION, STARFACTORY, VILLAGE & CRANE ===================== */}
          <StarbaseProps timeOfDay={timeOfDay} />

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
              {/* Warm Glowing Floodlight Lamp Array (brightens automatically at Night) */}
              <mesh position={[0.36, 28.4, 0]}>
                <boxGeometry args={[0.16, 1.15, 3.8]} />
                <meshStandardMaterial
                  color="#fff3d6"
                  emissive="#ffcf82"
                  emissiveIntensity={towerLampGlow}
                  roughness={0.2}
                />
              </mesh>
              {isNight && (
                <mesh position={[0.8, 28.4, 0]}>
                  <sphereGeometry args={[2.1, 10, 8]} />
                  <meshBasicMaterial
                    color={[1.9, 1.45, 0.85]}
                    toneMapped={false}
                    transparent
                    opacity={0.34}
                    blending={THREE.AdditiveBlending}
                    depthWrite={false}
                  />
                </mesh>
              )}
            </group>
          ))}
        </group>
      )}

      {/* ===================== REAL NASA BLUE MARBLE 3D EARTH (SPACE WORLD ONLY) ===================== */}
      {isSpaceWorld && (
        <Suspense fallback={null}>
          <SpaceWorldEarth
            earthY={earthY}
            earthOpacity={earthOpacity}
            rayleighFrontMat={rayleighFrontMat}
            rayleighBackMat={rayleighBackMat}
          />
        </Suspense>
      )}
    </group>
  );
};

export default StarbaseTerrain;
