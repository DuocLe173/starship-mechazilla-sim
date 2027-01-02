import React, { Suspense, useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Environment, Stars } from '@react-three/drei';
import * as THREE from 'three';
import type {
  CameraMode,
  InspectablePartId,
  SimSnapshot,
  StarlinkSatState,
  TimeOfDay,
  VisualOptions,
} from '../sim/types';
import { StarbaseTerrain } from './StarbaseTerrain';
import { MechazillaTower } from './MechazillaTower';
import { SuperHeavyBooster } from './SuperHeavyBooster';
import { StarshipUpperStage } from './StarshipUpperStage';
import {
  GroundSmokePlume,
  OffshoreExplosionFX,
  PostCatchCoolingVentFX,
  ProgressiveAerodynamicFX,
} from './ExhaustFX';
import { TelemetryOverlay3D } from './TelemetryOverlay3D';
import { CameraRig } from './CameraRig';
import { SceneAnnotations } from './SceneAnnotations';
import { getSeamlessNoiseTexture } from './noiseTexture';
import { getLiveSnapshot } from '../store/useSimStore';
import { rocketAudio } from '../audio/rocketAudio';

export interface StarbaseSceneProps {
  snapshot: SimSnapshot;
  visuals: VisualOptions;
  cameraMode: CameraMode;
  focusedLivePart?: InspectablePartId | null;
  hoveredLivePart?: InspectablePartId | null;
  onTick?: (delta: number) => void;
  onSelectPart?: (id: InspectablePartId) => void;
  onHoverPart?: (part: InspectablePartId | null) => void;
  onBackgroundClick?: () => void;
}

/* ============================================================================
 * NON-BLOCKING CACHED TEXTURE HELPER (NASA LROC Moon & Orbital Earth Layers)
 * ========================================================================== */

const sceneTextureLoader = new THREE.TextureLoader();
const sceneTextureCache = new Map<string, THREE.Texture>();

function getCachedSceneTexture(url: string, isSRGB: boolean, wrap = false): THREE.Texture {
  const key = `${url}|${isSRGB ? 'srgb' : 'lin'}|${wrap ? 'rep' : 'clamp'}`;
  const cached = sceneTextureCache.get(key);
  if (cached) return cached;

  const tex = sceneTextureLoader.load(url);
  tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 4;
  if (wrap) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  }
  sceneTextureCache.set(key, tex);
  return tex;
}

interface SimTickerProps {
  onTick?: (delta: number) => void;
}

const SimTicker: React.FC<SimTickerProps> = ({ onTick }) => {
  useFrame((_, delta) => {
    if (onTick) {
      onTick(Math.min(delta, 0.05));
    }
  });
  return null;
};

const AdaptiveDprController: React.FC = () => {
  const gl = useThree((s) => s.gl);
  const samplesRef = useRef<Float32Array>(new Float32Array(30));
  const indexRef = useRef(0);
  const countRef = useRef(0);
  const sumMsRef = useRef(0);
  const lastStepSecRef = useRef(0);
  const currentDprRef = useRef<number>(
    Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 1.25),
  );

  useEffect(() => {
    currentDprRef.current = gl.getPixelRatio();
  }, [gl]);

  useFrame((state, delta) => {
    const frameMs = Math.min(delta, 0.1) * 1000;
    const samples = samplesRef.current;
    const idx = indexRef.current;

    if (countRef.current < 30) {
      samples[idx] = frameMs;
      sumMsRef.current += frameMs;
      countRef.current += 1;
    } else {
      sumMsRef.current += frameMs - samples[idx];
      samples[idx] = frameMs;
    }
    indexRef.current = (idx + 1) % 30;

    if (countRef.current < 30) return;

    const avgMs = sumMsRef.current / 30;
    const nowSec = state.clock.elapsedTime;
    const maxDpr = Math.min(
      typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
      1.25,
    );
    const minDpr = 0.85;

    if (avgMs > 22 && nowSec - lastStepSecRef.current >= 1.0 && currentDprRef.current > minDpr) {
      const nextDpr = Math.max(minDpr, +(currentDprRef.current - 0.1).toFixed(2));
      gl.setPixelRatio(nextDpr);
      currentDprRef.current = nextDpr;
      lastStepSecRef.current = nowSec;
    } else if (
      avgMs < 14 &&
      nowSec - lastStepSecRef.current >= 2.0 &&
      currentDprRef.current < maxDpr
    ) {
      const nextDpr = Math.min(maxDpr, +(currentDprRef.current + 0.08).toFixed(2));
      gl.setPixelRatio(nextDpr);
      currentDprRef.current = nextDpr;
      lastStepSecRef.current = nowSec;
    }
  });

  return null;
};

interface TimeOfDayConfig {
  hdrFile: string;
  bg: string;
  fog: string;
  zenith: string;
  mid: string;
  horizon: string;
  sunPos: [number, number, number];
  sunColor: string;
  sunIntensity: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  rimColor: string;
  rimIntensity: number;
  envIntensity: number;
  sunScatter: [number, number, number];
  sunCorona: [number, number, number];
  cloudShadow: [number, number, number];
  cloudRim: [number, number, number];
  fogDensity: number;
  nightFactor: number;
  cloudCoverage: number;
}

const stormFlashState = { value: 0 };

const TIME_OF_DAY_CONFIGS: Record<string, TimeOfDayConfig> = {
  // Ban ngày trong lành — Fresh Bright Coastal Daylight
  dawn: {
    hdrFile: '/assets/day_sky.hdr',
    bg: '#64a8e8',
    fog: '#cfe7ff',
    zenith: '#1f66b8',
    mid: '#64a8e8',
    horizon: '#cfe7ff',
    sunPos: [240, 220, 170],
    sunColor: '#fff8eb',
    sunIntensity: 3.3,
    hemiSky: '#b8dcff',
    hemiGround: '#5a7a5c',
    hemiIntensity: 1.15,
    rimColor: '#dceeff',
    rimIntensity: 0.78,
    envIntensity: 1.25,
    sunScatter: [0.36, 0.32, 0.24],
    sunCorona: [0.95, 0.88, 0.72],
    cloudShadow: [0.62, 0.73, 0.84],
    cloudRim: [1.0, 1.0, 1.0],
    fogDensity: 0.00011,
    nightFactor: 0.0,
    cloudCoverage: 0.0,
  },
  // Hoàng hôn rực rỡ — Rich Dramatic Coastal Sunset (harmonized fog & horizon for zero seam)
  golden: {
    hdrFile: '/assets/texas_golden_hour.hdr',
    bg: '#c46d7a',
    fog: '#f99e68',
    zenith: '#233368',
    mid: '#c46d7a',
    horizon: '#ff9c63',
    sunPos: [280, 62, 165],
    sunColor: '#ffb570',
    sunIntensity: 3.4,
    hemiSky: '#e69a82',
    hemiGround: '#54463c',
    hemiIntensity: 0.95,
    rimColor: '#ffc896',
    rimIntensity: 0.82,
    envIntensity: 1.1,
    sunScatter: [0.72, 0.34, 0.14],
    sunCorona: [1.18, 0.64, 0.26],
    cloudShadow: [0.34, 0.28, 0.41],
    cloudRim: [1.0, 0.78, 0.52],
    fogDensity: 0.000145,
    nightFactor: 0.0,
    cloudCoverage: 0.0,
  },
  // Ban đêm sáng trăng — Luminous Moonlit Coastal Night (NEVER pitch black)
  night: {
    hdrFile: '/assets/night_sky.hdr',
    bg: '#0f1f3a',
    fog: '#1b3154',
    zenith: '#060d1c',
    mid: '#0f1f3a',
    horizon: '#1b3154',
    sunPos: [-126, 88, -276],
    sunColor: '#b8d4ff',
    sunIntensity: 1.75,
    hemiSky: '#4a6fa5',
    hemiGround: '#223045',
    hemiIntensity: 0.85,
    rimColor: '#8eb8f2',
    rimIntensity: 0.68,
    envIntensity: 0.58,
    sunScatter: [0.14, 0.22, 0.38],
    sunCorona: [0.42, 0.58, 0.82],
    cloudShadow: [0.09, 0.15, 0.26],
    cloudRim: [0.48, 0.62, 0.80],
    fogDensity: 0.000155,
    nightFactor: 1.0,
    cloudCoverage: 0.0,
  },
  // Giông bão ven biển — Moody Coastal Thunderstorm (dense overcast clouds + rain + lightning)
  storm: {
    hdrFile: '/assets/day_sky.hdr',
    bg: '#2a3646',
    fog: '#435060',
    zenith: '#182230',
    mid: '#2a3646',
    horizon: '#435060',
    sunPos: [200, 140, 150],
    sunColor: '#9cb0c8',
    sunIntensity: 1.05,
    hemiSky: '#526478',
    hemiGround: '#1e2834',
    hemiIntensity: 0.92,
    rimColor: '#7a92ac',
    rimIntensity: 0.55,
    envIntensity: 0.48,
    sunScatter: [0.06, 0.08, 0.11],
    sunCorona: [0.12, 0.15, 0.20],
    cloudShadow: [0.09, 0.13, 0.19],
    cloudRim: [0.34, 0.41, 0.50],
    fogDensity: 0.00028,
    nightFactor: 0.0,
    cloudCoverage: 1.0,
  },
};

const SKY_SPACE_BG = new THREE.Color('#000000');
const SUN_SPACE_COLOR = new THREE.Color('#fffbf4');
const SPACE_SUN_DIR_VEC = new THREE.Vector3(260, 115, 190).normalize();
const EARTH_RADIUS = 1750;

const SKY_VERTEX_SHADER = `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec3 vWorldPosition;
  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPosition = worldPosition.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
    #include <logdepthbuf_vertex>
  }
`;

