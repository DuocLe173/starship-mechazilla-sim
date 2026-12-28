import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import {
  SIM_CONSTANTS,
  type InspectablePartId,
  type SimSnapshot,
  type VisualOptions,
} from '../sim/types';
import { getGalvanizedSteelTextures, type PBRTextureSet } from './pbrTextures';

export interface MechazillaTowerProps {
  snapshot: SimSnapshot;
  visuals?: VisualOptions;
  onSelectPart?: (id: InspectablePartId) => void;
}

const TOWER_HALF_W = 5.2;
const TOWER_BAYS = 12;
const BAY_HEIGHT = 12; // 12 * 12 = 144m

// Scissor-pivot Chopsticks geometry constants
const PIVOT_X = -13.5;
const PIVOT_Z = 5.6;
const MAX_OPEN_RAD = 0.42; // ±24.06° wide-open V-shape clear of 121m stack
const ARM_MAIN_LEN = 24.5; // 10 open lattice bays (2.45m each)
const ARM_TIP_LEN = 4.5;   // tapered structural steel nose tip (total = 29.0m -> x = +15.5)
const ARM_BAYS = 10;
const ARM_HALF_W = 0.8;    // 1.6m truss width in local Z
const ARM_Y_TOP = -0.85;   // truss top chord centerline
const ARM_Y_BOT = -3.45;   // truss bottom chord centerline

interface StrutTransform {
  pos: [number, number, number];
  quat: THREE.Quaternion;
  length: number;
  radius: number;
}

function buildStrut(
  a: THREE.Vector3,
  b: THREE.Vector3,
  radius: number,
): StrutTransform {
  const mid = a.clone().add(b).multiplyScalar(0.5);
  const dir = b.clone().sub(a);
  const length = dir.length();
  const quat = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    dir.normalize(),
  );
  return { pos: [mid.x, mid.y, mid.z], quat, length, radius };
}

/**
 * Generates an open steel lattice truss girder for a single Chopsticks arm
 * in the arm's local frame (origin at pivot knuckle, extending along +X).
 */
