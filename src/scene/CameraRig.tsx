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
import { rocketAudio } from '../audio/rocketAudio';

export interface CameraRigProps {
  snapshot: SimSnapshot;
  cameraMode: CameraMode;
}

const BLEND_RAMP_DURATION = 0.75; // seconds to ramp damping from silky glide to tight tracking
const BLEND_START_RATE = 5.5;
const TRACK_RATE_DEFAULT = 16.0;
const TRACK_RATE_MOUNTED = 28.0;
const FOCUS_TELEPORT_THRESHOLD = 150; // meters: snap instead of flying across space on timeline jump

export const CameraRig: React.FC<CameraRigProps> = ({ snapshot, cameraMode }) => {
  const { camera } = useThree();
  const orbitRef = useRef<ComponentRef<typeof OrbitControls> | null>(null);
  // Lockstep snapshot ref: matches the exact frame rendered by Booster & Ship meshes (zero 1-frame desync!)
  const snapshotRef = useRef<SimSnapshot>(snapshot);
  snapshotRef.current = snapshot;

  // Pre-allocated scratch vectors (zero per-frame GC allocations)
  const desiredPos = useMemo(() => new THREE.Vector3(), []);
  const desiredLook = useMemo(() => new THREE.Vector3(), []);
  const desiredCamOffset = useMemo(() => new THREE.Vector3(), []);
  const desiredLookOffset = useMemo(() => new THREE.Vector3(), []);

  // Persistent focus-relative offsets & look target (zero lag at any rocket speed, zero snap)
  const currentCamOffset = useRef(new THREE.Vector3(58, -12, 74));
  const currentLookOffset = useRef(new THREE.Vector3(-3, 0, 0));
  const currentLook = useRef(new THREE.Vector3(-4, 74, 0));
  const prevFocus = useRef(new THREE.Vector3(0, 74, 0));
  const hasPrevFocus = useRef(false);
  const initialized = useRef(false);
  const blendTimer = useRef(BLEND_RAMP_DURATION);
  const prevModeRef = useRef<CameraMode>(cameraMode);
  const prevPhaseRef = useRef<string>('');

  const tmpFocus = useMemo(() => new THREE.Vector3(), []);
  const tmpDelta = useMemo(() => new THREE.Vector3(), []);
  const tmpQuat = useMemo(() => new THREE.Quaternion(), []);
  const tmpEuler = useMemo(() => new THREE.Euler(), []);
  const tmpOffset = useMemo(() => new THREE.Vector3(), []);
  const tmpLookOffset = useMemo(() => new THREE.Vector3(), []);
  const tmpCom = useMemo(() => new THREE.Vector3(), []);
  const prevShakeOffset = useRef(new THREE.Vector3());
  const smoothedShakeAmp = useRef(0);
  const tmpShake = useMemo(() => new THREE.Vector3(), []);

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

    // Always strip any prior shake offset before handing off camera pose
    if (prevShakeOffset.current.lengthSq() > 0) {
      camera.position.sub(prevShakeOffset.current);
      prevShakeOffset.current.set(0, 0, 0);
    }

    if (prevMode === 'free' && orbitRef.current) {
      currentLook.current.copy(orbitRef.current.target);
    }

    if (cameraMode === 'free') {
      smoothedShakeAmp.current = 0;
      prevFocus.current.copy(focusNow);
      hasPrevFocus.current = true;
      // OrbitControls stays mounted continuously: sync target synchronously for ZERO 1-frame snap
      if (orbitRef.current) {
        orbitRef.current.target.copy(currentLook.current);
        orbitRef.current.update();
      }
      return;
    }

    // Re-anchor focus-relative offsets to current camera pose and ramp damping smoothly
    currentCamOffset.current.copy(camera.position).sub(focusNow);
    currentLookOffset.current.copy(currentLook.current).sub(focusNow);
    prevFocus.current.copy(focusNow);
    hasPrevFocus.current = true;
    initialized.current = true;
    blendTimer.current = 0;
  }, [camera, cameraMode, tmpFocus]);

  useFrame(({ clock }, rawDelta) => {
    // Always read the exact live 60-144 FPS snapshot updated by SimTicker (matches imperative 3D meshes!)
    const snap = getLiveSnapshot();
    rocketAudio.update(snap);
    const focus = computeFocusCenter(snap, tmpFocus);
    const phase = snap.phase;

    // Detect phase transitions / timeline jumps
    const phaseChanged = prevPhaseRef.current !== '' && prevPhaseRef.current !== phase;
    prevPhaseRef.current = phase;
    const focusJumpDist = hasPrevFocus.current
      ? focus.distanceTo(prevFocus.current)
      : 0;
    const focusTeleported = phaseChanged && focusJumpDist > FOCUS_TELEPORT_THRESHOLD;

    // Remove previous frame's shake cleanly before updating pose or offsets
    if (prevShakeOffset.current.lengthSq() > 0) {
      camera.position.sub(prevShakeOffset.current);
      prevShakeOffset.current.set(0, 0, 0);
    }

    if (cameraMode === 'free') {
      smoothedShakeAmp.current = 0;
      if (orbitRef.current) {
        if (!hasPrevFocus.current || focusTeleported) {
          // Re-center cleanly on rocket if user jumped across space while in free cam
          const offset = tmpDelta.copy(camera.position).sub(orbitRef.current.target);
          if (offset.lengthSq() < 100 || offset.lengthSq() > 400000) {
            offset.set(58, 34, 72);
          }
          orbitRef.current.target.copy(focus);
          camera.position.copy(focus).add(offset);
          orbitRef.current.update();
        } else {
          // Track moving rocket continuously while allowing full 360° manual orbit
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

    const dt = Math.min(rawDelta, 0.05);

    if (!initialized.current) {
      currentCamOffset.current.copy(camera.position).sub(focus);
      currentLookOffset.current.copy(currentLook.current).sub(focus);
      initialized.current = true;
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

    // Focus-relative desired offsets (camera rides continuously with focus at any speed)
    desiredCamOffset.copy(desiredPos).sub(focus);
    desiredLookOffset.copy(desiredLook).sub(focus);

    if (focusTeleported) {
      // Focus teleported (>150m on timeline jump): snap directly so camera never flies across empty space
      currentCamOffset.current.copy(desiredCamOffset);
      currentLookOffset.current.copy(desiredLookOffset);
      blendTimer.current = BLEND_RAMP_DURATION;
    } else {
      if (phaseChanged) {
        blendTimer.current = 0;
      }
      blendTimer.current = Math.min(BLEND_RAMP_DURATION, blendTimer.current + dt);
      const rampT = blendTimer.current / BLEND_RAMP_DURATION;
      const smoothRamp = rampT * rampT * (3 - 2 * rampT);
      const targetRate = isVehicleMounted ? TRACK_RATE_MOUNTED : TRACK_RATE_DEFAULT;
      const rate = BLEND_START_RATE + (targetRate - BLEND_START_RATE) * smoothRamp;
      const alpha = 1 - Math.exp(-dt * rate);

      currentCamOffset.current.lerp(desiredCamOffset, alpha);
      currentLookOffset.current.lerp(desiredLookOffset, alpha);
    }

    camera.position.copy(focus).add(currentCamOffset.current);
    currentLook.current.copy(focus).add(currentLookOffset.current);

    prevFocus.current.copy(focus);
    hasPrevFocus.current = true;

    // Subtle, natural thrust-coupled Camera Shake (zero in Standby / Paused / Mission Complete)
    let targetShakeAmp = 0;
    if (snap.isRunning && snap.hasLaunched && phase !== 'MISSION_COMPLETE') {
      const boosterPower =
        snap.booster.visible && snap.booster.activeEngines > 0
          ? snap.booster.throttle *
            (0.35 + 0.65 * Math.min(1, snap.booster.activeEngines / 33))
          : 0;
      const shipPower =
        snap.ship.visible && snap.ship.activeEngines > 0
          ? snap.ship.throttle *
            (0.28 + 0.37 * Math.min(1, snap.ship.activeEngines / 6))
          : 0;
      const reentryBuffet = snap.ship.plasmaIntensity * 0.22;
      const activePower = Math.max(boosterPower, shipPower, reentryBuffet);

      if (activePower > 0.01) {
        const dist = camera.position.distanceTo(focus);
        const distAtten = 1 / (1 + Math.pow(dist / 95, 1.35));
        const maxAmp = isVehicleMounted ? 0.16 : 0.42;
        targetShakeAmp = activePower * distAtten * maxAmp;
      }
    }

    const shakeSmooth = 1 - Math.exp(-dt * 9.0);
    smoothedShakeAmp.current +=
      (targetShakeAmp - smoothedShakeAmp.current) * shakeSmooth;

    const amp = smoothedShakeAmp.current;
    if (amp > 0.0008) {
      const t = clock.getElapsedTime();
      tmpShake.set(
        (Math.sin(t * 13.7) * 0.6 + Math.sin(t * 31.3 + 1.1) * 0.4) * amp,
        (Math.cos(t * 11.9 + 0.7) * 0.6 + Math.cos(t * 35.9 + 2.4) * 0.4) * amp,
        (Math.sin(t * 12.5 + 2.1) * 0.6 + Math.cos(t * 28.7 + 0.4) * 0.4) *
          amp *
          0.6,
      );
      camera.position.add(tmpShake);
      prevShakeOffset.current.copy(tmpShake);
    }

    camera.lookAt(currentLook.current);
  });

  // Always keep OrbitControls mounted to prevent unmount/remount [0,0,0] target flashes
  return (
    <OrbitControls
      ref={orbitRef}
      enabled={cameraMode === 'free'}
      makeDefault
      enableDamping
      dampingFactor={0.08}
      minDistance={16}
      maxDistance={900}
      maxPolarAngle={Math.PI * 0.85}
    />
  );
};

export default CameraRig;