const SKY_FRAGMENT_SHADER = `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform vec3 uZenithColor;
  uniform vec3 uMidColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uSunDir;
  uniform vec3 uSunScatterColor;
  uniform vec3 uSunCoronaColor;
  uniform vec3 uCloudShadowColor;
  uniform vec3 uCloudRimColor;
  uniform float uNightFactor;
  uniform float uCloudCoverage;
  uniform float uLightningFlash;
  uniform float uAtmosphere;
  uniform float uTime;
  uniform sampler2D uNoiseTex;
  varying vec3 vWorldPosition;

  vec3 safeNorm(vec3 v) {
    float l = length(v);
    return l > 1e-5 ? v / l : vec3(0.0, 1.0, 0.0);
  }

  vec2 safeNorm2(vec2 v) {
    float l = length(v);
    return l > 1e-5 ? v / l : vec2(1.0, 0.0);
  }

  void main() {
    vec3 dir = safeNorm(vWorldPosition);
    float h = clamp(dir.y, -0.15, 1.0);

    // Coastal sky gradient: horizon -> mid -> zenith with smooth marine-layer aerial haze
    float lowMix = smoothstep(-0.02, 0.24, h);
    float highMix = smoothstep(0.18, 0.78, h);

    vec3 skyCol = mix(uHorizonColor, uMidColor, lowMix);
    skyCol = mix(skyCol, uZenithColor, highMix);

    // Soft coastal marine-layer horizon haze dissolving Gulf & coast seamlessly (zero horizon seam)
    float horizonBand = exp(-pow(max(dir.y, 0.0) * 10.5, 1.65)) * smoothstep(-0.18, 0.015, dir.y);
    skyCol = mix(skyCol, uHorizonColor, horizonBand * 0.62);

    // Solar / Lunar scatter & corona toward uSunDir (3D NASA LROC Moon renders separately at Night)
    vec3 sunDir = safeNorm(uSunDir);
    float sunDot = max(dot(dir, sunDir), 0.0);
    float horizonBoost = 1.0 - smoothstep(0.0, 0.45, max(h, 0.0));
    float aboveHorizon = smoothstep(-0.02, 0.025, dir.y);

    if (uNightFactor < 0.5) {
      float lowSunFactor = 1.0 - smoothstep(0.18, 0.45, sunDir.y);
      skyCol += uSunScatterColor * pow(sunDot, 5.5) * (0.68 + 0.72 * horizonBoost) * uAtmosphere;
      skyCol += uSunCoronaColor * pow(sunDot, 36.0) * 0.85 * uAtmosphere;
      skyCol += uSunCoronaColor * pow(sunDot, 220.0) * 1.35 * uAtmosphere;

      // Warm aerial horizon glow spread along solar azimuth
      float azimDot = max(dot(safeNorm2(dir.xz), safeNorm2(sunDir.xz)), 0.0);
      skyCol += uSunScatterColor * pow(azimDot, 3.0) * horizonBand * (0.25 + 0.45 * lowSunFactor) * uAtmosphere;

      // Brilliant orange-gold sunset solar pillar right above the Gulf horizon
      if (lowSunFactor > 0.01) {
        float solarPillar = pow(azimDot, 72.0) * exp(-abs(dir.y - sunDir.y) * 5.2) * lowSunFactor;
        skyCol += vec3(1.15, 0.54, 0.18) * solarPillar * 0.72 * aboveHorizon * uAtmosphere;
      }

      // Crisp glowing Sun Disc (suppressed under heavy overcast storm cloud deck)
      float discEdgeInner = mix(0.99935, 0.99895, lowSunFactor);
      float discEdgeOuter = mix(0.99875, 0.99815, lowSunFactor);
      float sunDisc = smoothstep(discEdgeOuter, discEdgeInner, sunDot) * aboveHorizon * (1.0 - uCloudCoverage * 0.95);
      vec3 sunDiscCol = mix(vec3(2.35, 2.25, 1.92), vec3(2.45, 1.48, 0.62), lowSunFactor);
      skyCol += sunDiscCol * sunDisc * uAtmosphere;
    } else {
      // Luminous Moonlit Night: soft silver-blue atmospheric lunar scatter & subtle sky veil
      // (Real NASA LROC textured 3D Moon sphere + lunar halo render right along uSunDir)
      skyCol += uSunScatterColor * pow(sunDot, 6.5) * (0.82 + 0.48 * horizonBoost) * uAtmosphere;
      skyCol += uSunCoronaColor * pow(sunDot, 32.0) * 0.72 * uAtmosphere;
      skyCol += vec3(0.72, 0.85, 1.0) * pow(sunDot, 160.0) * 0.55 * uAtmosphere;
    }

    // ===================== BEER-LAMBERT + HENYEY-GREENSTEIN SILVER-LINING COASTAL CLOUDS =====================
    float horizonCloudFade = smoothstep(0.03, 0.26, dir.y);
    if (horizonCloudFade > 0.001) {
      vec2 cloudUv = dir.xz / (max(dir.y, 0.04) + 0.14);
      vec2 windDrift = vec2(uTime * 0.0024, uTime * 0.0009);
      vec2 sunStepDir = safeNorm2(sunDir.xz);

      vec4 n1 = texture2D(uNoiseTex, cloudUv * 0.14 + windDrift);
      vec4 n2 = texture2D(uNoiseTex, cloudUv * 0.34 - windDrift * 0.7 + vec2(n1.r * 0.14, -n1.g * 0.10));

      vec4 cirrusSample = texture2D(uNoiseTex, cloudUv * vec2(0.16, 0.38) + windDrift * 1.4 + vec2(n1.r * 0.12, 0.0));
      float cirrusMask = smoothstep(0.55, 0.80, cirrusSample.r * 0.7 + cirrusSample.g * 0.3) * 0.38;

      float cumVal = n1.r * 0.68 + n2.g * 0.32;
      float cumLo = mix(0.49, 0.16, uCloudCoverage);
      float cumHi = mix(0.78, 0.60, uCloudCoverage);
      float cumDensity = smoothstep(cumLo, cumHi, cumVal);

      vec2 baseCloudCoord = cloudUv * 0.14 + windDrift;
      float tapNear = texture2D(uNoiseTex, baseCloudCoord + sunStepDir * 0.026).r;
      float tapFar  = texture2D(uNoiseTex, baseCloudCoord + sunStepDir * 0.068).r;
      float occNear = smoothstep(0.47, 0.79, tapNear);
      float occFar  = smoothstep(0.47, 0.79, tapFar);
      float shadowDensity = cumDensity * 0.42 + occNear * 0.44 + occFar * 0.34;
      float beerTrans = exp(-shadowDensity * 2.2);
      float powder = 1.0 - exp(-cumDensity * 2.8);

      float cosTheta = dot(dir, sunDir);
      float gHG = 0.74;
      float g2 = gHG * gHG;
      float hgPhase = (1.0 - g2) / (4.0 * 3.14159265 * pow(max(1.0 + g2 - 2.0 * gHG * cosTheta, 0.08), 1.5));
      float hgBoost = clamp(hgPhase * 0.55, 0.0, 2.2);

      vec2 grad = (n1.ba * 2.0 - 1.0);
      float gradLight = clamp(dot(grad, sunStepDir) * 0.75 + 0.52, 0.0, 1.0);
      float litFactor = clamp(beerTrans * 0.76 + gradLight * 0.36 + (1.0 - cumDensity) * 0.14, 0.0, 1.0);

      vec3 cumCol = mix(uCloudShadowColor, uCloudRimColor, litFactor);

      float edgeMask = smoothstep(0.05, 0.55, cumDensity) * (1.0 - cumDensity * 0.58);
      float silverLining = hgBoost * beerTrans * (0.45 + 0.75 * edgeMask) * (0.55 + 0.45 * powder);
      cumCol += uSunCoronaColor * mix(1.25, 0.85, uNightFactor) * silverLining;

      // Internal sheet-lightning illumination glowing through brooding storm clouds
      cumCol += vec3(0.55, 0.72, 1.0) * uLightningFlash * (0.35 + 0.65 * (1.0 - cumDensity * 0.4));

      vec3 cirrusBase = mix(vec3(0.84, 0.88, 0.94), vec3(0.18, 0.27, 0.42), uNightFactor);
      vec3 cirrusCol = mix(cirrusBase, uCloudRimColor, 0.55 + 0.45 * pow(sunDot, 1.8));
      cirrusCol += uSunScatterColor * 0.65 * pow(sunDot, 5.0) + uSunCoronaColor * hgBoost * 0.20;

      float cloudVisibility = mix(1.0, 0.68, uNightFactor);
      float cumOpacity = mix(0.84, 0.96, uCloudCoverage);
      skyCol = mix(skyCol, cirrusCol, cirrusMask * horizonCloudFade * 0.68 * cloudVisibility);
      skyCol = mix(skyCol, cumCol, cumDensity * horizonCloudFade * cumOpacity * cloudVisibility);
      skyCol += vec3(0.28, 0.38, 0.56) * uLightningFlash * horizonCloudFade * 0.42;
    }

    // Clamp right at & below horizon cleanly to linear uHorizonColor so ocean edge has zero seam
    float belowHorizon = smoothstep(0.014, -0.024, dir.y);
    skyCol = mix(skyCol, uHorizonColor, belowHorizon);

    vec3 finalCol = clamp(mix(vec3(0.0), skyCol, uAtmosphere), vec3(0.0), vec3(16.0));
    gl_FragColor = vec4(finalCol, uAtmosphere);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <logdepthbuf_fragment>
  }
`;

/* ============================================================================
 * REAL NASA LROC LUNAR SPHERE + SOFT ATMOSPHERIC LUNAR HALO (NIGHT MODE)
 * ========================================================================== */

const LUNAR_HALO_VERTEX = `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    #include <logdepthbuf_vertex>
  }
`;

const LUNAR_HALO_FRAGMENT = `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform float uOpacity;
  varying vec2 vUv;
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;
    float inner = exp(-pow(r * 2.9, 2.0)) * 0.68;
    float outer = exp(-r * 3.8) * (1.0 - smoothstep(0.65, 1.0, r)) * 0.38;
    vec3 col = clamp(mix(vec3(0.42, 0.62, 0.94), vec3(0.86, 0.93, 1.0), clamp(inner * 1.4, 0.0, 1.0)), vec3(0.0), vec3(1.8));
    float alpha = (inner + outer) * uOpacity;
    if (alpha < 0.002) discard;
    gl_FragColor = vec4(col, alpha);
    #include <logdepthbuf_fragment>
  }
`;

const RealNasaMoon: React.FC<{ atmosphereFactor: number }> = ({ atmosphereFactor }) => {
  const haloMeshRef = useRef<THREE.Mesh>(null);
  const haloMatRef = useRef<THREE.ShaderMaterial>(null);

  const moonTextures = useMemo(() => {
    return {
      albedo: getCachedSceneTexture('/assets/pbr/moon_1024.jpg', true, false),
      bump: getCachedSceneTexture('/assets/pbr/moon_1024.jpg', false, false),
    };
  }, []);

  const moonPos = useMemo<[number, number, number]>(() => {
    // 16.2 deg above horizon & ~15 deg right of default overview camera forward -> cleanly unclipped in upper-right sky
    const dir = new THREE.Vector3(-63, 44, -138).normalize();
    return [dir.x * 9200, dir.y * 9200, dir.z * 9200];
  }, []);

  const haloUniforms = useMemo(
    () => ({
      uOpacity: { value: 0.72 },
    }),
    [],
  );

  useEffect(() => {
    if (haloMeshRef.current) {
      haloMeshRef.current.lookAt(0, 0, 0);
    }
  }, []);

  useFrame(() => {
    if (haloMatRef.current) {
      haloMatRef.current.uniforms.uOpacity.value = 0.72 * atmosphereFactor;
    }
  });

  return (
    <group position={moonPos}>
      {/* Real NASA LROC Lunar Reconnaissance Orbiter Albedo + Crater Bump Relief */}
      <mesh rotation={[0.14, 1.85, -0.08]} frustumCulled={false} renderOrder={-7}>
        <sphereGeometry args={[245, 48, 36]} />
        <meshStandardMaterial
          map={moonTextures.albedo}
          bumpMap={moonTextures.bump}
          bumpScale={7.5}
          color="#edf4ff"
          emissiveMap={moonTextures.albedo}
          emissive="#dceaff"
          emissiveIntensity={1.12 * atmosphereFactor}
          roughness={0.96}
          metalness={0.0}
          fog={false}
          transparent={atmosphereFactor < 0.99}
          opacity={atmosphereFactor}
        />
      </mesh>

      {/* Soft Realistic Silver-Blue Atmospheric Lunar Halo Glow */}
      <mesh ref={haloMeshRef} frustumCulled={false} renderOrder={-8}>
        <planeGeometry args={[1580, 1580]} />
        <shaderMaterial
          ref={haloMatRef}
          vertexShader={LUNAR_HALO_VERTEX}
          fragmentShader={LUNAR_HALO_FRAGMENT}
          uniforms={haloUniforms}
          transparent
          blending={THREE.AdditiveBlending}
          depthWrite={false}
          fog={false}
          toneMapped={false}
        />
      </mesh>
    </group>
  );
};