function buildChopsticksArmTruss(): StrutTransform[] {
  const list: StrutTransform[] = [];
  const bayLen = ARM_MAIN_LEN / ARM_BAYS;

  const yT = ARM_Y_TOP;
  const yB = ARM_Y_BOT;
  const zN = -ARM_HALF_W;
  const zP = ARM_HALF_W;

  // 4 heavy continuous longitudinal steel chords along main span
  list.push(buildStrut(new THREE.Vector3(0, yT, zN), new THREE.Vector3(ARM_MAIN_LEN, yT, zN), 0.2));
  list.push(buildStrut(new THREE.Vector3(0, yT, zP), new THREE.Vector3(ARM_MAIN_LEN, yT, zP), 0.2));
  list.push(buildStrut(new THREE.Vector3(0, yB, zN), new THREE.Vector3(ARM_MAIN_LEN, yB, zN), 0.2));
  list.push(buildStrut(new THREE.Vector3(0, yB, zP), new THREE.Vector3(ARM_MAIN_LEN, yB, zP), 0.2));

  // 10 open lattice bays with vertical posts, cross ties, and alternating Warren diagonals
  for (let i = 0; i <= ARM_BAYS; i++) {
    const x = i * bayLen;
    const pTN = new THREE.Vector3(x, yT, zN);
    const pTP = new THREE.Vector3(x, yT, zP);
    const pBN = new THREE.Vector3(x, yB, zN);
    const pBP = new THREE.Vector3(x, yB, zP);

    // Vertical & transverse frame members
    list.push(buildStrut(pBN, pTN, 0.13));
    list.push(buildStrut(pBP, pTP, 0.13));
    list.push(buildStrut(pTN, pTP, 0.12));
    list.push(buildStrut(pBN, pBP, 0.12));

    if (i < ARM_BAYS) {
      const xNext = (i + 1) * bayLen;
      const nTN = new THREE.Vector3(xNext, yT, zN);
      const nTP = new THREE.Vector3(xNext, yT, zP);
      const nBN = new THREE.Vector3(xNext, yB, zN);
      const nBP = new THREE.Vector3(xNext, yB, zP);

      // Alternating side diagonals (both faces)
      if (i % 2 === 0) {
        list.push(buildStrut(pBN, nTN, 0.11));
        list.push(buildStrut(pBP, nTP, 0.11));
        list.push(buildStrut(pTN, nTP, 0.095));
        list.push(buildStrut(pBN, nBP, 0.095));
      } else {
        list.push(buildStrut(pTN, nBN, 0.11));
        list.push(buildStrut(pTP, nBP, 0.11));
        list.push(buildStrut(pTP, nTN, 0.095));
        list.push(buildStrut(pBP, nBN, 0.095));
      }
    }
  }

  // Tapered steel nose tip (x = ARM_MAIN_LEN -> ARM_MAIN_LEN + ARM_TIP_LEN)
  const xEnd = ARM_MAIN_LEN + ARM_TIP_LEN;
  const tipYT = -1.35;
  const tipYB = -2.65;
  const tipZN = -0.36;
  const tipZP = 0.36;

  const bTN = new THREE.Vector3(ARM_MAIN_LEN, yT, zN);
  const bTP = new THREE.Vector3(ARM_MAIN_LEN, yT, zP);
  const bBN = new THREE.Vector3(ARM_MAIN_LEN, yB, zN);
  const bBP = new THREE.Vector3(ARM_MAIN_LEN, yB, zP);

  const eTN = new THREE.Vector3(xEnd, tipYT, tipZN);
  const eTP = new THREE.Vector3(xEnd, tipYT, tipZP);
  const eBN = new THREE.Vector3(xEnd, tipYB, tipZN);
  const eBP = new THREE.Vector3(xEnd, tipYB, tipZP);

  // Tapered corner chords + cross diagonals + tip end frame
  list.push(buildStrut(bTN, eTN, 0.16));
  list.push(buildStrut(bTP, eTP, 0.16));
  list.push(buildStrut(bBN, eBN, 0.16));
  list.push(buildStrut(bBP, eBP, 0.16));
  list.push(buildStrut(bBN, eTN, 0.1));
  list.push(buildStrut(bBP, eTP, 0.1));
  list.push(buildStrut(eBN, eTN, 0.13));
  list.push(buildStrut(eBP, eTP, 0.13));
  list.push(buildStrut(eTN, eTP, 0.12));
  list.push(buildStrut(eBN, eBP, 0.12));

  return list;
}

interface HydraulicCylinderProps {
  start: [number, number, number];
  end: [number, number, number];
}

const HydraulicCylinder: React.FC<HydraulicCylinderProps> = ({ start, end }) => {
  const { pos, quat, length } = useMemo(() => {
    const a = new THREE.Vector3(...start);
    const b = new THREE.Vector3(...end);
    return buildStrut(a, b, 0.35);
  }, [start, end]);

  const barrelLen = length * 0.56;
  const rodLen = length * 0.52;

  return (
    <group position={pos} quaternion={quat}>
      {/* Industrial dark-gunmetal hydraulic barrel */}
      <mesh position={[0, -length * 0.22, 0]} castShadow>
        <cylinderGeometry args={[0.36, 0.36, barrelLen, 12]} />
        <meshStandardMaterial
          color="#303842"
          metalness={0.78}
          roughness={0.28}
          envMapIntensity={1.15}
        />
      </mesh>
      {/* Gleaming silver chrome piston rod */}
      <mesh position={[0, length * 0.24, 0]}>
        <cylinderGeometry args={[0.2, 0.2, rodLen, 12]} />
        <meshStandardMaterial
          color="#eef3f8"
          metalness={0.96}
          roughness={0.08}
          envMapIntensity={1.55}
        />
      </mesh>
    </group>
  );
};

interface ChopsticksArmTrussProps {
  side: -1 | 1;
  rotY: number;
  armStruts: StrutTransform[];
  galvTex: PBRTextureSet | null;
  shockDepress: number;
  shockStress: number;
  shockRailColor: THREE.Color;
  showAlignmentLasers: boolean;
  onSelectPart?: (id: InspectablePartId) => void;
}

