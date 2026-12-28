import React, { Suspense, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useTexture } from '@react-three/drei';
import * as THREE from 'three';
import {
  SIM_CONSTANTS,
  type InspectablePartId,
  type SimSnapshot,
} from '../sim/types';
import { getSeamlessNoiseTexture } from './noiseTexture';

export interface StarbaseTerrainProps {
  snapshot: SimSnapshot;
  onSelectPart?: (id: InspectablePartId) => void;
}

const TERRAIN_VERTEX_SHADER = `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec3 vWorldPos;
  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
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
  uniform vec3 uHorizonColor;
  uniform sampler2D uNoiseTex;
  varying vec3 vWorldPos;

  void main() {
    vec2 p = vWorldPos.xz;
    float dist = length(p);
    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    vec3 sunDir = normalize(vec3(260.0, 115.0, 190.0));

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

      // Instant directional dune normal from precomputed texture derivatives (B, A)
      vec2 gradM = (nMacro.ba * 2.0 - 1.0);
      vec2 gradF = (nMid.ba * 2.0 - 1.0);
      float reliefStrength = 0.72 * (1.0 - smoothstep(900.0, 5200.0, dist) * 0.65);
      vec2 landSlope = (gradM * 0.65 + gradF * 0.35) * reliefStrength;
      vec3 landNormal = normalize(vec3(-landSlope.x, 1.0, -landSlope.y));

      // Warm Golden Hour coastal sand dunes
      vec3 sandLight = vec3(0.82, 0.68, 0.50);
      vec3 sandMid   = vec3(0.67, 0.53, 0.37);
      vec3 sandDark  = vec3(0.51, 0.40, 0.28);
      landCol = mix(sandDark, sandMid, smoothstep(0.24, 0.72, macroNoise));
      landCol = mix(landCol, sandLight, smoothstep(0.42, 0.80, midNoise) * 0.68);

      // Pale crusty Boca Chica salt flats in low-lying inland basins
      float saltFlatMask = smoothstep(0.60, 0.78, nMacro.g) * smoothstep(-60.0, -170.0, signedShore);
      vec3 saltCol = vec3(0.79, 0.74, 0.65) + (fineNoise - 0.5) * 0.05;
      landCol = mix(landCol, saltCol, saltFlatMask * 0.62);

      // Dark olive-green tidal wetlands & chaparral scrub patches
      float scrubMask = smoothstep(0.47, 0.72, midNoise * 0.65 + nMacro.g * 0.35)
        * smoothstep(-28.0, -95.0, signedShore)
        * (1.0 - saltFlatMask * 0.75);
      vec3 oliveDark  = vec3(0.22, 0.27, 0.16);
      vec3 chaparral  = vec3(0.36, 0.38, 0.22);
      vec3 scrubCol = mix(oliveDark, chaparral, smoothstep(0.25, 0.78, fineNoise));
      landCol = mix(landCol, scrubCol, scrubMask * 0.72);

      // Fine surface grain near pad
      landCol += (fineNoise - 0.5) * 0.055 * detailFade;

      // Highway 4 access road running West along z ~ -55
      float roadCenterZ = -55.0 + sin(p.x * 0.0045) * 8.0 * smoothstep(-80.0, -350.0, p.x);
      float roadDistZ = abs(p.y - roadCenterZ);
      float roadActiveX = smoothstep(-35.0, -75.0, p.x) * (1.0 - smoothstep(2200.0, 3400.0, -p.x));
      float roadMask = (1.0 - smoothstep(4.8, 6.2, roadDistZ)) * roadActiveX;
      vec3 asphaltCol = vec3(0.30, 0.28, 0.25) + (fineNoise - 0.5) * 0.035;
      float dash = step(0.45, fract(p.x * 0.06));
      float centerStripe = (1.0 - smoothstep(0.18, 0.36, roadDistZ)) * dash * roadActiveX;
      asphaltCol = mix(asphaltCol, vec3(0.92, 0.74, 0.20), centerStripe * 0.85);
      float shoulderMask = (1.0 - smoothstep(6.0, 9.6, roadDistZ)) * roadActiveX * (1.0 - roadMask);
      landCol = mix(landCol, vec3(0.66, 0.58, 0.46), shoulderMask * 0.70);
      landCol = mix(landCol, asphaltCol, roadMask);

      // Sunlit Concrete Launch Pad Apron (dist < 95m around Stage 0)
      float padApronMask = 1.0 - smoothstep(78.0, 96.0, dist);
      vec3 concreteCol = vec3(0.75, 0.70, 0.63) + (midNoise - 0.5) * 0.045;
      vec2 gridUv = abs(fract(p * 0.08) - 0.5);
      float jointLine = 1.0 - smoothstep(0.47, 0.495, max(gridUv.x, gridUv.y));
      concreteCol *= 1.0 - (1.0 - jointLine) * 0.06 * detailFade;
      landCol = mix(landCol, concreteCol, padApronMask);

      float flatEngineered = clamp(padApronMask + roadMask, 0.0, 1.0);
      vec3 effectiveLandNormal = normalize(mix(landNormal, vec3(0.0, 1.0, 0.0), flatEngineered * 0.92));

      // Golden sandy beach & moist wet sand swash edge
      float beachBand = smoothstep(-58.0, -14.0, signedShore) * (1.0 - smoothstep(0.0, 8.0, signedShore));
      vec3 brightBeach = vec3(0.88, 0.75, 0.56) + (fineNoise - 0.5) * 0.04;
      landCol = mix(landCol, brightBeach, beachBand * 0.85);

      float wetSand = smoothstep(-10.0 + (nMid.g - 0.5) * 4.0, 1.5, signedShore) * (1.0 - smoothstep(1.5, 6.5, signedShore));
      landCol = mix(landCol, vec3(0.47, 0.38, 0.28), wetSand * 0.68);

      // Directional Golden Hour sun shading + sky fill
      float landNdl = max(dot(effectiveLandNormal, sunDir), 0.0);
      vec3 landLighting = vec3(0.44, 0.52, 0.64) * 0.48 + vec3(1.18, 0.94, 0.72) * (0.42 + landNdl * 0.82);
      landCol *= landLighting;

      vec3 halfVecLand = normalize(sunDir + viewDir);
      float wetSpec = pow(max(dot(effectiveLandNormal, halfVecLand), 0.0), 36.0) * wetSand * 0.22;
      landCol += vec3(1.0, 0.80, 0.56) * wetSpec;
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

      float depthFactor = smoothstep(0.0, 380.0, signedShore + (hC - 0.5) * 18.0);
      vec3 shallowTurquoise = vec3(0.10, 0.42, 0.49);
      vec3 deepGulfWater    = vec3(0.035, 0.145, 0.265);
      vec3 waterBody = mix(shallowTurquoise, deepGulfWater, depthFactor);

      // Schlick Fresnel Golden Hour sky reflection
      float NdotV = max(dot(waveNormal, viewDir), 0.0);
      float fresnel = 0.02 + 0.98 * pow(1.0 - NdotV, 5.0);
      vec3 reflDir = reflect(-viewDir, waveNormal);
      float reflH = clamp(reflDir.y, 0.0, 1.0);
      vec3 skyReflect = mix(uHorizonColor, vec3(0.427, 0.627, 0.800), smoothstep(0.0, 0.26, reflH));
      skyReflect = mix(skyReflect, vec3(0.122, 0.310, 0.541), smoothstep(0.22, 0.78, reflH));
      float reflSun = max(dot(reflDir, sunDir), 0.0);
      skyReflect += vec3(0.48, 0.28, 0.12) * pow(reflSun, 7.0);

      oceanCol = mix(waterBody, skyReflect, clamp(fresnel * 0.86 + 0.06, 0.0, 0.95));

      // Sparkling Golden Hour sun glitter
      vec3 halfVec = normalize(sunDir + viewDir);
      float ndh = max(dot(waveNormal, halfVec), 0.0);
      float specBroad = pow(ndh, 28.0);
      float specSparkle = pow(ndh, 155.0) * smoothstep(0.32, 0.78, hC);
      float glintFade = 1.0 - smoothstep(320.0, 5800.0, dist);
      oceanCol += (vec3(0.68, 0.42, 0.18) * specBroad * 0.45 + vec3(1.0, 0.84, 0.54) * specSparkle * 1.45) * glintFade;
    }

    vec3 surfaceCol = mix(landCol, oceanCol, waterMask);

    // Organic broken surf foam only near shoreline (zero extra work far away!)
    if (abs(signedShore) < 28.0 && dist < 3800.0) {
      float surfBreak = nMid.r * 0.55 + nMid.g * 0.45;
      float swashOffset = (surfBreak - 0.5) * 9.0 + sin(uTime * 1.15 + surfBreak * 5.0) * 2.2;
      float primaryZone = 1.0 - smoothstep(0.4, 5.2, abs(signedShore - (2.8 + swashOffset)));
      float outerZone   = 1.0 - smoothstep(0.5, 6.0, abs(signedShore - (14.0 + swashOffset * 0.75)));
      float lacyFoam = smoothstep(0.34, 0.72, surfBreak);
      float foamAlpha = clamp((primaryZone * 0.82 + outerZone * 0.40) * lacyFoam, 0.0, 0.82);
      foamAlpha *= 1.0 - smoothstep(900.0, 3800.0, dist);
      surfaceCol = mix(surfaceCol, vec3(0.96, 0.91, 0.84), foamAlpha);
    }

    // ===================== SEAMLESS AERIAL PERSPECTIVE GOLDEN HOUR HORIZON =====================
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

const NASA_EARTH_TEXTURES = {
  map: '/assets/earth_day_2048.jpg',
  normalMap: '/assets/earth_normal_2048.jpg',
  specularMap: '/assets/earth_specular_2048.jpg',
  cloudsMap: '/assets/earth_clouds_1024.png',
} as const;

useTexture.preload(NASA_EARTH_TEXTURES.map);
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

  const [dayMap, normalMap, specularMap, cloudsMap] = useTexture([
    NASA_EARTH_TEXTURES.map,
    NASA_EARTH_TEXTURES.normalMap,
    NASA_EARTH_TEXTURES.specularMap,
    NASA_EARTH_TEXTURES.cloudsMap,
  ]);

  const normalScale = useMemo(() => new THREE.Vector2(0.7, 0.7), []);

  useEffect(() => {
    dayMap.colorSpace = THREE.SRGBColorSpace;
    dayMap.anisotropy = 8;
    dayMap.needsUpdate = true;

    normalMap.anisotropy = 8;
    normalMap.needsUpdate = true;

    specularMap.anisotropy = 8;
    specularMap.needsUpdate = true;

    cloudsMap.colorSpace = THREE.SRGBColorSpace;
    cloudsMap.anisotropy = 8;
    cloudsMap.needsUpdate = true;
  }, [dayMap, normalMap, specularMap, cloudsMap]);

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
        {/* Real NASA Blue Marble Earth Surface with Topographic Normal & Ocean Specular Maps */}
        <mesh>
          <sphereGeometry args={[EARTH_RADIUS, 96, 64]} />
          <meshPhongMaterial
            map={dayMap}
            normalMap={normalMap}
            normalScale={normalScale}
            specularMap={specularMap}
            specular="#77aadd"
            shininess={26}
            emissive="#071b36"
            emissiveIntensity={0.18 * earthOpacity}
            transparent={earthOpacity < 0.99}
            opacity={earthOpacity}
          />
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
  onSelectPart,
}) => {
  const terrainMatRef = useRef<THREE.ShaderMaterial>(null);
  const delugeRingRef = useRef<THREE.MeshBasicMaterial>(null);
  const loxMistRingRef = useRef<THREE.MeshBasicMaterial>(null);
  const loxMistPlumeRef = useRef<THREE.MeshBasicMaterial>(null);
  const flareFlameRef = useRef<THREE.MeshBasicMaterial>(null);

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
      uHorizonColor: { value: new THREE.Color('#f4be8c') },
      uNoiseTex: { value: getSeamlessNoiseTexture() },
    }),
    [],
  );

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

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();

    if (terrainMatRef.current) {
      terrainMatRef.current.uniforms.uTime.value = t;
      terrainMatRef.current.uniforms.uAtmosphere.value = atm;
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