/* ============================================================================
 * ENHANCED ORBITAL EARTH RAYLEIGH TERMINATOR, CLOUD RELIEF & BLACK MARBLE BOOST
 * Synchronized with StarbaseTerrain's SpaceWorldEarth at [0, earthY, -320].
 * ========================================================================== */

const ORBIT_WORLD_VERTEX = `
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

// Crisp Rayleigh Blue Limb transitioning into Warm Amber Scattering at Day-Night Terminator
// Strictly concentrated at grazing horizon limb (zero milky haze across Earth disk center)
const ORBIT_TERMINATOR_LIMB_FRAGMENT = `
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
    vec3 L = safeNorm(uSunDir);

    float ndotv = clamp(dot(N, V), 0.0, 1.0);
    float rim = pow(1.0 - ndotv, 5.2);
    float ndotl = dot(N, L);

    float sunLit = smoothstep(-0.18, 0.55, ndotl);
    // Warm amber-orange Mie scatter concentrated tightly along the sunset/sunrise terminator limb
    float tLimb = (ndotl - 0.015) * 9.8;
    float terminatorBand = exp(-(tLimb * tLimb));

    vec3 rayleighAzure = vec3(0.16, 0.72, 1.0);
    vec3 rayleighCyan = vec3(0.76, 0.95, 1.0);
    vec3 terminatorAmber = vec3(1.22, 0.52, 0.14);

    vec3 col = mix(rayleighAzure, rayleighCyan, pow(rim, 1.35));
    col = mix(col, terminatorAmber, terminatorBand * 0.80);

    float alpha = rim * (sunLit * 0.52 + terminatorBand * 0.78) * uOpacity;
    if (alpha < 0.002) discard;
    gl_FragColor = vec4(clamp(col * (1.05 + rim * 0.32), vec3(0.0), vec3(1.8)), alpha);
    #include <logdepthbuf_fragment>
  }
`;

// Outer BackSide Atmospheric Scatter Halo with Warm Terminator Transition
const ORBIT_OUTER_HALO_FRAGMENT = `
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
    vec3 L = safeNorm(uSunDir);

    float backDot = clamp(dot(-N, V), 0.0, 1.0);
    float rim = pow(1.0 - backDot, 5.0);
    float outerSoft = smoothstep(0.0, 0.34, backDot);
    float ndotl = dot(N, L);
    float sunLit = smoothstep(-0.20, 0.58, ndotl);
    float tOuter = (ndotl - 0.01) * 9.0;
    float terminatorBand = exp(-(tOuter * tOuter));

    vec3 rayleighBlue = vec3(0.14, 0.66, 1.0);
    vec3 amberLimb = vec3(1.08, 0.46, 0.14);
    vec3 col = mix(rayleighBlue, amberLimb, terminatorBand * 0.72);

    float alpha = rim * outerSoft * (sunLit * 0.56 + terminatorBand * 0.58) * uOpacity;
    if (alpha < 0.002) discard;
    gl_FragColor = vec4(clamp(col * 1.12, vec3(0.0), vec3(1.8)), alpha);
    #include <logdepthbuf_fragment>
  }
`;

// Crisp Sunlit High-Altitude Cloud Crest Highlights Only (Additive — Zero Milky Veil Over Deep Sapphire Oceans!)
const ORBIT_CLOUD_RELIEF_FRAGMENT = `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform sampler2D uCloudTex;
  uniform vec3 uSunDir;
  uniform float uOpacity;
  varying vec2 vUv;
  varying vec3 vWorldNormal;

  vec3 safeNorm(vec3 v) {
    float l = length(v);
    return l > 1e-5 ? v / l : vec3(0.0, 1.0, 0.0);
  }

  void main() {
    vec3 N = safeNorm(vWorldNormal);
    vec3 L = safeNorm(uSunDir);
    float ndotl = dot(N, L);
    float dayMask = smoothstep(-0.04, 0.28, ndotl);
    if (dayMask < 0.005) discard;

    float cMain = texture2D(uCloudTex, vUv).r;
    // Isolate ONLY dense sunlit cyclone/front crests so deep sapphire Blue Marble oceans stay crystal-clear
    float crest = smoothstep(0.60, 0.92, cMain);
    if (crest < 0.01) discard;

    float tCloud = (ndotl - 0.06) * 8.0;
    float terminatorWarm = exp(-(tCloud * tCloud));
    vec3 litCloud = mix(vec3(0.94, 0.98, 1.0), vec3(1.05, 0.68, 0.36), terminatorWarm * 0.72);

    float alpha = crest * 0.22 * dayMask * uOpacity;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(clamp(litCloud, vec3(0.0), vec3(1.8)), alpha);
    #include <logdepthbuf_fragment>
  }
`;

// Crisp NASA Black Marble Night City-Lights Layer (Strictly Shadow Side Only)
const ORBIT_BLACK_MARBLE_FRAGMENT = `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform sampler2D uNightTex;
  uniform vec3 uSunDir;
  uniform float uOpacity;
  varying vec2 vUv;
  varying vec3 vWorldNormal;

  vec3 safeNorm(vec3 v) {
    float l = length(v);
    return l > 1e-5 ? v / l : vec3(0.0, 1.0, 0.0);
  }

  void main() {
    vec3 N = safeNorm(vWorldNormal);
    vec3 L = safeNorm(uSunDir);
    float ndotl = dot(N, L);
    float nightMask = 1.0 - smoothstep(-0.16, 0.04, ndotl);
    if (nightMask < 0.005) discard;

    vec3 raw = texture2D(uNightTex, vUv).rgb;
    float lum = max(raw.r, max(raw.g, raw.b));
    // Isolate crisp urban cores and coastal highway corridors
    float cityCrisp = smoothstep(0.14, 0.68, lum);
    vec3 cityCol = pow(max(raw, vec3(0.0)), vec3(0.85)) * vec3(1.85, 1.32, 0.68) * cityCrisp;

    float alpha = cityCrisp * nightMask * 0.72 * uOpacity;
    if (alpha < 0.003) discard;
    gl_FragColor = vec4(clamp(cityCol, vec3(0.0), vec3(1.8)), alpha);
    #include <logdepthbuf_fragment>
  }
`;

interface OrbitalEarthEnhancerProps {
  snapshot: SimSnapshot;
}

const OrbitalEarthEnhancer: React.FC<OrbitalEarthEnhancerProps> = ({ snapshot }) => {
  const earthGroupRef = useRef<THREE.Group>(null);
  const cloudLayerRef = useRef<THREE.Mesh>(null);

  const textures = useMemo(
    () => ({
      clouds: getCachedSceneTexture('/assets/earth_clouds_1024.png', true, true),
      night: getCachedSceneTexture('/assets/earth_night_2048.jpg', true, false),
    }),
    [],
  );

  const materials = useMemo(() => {
    const innerLimb = new THREE.ShaderMaterial({
      vertexShader: ORBIT_WORLD_VERTEX,
      fragmentShader: ORBIT_TERMINATOR_LIMB_FRAGMENT,
      uniforms: {
        uSunDir: { value: SPACE_SUN_DIR_VEC.clone() },
        uOpacity: { value: 1.0 },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.FrontSide,
      toneMapped: false,
    });

    const outerHalo = new THREE.ShaderMaterial({
      vertexShader: ORBIT_WORLD_VERTEX,
      fragmentShader: ORBIT_OUTER_HALO_FRAGMENT,
      uniforms: {
        uSunDir: { value: SPACE_SUN_DIR_VEC.clone() },
        uOpacity: { value: 1.0 },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.BackSide,
      toneMapped: false,
    });

    const cloudRelief = new THREE.ShaderMaterial({
      vertexShader: ORBIT_WORLD_VERTEX,
      fragmentShader: ORBIT_CLOUD_RELIEF_FRAGMENT,
      uniforms: {
        uCloudTex: { value: textures.clouds },
        uSunDir: { value: SPACE_SUN_DIR_VEC.clone() },
        uOpacity: { value: 1.0 },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.FrontSide,
      toneMapped: false,
    });

    const blackMarble = new THREE.ShaderMaterial({
      vertexShader: ORBIT_WORLD_VERTEX,
      fragmentShader: ORBIT_BLACK_MARBLE_FRAGMENT,
      uniforms: {
        uNightTex: { value: textures.night },
        uSunDir: { value: SPACE_SUN_DIR_VEC.clone() },
        uOpacity: { value: 1.0 },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.FrontSide,
      toneMapped: false,
    });

    return { innerLimb, outerHalo, cloudRelief, blackMarble };
  }, [textures]);

  useEffect(() => {
    return () => {
      materials.innerLimb.dispose();
      materials.outerHalo.dispose();
      materials.cloudRelief.dispose();
      materials.blackMarble.dispose();
    };
  }, [materials]);

  const earthOpacity = THREE.MathUtils.clamp(
    (0.34 - snapshot.atmosphereFactor) / (0.34 - 0.22),
    0,
    1,
  );

  let earthY = -1980;
  if (snapshot.phase === 'MAX_Q_SPACE') {
    earthY = -1820 - snapshot.phaseProgress * 160;
  } else if (
    snapshot.phase === 'BOOSTER_BOOSTBACK' ||
    snapshot.phase === 'SHIP_REENTRY'
  ) {
    earthY = -1980 + snapshot.phaseProgress * 220;
  }

  materials.innerLimb.uniforms.uOpacity.value = earthOpacity;
  materials.outerHalo.uniforms.uOpacity.value = earthOpacity;
  materials.cloudRelief.uniforms.uOpacity.value = earthOpacity;
  materials.blackMarble.uniforms.uOpacity.value = earthOpacity;

  useFrame((_, delta) => {
    if (earthGroupRef.current) {
      earthGroupRef.current.rotation.y += delta * 0.0042;
    }
    if (cloudLayerRef.current) {
      cloudLayerRef.current.rotation.y += delta * 0.0074;
    }
  });

  if (earthOpacity <= 0.005) return null;

  return (
    <group position={[0, earthY, -320]}>
      <group ref={earthGroupRef} rotation={[0.24, -0.58, 0.14]}>
        {/* Crisp NASA Black Marble City Lights Boost on Shadow Hemisphere */}
        <mesh material={materials.blackMarble}>
          <sphereGeometry args={[EARTH_RADIUS * 1.0018, 72, 48]} />
        </mesh>
        {/* Dual-Layer High-Altitude Cloud Relief & Ocean Drop-Shadow Parallax */}
        <mesh ref={cloudLayerRef} rotation={[0.04, 0.22, -0.02]} material={materials.cloudRelief}>
          <sphereGeometry args={[EARTH_RADIUS * 1.0085, 64, 44]} />
        </mesh>
      </group>
      {/* Rayleigh Azure Limb + Warm Amber Terminator Atmosphere Shell */}
      <mesh material={materials.innerLimb}>
        <sphereGeometry args={[EARTH_RADIUS * 1.014, 72, 48]} />
      </mesh>
      <mesh material={materials.outerHalo}>
        <sphereGeometry args={[EARTH_RADIUS * 1.036, 72, 48]} />
      </mesh>
    </group>
  );
};

/* ============================================================================
 * STARLINK V2 MINI ORBITAL SOLAR-CELL SPECULAR GLINTS (ORBIT_STARLINK PHASE)
 * ========================================================================== */

const STARLINK_GLINT_VERTEX = `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    #include <logdepthbuf_vertex>
  }
