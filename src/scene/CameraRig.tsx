import React, { type ComponentRef, useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import {
  SIM_CONSTANTS,
  type CameraMode,
  type SimSnapshot,
} from '../sim/types';
import { getLiveSnapshot } from '../store/useSimStore';

export interface CameraRigProps {
  snapshot: SimSnapshot;
  cameraMode: CameraMode;
}

const TRANSITION_DURATION = 0.55; // seconds for smooth camera-mode switch

export const CameraRig: React.FC<CameraRigProps> = ({ snapshot, cameraMode }) => {
  const { camera } = useThree();
  const orbitRef = useRef<ComponentRef<typeof OrbitControls> | null>(null);
  // Lockstep snapshot ref: matches the exact frame rendered by Booster & Ship meshes (zero 1-frame desync!)
  const snapshotRef = useRef<SimSnapshot>(snapshot);
  snapshotRef.current = snapshot;

  // Pre-allocated scratch vectors (zero per-frame GC allocations)
  const desiredPos = useMemo(() => new THREE.Vector3(), []);
  const desiredLook = useMemo(() => new THREE.Vector3(), []);
  const currentLook = useRef(new THREE.Vector3(-4, 74, 0));
  const startPos = useRef(new THREE.Vector3(58, 60, 72));
  const startLook = useRef(new THREE.Vector3(-4, 74, 0));
  const prevFocus = useRef(new THREE.Vector3(0, 74, 0));
  const hasPrevFocus = useRef(false);
  const transitionElapsed = useRef(TRANSITION_DURATION);
  const prevModeRef = useRef<CameraMode>(cameraMode);
  const prevPhaseRef = useRef<string>('');

  const tmpFocus = useMemo(() => new THREE.Vector3(), []);
  const tmpDelta = useMemo(() => new THREE.Vector3(), []);
  const tmpQuat = useMemo(() => new THREE.Quaternion(), []);
  const tmpEuler = useMemo(() => new THREE.Euler(), []);
  const tmpOffset = useMemo(() => new THREE.Vector3(), []);
  const tmpLookOffset = useMemo(() => new THREE.Vector3(), []);
  const tmpCom = useMemo(() => new THREE.Vector3(), []);

  const computeFocusCenter = (snap: SimSnapshot, out: THREE.Vector3): THREE.Vector3 => {
    if (snap.phase === 'HOT_STAGING' && !snap.ship.attachedToBooster) {
      // Frame midpoint between separating Starship and Super Heavy
      return out.set(
        (snap.booster.pos.x + snap.ship.pos.x) * 0.5,
        (snap.booster.pos.y + SIM_CONSTANTS.BOOSTER_HEIGHT + snap.ship.pos.y + 18) * 0.5,
        (snap.booster.pos.z + snap.ship.pos.z) * 0.5,
      );
    }
    if (snap.focusVehicle === 'STACK') {
      return out.set(snap.booster.pos.x, snap.booster.pos.y + 52, snap.booster.pos.z);
    }
    if (snap.focusVehicle === 'SHIP') {
      if (snap.ship.attachedToBooster) {
        return out.set(
          snap.booster.pos.x,
          snap.booster.pos.y + SIM_CONSTANTS.BOOSTER_HEIGHT + 24,
          snap.booster.pos.z,
        );
      }
      return out.set(snap.ship.pos.x, snap.ship.pos.y + 24, snap.ship.pos.z);
    }
    return out.set(snap.booster.pos.x, snap.booster.pos.y + 34, snap.booster.pos.z);
  };

  // Smoothly hand off pose when switching between any two camera modes (including 'free')
  useEffect(() => {
    const prevMode = prevModeRef.current;
    prevModeRef.current = cameraMode;
    const snap = getLiveSnapshot();
    const focusNow = computeFocusCenter(snap, tmpFocus);

    if (prevMode === 'free' && orbitRef.current) {
      currentLook.current.copy(orbitRef.current.target);
    }

    if (cameraMode === 'free') {
      prevFocus.current.copy(focusNow);
      hasPrevFocus.current = true;
      requestAnimationFrame(() => {
        if (orbitRef.current) {
          orbitRef.current.target.copy(focusNow);
          orbitRef.current.update();
        }
      });
      return;
    }

    startPos.current.copy(camera.position);
    startLook.current.copy(currentLook.current);
    transitionElapsed.current = 0;
  }, [camera, cameraMode, tmpFocus]);

  useFrame((_, rawDelta) => {
    // Always read the exact live 60-144 FPS snapshot updated by SimTicker (matches imperative 3D meshes!)
    const snap = getLiveSnapshot();
    const focus = computeFocusCenter(snap, tmpFocus);
    const phase = snap.phase;

    // Detect phase jumps (e.g., clicking timeline)
    const phaseChanged = prevPhaseRef.current !== '' && prevPhaseRef.current !== phase;
    prevPhaseRef.current = phase;

    if (cameraMode === 'free') {
      if (orbitRef.current) {
        if (!hasPrevFocus.current || phaseChanged) {
          // Re-center cleanly on rocket if user jumped to another phase while in free cam
          const offset = tmpDelta.copy(camera.position).sub(orbitRef.current.target);
          if (offset.lengthSq() < 100 || offset.lengthSq() > 400000) {
            offset.set(58, 34, 72);
          }
          orbitRef.current.target.copy(focus);
          camera.position.copy(focus).add(offset);
          orbitRef.current.update();
        } else {
          // Track moving rocket continuously while allowing full 360° manual orbit!
          tmpDelta.copy(focus).sub(prevFocus.current);
          if (tmpDelta.lengthSq() > 1e-8) {
            camera.position.add(tmpDelta);
            orbitRef.current.target.add(tmpDelta);
          }
        }
        currentLook.current.copy(orbitRef.current.target);
      }
      prevFocus.current.copy(focus);
      hasPrevFocus.current = true;
      return;
    }

    prevFocus.current.copy(focus);
    hasPrevFocus.current = true;

    const dt = Math.min(rawDelta, 0.05);

    if (phaseChanged) {
      startPos.current.copy(camera.position);
      startLook.current.copy(currentLook.current);
      transitionElapsed.current = 0;
    }

    if (cameraMode === 'overview') {
      switch (phase) {
        case 'PAD_IGNITION':
        case 'LIFTOFF_ASCENT': {
          desiredPos.set(focus.x + 58, focus.y - 12, focus.z + 74);
          desiredLook.set(focus.x - 3, focus.y, focus.z);
          break;
        }
        case 'MAX_Q_SPACE': {
          desiredPos.set(focus.x + 54, focus.y - 8, focus.z + 66);
          desiredLook.copy(focus);
          break;
        }
        case 'HOT_STAGING': {
          desiredPos.set(focus.x + 52, focus.y - 4, focus.z + 64);
          desiredLook.copy(focus);
          break;
        }
        case 'BOOSTER_BOOSTBACK': {
          desiredPos.set(focus.x + 48, focus.y - 4, focus.z + 58);
          desiredLook.copy(focus);
          break;
        }
        case 'ORBIT_STARLINK': {
          desiredPos.set(focus.x + 36, focus.y - 4, focus.z + 48);
          desiredLook.copy(focus);
          break;
        }
        case 'SHIP_REENTRY': {
          desiredPos.set(focus.x + 40, focus.y - 6, focus.z + 48);
          desiredLook.copy(focus);
          break;
        }
        case 'SHIP_BELLYFLOP_FLIP': {
          desiredPos.set(focus.x + 50, focus.y - 4, focus.z + 58);
          desiredLook.copy(focus);
          break;
        }
        case 'BOOSTER_CATCH':
        case 'SHIP_CATCH':
        case 'MISSION_COMPLETE':
        case 'ABORT_DIVERT':
        default: {
          desiredPos.set(focus.x + 56, Math.max(58, focus.y + 4), focus.z + 68);
          desiredLook.set(focus.x - 4, Math.max(52, focus.y), focus.z);
          break;
        }
      }
    } else if (cameraMode === 'chopsticks') {
      if (snap.atmosphereFactor < 0.35) {
        desiredPos.set(focus.x + 34, focus.y + 12, focus.z + 36);
        desiredLook.copy(focus);
      } else if (phase === 'LIFTOFF_ASCENT' && focus.y > 165) {
        // Track ascending rocket cleanly from chopsticks perspective
        desiredPos.set(30, snap.carriageY + 9, 34);
        desiredLook.copy(focus);
      } else {
        desiredPos.set(30, snap.carriageY + 9, 34);
        desiredLook.set(-2, snap.carriageY + 1, 0);
      }
    } else if (cameraMode === 'booster_onboard') {
      const isShip = snap.focusVehicle === 'SHIP' && !snap.ship.attachedToBooster;
      const veh = isShip ? snap.ship : snap.booster;
      const comY = isShip ? 20 : 26;
      const topOffset = isShip ? 44 : 67;
      tmpCom.set(veh.pos.x, veh.pos.y + comY, veh.pos.z);
      tmpEuler.set(veh.roll, 0, veh.pitch);
      tmpQuat.setFromEuler(tmpEuler);
      tmpOffset.set(6.4, topOffset - comY, 4.8).applyQuaternion(tmpQuat);
      tmpLookOffset.set(0, -8 - comY, 0).applyQuaternion(tmpQuat);
      desiredPos.copy(tmpCom).add(tmpOffset);
      desiredLook.copy(tmpCom).add(tmpLookOffset);
    } else if (cameraMode === 'flap_cam') {
      const isShipFree =
        snap.focusVehicle === 'SHIP' && !snap.ship.attachedToBooster;
      if (isShipFree) {
        const ship = snap.ship;
        const shipComY = 20;
        tmpCom.set(ship.pos.x, ship.pos.y + shipComY, ship.pos.z);
        tmpEuler.set(ship.roll, 0, ship.pitch);
        tmpQuat.setFromEuler(tmpEuler);
        tmpOffset.set(3.4, 41.5 - shipComY, 7.6).applyQuaternion(tmpQuat);
        tmpLookOffset.set(11.5, 4.0 - shipComY, -1.8).applyQuaternion(tmpQuat);
        desiredPos.copy(tmpCom).add(tmpOffset);
        desiredLook.copy(tmpCom).add(tmpLookOffset);
      } else {
        const booster = snap.booster;
        const boosterComY = 26;
        tmpCom.set(booster.pos.x, booster.pos.y + boosterComY, booster.pos.z);
        tmpEuler.set(booster.roll, 0, booster.pitch);
        tmpQuat.setFromEuler(tmpEuler);
        tmpOffset.set(5.8, 68.5 - boosterComY, 6.2).applyQuaternion(tmpQuat);
        tmpLookOffset.set(0.6, 6.0 - boosterComY, -1.5).applyQuaternion(tmpQuat);
        desiredPos.copy(tmpCom).add(tmpOffset);
        desiredLook.copy(tmpCom).add(tmpLookOffset);
      }
    } else if (cameraMode === 'tower_top') {
      if (snap.atmosphereFactor < 0.35) {
        desiredPos.set(focus.x + 12, focus.y + 42, focus.z + 24);
        desiredLook.copy(focus);
      } else if (phase === 'LIFTOFF_ASCENT' && focus.y > 165) {
        desiredPos.set(-13, 134, 0);
        desiredLook.copy(focus);
      } else {
        desiredPos.set(-13, 134, 0);
        desiredLook.set(0, snap.carriageY - 2, 0);
      }
    } else if (cameraMode === 'return_cam') {
      if (snap.atmosphereFactor < 0.35) {
        desiredPos.set(focus.x + 32, focus.y - 34, focus.z + 44);
        desiredLook.copy(focus);
      } else {
        desiredPos.set(44, 12, 56);
        desiredLook.copy(focus);
      }
    }

    const isVehicleMounted =
      cameraMode === 'booster_onboard' || cameraMode === 'flap_cam';

    if (transitionElapsed.current < TRANSITION_DURATION) {
      transitionElapsed.current = Math.min(
        TRANSITION_DURATION,
        transitionElapsed.current + dt,
      );
      const rawT = transitionElapsed.current / TRANSITION_DURATION;
      const eased = 1 - Math.pow(1 - rawT, 3);
      camera.position.lerpVectors(startPos.current, desiredPos, eased);
      currentLook.current.lerpVectors(startLook.current, desiredLook, eased);
    } else if (isVehicleMounted) {
      camera.position.copy(desiredPos);
      currentLook.current.copy(desiredLook);
    } else {
      const smooth = 1 - Math.exp(-dt * 12.0);
      camera.position.lerp(desiredPos, smooth);
      currentLook.current.lerp(desiredLook, smooth);
    }

    camera.lookAt(currentLook.current);
  });

  if (cameraMode === 'free') {
    return (
      <OrbitControls
        ref={orbitRef}
        makeDefault
        enableDamping
        dampingFactor={0.08}
        minDistance={16}
        maxDistance={900}
        maxPolarAngle={Math.PI * 0.85}
      />
    );
  }

  return null;
};

export default CameraRig;
