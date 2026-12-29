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
}

const TERRAIN_LIGHTING_PRESETS: Record<TimeOfDay, TerrainLightingPreset> = {
  // Ban ngày trong lành — Fresh Bright Coastal Daylight (turquoise-azure Gulf)
  dawn: {
    horizon: '#cfe7ff',
    skyMid: '#64a8e8',
    skyZenith: '#1f66b8',
    sunDir: [240, 220, 170],
    sunLight: [1.22, 1.18, 1.08],
    skyFill: [0.58, 0.72, 0.88],
    glint: [1.0, 0.96, 0.86],
    waterShallow: [0.09, 0.56, 0.66],
    waterDeep: [0.03, 0.22, 0.42],
    nightFactor: 0.0,
  },
  // Hoàng hôn rực rỡ — Rich Dramatic Sunset (coral-gold Gulf reflection)
  golden: {
    horizon: '#ff9c63',
    skyMid: '#c46d7a',
    skyZenith: '#233368',
    sunDir: [280, 62, 165],
    sunLight: [1.24, 0.82, 0.54],
    skyFill: [0.56, 0.44, 0.50],
    glint: [1.0, 0.68, 0.34],
    waterShallow: [0.10, 0.34, 0.42],
    waterDeep: [0.03, 0.11, 0.22],
    nightFactor: 0.0,
  },
  // Ban đêm sáng trăng — Luminous Moonlit Night (silver-blue moonlight shimmer)
  night: {
    horizon: '#1b3154',
    skyMid: '#0f1f3a',
    skyZenith: '#060d1c',
    sunDir: [-210, 115, -170],
    sunLight: [0.60, 0.74, 0.98],
    skyFill: [0.24, 0.35, 0.54],
    glint: [0.85, 0.93, 1.0],
    waterShallow: [0.05, 0.145, 0.245],
    waterDeep: [0.02, 0.062, 0.135],
    nightFactor: 1.0,
  },
};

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

  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vec2 p = worldPosition.xz;
    float dist = length(p);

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
      float roadCenterZ = -55.0 + sin(p.x * 0.0045) * 8.0 * smoothstep(-80.0, -350.0, p.x);
      float roadActive = smoothstep(-35.0, -75.0, p.x) * (1.0 - smoothstep(2200.0, 3400.0, -p.x));
      float roadClear = 1.0 - (1.0 - smoothstep(12.0, 30.0, abs(p.y - roadCenterZ))) * roadActive;
      float tankFarmClear     = smoothstep(42.0, 74.0, length(p - vec2(-80.0, -62.0)));
      float megaBayClear      = smoothstep(52.0, 92.0, length(p - vec2(-165.0, -110.0)));
      float highBayClear      = smoothstep(38.0, 68.0, length(p - vec2(-218.0, -112.0)));
      float rocketGardenClear = smoothstep(28.0, 52.0, length(p - vec2(-135.0, -82.0)));
      float starfactoryClear  = smoothstep(58.0, 88.0, length((p - vec2(-320.0, -135.0)) * vec2(0.82, 1.35)));
      float lagoonFlat        = 1.0 - smoothstep(0.46, 0.62, nMacro.g);
      float farFade = 1.0 - smoothstep(4200.0, 8800.0, dist);

      float duneMask = apronClear * inlandClear * roadClear * tankFarmClear * megaBayClear * highBayClear * rocketGardenClear * starfactoryClear * lagoonFlat * farFade;
      float duneShape = max(0.0, nMacro.r * 0.62 + nDune.r * 0.38 - 0.36);
      worldPosition.y += duneShape * 8.5 * duneMask;
    }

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
  uniform float uNightFactor;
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
  varying vec3 vWorldPos;

  void main() {
    vec2 p = vWorldPos.xz;
    float dist = length(p);
    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    vec3 sunDir = normalize(uSunDir);

    // Hardware-sampled macro/mid noise (1 fetch instead of 20 FBM loops!)
    vec4 nMacro = texture2D(uNoiseTex, p * 0.00085);
    vec4 nMid   = texture2D(uNoiseTex, p * 0.0046 + vec2(0.31, -0.17));

    // Natural wavy Boca Chica shoreline (x = shoreX)
    float shoreNoise = (nMacro.r - 0.5) * 42.0 + (nMid.r - 0.5) * 12.0;
    float shoreX = 240.0 + sin(p.y * 0.004) * 55.0 + sin(p.y * 0.011) * 20.0 + shoreNoise;
    float signedShore = p.x - shoreX; // < 0: land, > 0: Gulf of Mexico ocean

    float waterMask = smoothstep(-2.2, 5.8, signedShore);
    float detailFade = 1.0 - smoothstep(180.0, 1400.0, dist);

    vec3 landCol = vec3(0.0);
    vec3 oceanCol = vec3(0.0);

    // ===================== BRANCH 1: LAND (ONLY EVALUATED ON LAND/SHORE PIXELS) =====================
    if (waterMask < 0.995) {
      float macroNoise = nMacro.r;
      float midNoise   = nMid.r;
      float fineNoise  = nMid.g;

      // High-frequency distance-faded micro-detail normal & albedo grain (eliminates plastic/flat ground look)
      float microFade = 1.0 - smoothstep(45.0, 440.0, dist);
      float ultraMicroFade = 1.0 - smoothstep(18.0, 190.0, dist);
      float microGrain = 0.0;
      vec2 microGrad = vec2(0.0);
      if (dist < 460.0) {
        vec4 nMicro1 = texture2D(uNoiseTex, p * 0.085);
        vec4 nMicro2 = texture2D(uNoiseTex, p * 0.24 + vec2(0.43, -0.29));
        microGrain = ((nMicro1.g - 0.5) * 0.62 + (nMicro2.g - 0.5) * 0.38) * microFade;
        microGrad = ((nMicro1.ba * 2.0 - 1.0) * 0.58 + (nMicro2.ba * 2.0 - 1.0) * 0.42) * microFade;
      }

      // Instant directional dune + micro-grain normal from precomputed texture derivatives (B, A)
      vec2 gradM = (nMacro.ba * 2.0 - 1.0);
      vec2 gradF = (nMid.ba * 2.0 - 1.0);
      float reliefStrength = 0.72 * (1.0 - smoothstep(900.0, 5200.0, dist) * 0.65);
      vec2 landSlope = (gradM * 0.65 + gradF * 0.35) * reliefStrength + microGrad * 0.34;
      vec3 landNormal = normalize(vec3(-landSlope.x, 1.0, -landSlope.y));

      // ===================== SOUTH TEXAS COASTAL STARBASE WETLANDS & MARSH =====================
      // Authentic Boca Chica dark olive-emerald marsh grass, sea-oxeye scrub & coastal clay flats
      vec3 marshDark    = vec3(0.18, 0.29, 0.17); // #2e4a2b
      vec3 marshMid     = vec3(0.24, 0.36, 0.20); // #3e5c33
      vec3 marshBright  = vec3(0.30, 0.40, 0.23); // #4d663a
      vec3 coastalClay  = vec3(0.56, 0.51, 0.41); // Damp sandy-clay marsh flats

      landCol = mix(marshDark, marshMid, smoothstep(0.22, 0.72, macroNoise));
      landCol = mix(landCol, marshBright, smoothstep(0.38, 0.80, midNoise) * 0.72);

      // Subtle sandy-clay tidal flats in narrow inland margins (never dry yellow desert)
      float clayFlatMask = smoothstep(0.46, 0.64, nMacro.g) * (1.0 - smoothstep(0.62, 0.74, nMacro.g))
        * smoothstep(-58.0, -135.0, signedShore);
      landCol = mix(landCol, coastalClay + (fineNoise - 0.5) * 0.04 + microGrain * 0.08, clayFlatMask * 0.58);

      // Fine organic marsh grass texture + micro-blade grain near Starbase
      landCol += (fineNoise - 0.5) * 0.048 * detailFade + microGrain * 0.14;

      // Highway 4 access road running West along z ~ -55
      float roadCenterZ = -55.0 + sin(p.x * 0.0045) * 8.0 * smoothstep(-80.0, -350.0, p.x);
      float roadDistZ = abs(p.y - roadCenterZ);
      float roadActiveX = smoothstep(-35.0, -75.0, p.x) * (1.0 - smoothstep(2200.0, 3400.0, -p.x));
      float roadMask = (1.0 - smoothstep(4.8, 6.2, roadDistZ)) * roadActiveX;
      vec3 asphaltCol = vec3(0.26, 0.26, 0.255) + (fineNoise - 0.5) * 0.032 + microGrain * 0.09;
      float dash = step(0.45, fract(p.x * 0.06));
      float centerStripe = (1.0 - smoothstep(0.18, 0.36, roadDistZ)) * dash * roadActiveX;
      asphaltCol = mix(asphaltCol, vec3(0.92, 0.74, 0.20), centerStripe * 0.85);
      float shoulderMask = (1.0 - smoothstep(6.0, 9.8, roadDistZ)) * roadActiveX * (1.0 - roadMask);
      landCol = mix(landCol, vec3(0.62, 0.59, 0.52) + microGrain * 0.075, shoulderMask * 0.78);

      // Starbase Production Site industrial gravel/concrete pad around Mega Bay, High Bay, Rocket Garden & Starfactory
      float megaPad        = 1.0 - smoothstep(38.0, 56.0, length(p - vec2(-165.0, -110.0)));
      float highPad        = 1.0 - smoothstep(26.0, 44.0, length(p - vec2(-218.0, -112.0)));
      float gardenPad      = 1.0 - smoothstep(18.0, 32.0, length(p - vec2(-135.0, -82.0)));
      float tankPad        = 1.0 - smoothstep(32.0, 46.0, length(p - vec2(-80.0, -62.0)));
      float starfactoryPad = 1.0 - smoothstep(54.0, 72.0, length((p - vec2(-320.0, -135.0)) * vec2(0.82, 1.35)));
      float prodSiteMask = clamp(max(max(max(megaPad, highPad), max(gardenPad, tankPad)), starfactoryPad), 0.0, 1.0);

      // Concrete Launch Pad Apron (dist < 95m around Stage 0)
      float padApronMask = 1.0 - smoothstep(78.0, 96.0, dist);
      float engineeredZone = clamp(padApronMask + prodSiteMask + roadMask + shoulderMask, 0.0, 1.0);

      // Reflective Shallow Tidal Lagoons & South Bay Salt-Marsh Channels (strictly inland & outside pads/roads)
      float lagoonRaw = nMacro.g * 0.76 + nMid.r * 0.24;
      float lagoonZone = smoothstep(-62.0, -115.0, signedShore) * (1.0 - smoothstep(0.15, 0.65, engineeredZone));
      float lagoonMask = smoothstep(0.55, 0.66, lagoonRaw) * lagoonZone;
      float lagoonBank = smoothstep(0.49, 0.56, lagoonRaw) * (1.0 - lagoonMask) * lagoonZone;
      // Dark damp muddy marsh edge ringing tidal lagoons
      landCol = mix(landCol, vec3(0.17, 0.21, 0.14), lagoonBank * 0.65);

      // Apply Production Site gravel/concrete pad & Highway 4 asphalt
      vec3 prodConcreteCol = vec3(0.66, 0.64, 0.60) + (midNoise - 0.5) * 0.05 + microGrain * 0.075;
      landCol = mix(landCol, prodConcreteCol, prodSiteMask * 0.92);
      landCol = mix(landCol, asphaltCol, roadMask);

      // Weathered Stage 0 Concrete Apron with expansion joints & fine aggregate grain
      vec3 concreteCol = vec3(0.74, 0.71, 0.66) + (midNoise - 0.5) * 0.045 + microGrain * 0.08;
      vec2 gridUv = abs(fract(p * 0.08) - 0.5);
      float jointLine = 1.0 - smoothstep(0.47, 0.495, max(gridUv.x, gridUv.y));
      concreteCol *= 1.0 - (1.0 - jointLine) * 0.06 * detailFade;
      landCol = mix(landCol, concreteCol, padApronMask);

      // Dynamic Pad Scorch Mark beneath OLM ring during ignition & liftoff
      float scorchChar = (1.0 - smoothstep(8.0, 34.0, dist)) * (0.65 + 0.35 * midNoise) * uScorch;
      landCol = mix(landCol, vec3(0.08, 0.07, 0.065), clamp(scorchChar * 0.88, 0.0, 0.88));

      float flatEngineered = clamp(engineeredZone + lagoonMask, 0.0, 1.0);
      vec3 engineeredNormal = normalize(vec3(-microGrad.x * 0.12 * ultraMicroFade, 1.0, -microGrad.y * 0.12 * ultraMicroFade));
      vec3 effectiveLandNormal = normalize(mix(landNormal, engineeredNormal, flatEngineered * 0.94));

      // Narrow Clean Boca Chica White-Sand Beach Strip (-48m..0m) + Green Coastal Dune Grass Buffer
      float beachBand = smoothstep(-48.0, -14.0, signedShore) * (1.0 - smoothstep(0.0, 7.0, signedShore));
      vec3 brightBeach = vec3(0.89, 0.85, 0.76) + (fineNoise - 0.5) * 0.035 + microGrain * 0.10;
      landCol = mix(landCol, brightBeach, beachBand * 0.92);

      // Green coastal dune grass tufts separating the white beach from inland wetlands
      float duneGrassBand = smoothstep(-58.0, -44.0, signedShore) * (1.0 - smoothstep(-36.0, -24.0, signedShore));
      float grassTuft = smoothstep(0.36, 0.70, midNoise * 0.6 + fineNoise * 0.4);
      landCol = mix(landCol, vec3(0.26, 0.39, 0.21) + microGrain * 0.08, duneGrassBand * grassTuft * 0.82);

      // Glossy wet sand swash edge right along the Gulf surf
      float wetSand = smoothstep(-13.0 + (nMid.g - 0.5) * 3.8, 2.2, signedShore) * (1.0 - smoothstep(2.2, 6.8, signedShore));
      landCol = mix(landCol, vec3(0.42, 0.38, 0.31) + microGrain * 0.04, wetSand * 0.74);

      // Directional Sun / Moonlight shading + sky fill
      float landNdl = max(dot(effectiveLandNormal, sunDir), 0.0);
      vec3 landLighting = uSkyFillColor * 0.52 + uSunLightColor * (0.38 + landNdl * 0.80);
      landCol *= landLighting;

      // Reflective Shallow Tidal Lagoons (South Bay brackish water + Fresnel sky reflection)
      if (lagoonMask > 0.01) {
        vec2 lagoonRipple = (nMid.ba * 2.0 - 1.0) * 0.14;
        vec3 lagoonNormal = normalize(vec3(-lagoonRipple.x, 1.0, -lagoonRipple.y));
        float lNdotV = max(dot(lagoonNormal, viewDir), 0.0);
        float lFresnel = 0.04 + 0.96 * pow(1.0 - lNdotV, 4.2);
        vec3 lReflDir = reflect(-viewDir, lagoonNormal);
        float lReflH = clamp(lReflDir.y, 0.0, 1.0);
        vec3 lSkyRefl = mix(uHorizonColor, uSkyMidColor, smoothstep(0.0, 0.28, lReflH));
        lSkyRefl = mix(lSkyRefl, uSkyZenithColor, smoothstep(0.24, 0.78, lReflH));

        vec3 lagoonBody = uWaterShallow * 0.78 + vec3(0.02, 0.05, 0.04) * (1.0 - uNightFactor);
        vec3 lagoonCol = mix(lagoonBody, lSkyRefl, clamp(lFresnel * 0.85 + 0.14, 0.0, 0.94));
        vec3 lHalfVec = normalize(sunDir + viewDir);
        float lSpec = pow(max(dot(lagoonNormal, lHalfVec), 0.0), 64.0) * 0.55;
        lagoonCol += uGlintColor * lSpec;
        landCol = mix(landCol, lagoonCol, lagoonMask);
      }

      // Glossy wet-sand Fresnel sky reflection + sun/moon specular highlight along shore
      if (wetSand > 0.01) {
        vec3 wetNormal = normalize(vec3(-microGrad.x * 0.16, 1.0, -microGrad.y * 0.16));
        float wetNdotV = max(dot(wetNormal, viewDir), 0.0);
        float wetFresnel = 0.05 + 0.95 * pow(1.0 - wetNdotV, 3.8);
        vec3 wetReflDir = reflect(-viewDir, wetNormal);
        vec3 wetSkyRefl = mix(uHorizonColor, uSkyMidColor, smoothstep(0.0, 0.32, clamp(wetReflDir.y, 0.0, 1.0)));
        landCol = mix(landCol, wetSkyRefl, wetSand * wetFresnel * 0.68);

        vec3 halfVecLand = normalize(sunDir + viewDir);
        float wetSpec = pow(max(dot(wetNormal, halfVecLand), 0.0), 62.0) * wetSand * 0.58;
        landCol += uGlintColor * wetSpec;
      }

      // Warm glowing ember-red thermal scorch core right beneath OLM ring
      float emberCore = (1.0 - smoothstep(2.0, 15.5, dist)) * (0.6 + 0.4 * fineNoise) * uScorch;
      landCol += vec3(1.15, 0.28, 0.05) * emberCore * 0.65;
    }

    // ===================== BRANCH 2: OCEAN (ONLY EVALUATED ON OCEAN/SHORE PIXELS, 2 FETCHES!) =====================
    if (waterMask > 0.005) {
      // 2 rotated hardware-sampled FBM wave layers (ZERO parallel striping, ZERO finite-diff loops!)
      mat2 swellRot = mat2(0.866, -0.500, 0.500, 0.866);
      mat2 chopRot  = mat2(0.643,  0.766, -0.766, 0.643);
      vec4 w1 = texture2D(uNoiseTex, (swellRot * p) * 0.0036 + vec2(-uTime * 0.016, uTime * 0.008));
      vec4 w2 = texture2D(uNoiseTex, (chopRot  * p) * 0.0115 + vec2(uTime * 0.024, -uTime * 0.019));

      float hC = w1.r * 0.65 + w2.g * 0.35;
      vec2 g1 = (w1.ba * 2.0 - 1.0);
      vec2 g2 = (w2.ba * 2.0 - 1.0);
      float waveSlope = 0.52 * (1.0 - smoothstep(650.0, 5600.0, dist) * 0.72);
      vec2 wSlope = (g1 * 0.65 + g2 * 0.45) * waveSlope;
      vec3 waveNormal = normalize(vec3(-wSlope.x, 1.0, -wSlope.y));

      // Shallow turquoise-amber water absorption right near shoreline (depth 0..35m)
      float shallowDepth = clamp(signedShore + (hC - 0.5) * 7.5, 0.0, 35.0) / 35.0;
      float shallowMask = 1.0 - smoothstep(0.0, 1.0, shallowDepth);
      vec3 sandyAmberTint = mix(
        vec3(0.56, 0.52, 0.34),
        uWaterShallow * 1.32 + vec3(0.02, 0.08, 0.06),
        smoothstep(0.0, 0.44, shallowDepth)
      );
      sandyAmberTint *= mix(1.0, 0.28, uNightFactor);

      float depthFactor = smoothstep(14.0, 380.0, signedShore + (hC - 0.5) * 18.0);
      vec3 waterBody = mix(uWaterShallow, uWaterDeep, depthFactor);
      waterBody = mix(waterBody, sandyAmberTint, shallowMask * 0.72);

      // Schlick Fresnel sky reflection adapted to timeOfDay
      float NdotV = max(dot(waveNormal, viewDir), 0.0);
      float fresnel = 0.02 + 0.98 * pow(1.0 - NdotV, 5.0);
      vec3 reflDir = reflect(-viewDir, waveNormal);
      float reflH = clamp(reflDir.y, 0.0, 1.0);
      vec3 skyReflect = mix(uHorizonColor, uSkyMidColor, smoothstep(0.0, 0.26, reflH));
      skyReflect = mix(skyReflect, uSkyZenithColor, smoothstep(0.22, 0.78, reflH));
      float reflSun = max(dot(reflDir, sunDir), 0.0);
      vec3 reflScatter = mix(uGlintColor * 0.45, vec3(0.24, 0.36, 0.58), uNightFactor);
      skyReflect += reflScatter * pow(reflSun, 7.0);

      oceanCol = mix(waterBody, skyReflect, clamp(fresnel * 0.86 + 0.06, 0.0, 0.95));

      // Sharpened Broken Sun Glitter Path (day/sunset) & Silvery Moon Glitter Path (night) toward horizon
      vec3 halfVec = normalize(sunDir + viewDir);
      float ndh = max(dot(waveNormal, halfVec), 0.0);
      float specBroad = pow(ndh, mix(30.0, 46.0, uNightFactor));
      float specSparkle = pow(ndh, mix(170.0, 235.0, uNightFactor)) * smoothstep(0.30, 0.78, hC);
      vec2 toSunXZ = normalize(sunDir.xz + vec2(0.0001));
      vec2 viewXZ = normalize(-viewDir.xz + vec2(0.0001));
      float azimuthAlign = pow(max(dot(toSunXZ, viewXZ), 0.0), mix(5.0, 7.5, uNightFactor));
      float facetBreak = smoothstep(0.36, 0.82, w1.g * 0.45 + w2.r * 0.55);
      float glitterSpark = pow(ndh, mix(240.0, 320.0, uNightFactor)) * (0.42 + 1.42 * facetBreak);
      float glintFade = 1.0 - smoothstep(320.0, 5800.0, dist);
      float pathHorizonFade = 1.0 - smoothstep(1800.0, 6500.0, dist);
      float broadGain = mix(0.45, 0.28, uNightFactor);
      float sparkleGain = mix(1.45, 1.15, uNightFactor);
      vec3 glitterTint = mix(uGlintColor, vec3(0.86, 0.94, 1.0), uNightFactor);
      oceanCol += glitterTint * 0.55 * specBroad * broadGain * glintFade;
      oceanCol += glitterTint * (specSparkle * sparkleGain + glitterSpark * mix(2.3, 1.85, uNightFactor) * (0.35 + 0.65 * azimuthAlign)) * pathHorizonFade;
    }

    vec3 surfaceCol = mix(landCol, oceanCol, waterMask);

    // Crisp 2-wave animated swash foam bands pulsing gently onto the beach (zero extra work far away!)
    if (abs(signedShore) < 36.0 && dist < 3800.0) {
      float surfBreak = nMid.r * 0.55 + nMid.g * 0.45;
      float microFoamTex = texture2D(uNoiseTex, p * 0.045 + vec2(-uTime * 0.012, uTime * 0.008)).g;
      float swashWave1 = sin(uTime * 1.25 + p.y * 0.024 + surfBreak * 4.2) * 3.1;
      float swashWave2 = sin(uTime * 0.95 - p.y * 0.017 + surfBreak * 3.6 + 2.1) * 3.6;
      float swashNoise = (surfBreak - 0.5) * 7.2;

      // Band 1: Primary shore swash lip
      float primaryZone = 1.0 - smoothstep(0.35, 4.4, abs(signedShore - (2.0 + swashWave1 + swashNoise * 0.68)));
      // Band 2: Secondary outer shoaling wave crest
      float outerZone   = 1.0 - smoothstep(0.45, 5.2, abs(signedShore - (15.8 + swashWave2 + swashNoise)));

      float lacyFoam = smoothstep(0.28, 0.72, surfBreak * 0.55 + microFoamTex * 0.45);
      float foamAlpha = clamp((primaryZone * 0.92 + outerZone * 0.58) * lacyFoam, 0.0, 0.92);
      foamAlpha *= 1.0 - smoothstep(900.0, 3800.0, dist);
      vec3 foamColor = mix(vec3(0.97, 0.94, 0.89), vec3(0.46, 0.56, 0.72), uNightFactor);
      surfaceCol = mix(surfaceCol, foamColor, foamAlpha);
    }

    // ===================== SEAMLESS AERIAL PERSPECTIVE HORIZON =====================
    float horizonT = smoothstep(950.0, 6800.0, dist);
    float horizonFade = pow(horizonT, 1.35);
    vec3 dayCol = mix(surfaceCol, uHorizonColor, horizonFade);

    vec3 finalCol = dayCol * uAtmosphere;
    float alpha = smoothstep(0.06, 0.22, uAtmosphere);
    gl_FragColor = vec4(finalCol, alpha);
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
  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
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

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    // On BackSide shell, N points outward from Earth center; rim peaks along horizon limb
    float viewGrazing = 1.0 - max(dot(-N, V), 0.0);
    float rim = pow(clamp(viewGrazing, 0.0, 1.0), 3.4);
    // Soft outer fade right at the outer silhouette so there is never a hard ring edge
    float outerSoft = smoothstep(0.0, 0.34, max(dot(-N, V), 0.0));
    float sunLit = smoothstep(-0.25, 0.65, dot(N, normalize(uSunDir)));

    vec3 azureBlue = vec3(0.22, 0.74, 0.97);     // #38bdf8
    vec3 horizonWhite = vec3(0.88, 0.96, 1.0);   // #e0f4ff
    vec3 col = mix(azureBlue, horizonWhite, smoothstep(0.35, 0.9, rim));

    float alpha = rim * outerSoft * sunLit * 1.15 * uOpacity;
    if (alpha < 0.002) discard;
    gl_FragColor = vec4(col * 1.25, alpha);
    #include <logdepthbuf_fragment>
  }