`;

const STARLINK_GLINT_FRAGMENT = `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform float uStrength;
  varying vec2 vUv;
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;
    // Sharp metallic 4-point solar diffraction cross + tight specular core
    float core = exp(-r * r * 18.0);
    float crossH = exp(-abs(p.y) * 24.0) * exp(-abs(p.x) * 3.8);
    float crossV = exp(-abs(p.x) * 24.0) * exp(-abs(p.y) * 3.8);
    float flare = (core * 1.35 + (crossH + crossV) * 0.72) * (1.0 - smoothstep(0.65, 1.0, r));
    vec3 col = clamp(mix(vec3(0.62, 0.88, 1.0), vec3(1.65, 1.75, 1.8), clamp(core * 1.2, 0.0, 1.0)), vec3(0.0), vec3(1.8));
    float alpha = flare * uStrength;
    if (alpha < 0.005) discard;
    gl_FragColor = vec4(col, alpha);
    #include <logdepthbuf_fragment>
  }
`;

const StarlinkSolarGlints: React.FC<{ starlinks: StarlinkSatState[] }> = ({ starlinks }) => {
  const meshRefs = useRef<Array<THREE.Mesh | null>>([]);
  const matRefs = useRef<Array<THREE.ShaderMaterial | null>>([]);
  const tmpLocal = useMemo(() => new THREE.Vector3(), []);
  const tmpEuler = useMemo(() => new THREE.Euler(0, 0, 0, 'XYZ'), []);
  const glintGeo = useMemo(() => new THREE.PlaneGeometry(3.2, 3.2), []);

  // 2 glints per satellite (one at each ±Z 3-segment photovoltaic wing center)
  const totalSlots = starlinks.length * 2;

  const materials = useMemo(
    () =>
      Array.from(
        { length: totalSlots },
        () =>
          new THREE.ShaderMaterial({
            vertexShader: STARLINK_GLINT_VERTEX,
            fragmentShader: STARLINK_GLINT_FRAGMENT,
            uniforms: { uStrength: { value: 0 } },
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            side: THREE.DoubleSide,
            toneMapped: false,
          }),
      ),
    [totalSlots],
  );

  useEffect(() => {
    return () => {
      glintGeo.dispose();
      materials.forEach((m) => m.dispose());
    };
  }, [glintGeo, materials]);

  useFrame(({ clock, camera }) => {
    const t = clock.getElapsedTime();
    const liveSnap = getLiveSnapshot();
    const liveShip = liveSnap.ship;
    const liveSats = liveShip.starlinks;
    const SHIP_COM_Y = 20;
    tmpEuler.set(liveShip.roll, 0, liveShip.pitch);

    for (let i = 0; i < starlinks.length; i++) {
      const sat = liveSats[i] ?? starlinks[i];
      const open = sat ? THREE.MathUtils.clamp(sat.panelOpen, 0, 1) : 0;
      const visible = Boolean(sat && sat.deployed && open > 0.15);

      for (let w = 0; w < 2; w++) {
        const slotIdx = i * 2 + w;
        const mesh = meshRefs.current[slotIdx];
        const mat = matRefs.current[slotIdx];
        if (!mesh || !mat) continue;

        if (visible && sat) {
          const side = w === 0 ? -1 : 1;
          // Unfolded 3-segment Starlink V3 photovoltaic wing centers (z ≈ ±3.6 m scaled by panelOpen)
          const zWingOffset = side * (1.68 + 1.92 * open);
          const yWingOffset = 0.18 + (1 - open) * 0.24;

          tmpLocal.set(
            sat.pos.x,
            sat.pos.y + yWingOffset - SHIP_COM_Y,
            sat.pos.z + zWingOffset,
          );
          tmpLocal.applyEuler(tmpEuler);

          mesh.visible = true;
          mesh.position.set(
            liveShip.pos.x + tmpLocal.x,
            liveShip.pos.y + SHIP_COM_Y + tmpLocal.y,
            liveShip.pos.z + tmpLocal.z,
          );
          mesh.quaternion.copy(camera.quaternion);

          // Crisp intermittent solar-cell specular shimmer as 3-segment wings unfold into sunlight
          const wave = Math.max(0, Math.sin(t * 2.25 + sat.id * 1.73 + side * 0.85));
          const wave2 = wave * wave;
          const glint = 0.16 + wave2 * wave2 * wave * 0.92;
          mat.uniforms.uStrength.value = glint * THREE.MathUtils.smoothstep(open, 0.15, 0.92);
        } else {
          mesh.visible = false;
          mat.uniforms.uStrength.value = 0;
        }
      }
    }
  });

  return (
    <group>
      {starlinks.flatMap((sat, idx) =>
        ([-1, 1] as const).map((side, w) => {
          const slotIdx = idx * 2 + w;
          return (
            <mesh
              key={`sl-glint-${sat.id}-${side}`}
              ref={(el) => {
                meshRefs.current[slotIdx] = el;
                matRefs.current[slotIdx] = materials[slotIdx];
              }}
              geometry={glintGeo}
              material={materials[slotIdx]}
              visible={false}
              frustumCulled={false}
              renderOrder={4}
            />
          );
        }),
      )}
    </group>
  );
};

const STRATOSPHERE_VEIL_FRAGMENT = `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform float uVeilOpacity;
  uniform float uTime;
  uniform float uReentry;
  uniform sampler2D uNoiseTex;
  varying vec3 vWorldPosition;

  vec3 safeNorm(vec3 v) {
    float l = length(v);
    return l > 1e-5 ? v / l : vec3(0.0, 1.0, 0.0);
  }

  void main() {
    vec3 dir = safeNorm(vWorldPosition);

    float limbD = (dir.y - 0.02) * 5.8;
    float limbCore = exp(-(limbD * limbD));
    float wideBand = 1.0 - smoothstep(0.0, 0.80, abs(dir.y));

    vec2 stratUv = dir.xz / (abs(dir.y) + 0.28);
    mat2 rot1 = mat2(0.80, -0.60, 0.60, 0.80);
    mat2 rot2 = mat2(-0.52, 0.85, -0.85, -0.52);

    vec4 s1 = texture2D(uNoiseTex, stratUv * 0.16 + vec2(uTime * 0.018, -uTime * 0.012));
    vec4 s2 = texture2D(uNoiseTex, (rot1 * stratUv) * 0.34 + vec2(-uTime * 0.024, uTime * 0.016) + (s1.rg - 0.5) * 0.08);
    vec4 s3 = texture2D(uNoiseTex, (rot2 * stratUv) * 0.62 + vec2(uTime * 0.014, uTime * 0.020));

    float silkFlow = s1.r * 0.54 + s2.r * 0.30 + s3.g * 0.16;
    float wispyDeck = smoothstep(0.28, 0.84, silkFlow);

    vec3 deepIndigo = vec3(0.03, 0.12, 0.36);
    vec3 deepStrat = vec3(0.06, 0.26, 0.62);
    vec3 azureLimb = vec3(0.24, 0.72, 0.98);
    vec3 brightHorizon = vec3(0.82, 0.94, 1.0);

    vec3 col = mix(deepIndigo, deepStrat, smoothstep(0.0, 0.55, wideBand));
    col = mix(col, azureLimb, smoothstep(0.22, 0.92, wideBand));
    col = mix(col, brightHorizon, limbCore * (0.52 + 0.48 * wispyDeck));

    vec3 reentryWarm = mix(vec3(0.96, 0.42, 0.22), vec3(0.86, 0.24, 0.54), smoothstep(0.22, 0.82, silkFlow));
    col = mix(col, col * 0.45 + reentryWarm * 0.88, uReentry * (0.38 + 0.52 * limbCore));

    float dither = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
    col = clamp(col + vec3(dither * 2.0), vec3(0.0), vec3(16.0));

    float alpha = (0.18 + wideBand * 0.34 + limbCore * 0.42 + wispyDeck * wideBand * 0.22) * uVeilOpacity;
    alpha = clamp(alpha + dither, 0.0, 0.92);
    if (alpha < 0.002) discard;
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <logdepthbuf_fragment>
  }
`;

interface MeteorSpec {
  start: THREE.Vector3;
  dir: THREE.Vector3;
  quat: THREE.Quaternion;
  cycle: number;
  offset: number;
  duration: number;
  speed: number;
  length: number;
}

const SHOOTING_STAR_VERTEX = `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    #include <logdepthbuf_vertex>
  }
`;

const SHOOTING_STAR_FRAGMENT = `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform float uOpacity;
  varying vec2 vUv;
  void main() {
    float along = clamp(vUv.y, 0.0, 1.0);
    float across = clamp(1.0 - abs(vUv.x * 2.0 - 1.0), 0.0, 1.0);
    float core = pow(across, 2.2) * pow(along, 1.9);
    float headD = (1.0 - along) * 14.0;
    float headGlow = exp(-(headD * headD)) * pow(across, 1.1);
    vec3 col = clamp(mix(vec3(0.55, 0.88, 1.0), vec3(1.55, 1.72, 1.8), clamp(along * 1.15, 0.0, 1.0)), vec3(0.0), vec3(1.8));
    float alpha = (core * 0.85 + headGlow * 1.15) * uOpacity;
    if (alpha < 0.005) discard;
    gl_FragColor = vec4(col, alpha);
    #include <logdepthbuf_fragment>
  }
