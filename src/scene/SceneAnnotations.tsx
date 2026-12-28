import React from 'react';
import { Html } from '@react-three/drei';
import {
  SIM_CONSTANTS,
  type InspectablePartId,
  type SimSnapshot,
  type VisualOptions,
} from '../sim/types';

export interface SceneAnnotationsProps {
  snapshot: SimSnapshot;
  visuals: VisualOptions;
  onSelectPart?: (id: InspectablePartId) => void;
}

interface AnnotationItem {
  key: string;
  label: string;
  partId: InspectablePartId;
  position: [number, number, number];
}

const AnnotationPill: React.FC<{
  label: string;
  position: [number, number, number];
  onClick: () => void;
}> = ({ label, position, onClick }) => (
  <Html position={position} distanceFactor={115} center zIndexRange={[20, 0]}>
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className="group flex items-center gap-1.5 whitespace-nowrap rounded-full border border-white/25 bg-slate-950/85 px-2.5 py-1 text-[11px] font-medium tracking-tight text-slate-100 shadow-lg backdrop-blur-md transition-all hover:scale-105 hover:border-sky-400/80 hover:bg-slate-900/95 hover:text-white cursor-pointer"
    >
      <span className="h-1.5 w-1.5 rounded-full bg-sky-400 shadow-[0_0_6px_#38bdf8] transition-transform group-hover:scale-125" />
      <span>{label}</span>
    </button>
  </Html>
);

export const SceneAnnotations: React.FC<SceneAnnotationsProps> = ({
  snapshot,
  visuals,
  onSelectPart,
}) => {
  if (!visuals.showAnnotations) return null;

  const isSpaceWorld = snapshot.atmosphereFactor < 0.35;
  const { booster, ship } = snapshot;
  const items: AnnotationItem[] = [];

  if (!isSpaceWorld) {
    // Ground / Pad annotations
    items.push(
      {
        key: 'holddown20',
        label: '20 ngàm kẹp bệ phóng',
        partId: 'holddown20',
        position: [6.8, SIM_CONSTANTS.OLM_DECK_Y + 2.4, 6.4],
      },
      {
        key: 'chopsticks',
        label: 'Cánh tay gắp & Chốt đỡ',
        partId: 'chopsticks',
        position: [-2.0, snapshot.carriageY + 3.6, 8.8],
      },
    );

    if (booster.visible) {
      items.push(
        {
          key: 'raptor33',
          label: 'Cụm 33 động cơ Raptor',
          partId: 'raptor33',
          position: [booster.pos.x + 6.8, booster.pos.y + 3.2, booster.pos.z + 4.8],
        },
        {
          key: 'hotstage',
          label: 'Vành thoát lửa tách tầng nóng',
          partId: 'hotstage',
          position: [booster.pos.x + 6.8, booster.pos.y + 69.5, booster.pos.z - 4.8],
        },
      );
    }

    if (ship.visible && !ship.attachedToBooster) {
      items.push(
        {
          key: 'ship-heatshield-ground',
          label: '18.000 gạch chắn nhiệt 1.400 °C',
          partId: 'heatshield',
          position: [ship.pos.x + 6.8, ship.pos.y + 23.5, ship.pos.z - 4.5],
        },
        {
          key: 'ship-flaps-ground',
          label: '4 cánh tà khí động',
          partId: 'heatshield',
          position: [ship.pos.x + 3.2, ship.pos.y + 10.5, ship.pos.z + 8.6],
        },
      );
    }
  } else {
    // Space / Orbit / Reentry annotations
    if (ship.visible) {
      const sx = ship.attachedToBooster ? booster.pos.x : ship.pos.x;
      const sy = ship.attachedToBooster
        ? booster.pos.y + SIM_CONSTANTS.BOOSTER_HEIGHT
        : ship.pos.y;
      const sz = ship.attachedToBooster ? booster.pos.z : ship.pos.z;

      items.push(
        {
          key: 'pez-starlink',
          label: 'Khe thả Starlink',
          partId: 'pez_starlink',
          position: [sx - 6.8, sy + 30.2, sz + 3.6],
        },
        {
          key: 'ship-heatshield-space',
          label: '18.000 gạch chắn nhiệt 1.400 °C',
          partId: 'heatshield',
          position: [sx + 7.2, sy + 22.0, sz - 3.2],
        },
        {
          key: 'ship-flaps-space',
          label: '4 cánh tà khí động',
          partId: 'heatshield',
          position: [sx + 3.6, sy + 10.0, sz + 8.8],
        },
      );
    }

    if (
      booster.visible &&
      (snapshot.phase === 'HOT_STAGING' ||
        snapshot.phase === 'MAX_Q_SPACE' ||
        snapshot.phase === 'BOOSTER_BOOSTBACK')
    ) {
      items.push({
        key: 'hotstage-space',
        label: 'Vành thoát lửa tách tầng nóng',
        partId: 'hotstage',
        position: [booster.pos.x + 6.8, booster.pos.y + 69.5, booster.pos.z - 4.2],
      });
    }
  }

  return (
    <group>
      {items.map((item) => (
        <AnnotationPill
          key={item.key}
          label={item.label}
          position={item.position}
          onClick={() => onSelectPart?.(item.partId)}
        />
      ))}
    </group>
  );
};

export default SceneAnnotations;