`;

const EARTH_SURFACE_VERTEX_SHADER = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  void main() {
    vUv = uv;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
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

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);

    vec3 dayTex = texture2D(uDayTex, vUv).rgb;
    vec3 nightTex = texture2D(uNightTex, vUv).rgb;
    float specMask = texture2D(uSpecTex, vUv).r;

    float ndotl = dot(N, L);
    float dayFactor = smoothstep(-0.08, 0.18, ndotl);
    float nightFactor = 1.0 - smoothstep(-0.14, 0.08, ndotl);

    // Sunlit NASA Blue Marble diffuse + subtle atmospheric horizon bluing
    float diffuse = max(ndotl, 0.0);
    vec3 dayCol = dayTex * (0.14 + diffuse * 1.12);

    // Ocean specular glint on sunlit hemisphere
    vec3 H = normalize(L + V);
    float spec = pow(max(dot(N, H), 0.0), 34.0) * specMask * smoothstep(0.0, 0.25, ndotl);
    dayCol += vec3(0.55, 0.74, 0.96) * spec * 0.55;

    // Shadow hemisphere: deep navy night surface + glowing golden-amber NASA city lights
    vec3 cityLights = pow(nightTex, vec3(0.92)) * vec3(1.65, 1.18, 0.68) * 1.55;
    vec3 nightCol = dayTex * 0.032 + vec3(0.008, 0.018, 0.042) + cityLights * nightFactor;

    vec3 finalCol = mix(nightCol, dayCol, dayFactor);

    // Subtle warm sunset-orange terminator line along the day/night boundary
    float terminator = exp(-pow((ndotl - 0.01) * 11.5, 2.0));
    finalCol += vec3(0.95, 0.42, 0.16) * terminator * 0.34;

    // Subtle orbital limb atmospheric bounce
    float limb = pow(1.0 - max(dot(N, V), 0.0), 3.6);
    finalCol += vec3(0.18, 0.56, 0.92) * limb * smoothstep(-0.2, 0.5, ndotl) * 0.38;

    gl_FragColor = vec4(finalCol, uOpacity);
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
    dayMap.anisotropy = 8;
    dayMap.needsUpdate = true;

    nightMap.colorSpace = THREE.SRGBColorSpace;
    nightMap.anisotropy = 8;
    nightMap.needsUpdate = true;

    normalMap.anisotropy = 8;
    normalMap.needsUpdate = true;

    specularMap.anisotropy = 8;
    specularMap.needsUpdate = true;

    cloudsMap.colorSpace = THREE.SRGBColorSpace;
    cloudsMap.anisotropy = 8;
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
      }),
    [dayMap, nightMap, specularMap],
  );

  useEffect(() => {
    return () => {
      earthSurfaceMat.dispose();
    };
  }, [earthSurfaceMat]);

  earthSurfaceMat.uniforms.uOpacity.value = earthOpacity;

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

        {/* NASA Global Cloud Layer Sphere (radius * 1.006) rotating slightly faster than Earth */}
        <mesh ref={cloudSphereRef}>
          <sphereGeometry args={[EARTH_CLOUD_RADIUS, 72, 48]} />
          <meshPhongMaterial
            map={cloudsMap}
            color="#ffffff"
            emissive="#dff0ff"
            emissiveIntensity={0.14 * earthOpacity}
            transparent
            opacity={0.85 * earthOpacity}
            depthWrite={false}
          />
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

  const lightingPreset = TERRAIN_LIGHTING_PRESETS[timeOfDay] ?? TERRAIN_LIGHTING_PRESETS.golden;
  const isNight = timeOfDay === 'night';
  const isDawn = timeOfDay === 'dawn';

  const terrainDiskGeom = useMemo(() => createCoastalDiskGeometry(11000, 96, 44), []);

  useEffect(() => {
    return () => {
      terrainDiskGeom.dispose();
    };
  }, [terrainDiskGeom]);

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
      uNightFactor: { value: lightingPreset.nightFactor },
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
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Single-draw-call InstancedMesh scatter (52 instances: safety bollards & Highway 4 barriers;
  // coastal palms, mesquite shrubs, Starfactory, Starbase Village, crane & vehicles live in StarbaseProps)
  const scatterInstances = useMemo(() => {
    const items: Array<{
      pos: [number, number, number];
      scale: [number, number, number];
      rotY: number;
      color: string;
    }> = [];

    // 1) 26 concrete jersey road barriers lining Highway 4 (z ~ -55)
    for (let i = 0; i < 13; i++) {
      const bx = -66 - i * 16;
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

    // 2) 26 high-visibility safety bollards around Stage 0 apron & Tank Farm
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
      const bz = i < 5 ? -36 : -88;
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
      u.uNightFactor.value = lightingPreset.nightFactor;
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

  const megaBayGlow = isNight ? 2.6 : isDawn ? 0.08 : 0.55;
  const towerLampGlow = isNight ? 3.4 : isDawn ? 0.10 : 0.85;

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

            {/* Elevated White Insulated Cryo Transfer Pipes connecting Tank Farm to OLM Launch Pad */}
            <group>
              {/* Leg 1: East-West dual cryo lines along z = -42 from Tank Farm (-68) to (-16) */}
              {[-41.2, -42.8].map((pz, idx) => (
                <mesh key={`pipe-ew-${idx}`} position={[-42, 4.4, pz]} rotation={[0, 0, Math.PI / 2]} castShadow>
                  <cylinderGeometry args={[0.52, 0.52, 52, 12]} />
                  <meshStandardMaterial color="#eef2f6" metalness={0.2} roughness={0.32} />
                </mesh>
              ))}
              {/* Leg 2: North-South dual cryo lines along x = -16 from (-42) to OLM (-9) */}
              {[-15.2, -16.8].map((px, idx) => (
                <mesh key={`pipe-ns-${idx}`} position={[px, 4.4, -25.5]} rotation={[Math.PI / 2, 0, 0]} castShadow>
                  <cylinderGeometry args={[0.52, 0.52, 33, 12]} />
                  <meshStandardMaterial color="#eef2f6" metalness={0.2} roughness={0.32} />
                </mesh>
              ))}
              {/* Steel Pipe-Rack Support Stanchions */}
              {[-60, -46, -32, -18].map((sx, idx) => (
                <mesh key={`stanchion-ew-${idx}`} position={[sx, 2.2, -42]}>
                  <boxGeometry args={[0.45, 4.4, 3.0]} />
                  <meshStandardMaterial color="#6e7a87" metalness={0.6} roughness={0.4} />
                </mesh>
              ))}
              {[-34, -22, -12].map((sz, idx) => (
                <mesh key={`stanchion-ns-${idx}`} position={[-16, 2.2, sz]}>
                  <boxGeometry args={[3.0, 4.4, 0.45]} />
                  <meshStandardMaterial color="#6e7a87" metalness={0.6} roughness={0.4} />
                </mesh>
              ))}
            </group>

            {/* Cryo Flare Stack with Soft Glowing Additive Flame Plume */}
            <group position={[-98, 0, -82]}>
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
            <mesh position={[0, 0.3, 0]} receiveShadow>
              <boxGeometry args={[64, 0.6, 68]} />
              <meshStandardMaterial color="#aaa7a0" roughness={0.86} metalness={0.05} />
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
            <mesh position={[0, 0.28, 0]} receiveShadow>
              <boxGeometry args={[38, 0.56, 38]} />
              <meshStandardMaterial color="#a6a39c" roughness={0.86} metalness={0.05} />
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
            <mesh position={[0, 0.24, 0]} receiveShadow>
              <boxGeometry args={[32, 0.48, 22]} />
              <meshStandardMaterial color="#b4b0a8" roughness={0.84} metalness={0.05} />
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