`;

const MILKY_WAY_FRAGMENT = `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform sampler2D uNoiseTex;
  uniform float uOpacity;
  uniform float uSolarCoronaOpacity;
  uniform vec3 uSpaceSunDir;
  varying vec3 vWorldPosition;

  vec3 safeNorm(vec3 v) {
    float l = length(v);
    return l > 1e-5 ? v / l : vec3(0.0, 1.0, 0.0);
  }

  void main() {
    vec3 dir = safeNorm(vWorldPosition);

    vec3 galNormal = safeNorm(vec3(0.32, 0.82, -0.48));
    vec3 galRight  = safeNorm(cross(vec3(0.0, 1.0, 0.0), galNormal));
    vec3 galFwd    = cross(galNormal, galRight);

    float lat = dot(dir, galNormal);
    float lon = atan(dot(dir, galFwd), dot(dir, galRight));

    float latCore = lat * 5.2;
    float latHalo = lat * 2.4;
    float bandCore = exp(-(latCore * latCore));
    float bandHalo = exp(-(latHalo * latHalo));

    vec2 mwUv = vec2(lon * 0.32, lat * 1.6);
    vec4 mw1 = texture2D(uNoiseTex, mwUv * 0.65 + vec2(0.14, 0.27));
    vec4 mw2 = texture2D(uNoiseTex, mwUv * 1.85 - vec2(mw1.r * 0.16, mw1.g * 0.12));

    float dustRift = smoothstep(0.36, 0.72, mw1.r * 0.58 + mw2.g * 0.42);
    float latRift = lat * 15.0;
    float riftCarve = 1.0 - exp(-(latRift * latRift)) * dustRift * 0.62;

    float starClouds = smoothstep(0.24, 0.82, mw1.g * 0.62 + mw2.r * 0.38);
    float bulge = pow(max(0.0, cos(lon - 1.1)), 3.0) * 0.65 + 0.35;

    vec3 deepDust = vec3(0.05, 0.08, 0.18);
    vec3 blueNeb  = vec3(0.16, 0.26, 0.48);
    vec3 warmCore = vec3(0.46, 0.38, 0.30);

    vec3 mwCol = mix(deepDust, blueNeb, starClouds);
    mwCol = mix(mwCol, warmCore, bandCore * bulge * (0.45 + 0.55 * starClouds));
    float mwIntensity = (bandHalo * 0.28 + bandCore * 0.72 * (0.45 + 0.55 * starClouds)) * riftCarve;

    float sDot = max(dot(dir, safeNorm(uSpaceSunDir)), 0.0);
    float sunDisc = smoothstep(0.9991, 0.99965, sDot);
    float sunHaloInner = pow(sDot, 160.0) * 1.15;
    float sunHaloOuter = pow(sDot, 18.0) * 0.28;
    vec3 coronaCol = vec3(1.0, 0.95, 0.86) * (sunHaloOuter + sunHaloInner) + vec3(2.4, 2.25, 1.95) * sunDisc;

    vec3 finalCol = clamp(mwCol * mwIntensity * uOpacity * 0.52 + coronaCol * uSolarCoronaOpacity, vec3(0.0), vec3(16.0));
    float alpha = clamp(mwIntensity * 0.52 * uOpacity + (sunHaloOuter + sunHaloInner + sunDisc) * uSolarCoronaOpacity, 0.0, 1.0);
    if (alpha < 0.002) discard;
    gl_FragColor = vec4(finalCol, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <logdepthbuf_fragment>
  }
`;

const SPECTRAL_STARS_VERTEX = `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  attribute float aSize;
  attribute vec3 aColor;
  attribute float aPhase;
  uniform float uTime;
  uniform float uPixelRatio;
  varying vec3 vStarColor;
  varying float vTwinkle;

  void main() {
    vStarColor = aColor;
    vTwinkle = 0.82 + 0.18 * sin(uTime * 1.8 + aPhase);
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = clamp(aSize * uPixelRatio * (3800.0 / max(-mvPosition.z, 600.0)), 1.2, 6.5);
    gl_Position = projectionMatrix * mvPosition;
    #include <logdepthbuf_vertex>
  }
`;

const SPECTRAL_STARS_FRAGMENT = `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform float uOpacity;
  varying vec3 vStarColor;
  varying float vTwinkle;

  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(p, p);
    if (r2 > 1.0) discard;
    float core = exp(-r2 * 5.2);
    float halo = exp(-r2 * 1.8) * 0.42;
    float alpha = (core + halo) * vTwinkle * uOpacity;
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(clamp(vStarColor * (1.0 + core * 0.65), vec3(0.0), vec3(1.8)), alpha);
    #include <logdepthbuf_fragment>
  }
