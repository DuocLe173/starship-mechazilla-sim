import React, { Suspense, useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { Environment, Stars } from '@react-three/drei';
import * as THREE from 'three';
import type {
  CameraMode,
  InspectablePartId,
  SimSnapshot,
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
  ProgressiveAerodynamicFX,
} from './ExhaustFX';
import { TelemetryOverlay3D } from './TelemetryOverlay3D';
import { CameraRig } from './CameraRig';
import { SceneAnnotations } from './SceneAnnotations';
import { getSeamlessNoiseTexture } from './noiseTexture';

export interface StarbaseSceneProps {
  snapshot: SimSnapshot;
  visuals: VisualOptions;
  cameraMode: CameraMode;
  focusedLivePart?: InspectablePartId | null;
  onTick?: (delta: number) => void;
  onSelectPart?: (id: InspectablePartId) => void;
  onBackgroundClick?: () => void;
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

interface TimeOfDayConfig {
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
}

const TIME_OF_DAY_CONFIGS: Record<TimeOfDay, TimeOfDayConfig> = {
  // Ban ngày trong lành — Fresh Bright Coastal Daylight
  dawn: {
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
    cloudShadow: [0.72, 0.804, 0.878],
    cloudRim: [1.0, 1.0, 1.0],
    fogDensity: 0.00010,
    nightFactor: 0.0,
  },
  // Hoàng hôn rực rỡ — Rich Dramatic Coastal Sunset
  golden: {
    bg: '#c46d7a',
    fog: '#f2a172',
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
    envIntensity: 1.05,
    sunScatter: [0.72, 0.34, 0.14],
    sunCorona: [1.15, 0.62, 0.26],
    cloudShadow: [0.392, 0.314, 0.431],
    cloudRim: [1.0, 0.761, 0.522],
    fogDensity: 0.00013,
    nightFactor: 0.0,
  },
  // Ban đêm sáng trăng — Luminous Moonlit Coastal Night (NEVER pitch black)
  night: {
    bg: '#0f1f3a',
    fog: '#1b3154',
    zenith: '#060d1c',
    mid: '#0f1f3a',
    horizon: '#1b3154',
    sunPos: [-210, 115, -170],
    sunColor: '#b8d4ff',
    sunIntensity: 1.75,
    hemiSky: '#4a6fa5',
    hemiGround: '#223045',
    hemiIntensity: 0.85,
    rimColor: '#8eb8f2',
    rimIntensity: 0.68,
    envIntensity: 0.48,
    sunScatter: [0.14, 0.22, 0.38],
    sunCorona: [0.42, 0.58, 0.82],
    cloudShadow: [0.10, 0.16, 0.27],
    cloudRim: [0.46, 0.60, 0.78],
    fogDensity: 0.00014,
    nightFactor: 1.0,
  },
};

const SKY_SPACE_BG = new THREE.Color('#000000');
const SUN_SPACE_COLOR = new THREE.Color('#ffffff');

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
  uniform float uAtmosphere;
  uniform float uTime;
  uniform sampler2D uNoiseTex;
  varying vec3 vWorldPosition;

  void main() {
    vec3 dir = normalize(vWorldPosition);
    float h = clamp(dir.y, -0.15, 1.0);

    // Coastal sky gradient: horizon -> mid -> zenith
    float lowMix = smoothstep(-0.02, 0.22, h);
    float highMix = smoothstep(0.16, 0.76, h);

    vec3 skyCol = mix(uHorizonColor, uMidColor, lowMix);
    skyCol = mix(skyCol, uZenithColor, highMix);

    // Solar / Lunar scatter, corona & visible celestial disc toward uSunDir
    vec3 sunDir = normalize(uSunDir);
    float sunDot = max(dot(dir, sunDir), 0.0);
    float horizonBoost = 1.0 - smoothstep(0.0, 0.45, max(h, 0.0));
    float aboveHorizon = smoothstep(-0.02, 0.025, dir.y);

    if (uNightFactor < 0.5) {
      // Daylight & Sunset solar scatter + warm atmospheric corona
      float lowSunFactor = 1.0 - smoothstep(0.18, 0.45, sunDir.y);
      skyCol += uSunScatterColor * pow(sunDot, 6.0) * (0.65 + 0.65 * horizonBoost) * uAtmosphere;
      skyCol += uSunCoronaColor * pow(sunDot, 38.0) * 0.85 * uAtmosphere;
      skyCol += uSunCoronaColor * pow(sunDot, 220.0) * 1.35 * uAtmosphere;

      // Brilliant orange-gold sunset solar pillar right above the Gulf horizon
      if (lowSunFactor > 0.01) {
        float azimDot = max(dot(normalize(dir.xz + vec2(1e-5)), normalize(sunDir.xz + vec2(1e-5))), 0.0);
        float solarPillar = pow(azimDot, 72.0) * exp(-abs(dir.y - sunDir.y) * 5.2) * lowSunFactor;
        skyCol += vec3(1.15, 0.54, 0.18) * solarPillar * 0.72 * aboveHorizon * uAtmosphere;
      }

      // Crisp glowing Sun Disc (larger & warmer during sunset, crisp bright white-gold in daylight)
      float discEdgeInner = mix(0.99935, 0.99895, lowSunFactor);
      float discEdgeOuter = mix(0.99875, 0.99815, lowSunFactor);
      float sunDisc = smoothstep(discEdgeOuter, discEdgeInner, sunDot) * aboveHorizon;
      vec3 sunDiscCol = mix(vec3(2.35, 2.25, 1.92), vec3(2.45, 1.48, 0.62), lowSunFactor);
      skyCol += sunDiscCol * sunDisc * uAtmosphere;
    } else {
      // Luminous Moonlit Night: Full Moon + soft silver-blue Lunar Halo
      skyCol += uSunScatterColor * pow(sunDot, 7.0) * (0.75 + 0.45 * horizonBoost) * uAtmosphere;
      skyCol += uSunCoronaColor * pow(sunDot, 34.0) * 0.75 * uAtmosphere;
      skyCol += vec3(0.76, 0.88, 1.0) * pow(sunDot, 220.0) * 0.92 * uAtmosphere;

      float moonDisc = smoothstep(0.99845, 0.99905, sunDot) * aboveHorizon;
      if (moonDisc > 0.001) {
        vec3 moonRight = normalize(cross(vec3(0.0, 1.0, 0.0), sunDir));
        vec3 moonUp = cross(sunDir, moonRight);
        vec2 moonUv = vec2(dot(dir - sunDir, moonRight), dot(dir - sunDir, moonUp)) * 16.0 + 0.5;
        float maria = texture2D(uNoiseTex, moonUv).r;
        vec3 moonSurface = mix(vec3(0.78, 0.86, 0.96), vec3(1.42, 1.48, 1.58), smoothstep(0.30, 0.74, maria));
        skyCol = mix(skyCol, moonSurface, moonDisc * uAtmosphere);
      }
    }

    // ===================== ULTRA-FAST HARDWARE-TEXTURED COASTAL CLOUDS (3 fetches!) =====================
    float horizonCloudFade = smoothstep(0.02, 0.24, dir.y);
    if (horizonCloudFade > 0.001) {
      vec2 cloudUv = dir.xz / (max(dir.y, 0.04) + 0.14);
      vec2 windDrift = vec2(uTime * 0.0024, uTime * 0.0009);

      // Single hardware bilinear fetch gives macro FBM (R), fine FBM (G), and precomputed gradients (B, A)
      vec4 n1 = texture2D(uNoiseTex, cloudUv * 0.14 + windDrift);
      vec4 n2 = texture2D(uNoiseTex, cloudUv * 0.34 - windDrift * 0.7 + vec2(n1.r * 0.14, -n1.g * 0.10));

      // Layer 1: High wispy cirrus streaks
      vec4 cirrusSample = texture2D(uNoiseTex, cloudUv * vec2(0.16, 0.38) + windDrift * 1.4 + vec2(n1.r * 0.12, 0.0));
      float cirrusMask = smoothstep(0.55, 0.80, cirrusSample.r * 0.7 + cirrusSample.g * 0.3) * 0.38;

      // Layer 2: Scattered coastal cumulus bands
      float cumVal = n1.r * 0.68 + n2.g * 0.32;
      float cumDensity = smoothstep(0.50, 0.78, cumVal);

      // Instant directional self-shadowing from precomputed gradient (B, A)
      vec2 grad = (n1.ba * 2.0 - 1.0);
      float selfShadow = clamp(dot(grad, normalize(sunDir.xz)) * 0.9 + 0.56, 0.0, 1.0);

      float sunFacing = pow(sunDot, 2.2) * 0.52 + selfShadow * 0.68;
      vec3 cumCol = mix(uCloudShadowColor, uCloudRimColor, clamp(sunFacing, 0.0, 1.0));

      float silverLining = pow(sunDot, 6.0) * (1.0 - cumDensity * 0.48) * 0.58;
      cumCol += uSunCoronaColor * mix(1.35, 1.05, uNightFactor) * silverLining;

      vec3 cirrusBase = mix(vec3(0.84, 0.88, 0.94), vec3(0.18, 0.27, 0.42), uNightFactor);
      vec3 cirrusCol = mix(cirrusBase, uCloudRimColor, 0.55 + 0.45 * pow(sunDot, 1.8));
      cirrusCol += uSunScatterColor * 0.65 * pow(sunDot, 5.0);

      float cloudVisibility = mix(1.0, 0.72, uNightFactor);
      skyCol = mix(skyCol, cirrusCol, cirrusMask * horizonCloudFade * 0.70 * cloudVisibility);
      skyCol = mix(skyCol, cumCol, cumDensity * horizonCloudFade * 0.84 * cloudVisibility);
    }

    // Fade cleanly to pure cosmic black (#000000) as atmosphereFactor approaches 0
    vec3 finalCol = mix(vec3(0.0), skyCol, uAtmosphere);
    gl_FragColor = vec4(finalCol, uAtmosphere);
    #include <logdepthbuf_fragment>
  }
`;

const STRATOSPHERE_VEIL_FRAGMENT = `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform float uVeilOpacity;
  uniform float uTime;
  uniform float uReentry;
  uniform sampler2D uNoiseTex;
  varying vec3 vWorldPosition;

  void main() {
    vec3 dir = normalize(vWorldPosition);

    // Curved luminous stratosphere limb band wrapping smoothly around the horizon
    float limbCore = exp(-pow((dir.y - 0.02) * 5.8, 2.0));
    float wideBand = 1.0 - smoothstep(0.0, 0.80, abs(dir.y));

    // Smooth silk-like multi-scale rotated hardware-filtered noise (zero blocky artifacts)
    vec2 stratUv = dir.xz / (abs(dir.y) + 0.28);
    mat2 rot1 = mat2(0.80, -0.60, 0.60, 0.80);
    mat2 rot2 = mat2(-0.52, 0.85, -0.85, -0.52);

    vec4 s1 = texture2D(uNoiseTex, stratUv * 0.16 + vec2(uTime * 0.018, -uTime * 0.012));
    vec4 s2 = texture2D(uNoiseTex, (rot1 * stratUv) * 0.34 + vec2(-uTime * 0.024, uTime * 0.016) + (s1.rg - 0.5) * 0.08);
    vec4 s3 = texture2D(uNoiseTex, (rot2 * stratUv) * 0.62 + vec2(uTime * 0.014, uTime * 0.020));

    float silkFlow = s1.r * 0.54 + s2.r * 0.30 + s3.g * 0.16;
    float wispyDeck = smoothstep(0.28, 0.84, silkFlow);

    // Smooth Rayleigh azure-to-indigo stratosphere limb palette
    vec3 deepIndigo = vec3(0.03, 0.12, 0.36);
    vec3 deepStrat = vec3(0.06, 0.26, 0.62);
    vec3 azureLimb = vec3(0.24, 0.72, 0.98);
    vec3 brightHorizon = vec3(0.82, 0.94, 1.0);

    vec3 col = mix(deepIndigo, deepStrat, smoothstep(0.0, 0.55, wideBand));
    col = mix(col, azureLimb, smoothstep(0.22, 0.92, wideBand));
    col = mix(col, brightHorizon, limbCore * (0.52 + 0.48 * wispyDeck));

    // During SHIP_REENTRY: subtle ionized orange-magenta upper-atmosphere scatter
    vec3 reentryWarm = mix(vec3(0.96, 0.42, 0.22), vec3(0.86, 0.24, 0.54), smoothstep(0.22, 0.82, silkFlow));
    col = mix(col, col * 0.45 + reentryWarm * 0.88, uReentry * (0.38 + 0.52 * limbCore));

    // Subtle screen-space dithering to eliminate 8-bit gradient color banding across the limb
    float dither = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
    col = max(col + vec3(dither * 2.0), vec3(0.0));

    float alpha = (0.18 + wideBand * 0.34 + limbCore * 0.42 + wispyDeck * wideBand * 0.22) * uVeilOpacity;
    alpha = clamp(alpha + dither, 0.0, 0.92);
    if (alpha < 0.002) discard;
    gl_FragColor = vec4(col, alpha);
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
    // vUv.y = 1.0 at bright meteor head, 0.0 at fading tail tip
    float along = clamp(vUv.y, 0.0, 1.0);
    float across = 1.0 - abs(vUv.x * 2.0 - 1.0);
    float core = pow(across, 2.2) * pow(along, 1.9);
    float headGlow = exp(-pow((1.0 - along) * 14.0, 2.0)) * pow(across, 1.1);
    vec3 col = mix(vec3(0.55, 0.88, 1.0), vec3(1.8, 2.1, 2.5), clamp(along * 1.15, 0.0, 1.0));
    float alpha = (core * 0.85 + headGlow * 1.15) * uOpacity;
    if (alpha < 0.005) discard;
    gl_FragColor = vec4(col, alpha);
    #include <logdepthbuf_fragment>
  }
`;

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

  const preset = TIME_OF_DAY_CONFIGS[timeOfDay] ?? TIME_OF_DAY_CONFIGS.golden;
  const isNight = timeOfDay === 'night';
  const atm = THREE.MathUtils.clamp(atmosphereFactor, 0, 1);
  const isSpaceWorld = atmosphereFactor < 0.35;
  // Dramatic stratosphere cloud-deck & limb breakthrough veil across atmosphereFactor ∈ [0.22, 0.62]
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
      u.uAtmosphere.value = isSpaceWorld ? 0 : atm;
      u.uTime.value = t;
    }
    if (veilMatRef.current) {
      veilMatRef.current.uniforms.uVeilOpacity.value = veilIntensity;
      veilMatRef.current.uniforms.uTime.value = t;
      veilMatRef.current.uniforms.uReentry.value = isReentry ? 1.0 : 0.0;
    }
  });

  // Sunlight / Moonlight intensity adapted to timeOfDay & atmosphereFactor
  const keySunIntensity = isSpaceWorld
    ? 3.0
    : THREE.MathUtils.lerp(3.0, preset.sunIntensity, atm);
  const hemiIntensity = isSpaceWorld
    ? 0.26
    : THREE.MathUtils.lerp(0.28, preset.hemiIntensity, atm);
  const rimIntensity = isSpaceWorld
    ? 0.55
    : THREE.MathUtils.lerp(0.55, preset.rimIntensity, atm);
  const sunPosition: [number, number, number] = isSpaceWorld
    ? [260, 115, 190]
    : preset.sunPos;
  const showStars = isSpaceWorld || isNight;

  return (
    <>
      <color ref={bgRef} attach="background" args={[currentBg.getStyle()]} />
      <fogExp2
        ref={fogRef}
        attach="fog"
        args={[currentFogColor.getStyle(), isSpaceWorld ? 0 : atm * preset.fogDensity]}
      />

      {/* Procedural Coastal Sky Dome (GROUND WORLD ONLY) */}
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
          />
        </mesh>
      )}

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
          />
        </mesh>
      )}

      {/* Multi-Layer Deep Space & Night Coastal Starfield + Animated Shooting Stars */}
      {showStars && (
        <group>
          {/* Primary crisp bright starfield */}
          <Stars
            radius={9000}
            depth={2500}
            count={isSpaceWorld ? 4500 : 2800}
            factor={isSpaceWorld ? 6.5 : 5.4}
            saturation={0.14}
            fade
            speed={0.25}
          />
          {/* Secondary faint dense starfield layer for deeper Milky Way depth */}
          <Stars
            radius={10500}
            depth={3200}
            count={isSpaceWorld ? 6500 : 3400}
            factor={isSpaceWorld ? 2.6 : 2.2}
            saturation={0.28}
            fade
            speed={0.12}
          />
          {/* Periodic glowing shooting stars streaking across the upper night/space sky */}
          <ShootingStars />
        </group>
      )}

      {/* Coastal Sky / Warm Sand Hemisphere Bounce Light / Orbital Earthshine */}
      <hemisphereLight
        args={[
          !isSpaceWorld ? preset.hemiSky : '#a8d0ff',
          !isSpaceWorld ? preset.hemiGround : '#1b4f8c',
          hemiIntensity,
        ]}
      />

      {/* Primary Sun / Moonlight Directional Light */}
      <directionalLight
        position={sunPosition}
        intensity={keySunIntensity}
        color={sunColor}
      />

      {/* Cool-Warm Rim Directional Light for crisp 304L steel shadow-side edge definition */}
      <directionalLight
        position={[-200, 90, -180]}
        intensity={rimIntensity}
        color={!isSpaceWorld ? preset.rimColor : '#b8d4ff'}
      />

      {/* 3 Luminous Warm Sodium & Industrial LED Pad / Tower Floodlights at Night */}
      {!isSpaceWorld && isNight && (
        <>
          <pointLight
            position={[38, 36, 36]}
            color="#ffcb85"
            intensity={1250}
            distance={280}
            decay={1.4}
          />
          <pointLight
            position={[-36, 46, -30]}
            color="#d8ebff"
            intensity={1050}
            distance={270}
            decay={1.4}
          />
          <pointLight
            position={[14, 96, 26]}
            color="#ffe0b5"
            intensity={980}
            distance={260}
            decay={1.4}
          />
        </>
      )}
    </>
  );
};

export const StarbaseScene: React.FC<StarbaseSceneProps> = ({
  snapshot,
  visuals,
  cameraMode,
  focusedLivePart = null,
  onTick,
  onSelectPart,
  onBackgroundClick,
}) => {
  const timeOfDay = visuals.timeOfDay ?? 'golden';
  const envIntensity = TIME_OF_DAY_CONFIGS[timeOfDay]?.envIntensity ?? 1.15;

  return (
    <Canvas
      dpr={[1, 1.1]}
      gl={{
        antialias: true,
        powerPreference: 'high-performance',
        logarithmicDepthBuffer: true,
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: 1.08,
      }}
      camera={{ fov: 44, near: 0.8, far: 25000, position: [56, 72, 74] }}
      className="h-full w-full"
      onPointerMissed={() => onBackgroundClick?.()}
    >
      <SimTicker onTick={onTick} />

      <Suspense fallback={null}>
        <Environment
          files="/assets/texas_golden_hour.hdr"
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

      <StarbaseTerrain
        snapshot={snapshot}
        timeOfDay={timeOfDay}
        focusedLivePart={focusedLivePart}
        onSelectPart={onSelectPart}
      />
      <MechazillaTower
        snapshot={snapshot}
        visuals={visuals}
        focusedLivePart={focusedLivePart}
        onSelectPart={onSelectPart}
      />
      <SuperHeavyBooster
        snapshot={snapshot}
        visuals={visuals}
        focusedLivePart={focusedLivePart}
        onSelectPart={onSelectPart}
      />
      <StarshipUpperStage
        snapshot={snapshot}
        visuals={visuals}
        focusedLivePart={focusedLivePart}
        onSelectPart={onSelectPart}
      />
      <GroundSmokePlume snapshot={snapshot} visible={visuals.showExhaustFX} />
      <OffshoreExplosionFX visible={visuals.showExhaustFX} />
      <ProgressiveAerodynamicFX visible={visuals.showExhaustFX} />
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
