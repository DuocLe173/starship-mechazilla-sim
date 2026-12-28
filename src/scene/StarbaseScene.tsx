import React, { useMemo, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { Stars } from '@react-three/drei';
import * as THREE from 'three';
import type {
  CameraMode,
  InspectablePartId,
  SimSnapshot,
  VisualOptions,
} from '../sim/types';
import { StarbaseTerrain } from './StarbaseTerrain';
import { MechazillaTower } from './MechazillaTower';
import { SuperHeavyBooster } from './SuperHeavyBooster';
import { StarshipUpperStage } from './StarshipUpperStage';
import { GroundSmokePlume } from './ExhaustFX';
import { TelemetryOverlay3D } from './TelemetryOverlay3D';
import { CameraRig } from './CameraRig';
import { SceneAnnotations } from './SceneAnnotations';

export interface StarbaseSceneProps {
  snapshot: SimSnapshot;
  visuals: VisualOptions;
  cameraMode: CameraMode;
  onTick?: (delta: number) => void;
  onSelectPart?: (id: InspectablePartId) => void;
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

const SKY_DAY_BG = new THREE.Color('#6ca4d4');
const SKY_SPACE_BG = new THREE.Color('#000000');
const FOG_DAY_COLOR = new THREE.Color('#d8e2e8');
const SUN_DAY_COLOR = new THREE.Color('#fff7e8');
const SUN_SPACE_COLOR = new THREE.Color('#ffffff');

const SKY_VERTEX_SHADER = `
  varying vec3 vWorldPosition;
  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPosition = worldPosition.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const SKY_FRAGMENT_SHADER = `
  uniform vec3 uZenithColor;
  uniform vec3 uMidColor;
  uniform vec3 uHorizonColor;
  uniform float uAtmosphere;
  varying vec3 vWorldPosition;

  void main() {
    vec3 dir = normalize(vWorldPosition);
    float h = clamp(dir.y, -0.15, 1.0);

    // Smooth coastal atmospheric gradient: warm sunlit horizon -> mid sky -> deep zenith
    float lowMix = smoothstep(-0.02, 0.24, h);
    float highMix = smoothstep(0.18, 0.78, h);

    vec3 skyCol = mix(uHorizonColor, uMidColor, lowMix);
    skyCol = mix(skyCol, uZenithColor, highMix);

    // Subtle sunlit atmospheric glow toward the sun direction (220, 260, 180)
    vec3 sunDir = normalize(vec3(220.0, 260.0, 180.0));
    float sunDot = max(dot(dir, sunDir), 0.0);
    skyCol += vec3(0.24, 0.20, 0.14) * pow(sunDot, 12.0) * uAtmosphere;

    // Fade cleanly to pure cosmic black (#000000) as atmosphereFactor approaches 0
    vec3 finalCol = mix(vec3(0.0), skyCol, uAtmosphere);
    gl_FragColor = vec4(finalCol, uAtmosphere);
  }
`;

const STRATOSPHERE_VEIL_FRAGMENT = `
  uniform float uVeilOpacity;
  varying vec3 vWorldPosition;

  void main() {
    vec3 dir = normalize(vWorldPosition);
    // Soft luminous azure stratosphere mist strongest near horizon, fading cleanly toward zenith
    float band = 1.0 - smoothstep(0.0, 0.72, abs(dir.y));
    vec3 deepAtm = vec3(0.08, 0.34, 0.68);
    vec3 brightHorizon = vec3(0.28, 0.74, 0.98);
    vec3 col = mix(deepAtm, brightHorizon, band);
    float alpha = (0.38 + band * 0.55) * uVeilOpacity;
    if (alpha < 0.002) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

interface DynamicAtmosphereProps {
  atmosphereFactor: number;
}

const DynamicAtmosphere: React.FC<DynamicAtmosphereProps> = ({
  atmosphereFactor,
}) => {
  const bgRef = useRef<THREE.Color>(null);
  const fogRef = useRef<THREE.FogExp2>(null);
  const skyMatRef = useRef<THREE.ShaderMaterial>(null);
  const veilMatRef = useRef<THREE.ShaderMaterial>(null);

  const atm = THREE.MathUtils.clamp(atmosphereFactor, 0, 1);
  const isSpaceWorld = atmosphereFactor < 0.35;
  // Subtle upper-atmosphere blue mist veil peaking smoothly across atmosphereFactor in [0.28, 0.42]
  const veilIntensity =
    atmosphereFactor > 0.28 && atmosphereFactor < 0.42
      ? Math.sin(((atmosphereFactor - 0.28) / (0.42 - 0.28)) * Math.PI) * 0.48
      : 0;

  const skyUniforms = useMemo(
    () => ({
      uZenithColor: { value: new THREE.Color('#3a78b5') },
      uMidColor: { value: new THREE.Color('#7eb4dc') },
      uHorizonColor: { value: new THREE.Color('#e8dcc6') },
      uAtmosphere: { value: atm },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const veilUniforms = useMemo(
    () => ({
      uVeilOpacity: { value: 0 },
    }),
    [],
  );

  const currentBg = useMemo(
    () => (isSpaceWorld ? SKY_SPACE_BG.clone() : SKY_SPACE_BG.clone().lerp(SKY_DAY_BG, atm)),
    [atm, isSpaceWorld],
  );

  const currentFogColor = useMemo(
    () => (isSpaceWorld ? SKY_SPACE_BG.clone() : SKY_SPACE_BG.clone().lerp(FOG_DAY_COLOR, atm)),
    [atm, isSpaceWorld],
  );

  const sunColor = useMemo(
    () => (isSpaceWorld ? SUN_SPACE_COLOR.clone() : SUN_SPACE_COLOR.clone().lerp(SUN_DAY_COLOR, atm)),
    [atm, isSpaceWorld],
  );

  useFrame(() => {
    if (bgRef.current) {
      bgRef.current.copy(currentBg);
    }
    if (fogRef.current) {
      fogRef.current.color.copy(currentFogColor);
      fogRef.current.density = isSpaceWorld ? 0 : atm * 0.00014;
    }
    if (skyMatRef.current) {
      skyMatRef.current.uniforms.uAtmosphere.value = isSpaceWorld ? 0 : atm;
    }
    if (veilMatRef.current) {
      veilMatRef.current.uniforms.uVeilOpacity.value = veilIntensity;
    }
  });

  // Crisp natural sunlight in daylight (2.5) and orbital space (2.8)
  const keySunIntensity = isSpaceWorld ? 2.8 : THREE.MathUtils.lerp(2.7, 2.5, atm);
  const hemiIntensity = isSpaceWorld ? 0.24 : THREE.MathUtils.lerp(0.22, 1.3, atm);
  const fillIntensity = isSpaceWorld ? 0.48 : THREE.MathUtils.lerp(0.45, 0.7, atm);

  return (
    <>
      <color ref={bgRef} attach="background" args={[currentBg.getStyle()]} />
      <fogExp2
        ref={fogRef}
        attach="fog"
        args={[currentFogColor.getStyle(), isSpaceWorld ? 0 : atm * 0.00014]}
      />

      {/* Procedural Daylight Coastal Sky Dome (GROUND WORLD ONLY) */}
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

      {/* Subtle Upper-Atmosphere Blue Mist Veil across atmosphereFactor ∈ [0.28, 0.42] */}
      {veilIntensity > 0.005 && (
        <mesh frustumCulled={false} renderOrder={-5}>
          <sphereGeometry args={[12000, 32, 24]} />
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

      {/* Deep Space Starfield (SPACE WORLD ONLY — pure #000000 cosmos) */}
      {isSpaceWorld && (
        <Stars
          radius={9000}
          depth={2500}
          count={4500}
          factor={6.5}
          saturation={0.1}
          fade
          speed={0.25}
        />
      )}

      {/* Bright Natural Coastal Hemisphere Bounce Light / Orbital Earthshine */}
      <hemisphereLight
        args={[
          !isSpaceWorld ? '#cde5ff' : '#a8d0ff',
          !isSpaceWorld ? '#9c8568' : '#1b4f8c',
          hemiIntensity,
        ]}
      />

      {/* Primary Natural Sunlight Directional Light with crisp shadows */}
      <directionalLight
        position={[220, 260, 180]}
        intensity={keySunIntensity}
        color={sunColor}
        castShadow
        shadow-mapSize-width={2048}
        shadow-mapSize-height={2048}
        shadow-camera-near={20}
        shadow-camera-far={900}
        shadow-camera-left={-180}
        shadow-camera-right={180}
        shadow-camera-top={240}
        shadow-camera-bottom={-100}
        shadow-bias={-0.00035}
      />

      {/* Soft Cool Sky / Earthshine Fill Light */}
      <directionalLight
        position={[-150, 120, -140]}
        intensity={fillIntensity}
        color="#cfe5ff"
      />
    </>
  );
};

export const StarbaseScene: React.FC<StarbaseSceneProps> = ({
  snapshot,
  visuals,
  cameraMode,
  onTick,
  onSelectPart,
}) => {
  return (
    <Canvas
      dpr={[1, 1.25]}
      gl={{
        antialias: true,
        powerPreference: 'high-performance',
        logarithmicDepthBuffer: true,
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: 1.12,
      }}
      camera={{ fov: 44, near: 0.8, far: 25000, position: [56, 72, 74] }}
      className="h-full w-full"
    >
      <DynamicAtmosphere atmosphereFactor={snapshot.atmosphereFactor} />

      <StarbaseTerrain snapshot={snapshot} onSelectPart={onSelectPart} />
      <MechazillaTower
        snapshot={snapshot}
        visuals={visuals}
        onSelectPart={onSelectPart}
      />
      <SuperHeavyBooster
        snapshot={snapshot}
        visuals={visuals}
        onSelectPart={onSelectPart}
      />
      <StarshipUpperStage
        snapshot={snapshot}
        visuals={visuals}
        onSelectPart={onSelectPart}
      />
      <GroundSmokePlume snapshot={snapshot} visible={visuals.showExhaustFX} />
      <TelemetryOverlay3D snapshot={snapshot} visuals={visuals} />
      <SceneAnnotations
        snapshot={snapshot}
        visuals={visuals}
        onSelectPart={onSelectPart}
      />

      <SimTicker onTick={onTick} />
      <CameraRig snapshot={snapshot} cameraMode={cameraMode} />
    </Canvas>
  );
};

export default StarbaseScene;