`;

const SpectralStarfield: React.FC<{ isSpaceWorld: boolean }> = ({ isSpaceWorld }) => {
  const matRef = useRef<THREE.ShaderMaterial>(null);

  const { geometry, uniforms } = useMemo(() => {
    const count = 2400;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const phases = new Float32Array(count);

    const palette: Array<[number, number, number]> = [
      [0.68, 0.82, 1.0],
      [0.82, 0.90, 1.0],
      [0.98, 0.97, 0.94],
      [1.0, 0.93, 0.76],
      [1.0, 0.80, 0.56],
    ];

    let seed = 1337;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    for (let i = 0; i < count; i++) {
      const u = rand();
      const v = rand();
      const theta = u * Math.PI * 2;
      const phi = Math.acos(2 * v - 1);
      const rad = 9600 + rand() * 2400;

      positions[i * 3] = rad * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = rad * Math.cos(phi);
      positions[i * 3 + 2] = rad * Math.sin(phi) * Math.sin(theta);

      const pick = rand();
      const specIdx =
        pick < 0.14 ? 0 : pick < 0.34 ? 1 : pick < 0.64 ? 2 : pick < 0.84 ? 3 : 4;
      const c = palette[specIdx];
      const lum = 0.78 + rand() * 0.55;
      colors[i * 3] = c[0] * lum;
      colors[i * 3 + 1] = c[1] * lum;
      colors[i * 3 + 2] = c[2] * lum;

      sizes[i] = 2.0 + Math.pow(rand(), 3.0) * 6.8;
      phases[i] = rand() * Math.PI * 2;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

    return {
      geometry: geo,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio, 1.5) : 1 },
        uOpacity: { value: 1.0 },
      },
    };
  }, []);

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  useFrame(({ clock }) => {
    if (matRef.current) {
      matRef.current.uniforms.uTime.value = clock.getElapsedTime();
      matRef.current.uniforms.uOpacity.value = isSpaceWorld ? 1.0 : 0.78;
    }
  });

  return (
    <points geometry={geometry} frustumCulled={false} renderOrder={-6}>
      <shaderMaterial
        ref={matRef}
        vertexShader={SPECTRAL_STARS_VERTEX}
        fragmentShader={SPECTRAL_STARS_FRAGMENT}
        uniforms={uniforms}
        transparent
        blending={THREE.AdditiveBlending}
        depthWrite={false}
        toneMapped={false}
      />
    </points>
  );
};

const ShootingStars: React.FC = () => {
  const groupRefs = useRef<Array<THREE.Group | null>>([]);

  const meteors = useMemo<MeteorSpec[]>(() => {
    const raw: Array<{
      start: [number, number, number];
      vel: [number, number, number];
      cycle: number;
      offset: number;
      duration: number;
      speed: number;
      length: number;
    }> = [
      { start: [-3600, 2900, -3400], vel: [0.76, -0.46, 0.45], cycle: 5.8, offset: 0.4, duration: 1.05, speed: 1550, length: 340 },
      { start: [-2400, 3400, -4200], vel: [-0.62, -0.52, 0.58], cycle: 7.4, offset: 2.1, duration: 1.15, speed: 1450, length: 380 },
      { start: [1200, 3100, -4500], vel: [-0.82, -0.40, 0.40], cycle: 6.5, offset: 3.7, duration: 0.95, speed: 1650, length: 320 },
      { start: [-4500, 2500, -1800], vel: [0.68, -0.44, -0.58], cycle: 8.2, offset: 1.3, duration: 1.25, speed: 1400, length: 360 },
      { start: [2800, 3200, -3200], vel: [-0.74, -0.48, -0.47], cycle: 9.1, offset: 5.0, duration: 1.10, speed: 1500, length: 350 },
      { start: [-1500, 3600, 2800], vel: [0.58, -0.50, -0.64], cycle: 6.9, offset: 4.4, duration: 1.00, speed: 1600, length: 330 },
      { start: [-3900, 2600, 1400], vel: [0.80, -0.38, -0.46], cycle: 7.9, offset: 6.2, duration: 1.20, speed: 1480, length: 370 },
      { start: [600, 2850, -3800], vel: [-0.66, -0.45, 0.60], cycle: 5.4, offset: 2.9, duration: 0.92, speed: 1700, length: 310 },
    ];

    const upY = new THREE.Vector3(0, 1, 0);
    return raw.map((m) => {
      const start = new THREE.Vector3(...m.start);
      const dir = new THREE.Vector3(...m.vel).normalize();
      const quat = new THREE.Quaternion().setFromUnitVectors(upY, dir);
      return {
        start,
        dir,
        quat,
        cycle: m.cycle,
        offset: m.offset,
        duration: m.duration,
        speed: m.speed,
        length: m.length,
      };
    });
  }, []);

  const materials = useMemo(
    () =>
      meteors.map(
        () =>
          new THREE.ShaderMaterial({
            vertexShader: SHOOTING_STAR_VERTEX,
            fragmentShader: SHOOTING_STAR_FRAGMENT,
            uniforms: { uOpacity: { value: 0 } },
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            side: THREE.DoubleSide,
            toneMapped: false,
          }),
      ),
    [meteors],
  );

  useEffect(() => {
    return () => {
      materials.forEach((mat) => mat.dispose());
    };
  }, [materials]);

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    for (let i = 0; i < meteors.length; i++) {
      const m = meteors[i];
      const grp = groupRefs.current[i];
      const mat = materials[i];
      if (!grp || !mat) continue;

      const phaseT = (t + m.offset) % m.cycle;
      if (phaseT < m.duration) {
        const u = phaseT / m.duration;
        const travel = phaseT * m.speed;
        grp.visible = true;
        grp.position.set(
          m.start.x + m.dir.x * travel,
          m.start.y + m.dir.y * travel,
          m.start.z + m.dir.z * travel,
        );
        const fade = Math.sin(u * Math.PI);
        grp.scale.set(1, 0.45 + 0.55 * fade, 1);
        mat.uniforms.uOpacity.value = fade * 0.95;
      } else {
        grp.visible = false;
        mat.uniforms.uOpacity.value = 0;
      }
    }
  });

  return (
    <group>
      {meteors.map((m, idx) => (
        <group
          key={`meteor-${idx}`}
          ref={(el) => {
            groupRefs.current[idx] = el;
          }}
          quaternion={m.quat}
          visible={false}
        >
          <mesh frustumCulled={false} renderOrder={-4} material={materials[idx]}>
            <planeGeometry args={[14, m.length]} />
          </mesh>
          <mesh
            rotation={[0, Math.PI / 2, 0]}
            frustumCulled={false}
            renderOrder={-4}
            material={materials[idx]}
          >
            <planeGeometry args={[14, m.length]} />
          </mesh>
        </group>
      ))}
    </group>
  );
};

/* ============================================================================
 * STORM WEATHER FX: FINE SHORT SLANTED RAIN STREAKS + SHEET LIGHTNING
 * Single InstancedMesh (1,400 delicate short rain streaks, 1 draw call, zero spirals)
 * Zero per-frame allocations, 60 FPS on Intel Direct3D11 GPU
 * ========================================================================== */

const RAIN_STREAK_COUNT = 1400;
const RAIN_BOX_X = 42;
const RAIN_BOX_Y = 28;
const RAIN_BOX_Z = 42;
const RAIN_SLANT_RAD = (16 * Math.PI) / 180; // 16° natural crosswind slant
const RAIN_WIND_SLOPE_X = Math.tan(RAIN_SLANT_RAD);

const StormWeatherFX: React.FC<{ active: boolean }> = ({ active }) => {
  const rainMeshRef = useRef<THREE.InstancedMesh>(null);
  const flashLightRef = useRef<THREE.DirectionalLight>(null);

  // Lightning double-strike scheduler state (zero allocations in useFrame)
  const lightningStateRef = useRef({
    nextStrikeIn: 2.8,
    strikeElapsed: -1,
  });

  // Pre-allocated streak seeds + scratch transform & camera direction vectors
  const rainData = useMemo(() => {
    const baseX = new Float32Array(RAIN_STREAK_COUNT);
    const baseY = new Float32Array(RAIN_STREAK_COUNT);
    const baseZ = new Float32Array(RAIN_STREAK_COUNT);
    const speed = new Float32Array(RAIN_STREAK_COUNT);
    const scaleY = new Float32Array(RAIN_STREAK_COUNT);

    let seed = 42019;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    for (let i = 0; i < RAIN_STREAK_COUNT; i++) {
      baseX[i] = (rand() - 0.5) * RAIN_BOX_X;
      baseY[i] = (rand() - 0.5) * RAIN_BOX_Y;
      baseZ[i] = (rand() - 0.5) * RAIN_BOX_Z;
      const v = 30 + rand() * 9;
      speed[i] = v;
      // Subtle velocity-tapered length (0.75..1.15x of 0.42m = 0.31..0.48m short realistic drops)
      scaleY[i] = 0.75 + ((v - 30) / 9) * 0.40;
    }

    return {
      baseX,
      baseY,
      baseZ,
      speed,
      scaleY,
      dummy: new THREE.Object3D(),
      camDir: new THREE.Vector3(),
    };
  }, []);

  useEffect(() => {
    rocketAudio.setStormWeather(active);
    if (!active) {
      stormFlashState.value = 0;
      if (flashLightRef.current) {
        flashLightRef.current.intensity = 0;
      }
    }
    return () => {
      rocketAudio.setStormWeather(false);
      stormFlashState.value = 0;
    };
  }, [active]);

  useFrame(({ camera, clock }, delta) => {
    if (!active) {
      stormFlashState.value = 0;
      if (flashLightRef.current) flashLightRef.current.intensity = 0;
      return;
    }

    const dt = Math.min(delta, 0.05);
    const t = clock.getElapsedTime();
    const camX = camera.position.x;
    const camY = camera.position.y;
    const camZ = camera.position.z;
    const { dummy, camDir } = rainData;

    // Fade streaks gently when looking steeply straight down so top-down views stay clean
    camera.getWorldDirection(camDir);
    const absPitchY = Math.abs(camDir.y);
    const topDownFade =
      absPitchY > 0.72
        ? Math.max(0.22, 1.0 - ((absPitchY - 0.72) / 0.28) * 0.78)
        : 1.0;

    // 1. Update 1,400 camera-wrapped fine short rain streaks (1 draw call, zero GC)
    const mesh = rainMeshRef.current;
    if (mesh) {
      const halfX = RAIN_BOX_X * 0.5;
      const halfY = RAIN_BOX_Y * 0.5;
      const halfZ = RAIN_BOX_Z * 0.5;
      const { baseX, baseY, baseZ, speed, scaleY } = rainData;

      for (let i = 0; i < RAIN_STREAK_COUNT; i++) {
        const fall = t * speed[i];
        const driftX = fall * RAIN_WIND_SLOPE_X;

        const wx =
          ((((baseX[i] + driftX - camX + halfX) % RAIN_BOX_X) + RAIN_BOX_X) % RAIN_BOX_X) -
          halfX +
          camX;
        const wy =
          ((((baseY[i] - fall - camY + halfY) % RAIN_BOX_Y) + RAIN_BOX_Y) % RAIN_BOX_Y) -
          halfY +
          camY;
        const wz =
          ((((baseZ[i] - camZ + halfZ) % RAIN_BOX_Z) + RAIN_BOX_Z) % RAIN_BOX_Z) -
          halfZ +
          camZ;

        const dx = wx - camX;
        const dy = wy - camY;
        const dz = wz - camZ;
        const distSq = dx * dx + dy * dy + dz * dz;

        // Clip inside 4.5 m of camera so giant white needles NEVER cross the lens
        if (wy < 0.8 || distSq < 20.25) {
          dummy.scale.set(0, 0, 0);
        } else {
          const nearFade = distSq < 64.0 ? (Math.sqrt(distSq) - 4.5) / 3.5 : 1.0;
          const s = nearFade * topDownFade;
          dummy.position.set(wx, wy, wz);
          const yaw = Math.atan2(camX - wx, camZ - wz);
          dummy.rotation.set(0, yaw, -RAIN_SLANT_RAD);
          dummy.scale.set(s, scaleY[i] * s, s);
        }
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }

    // 2. Realistic Double-Strike Sheet Lightning (every 4.5..8.5s: 80ms peak -> 90ms dip -> 140ms secondary)
    const ls = lightningStateRef.current;
    let flashLevel = 0;
    if (ls.strikeElapsed >= 0) {
      ls.strikeElapsed += dt;
      const e = ls.strikeElapsed;
      if (e < 0.08) {
        // Primary 80ms strike peak
        flashLevel = Math.sin((e / 0.08) * Math.PI * 0.5);
      } else if (e < 0.17) {
        // 90ms dip between return strokes
        const u = (e - 0.08) / 0.09;
        flashLevel = 1.0 - 0.82 * Math.sin(u * Math.PI);
      } else if (e < 0.31) {
        // 140ms secondary flash decaying cleanly to 0
        const u = (e - 0.17) / 0.14;
        flashLevel = (1.0 - u) * (1.0 - u) * 0.88;
      } else {
        ls.strikeElapsed = -1;
        ls.nextStrikeIn = 4.5 + Math.random() * 4.0;
        flashLevel = 0;
      }
    } else {
      ls.nextStrikeIn -= dt;
      if (ls.nextStrikeIn <= 0) {
        ls.strikeElapsed = 0;
        flashLevel = 0.25;
        rocketAudio.triggerThunderRumble(0.95, 0.7 + Math.random() * 0.55);
      }
    }

    stormFlashState.value = flashLevel;
    if (flashLightRef.current) {
      flashLightRef.current.intensity = flashLevel * 4.2;
    }
  });

  if (!active) return null;

  return (
    <group>
      {/* 1,400 Fine Short Slanted Rain Streaks (0.009m x 0.42m, near-lens clipped > 4.5m) */}
      <instancedMesh
        ref={rainMeshRef}
        args={[undefined, undefined, RAIN_STREAK_COUNT]}
        frustumCulled={false}
        renderOrder={7}
      >
        <planeGeometry args={[0.009, 0.42]} />
        <meshBasicMaterial
          color="#cfe2f5"
          transparent
          opacity={0.24}
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </instancedMesh>

      <directionalLight
        ref={flashLightRef}
        position={[120, 260, -80]}
        color="#c8e0ff"
        intensity={0}
      />
    </group>
  );
};

interface DynamicAtmosphereProps {
  atmosphereFactor: number;
  isReentry: boolean;
  timeOfDay: TimeOfDay;
}

const DynamicAtmosphere: React.FC<DynamicAtmosphereProps> = ({
  atmosphereFactor,
  isReentry,
  timeOfDay,
}) => {
  const bgRef = useRef<THREE.Color>(null);
  const fogRef = useRef<THREE.FogExp2>(null);
  const skyMatRef = useRef<THREE.ShaderMaterial>(null);
  const veilMatRef = useRef<THREE.ShaderMaterial>(null);
  const milkyWayMatRef = useRef<THREE.ShaderMaterial>(null);
  const keyLightRef = useRef<THREE.DirectionalLight>(null);

  const preset = TIME_OF_DAY_CONFIGS[timeOfDay] ?? TIME_OF_DAY_CONFIGS.golden;
  const isNight = timeOfDay === 'night';
  const atm = THREE.MathUtils.clamp(atmosphereFactor, 0, 1);
  const isSpaceWorld = atmosphereFactor < 0.35;
  const veilIntensity =
    atmosphereFactor > 0.22 && atmosphereFactor < 0.62
      ? Math.pow(
          Math.sin(((atmosphereFactor - 0.22) / (0.62 - 0.22)) * Math.PI),
          0.85,
        ) * 0.72
      : 0;

  const skyUniforms = useMemo(
    () => ({
      uZenithColor: { value: new THREE.Color(preset.zenith) },
      uMidColor: { value: new THREE.Color(preset.mid) },
      uHorizonColor: { value: new THREE.Color(preset.horizon) },
      uSunDir: { value: new THREE.Vector3(...preset.sunPos).normalize() },
      uSunScatterColor: { value: new THREE.Vector3(...preset.sunScatter) },
      uSunCoronaColor: { value: new THREE.Vector3(...preset.sunCorona) },
      uCloudShadowColor: { value: new THREE.Vector3(...preset.cloudShadow) },
      uCloudRimColor: { value: new THREE.Vector3(...preset.cloudRim) },
      uNightFactor: { value: preset.nightFactor },
      uCloudCoverage: { value: preset.cloudCoverage },
      uLightningFlash: { value: 0 },
      uAtmosphere: { value: atm },
      uTime: { value: 0 },
      uNoiseTex: { value: getSeamlessNoiseTexture() },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const veilUniforms = useMemo(
    () => ({
      uVeilOpacity: { value: 0 },
      uTime: { value: 0 },
      uReentry: { value: 0 },
      uNoiseTex: { value: getSeamlessNoiseTexture() },
    }),
    [],
  );

  const milkyWayUniforms = useMemo(
    () => ({
      uNoiseTex: { value: getSeamlessNoiseTexture() },
      uOpacity: { value: 0.85 },
      uSolarCoronaOpacity: { value: 0.0 },
      uSpaceSunDir: { value: SPACE_SUN_DIR_VEC.clone() },
    }),
    [],
  );

  const currentBg = useMemo(
    () =>
      isSpaceWorld
        ? SKY_SPACE_BG.clone()
        : SKY_SPACE_BG.clone().lerp(new THREE.Color(preset.bg), atm),
    [atm, isSpaceWorld, preset.bg],
  );

  const currentFogColor = useMemo(
    () =>
      isSpaceWorld
        ? SKY_SPACE_BG.clone()
        : SKY_SPACE_BG.clone().lerp(new THREE.Color(preset.fog), atm),
    [atm, isSpaceWorld, preset.fog],
  );

  const sunColor = useMemo(
    () =>
      isSpaceWorld
        ? SUN_SPACE_COLOR.clone()
        : SUN_SPACE_COLOR.clone().lerp(new THREE.Color(preset.sunColor), atm),
    [atm, isSpaceWorld, preset.sunColor],
  );

  const sunPosition: [number, number, number] = isSpaceWorld
    ? [260, 115, 190]
    : preset.sunPos;

  // Keep orthographic shadow frustum tightly calibrated whenever sun angle changes
  useEffect(() => {
    const light = keyLightRef.current;
    if (light) {
      light.shadow.camera.updateProjectionMatrix();
      light.shadow.needsUpdate = true;
    }
  }, [timeOfDay, isSpaceWorld]);

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    if (bgRef.current) {
      bgRef.current.copy(currentBg);
    }
    if (fogRef.current) {
      fogRef.current.color.copy(currentFogColor);
      fogRef.current.density = isSpaceWorld ? 0 : atm * preset.fogDensity;
    }
    if (skyMatRef.current) {
      const u = skyMatRef.current.uniforms;
      u.uZenithColor.value.set(preset.zenith);
      u.uMidColor.value.set(preset.mid);
      u.uHorizonColor.value.set(preset.horizon);
      u.uSunDir.value.set(preset.sunPos[0], preset.sunPos[1], preset.sunPos[2]).normalize();
      u.uSunScatterColor.value.set(preset.sunScatter[0], preset.sunScatter[1], preset.sunScatter[2]);
      u.uSunCoronaColor.value.set(preset.sunCorona[0], preset.sunCorona[1], preset.sunCorona[2]);
      u.uCloudShadowColor.value.set(preset.cloudShadow[0], preset.cloudShadow[1], preset.cloudShadow[2]);
      u.uCloudRimColor.value.set(preset.cloudRim[0], preset.cloudRim[1], preset.cloudRim[2]);
      u.uNightFactor.value = preset.nightFactor;
      u.uCloudCoverage.value = preset.cloudCoverage;
      u.uLightningFlash.value = stormFlashState.value;
      u.uAtmosphere.value = isSpaceWorld ? 0 : atm;
      u.uTime.value = t;
    }
    if (veilMatRef.current) {
      veilMatRef.current.uniforms.uVeilOpacity.value = veilIntensity;
      veilMatRef.current.uniforms.uTime.value = t;
      veilMatRef.current.uniforms.uReentry.value = isReentry ? 1.0 : 0.0;
    }
    if (milkyWayMatRef.current) {
      milkyWayMatRef.current.uniforms.uOpacity.value = isSpaceWorld ? 1.0 : 0.34;
      milkyWayMatRef.current.uniforms.uSolarCoronaOpacity.value = isSpaceWorld ? 1.0 : 0.0;
    }
  });

  const keySunIntensity = isSpaceWorld
    ? 3.55
    : THREE.MathUtils.lerp(3.55, preset.sunIntensity, atm);
  const hemiIntensity = isSpaceWorld
    ? 0.28
    : THREE.MathUtils.lerp(0.28, preset.hemiIntensity, atm);
  const rimIntensity = isSpaceWorld
    ? 0.85
    : THREE.MathUtils.lerp(0.75, preset.rimIntensity, atm);
  const showStars = isSpaceWorld || isNight;

  return (
    <>
      <color ref={bgRef} attach="background" args={[currentBg.getStyle()]} />
      <fogExp2
        ref={fogRef}
        attach="fog"
        args={[currentFogColor.getStyle(), isSpaceWorld ? 0 : atm * preset.fogDensity]}
      />

      {/* Procedural Coastal Sky Dome with Seamless Aerial Horizon Haze (GROUND WORLD ONLY) */}
      {!isSpaceWorld && (
        <mesh frustumCulled={false} renderOrder={-10}>
          <sphereGeometry args={[14000, 40, 28]} />
          <shaderMaterial
            ref={skyMatRef}
            vertexShader={SKY_VERTEX_SHADER}
            fragmentShader={SKY_FRAGMENT_SHADER}
            uniforms={skyUniforms}
            side={THREE.BackSide}
            depthWrite={false}
            transparent
            toneMapped={true}
          />
        </mesh>
      )}

      {/* Real NASA LROC Textured 3D Lunar Sphere + Atmospheric Halo in Night Mode */}
      {!isSpaceWorld && isNight && <RealNasaMoon atmosphereFactor={atm} />}

      {/* Dramatic Stratosphere Cloud-Deck & Limb Breakthrough Veil across atmosphereFactor ∈ [0.22, 0.62] */}
      {veilIntensity > 0.005 && (
        <mesh frustumCulled={false} renderOrder={-5}>
          <sphereGeometry args={[12000, 64, 48]} />
          <shaderMaterial
            ref={veilMatRef}
            vertexShader={SKY_VERTEX_SHADER}
            fragmentShader={STRATOSPHERE_VEIL_FRAGMENT}
            uniforms={veilUniforms}
            side={THREE.BackSide}
            depthWrite={false}
            transparent
            toneMapped={true}
          />
        </mesh>
      )}

      {/* Multi-Layer Deep Space & Night Coastal Starfield + Milky Way + Spectral Stars + Solar Corona + Shooting Stars */}
      {showStars && (
        <group>
          <mesh frustumCulled={false} renderOrder={-8}>
            <sphereGeometry args={[13200, 40, 28]} />
            <shaderMaterial
              ref={milkyWayMatRef}
              vertexShader={SKY_VERTEX_SHADER}
              fragmentShader={MILKY_WAY_FRAGMENT}
              uniforms={milkyWayUniforms}
              side={THREE.BackSide}
              blending={THREE.AdditiveBlending}
              depthWrite={false}
              transparent
              toneMapped={true}
            />
          </mesh>
          <SpectralStarfield isSpaceWorld={isSpaceWorld} />
          <Stars
            radius={9000}
            depth={2500}
            count={isSpaceWorld ? 3600 : 2200}
            factor={isSpaceWorld ? 5.8 : 4.8}
            saturation={0.22}
            fade
            speed={0.22}
          />
          <Stars
            radius={10500}
            depth={3200}
            count={isSpaceWorld ? 5200 : 2800}
            factor={isSpaceWorld ? 2.4 : 2.0}
            saturation={0.32}
            fade
            speed={0.12}
          />
          <ShootingStars />
        </group>
      )}

      {/* Coastal Sky / Warm Sand Hemisphere Bounce Light / Orbital Earthshine */}
      <hemisphereLight
        args={[
          !isSpaceWorld ? preset.hemiSky : '#a8d0ff',
          !isSpaceWorld ? preset.hemiGround : '#1e60a8',
          hemiIntensity,
        ]}
      />

      {/* Primary Sun / Moonlight Directional Light with Fast 1024x1024 Stage 0 Shadow Frustum */}
      <directionalLight
        ref={keyLightRef}
        position={sunPosition}
        intensity={keySunIntensity}
        color={sunColor}
        castShadow={!isSpaceWorld}
        shadow-mapSize={[1024, 1024]}
        shadow-camera-left={-165}
        shadow-camera-right={165}
        shadow-camera-top={165}
        shadow-camera-bottom={-165}
        shadow-camera-near={10}
        shadow-camera-far={900}
        shadow-bias={-0.00035}
        shadow-normalBias={0.04}
      />

      {/* Cool-Warm Rim Directional Light for crisp 304L steel & Starlink solar-array edge definition */}
      <directionalLight
        position={isSpaceWorld ? [-220, 140, -160] : [-200, 90, -180]}
        intensity={rimIntensity}
        color={!isSpaceWorld ? preset.rimColor : '#d4e8ff'}
      />

      {/* Dedicated Orbital Earthshine Upward Bounce Light in Deep Space */}
      {isSpaceWorld && (
        <directionalLight
          position={[0, -240, -100]}
          intensity={0.95}
          color="#5ab8ff"
        />
      )}

      {/* 3 Balanced Warm Sodium & Industrial LED Pad / Tower Floodlights at Night (Zero Bloom Blowout, Zero Mega Bay Bleed) */}
      {!isSpaceWorld && isNight && (
        <>
          <pointLight
            position={[38, 36, 36]}
            color="#ffcb85"
            intensity={270}
            distance={115}
            decay={2.0}
          />
          <pointLight
            position={[-36, 46, -30]}
            color="#d8ebff"
            intensity={230}
            distance={110}
            decay={2.0}
          />
          <pointLight
            position={[26, 86, 36]}
            color="#ffe0b5"
            intensity={195}
            distance={98}
            decay={2.0}
          />
        </>
      )}
    </>
  );
};

/* ============================================================================
 * GOLDEN-HOUR VOLUMETRIC GOD RAYS THROUGH MECHAZILLA TOWER LATTICE
 * Strictly active when timeOfDay === 'golden' && atmosphereFactor > 0.45.
 * 4 lightweight single-pass additive shafts, Fresnel edge fade, zero NaN traps.
 * ========================================================================== */
const GOD_RAY_VERTEX = `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;
  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormalView = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
    #include <logdepthbuf_vertex>
  }