const ChopsticksArmTruss: React.FC<ChopsticksArmTrussProps> = ({
  side,
  rotY,
  armStruts,
  galvTex,
  shockDepress,
  shockStress,
  shockRailColor,
  showAlignmentLasers,
  onSelectPart,
}) => {
  const trussRef = useRef<THREE.InstancedMesh>(null);

  useLayoutEffect(() => {
    const mesh = trussRef.current;
    if (!mesh) return;
    const dummy = new THREE.Object3D();
    for (let i = 0; i < armStruts.length; i++) {
      const s = armStruts[i];
      dummy.position.set(s.pos[0], s.pos[1], s.pos[2]);
      dummy.quaternion.copy(s.quat);
      dummy.scale.set(s.radius, s.length, s.radius);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }, [armStruts]);

  // Inner edge sits at localZ = -side * 0.95 -> worldZ = side * 4.65m when closed (9.3m gap!)
  const innerRailZ = -side * 0.95;

  return (
    <group
      position={[PIVOT_X, 0, side * PIVOT_Z]}
      rotation={[0, rotY, 0]}
      onClick={(e) => {
        e.stopPropagation();
        onSelectPart?.('chopsticks');
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        document.body.style.cursor = 'pointer';
      }}
      onPointerOut={() => {
        document.body.style.cursor = 'auto';
      }}
    >
      {/* Heavy Steel Pivot Hinge Knuckle & Gusset Collar */}
      <mesh position={[0, (ARM_Y_TOP + ARM_Y_BOT) * 0.5, 0]} castShadow>
        <cylinderGeometry args={[1.05, 1.05, 3.4, 16]} />
        <meshStandardMaterial
          color="#3a434f"
          map={galvTex?.map}
          roughnessMap={galvTex?.roughnessMap}
          bumpMap={galvTex?.bumpMap}
          bumpScale={0.035}
          metalness={0.68}
          roughness={0.48}
          envMapIntensity={1.1}
        />
      </mesh>
      <mesh position={[0.9, (ARM_Y_TOP + ARM_Y_BOT) * 0.5, 0]} castShadow>
        <boxGeometry args={[2.0, 2.8, 1.85]} />
        <meshStandardMaterial
          color="#4c5663"
          map={galvTex?.map}
          roughnessMap={galvTex?.roughnessMap}
          bumpMap={galvTex?.bumpMap}
          bumpScale={0.04}
          metalness={0.68}
          roughness={0.48}
          envMapIntensity={1.1}
        />
      </mesh>

      {/* Instanced Open Steel Lattice Truss Girder */}
      <instancedMesh
        ref={trussRef}
        args={[undefined, undefined, armStruts.length]}
        castShadow
        receiveShadow
      >
        <cylinderGeometry args={[1, 1, 1, 8]} />
        <meshStandardMaterial
          color="#525d6a"
          map={galvTex?.map}
          roughnessMap={galvTex?.roughnessMap}
          bumpMap={galvTex?.bumpMap}
          bumpScale={0.04}
          metalness={0.68}
          roughness={0.48}
          envMapIntensity={1.1}
        />
      </instancedMesh>

      {/* Hydraulic Actuator Attachment Lug on Inner Truss Face */}
      <mesh position={[8.0, -2.15, -side * 0.55]} castShadow>
        <boxGeometry args={[1.1, 0.9, 0.7]} />
        <meshStandardMaterial color="#586473" metalness={0.68} roughness={0.3} />
      </mesh>

      {/* Internal Structural Catch Rail Support Beam (runs along inner top chord) */}
      <mesh position={[13.5, ARM_Y_TOP + 0.18, innerRailZ]} castShadow>
        <boxGeometry args={[15.2, 0.34, 0.55]} />
        <meshStandardMaterial color="#4a5563" metalness={0.68} roughness={0.32} />
      </mesh>

      {/* Cushioned Steel Catch Pad / Shock Absorber Shoe (top contact surface at y = -shockDepress) */}
      <group position={[13.5, -0.22 - shockDepress, innerRailZ]}>
        <mesh castShadow receiveShadow>
          <boxGeometry args={[13.6, 0.44, 0.78]} />
          <meshStandardMaterial
            color={shockRailColor}
            emissive={shockRailColor}
            emissiveIntensity={0.08 + shockStress * 1.1}
            metalness={0.72}
            roughness={0.28}
          />
        </mesh>

        {/* Heavy steel end bumpers on the catch rail */}
        {[-6.9, 6.9].map((bx) => (
          <mesh key={bx} position={[bx, 0.08, 0]} castShadow>
            <boxGeometry args={[0.45, 0.56, 0.86]} />
            <meshStandardMaterial color="#3b444f" metalness={0.68} roughness={0.32} />
          </mesh>
        ))}

        {/* Chrome hydraulic shock-absorber damper pistons beneath catch rail */}
        {[-5.2, -2.6, 0, 2.6, 5.2].map((px) => (
          <mesh key={px} position={[px, -0.42 + shockDepress * 0.45, 0]}>
            <cylinderGeometry args={[0.17, 0.21, 0.68, 10]} />
            <meshStandardMaterial
              color="#eef3f8"
              metalness={0.94}
              roughness={0.1}
              envMapIntensity={1.45}
            />
          </mesh>
        ))}
      </group>

      {/* Alignment Beacons ONLY when visuals.showCatchEnvelope is true */}
      {showAlignmentLasers && (
        <>
          <mesh position={[ARM_MAIN_LEN + ARM_TIP_LEN + 0.2, -1.9, 0]}>
            <sphereGeometry args={[0.28, 12, 12]} />
            <meshStandardMaterial
              color="#22d3ee"
              emissive="#22d3ee"
              emissiveIntensity={2.0}
              toneMapped={false}
            />
          </mesh>
          <mesh position={[13.5, -0.6, innerRailZ - side * 0.35]}>
            <boxGeometry args={[1.6, 0.22, 0.12]} />
            <meshStandardMaterial
              color="#06b6d4"
              emissive="#22d3ee"
              emissiveIntensity={1.8}
              toneMapped={false}
            />
          </mesh>
        </>
      )}
    </group>
  );
};

export const MechazillaTower: React.FC<MechazillaTowerProps> = ({
  snapshot,
  visuals,
  onSelectPart,
}) => {
  const latticeRef = useRef<THREE.InstancedMesh>(null);
  const beaconRef = useRef<THREE.MeshStandardMaterial>(null);
  const galvTex = useMemo(() => getGalvanizedSteelTextures(), []);
  const amberBeaconMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#f59e0b',
        emissive: '#fbbf24',
        emissiveIntensity: 1.65,
        toneMapped: false,
      }),
    [],
  );

  useEffect(() => {
    return () => {
      amberBeaconMat.dispose();
    };
  }, [amberBeaconMat]);

  const struts = useMemo<StrutTransform[]>(() => {
    const list: StrutTransform[] = [];
    const corners: ReadonlyArray<[number, number]> = [
      [-TOWER_HALF_W, -TOWER_HALF_W],
      [TOWER_HALF_W, -TOWER_HALF_W],
      [TOWER_HALF_W, TOWER_HALF_W],
      [-TOWER_HALF_W, TOWER_HALF_W],
    ];

    for (let bay = 0; bay < TOWER_BAYS; bay++) {
      const y0 = bay * BAY_HEIGHT;
      const y1 = (bay + 1) * BAY_HEIGHT;

      for (let f = 0; f < 4; f++) {
        const [xA, zA] = corners[f];
        const [xB, zB] = corners[(f + 1) % 4];

        const p00 = new THREE.Vector3(xA, y0, zA);
        const p10 = new THREE.Vector3(xB, y0, zB);
        const p01 = new THREE.Vector3(xA, y1, zA);
        const p11 = new THREE.Vector3(xB, y1, zB);

        list.push(buildStrut(p01, p11, 0.28));
        list.push(buildStrut(p00, p11, 0.2));
        list.push(buildStrut(p10, p01, 0.2));
      }
    }
    return list;
  }, []);

  const armStruts = useMemo<StrutTransform[]>(() => buildChopsticksArmTruss(), []);

  const isSpaceWorld = snapshot.atmosphereFactor < 0.35;
  const visible = !isSpaceWorld;

  useLayoutEffect(() => {
    const mesh = latticeRef.current;
    if (!mesh || !visible) return;
    const dummy = new THREE.Object3D();
    for (let i = 0; i < struts.length; i++) {
      const s = struts[i];
      dummy.position.set(s.pos[0], s.pos[1], s.pos[2]);
      dummy.quaternion.copy(s.quat);
      dummy.scale.set(s.radius, s.length, s.radius);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }, [struts, visible]);

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    if (beaconRef.current) {
      beaconRef.current.emissiveIntensity = Math.sin(t * 3.5) > 0.15 ? 3.2 : 0.25;
    }
    amberBeaconMat.emissiveIntensity = 1.15 + Math.sin(t * 2.4) * 0.65;
  });

  const shockDepress = THREE.MathUtils.clamp(snapshot.shockCompressionY, 0, 2.2);
  const shockStress = THREE.MathUtils.clamp(snapshot.shockForceMN / 6.5, 0, 1);

  const shockRailColor = useMemo(() => {
    const c = new THREE.Color('#8e9aa8'); // machined cushioned steel catch pad
    c.lerp(new THREE.Color('#ea580c'), shockStress); // heated orange under high catch load
    return c;
  }, [shockStress]);

  if (!visible) return null;

  const carriageY = snapshot.carriageY;
  const clampProgress = THREE.MathUtils.clamp(snapshot.clampProgress, 0, 1);
  const openRad = (1 - clampProgress) * MAX_OPEN_RAD;

  const hoistCableLen = Math.max(
    2,
    SIM_CONSTANTS.TOWER_HEIGHT - 2 - (carriageY + 5.5),
  );

  // Compute exact dynamic hydraulic piston rod endpoints pinned to each pivoting truss arm
  const computeArmLugPos = (side: -1 | 1): [number, number, number] => {
    const rotY = -side * openRad;
    const cosA = Math.cos(rotY);
    const sinA = Math.sin(rotY);
    const lx = 8.0;
    const lz = -side * 0.55;
    const wx = PIVOT_X + lx * cosA + lz * sinA;
    const wz = side * PIVOT_Z - lx * sinA + lz * cosA;
    return [wx, -2.15, wz];
  };

  const leftLugPos = computeArmLugPos(-1);
  const rightLugPos = computeArmLugPos(1);

  const showAlignmentLasers = Boolean(visuals?.showCatchEnvelope);

  return (
    <group>
      {/* ===================== 146M GALVANIZED SILVER-GREY LATTICE TOWER ===================== */}
      <group position={[SIM_CONSTANTS.TOWER_X, 0, SIM_CONSTANTS.TOWER_Z]}>
        {/* Reinforced Concrete Pedestal Base */}
        <mesh position={[0, 3, 0]} receiveShadow castShadow>
          <boxGeometry args={[14.5, 6, 14.5]} />
          <meshStandardMaterial color="#b2afa7" roughness={0.86} metalness={0.08} />
        </mesh>

        {/* 4 Galvanized Steel Corner Columns */}
        {[
          [-TOWER_HALF_W, -TOWER_HALF_W],
          [TOWER_HALF_W, -TOWER_HALF_W],
          [TOWER_HALF_W, TOWER_HALF_W],
          [-TOWER_HALF_W, TOWER_HALF_W],
        ].map(([cx, cz], idx) => (
          <mesh
            key={idx}
            position={[cx, SIM_CONSTANTS.TOWER_HEIGHT / 2 - 1, cz]}
            castShadow
            receiveShadow
          >
            <cylinderGeometry args={[0.62, 0.68, SIM_CONSTANTS.TOWER_HEIGHT - 2, 12]} />
            <meshStandardMaterial
              color="#d4dce4"
              map={galvTex?.map}
              roughnessMap={galvTex?.roughnessMap}
              bumpMap={galvTex?.bumpMap}
              bumpScale={0.04}
              metalness={0.68}
              roughness={0.48}
              envMapIntensity={1.1}
            />
          </mesh>
        ))}

        {/* Instanced Weathered Galvanized Steel Lattice Truss */}
        <instancedMesh
          ref={latticeRef}
          args={[undefined, undefined, struts.length]}
          castShadow
          receiveShadow
        >
          <cylinderGeometry args={[1, 1, 1, 8]} />
          <meshStandardMaterial
            color="#cad3dc"
            map={galvTex?.map}
            roughnessMap={galvTex?.roughnessMap}
            bumpMap={galvTex?.bumpMap}
            bumpScale={0.04}
            metalness={0.68}
            roughness={0.48}
            envMapIntensity={1.1}
          />
        </instancedMesh>

        {/* Vertical Carriage Guide Rails on +X face */}
        <mesh position={[TOWER_HALF_W + 0.55, SIM_CONSTANTS.TOWER_HEIGHT / 2 - 1, -3.4]}>
          <boxGeometry args={[0.45, SIM_CONSTANTS.TOWER_HEIGHT - 6, 0.55]} />
          <meshStandardMaterial color="#dbe3ea" metalness={0.78} roughness={0.24} envMapIntensity={1.2} />
        </mesh>
        <mesh position={[TOWER_HALF_W + 0.55, SIM_CONSTANTS.TOWER_HEIGHT / 2 - 1, 3.4]}>
          <boxGeometry args={[0.45, SIM_CONSTANTS.TOWER_HEIGHT - 6, 0.55]} />
          <meshStandardMaterial color="#dbe3ea" metalness={0.78} roughness={0.24} envMapIntensity={1.2} />
        </mesh>

        {/* Tower Crown Deck & Draw-Works Sheave Housing */}
        <mesh position={[0, SIM_CONSTANTS.TOWER_HEIGHT - 1, 0]} castShadow>
          <boxGeometry args={[12.8, 2.4, 12.8]} />
          <meshStandardMaterial
            color="#b8c2cc"
            map={galvTex?.map}
            roughnessMap={galvTex?.roughnessMap}
            bumpMap={galvTex?.bumpMap}
            bumpScale={0.04}
            metalness={0.68}
            roughness={0.48}
            envMapIntensity={1.1}
          />
        </mesh>

        {/* 4 Subtle Amber Aviation Obstruction Beacons at Top Corners of 146m Tower */}
        {[
          [-TOWER_HALF_W - 0.65, -TOWER_HALF_W - 0.65],
          [TOWER_HALF_W + 0.65, -TOWER_HALF_W - 0.65],
          [TOWER_HALF_W + 0.65, TOWER_HALF_W + 0.65],
          [-TOWER_HALF_W - 0.65, TOWER_HALF_W + 0.65],
        ].map(([bx, bz], idx) => (
          <group key={`amber-beacon-${idx}`} position={[bx, SIM_CONSTANTS.TOWER_HEIGHT + 0.45, bz]}>
            <mesh position={[0, -0.22, 0]}>
              <cylinderGeometry args={[0.14, 0.18, 0.32, 8]} />
              <meshStandardMaterial color="#2c333d" metalness={0.72} roughness={0.36} />
            </mesh>
            <mesh material={amberBeaconMat}>
              <sphereGeometry args={[0.24, 10, 10]} />
            </mesh>
          </group>
        ))}

        {/* Lightning Arrestor Mast & Aviation Beacon */}
        <mesh position={[0, SIM_CONSTANTS.TOWER_HEIGHT + 6, 0]}>
          <cylinderGeometry args={[0.08, 0.28, 12, 8]} />
          <meshStandardMaterial color="#dce4ec" metalness={0.7} roughness={0.26} />
        </mesh>
        <mesh position={[0, SIM_CONSTANTS.TOWER_HEIGHT + 12.3, 0]}>
          <sphereGeometry args={[0.45, 12, 12]} />
          <meshStandardMaterial
            ref={beaconRef}
            color="#ef4444"
            emissive="#ff2a2a"
            emissiveIntensity={2.4}
            toneMapped={false}
          />
        </mesh>

        {/* Folded Quick Disconnect (QD) Umbilical Arm */}
        <group position={[TOWER_HALF_W + 0.8, 76, -5.8]} rotation={[0, 0.45, 0]}>
          <mesh position={[4.5, 0, 0]} castShadow>
            <boxGeometry args={[9, 1.4, 1.2]} />
            <meshStandardMaterial color="#8f9aa6" metalness={0.58} roughness={0.36} />
          </mesh>
        </group>

        {/* Steel Hoist Cables from Crown to Carriage */}
        <mesh position={[TOWER_HALF_W + 1.1, carriageY + 5.5 + hoistCableLen / 2, -2.2]}>
          <cylinderGeometry args={[0.09, 0.09, hoistCableLen, 6]} />
          <meshStandardMaterial color="#dce4ec" metalness={0.75} roughness={0.25} />
        </mesh>
        <mesh position={[TOWER_HALF_W + 1.1, carriageY + 5.5 + hoistCableLen / 2, 2.2]}>
          <cylinderGeometry args={[0.09, 0.09, hoistCableLen, 6]} />
          <meshStandardMaterial color="#dce4ec" metalness={0.75} roughness={0.25} />
        </mesh>
      </group>

      {/* ===================== SCISSOR-PIVOT LATTICE CHOPSTICKS CARRIAGE & ARMS ===================== */}
      <group position={[0, carriageY, 0]}>
        {/* Structural Carriage Frame wrapping the tower +X face */}
        <group position={[SIM_CONSTANTS.TOWER_X, -2.15, 0]}>
          <mesh position={[5.8, 0, 0]} castShadow receiveShadow>
            <boxGeometry args={[2.2, 11.5, 13.8]} />
            <meshStandardMaterial
              color="#4f5a67"
              map={galvTex?.map}
              roughnessMap={galvTex?.roughnessMap}
              bumpMap={galvTex?.bumpMap}
              bumpScale={0.04}
              metalness={0.68}
              roughness={0.48}
              envMapIntensity={1.1}
            />
          </mesh>
          <mesh position={[1.5, 0, -6.4]} castShadow>
            <boxGeometry args={[9.5, 9.5, 1.4]} />
            <meshStandardMaterial
              color="#444e5b"
              map={galvTex?.map}
              roughnessMap={galvTex?.roughnessMap}
              bumpMap={galvTex?.bumpMap}
              bumpScale={0.04}
              metalness={0.68}
              roughness={0.48}
              envMapIntensity={1.1}
            />
          </mesh>
          <mesh position={[1.5, 0, 6.4]} castShadow>
            <boxGeometry args={[9.5, 9.5, 1.4]} />
            <meshStandardMaterial
              color="#444e5b"
              map={galvTex?.map}
              roughnessMap={galvTex?.roughnessMap}
              bumpMap={galvTex?.bumpMap}
              bumpScale={0.04}
              metalness={0.68}
              roughness={0.48}
              envMapIntensity={1.1}
            />
          </mesh>
          <mesh position={[5.6, 6.2, 0]} castShadow>
            <boxGeometry args={[2.8, 2.2, 7.6]} />
            <meshStandardMaterial
              color="#8b97a4"
              map={galvTex?.map}
              roughnessMap={galvTex?.roughnessMap}
              bumpMap={galvTex?.bumpMap}
              bumpScale={0.035}
              metalness={0.68}
              roughness={0.48}
              envMapIntensity={1.1}
            />
          </mesh>
        </group>

        {/* Gleaming Silver Hydraulic Actuator Pistons driving Scissor Pivot */}
        <HydraulicCylinder start={[-14.2, -2.15, -3.1]} end={leftLugPos} />
        <HydraulicCylinder start={[-14.2, -2.15, 3.1]} end={rightLugPos} />

        {/* Left (-Z) and Right (+Z) Open Steel Lattice Truss Arms */}
        {([-1, 1] as const).map((side) => (
          <ChopsticksArmTruss
            key={side}
            side={side}
            rotY={-side * openRad}
            armStruts={armStruts}
            galvTex={galvTex}
            shockDepress={shockDepress}
            shockStress={shockStress}
            shockRailColor={shockRailColor}
            showAlignmentLasers={showAlignmentLasers}
            onSelectPart={onSelectPart}
          />
        ))}

        {/* Alignment Cross-Beam ONLY when visuals.showCatchEnvelope is true */}
        {showAlignmentLasers && (
          <mesh position={[0, -0.1, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.07, 0.07, snapshot.armGapZ, 8]} />
            <meshBasicMaterial
              color={[0.2, 1.6, 2.0]}
              toneMapped={false}
              transparent
              opacity={0.45}
              blending={THREE.AdditiveBlending}
              depthWrite={false}
            />
          </mesh>
        )}
      </group>
    </group>
  );
};

export default MechazillaTower;
