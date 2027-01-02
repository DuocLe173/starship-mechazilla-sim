import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';

interface MaterialEmissiveSnapshot {
  emissive: THREE.Color;
  emissiveIntensity: number;
}

const originalEmissiveMap = new WeakMap<
  THREE.Material,
  MaterialEmissiveSnapshot
>();

function isEmissiveStandardMaterial(
  mat: THREE.Material,
): mat is THREE.MeshStandardMaterial {
  return (
    mat instanceof THREE.MeshStandardMaterial ||
    mat instanceof THREE.MeshPhysicalMaterial
  );
}

/**
 * Applies a smooth pulsing emissive glow directly onto every MeshStandardMaterial
 * and MeshPhysicalMaterial inside `groupRef.current` while `active` (focused) or
 * `isHovered` is true, and cleanly restores every material's exact original
 * emissive state on deactivation or unmount.
 */
export function usePartHighlight(
  groupRef: React.RefObject<THREE.Group | null>,
  active: boolean,
  isHovered = false,
  glowColor = '#38bdf8',
): void {
  const isLit = active || isHovered;
  const targetColor = useMemo(() => new THREE.Color(glowColor), [glowColor]);
  const highlightedMatsRef = useRef<Set<THREE.MeshStandardMaterial>>(new Set());

  const restoreAll = useRef(() => {
    const mats = highlightedMatsRef.current;
    if (mats.size === 0) return;
    mats.forEach((mat) => {
      const snap = originalEmissiveMap.get(mat);
      if (snap) {
        mat.emissive.copy(snap.emissive);
        mat.emissiveIntensity = snap.emissiveIntensity;
        originalEmissiveMap.delete(mat);
      }
    });
    mats.clear();
  });

  useEffect(() => {
    if (!isLit) {
      restoreAll.current();
    }
    return () => {
      restoreAll.current();
    };
  }, [isLit]);

  useFrame(({ clock }, delta) => {
    if (!isLit) return;
    const root = groupRef.current;
    if (!root) return;

    const dt = Math.min(delta, 0.05);
    const lerpAlpha = Math.min(1, dt * 10);
    const t = clock.getElapsedTime();
    // Stronger pulse when focused (0.38..0.78), gentle subtle rim glow when hovered (0.16..0.28)
    const targetIntensity = active
      ? 0.58 + 0.2 * Math.sin(t * 4.2)
      : 0.22 + 0.06 * Math.sin(t * 3.0);

    const applyToMaterial = (mat: THREE.Material | null | undefined) => {
      if (!mat || !isEmissiveStandardMaterial(mat)) return;

      if (!originalEmissiveMap.has(mat)) {
        originalEmissiveMap.set(mat, {
          emissive: mat.emissive.clone(),
          emissiveIntensity: mat.emissiveIntensity,
        });
      }
      highlightedMatsRef.current.add(mat);

      mat.emissive.lerp(targetColor, lerpAlpha);
      mat.emissiveIntensity = THREE.MathUtils.lerp(
        mat.emissiveIntensity,
        targetIntensity,
        lerpAlpha,
      );
    };

    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const { material } = obj;
      if (Array.isArray(material)) {
        for (let i = 0; i < material.length; i++) {
          applyToMaterial(material[i]);
        }
      } else {
        applyToMaterial(material);
      }
    });
  });
}