`;

const GOD_RAY_FRAGMENT = `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform float uTime;
  uniform float uOpacity;
  uniform float uSeed;
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;

  void main() {
    if (uOpacity < 0.004) discard;
    float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
    // Soft Fresnel fade so flat planes vanish smoothly at grazing angles
    float fresnel = pow(clamp(ndotv, 0.0, 1.0), 1.45);

    // Smooth lateral & axial shaft feathering
    float across = sin(clamp(vUv.x, 0.0, 1.0) * 3.14159265);
    float lateralSoft = pow(max(0.0, across), 1.65);
    float topFade = smoothstep(1.0, 0.72, vUv.y);
    float botFade = smoothstep(0.0, 0.42, vUv.y);

    // Subtle tower-lattice crepuscular striations drifting gently in coastal haze
    float rays = 0.68
               + 0.22 * sin(vUv.x * 22.0 + uSeed * 3.1 + uTime * 0.28)
               + 0.14 * cos(vUv.x * 37.0 - uSeed * 1.9 - uTime * 0.19);
    float dust = 0.85 + 0.15 * sin(vUv.y * 10.0 - uTime * 0.6 + uSeed);

    vec3 sunCol = mix(vec3(1.18, 0.62, 0.22), vec3(1.32, 0.92, 0.48), vUv.y);
    float alpha = clamp(fresnel * lateralSoft * topFade * botFade * rays * dust * uOpacity, 0.0, 0.32);
    if (alpha < 0.003) discard;

    #include <logdepthbuf_fragment>
    gl_FragColor = vec4(sunCol * alpha, alpha);
  }
`;

const GOD_RAY_SHAFTS: ReadonlyArray<{
  pos: [number, number, number];
  rot: [number, number, number];
  size: [number, number];
  seed: number;
}> = [
  { pos: [-48, 92, -16], rot: [0.16, 0.54, 1.18], size: [26, 155], seed: 1.1 },
  { pos: [-52, 68, -22], rot: [0.22, 0.48, 1.22], size: [30, 148], seed: 2.7 },
  { pos: [-44, 46, -12], rot: [0.12, 0.58, 1.24], size: [24, 138], seed: 4.3 },
  { pos: [-56, 108, -26], rot: [0.18, 0.52, 1.16], size: [22, 144], seed: 5.9 },
];

const GoldenHourGodRays: React.FC<{ active: boolean; atmosphereFactor: number }> = ({
  active,
  atmosphereFactor,
}) => {
  const materials = useMemo(
    () =>
      GOD_RAY_SHAFTS.map(
        (s) =>
          new THREE.ShaderMaterial({
            vertexShader: GOD_RAY_VERTEX,
            fragmentShader: GOD_RAY_FRAGMENT,
            uniforms: {
              uTime: { value: 0 },
              uOpacity: { value: 0 },
              uSeed: { value: s.seed },
            },
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            side: THREE.DoubleSide,
            toneMapped: false,
          }),
      ),
    [],
  );

  useEffect(() => {
    return () => {
      materials.forEach((m) => m.dispose());
    };
  }, [materials]);

  useFrame(({ clock }) => {
    if (!active) return;
    const t = clock.getElapsedTime();
    const fade = THREE.MathUtils.smoothstep(atmosphereFactor, 0.45, 0.85) * 0.22;
    for (let i = 0; i < materials.length; i++) {
      materials[i].uniforms.uTime.value = t;
      materials[i].uniforms.uOpacity.value = fade;
    }
  });

  if (!active) return null;

  return (
    <group>
      {GOD_RAY_SHAFTS.map((s, idx) => (
        <mesh
          key={`god-ray-${idx}`}
          position={s.pos}
          rotation={s.rot}
          material={materials[idx]}
          frustumCulled={false}
          renderOrder={4}
        >
          <planeGeometry args={s.size} />
        </mesh>
      ))}
    </group>
  );
};

/* ============================================================================
 * 3D PREDICTED LANDING ARC (Pre-Allocated Dashed Trajectory Line, Zero GC)
 * Dynamically colored: safe -> #34d399, compensating -> #fbbf24, abort -> #f87171
 * ========================================================================== */
const MAX_PREDICTED_ARC_POINTS = 64;
const ARC_COLOR_SAFE = new THREE.Color('#34d399');
const ARC_COLOR_COMP = new THREE.Color('#fbbf24');
const ARC_COLOR_ABORT = new THREE.Color('#f87171');

const PredictedLandingArc3D: React.FC = () => {
  const { lineObj, geometry, material, positions, lineDistances } = useMemo(() => {
    const posArr = new Float32Array(MAX_PREDICTED_ARC_POINTS * 3);
    const distArr = new Float32Array(MAX_PREDICTED_ARC_POINTS);
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
    geom.setAttribute('lineDistance', new THREE.BufferAttribute(distArr, 1));
    geom.setDrawRange(0, 0);

    const mat = new THREE.LineDashedMaterial({
      color: '#34d399',
      dashSize: 3.2,
      gapSize: 2.0,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      toneMapped: false,
    });

    const line = new THREE.Line(geom, mat);
    line.frustumCulled = false;
    line.visible = false;
    return {
      lineObj: line,
      geometry: geom,
      material: mat,
      positions: posArr,
      lineDistances: distArr,
    };
  }, []);

  useEffect(() => {
    return () => {
      geometry.dispose();
      material.dispose();
    };
  }, [geometry, material]);

  useFrame(() => {
    const arc = getLiveSnapshot().predictedArc;
    if (!arc || arc.points.length < 2) {
      lineObj.visible = false;
      return;
    }

    const count = Math.min(arc.points.length, MAX_PREDICTED_ARC_POINTS);
    let accumDist = 0;
    for (let i = 0; i < count; i++) {
      const pt = arc.points[i];
      const idx = i * 3;
      positions[idx] = pt.x;
      positions[idx + 1] = pt.y;
      positions[idx + 2] = pt.z;
      if (i > 0) {
        const prev = arc.points[i - 1];
        const dx = pt.x - prev.x;
        const dy = pt.y - prev.y;
        const dz = pt.z - prev.z;
        accumDist += Math.sqrt(dx * dx + dy * dy + dz * dz);
      }
      lineDistances[i] = accumDist;
    }

    const posAttr = geometry.getAttribute('position') as THREE.BufferAttribute;
    const distAttr = geometry.getAttribute('lineDistance') as THREE.BufferAttribute;
    posAttr.needsUpdate = true;
    distAttr.needsUpdate = true;
    geometry.setDrawRange(0, count);

    if (arc.status === 'abort') {
      material.color.copy(ARC_COLOR_ABORT);
    } else if (arc.status === 'compensating') {
      material.color.copy(ARC_COLOR_COMP);
    } else {
      material.color.copy(ARC_COLOR_SAFE);
    }

    lineObj.visible = true;
  });

  return <primitive object={lineObj} />;
};

export const StarbaseScene: React.FC<StarbaseSceneProps> = ({
  snapshot,
  visuals,
  cameraMode,
  focusedLivePart = null,
  hoveredLivePart = null,
  onTick,
  onSelectPart,
  onHoverPart,
  onBackgroundClick,
}) => {
  const timeOfDay = visuals.timeOfDay ?? 'golden';
  const isStorm = (timeOfDay as string) === 'storm';
  const todConfig = TIME_OF_DAY_CONFIGS[timeOfDay as string] ?? TIME_OF_DAY_CONFIGS.golden;
  const isSpaceWorld = snapshot.atmosphereFactor < 0.35;
  const hdrFile = todConfig.hdrFile;
  // Keep metallic & Starlink solar-cell reflections crisp in orbit regardless of ground timeOfDay
  const envIntensity = isSpaceWorld ? Math.max(todConfig.envIntensity, 0.92) : todConfig.envIntensity;

  return (
    <Canvas
      shadows
      dpr={[1, 1.25]}
      gl={{
        antialias: true,
        powerPreference: 'high-performance',
        logarithmicDepthBuffer: true,
        toneMapping: THREE.AgXToneMapping,
        toneMappingExposure: 1.04,
      }}
      onCreated={({ gl }) => {
        gl.domElement.addEventListener(
          'webglcontextlost',
          (e) => {
            e.preventDefault();
          },
          false,
        );
      }}
      camera={{ fov: 44, near: 0.8, far: 25000, position: [136, 72, 174] }}
      className="h-full w-full"
      onPointerMissed={() => onBackgroundClick?.()}
    >
      <SimTicker onTick={onTick} />
      <AdaptiveDprController />

      <Suspense fallback={null}>
        <Environment
          key={hdrFile}
          files={hdrFile}
          resolution={128}
          background={false}
          environmentIntensity={envIntensity}
        />
      </Suspense>

      <DynamicAtmosphere
        atmosphereFactor={snapshot.atmosphereFactor}
        isReentry={snapshot.phase === 'SHIP_REENTRY'}
        timeOfDay={timeOfDay}
      />

      {/* Storm Weather VFX: Camera-Wrapped Slanted Rain Streaks + Double-Flash Sheet Lightning */}
      <StormWeatherFX active={isStorm && !isSpaceWorld} />

      {/* Golden-Hour Volumetric God Rays slanting through Mechazilla Tower Lattice */}
      <GoldenHourGodRays
        active={timeOfDay === 'golden' && snapshot.atmosphereFactor > 0.45}
        atmosphereFactor={snapshot.atmosphereFactor}
      />

      {/* 3D Predicted Landing Trajectory Arc (emerald safe / amber compensating / crimson abort) */}
      <PredictedLandingArc3D />

      <StarbaseTerrain
        snapshot={snapshot}
        timeOfDay={timeOfDay}
        focusedLivePart={focusedLivePart}
        onSelectPart={onSelectPart}
      />

      {/* Synchronized Orbital Earth Rayleigh-Amber Terminator, Cloud Relief & Black Marble Enhancer */}
      {isSpaceWorld && <OrbitalEarthEnhancer snapshot={snapshot} />}

      {/* Crisp Metallic / Solar-Cell Specular Glints on Deploying Starlink V2 Mini Satellites */}
      {snapshot.phase === 'ORBIT_STARLINK' && (
        <StarlinkSolarGlints starlinks={snapshot.ship.starlinks} />
      )}

      <MechazillaTower
        snapshot={snapshot}
        visuals={visuals}
        focusedLivePart={focusedLivePart}
        hoveredLivePart={hoveredLivePart}
        onSelectPart={onSelectPart}
        onHoverPart={onHoverPart}
      />
      <SuperHeavyBooster
        snapshot={snapshot}
        visuals={visuals}
        focusedLivePart={focusedLivePart}
        hoveredLivePart={hoveredLivePart}
        onSelectPart={onSelectPart}
        onHoverPart={onHoverPart}
      />
      <StarshipUpperStage
        snapshot={snapshot}
        visuals={visuals}
        focusedLivePart={focusedLivePart}
        hoveredLivePart={hoveredLivePart}
        onSelectPart={onSelectPart}
        onHoverPart={onHoverPart}
      />
      <GroundSmokePlume snapshot={snapshot} visible={visuals.showExhaustFX} />
      <PostCatchCoolingVentFX visible={visuals.showExhaustFX} />
      <OffshoreExplosionFX visible={visuals.showExhaustFX} />
      <ProgressiveAerodynamicFX
        visible={visuals.showExhaustFX}
        showAirflow={visuals.showAirflow}
      />
      <TelemetryOverlay3D snapshot={snapshot} visuals={visuals} />
      <SceneAnnotations
        snapshot={snapshot}
        visuals={visuals}
        onSelectPart={onSelectPart}
      />

      <CameraRig
        snapshot={snapshot}
        cameraMode={cameraMode}
        autoDirector={visuals.autoDirector}
        focusedLivePart={focusedLivePart}
      />
    </Canvas>
  );
};

export default StarbaseScene;
