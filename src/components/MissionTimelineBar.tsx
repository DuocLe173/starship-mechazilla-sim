import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Globe,
  Crosshair,
  Video,
  Wind,
  TowerControl,
  ArrowDownToLine,
  Orbit,
  Rocket,
  Satellite,
  Focus,
  Flame,
  Clapperboard,
  ChevronUp,
  Layers,
} from 'lucide-react';
import {
  MISSION_PHASES,
  type ActiveFocusVehicle,
  type CameraMode,
  type MissionPhase,
  type SimSnapshot,
  type VisualOptions,
} from '../sim/types';
import { rocketAudio } from '../audio/rocketAudio';
import { useSimStore } from '../store/useSimStore';

export interface MissionTimelineBarProps {
  snapshot: SimSnapshot;
  cameraMode: CameraMode;
  visuals: VisualOptions;
  onJumpPhase: (p: MissionPhase) => void;
  onChangeCamera: (m: CameraMode) => void;
  onToggleRun: () => void;
  onReset: () => void;
  onChangeTimeScale: (scale: number) => void;
  onLaunch: () => void;
}

type PopoverType = 'phase' | 'camera' | null;

const TIME_SCALES = [0.5, 1, 2] as const;

const CAMERA_ITEMS: Array<{
  mode: CameraMode;
  label: string;
  keyHint?: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { mode: 'overview', label: 'Toàn cảnh', keyHint: '1', icon: Globe },
  { mode: 'chopsticks', label: 'Đôi đũa', keyHint: '2', icon: Crosshair },
  { mode: 'booster_onboard', label: 'Thân tên lửa', keyHint: '3', icon: Video },
  { mode: 'flap_cam', label: 'Cánh lướt', keyHint: '4', icon: Wind },
  { mode: 'tower_top', label: 'Đỉnh tháp', keyHint: '5', icon: TowerControl },
  { mode: 'return_cam', label: 'Góc trở về', keyHint: '6', icon: ArrowDownToLine },
  { mode: 'telephoto', label: 'Ống kính xa', icon: Focus },
  { mode: 'engine_bay', label: 'Đuôi động cơ', icon: Flame },
  { mode: 'free', label: 'Tự do', keyHint: '7', icon: Orbit },
];

function getPhaseOrder(phase: MissionPhase): number {
  if (phase === 'MISSION_COMPLETE') return 12;
  const found = MISSION_PHASES.find((p) => p.id === phase);
  return found ? found.order : 0;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function handleSpecularMove(e: React.PointerEvent<HTMLElement>): void {
  const rect = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty('--mx', `${e.clientX - rect.left}px`);
  e.currentTarget.style.setProperty('--my', `${e.clientY - rect.top}px`);
}

/**
 * Compact SpaceX broadcast circular SVG arc dial gauge (240 deg sweep)
 * Adaptive crystal-clear Apple Liquid Glass in daylight & smoked glass in night/space
 */
const CircularDialGauge: React.FC<{
  label: string;
  value: string;
  unit: string;
  progress: number;
  arcColor: string;
  needleColor: string;
  unitClassName: string;
  valueClassName?: string;
  isDarkSky: boolean;
  size?: number;
}> = ({
  label,
  value,
  unit,
  progress,
  arcColor,
  needleColor,
  unitClassName,
  valueClassName,
  isDarkSky,
  size = 60,
}) => {
  const r = 23.5;
  const cx = 30;
  const cy = 30;
  const clamped = clamp01(progress);
  const circumference = 2 * Math.PI * r;
  const sweepFraction = 240 / 360;
  const arcLength = circumference * sweepFraction;
  const filledLength = arcLength * clamped;

  // Needle tip geometry along the 240 deg sweep (start at 150 deg)
  const angleRad = ((150 + clamped * 240) * Math.PI) / 180;
  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);
  const innerX = cx + cosA * (r - 3.6);
  const innerY = cy + sinA * (r - 3.6);
  const outerX = cx + cosA * (r + 2.0);
  const outerY = cy + sinA * (r + 2.0);
  const tipX = cx + cosA * r;
  const tipY = cy + sinA * r;

  const resolvedValueClass =
    valueClassName ?? (isDarkSky ? 'text-white' : 'text-slate-950');

  return (
    <div
      className={`relative flex shrink-0 flex-col items-center justify-center rounded-full border ${
        isDarkSky
          ? 'border-white/16 bg-slate-950/50 shadow-[inset_0_1px_2px_rgba(0,0,0,0.55)]'
          : 'border-white/50 bg-white/25 shadow-[inset_0_1px_1px_rgba(255,255,255,0.68)]'
      }`}
      style={{ width: size, height: size }}
    >
      <svg
        viewBox="0 0 60 60"
        className="h-full w-full"
        aria-label={`${label}: ${value} ${unit}`}
      >
        {/* Recessed track */}
        <circle
          cx={cx}
          cy={cy}
          r={r}
          fill="none"
          stroke={isDarkSky ? 'rgba(148, 163, 184, 0.24)' : 'rgba(15, 23, 42, 0.16)'}
          strokeWidth="3.3"
          strokeLinecap="round"
          strokeDasharray={`${arcLength} ${circumference}`}
          transform={`rotate(150 ${cx} ${cy})`}
        />

        {/* Soft glow behind active arc */}
        {clamped > 0.005 && (
          <circle
            cx={cx}
            cy={cy}
            r={r}
            fill="none"
            stroke={arcColor}
            strokeOpacity={isDarkSky ? '0.36' : '0.24'}
            strokeWidth="5.4"
            strokeLinecap="round"
            strokeDasharray={`${filledLength} ${circumference}`}
            transform={`rotate(150 ${cx} ${cy})`}
            style={{ transition: 'stroke-dasharray 140ms linear, stroke 200ms ease' }}
          />
        )}

        {/* Vivid color-coded active arc */}
        <circle
          cx={cx}
          cy={cy}
          r={r}
          fill="none"
          stroke={arcColor}
          strokeWidth="3.3"
          strokeLinecap="round"
          strokeDasharray={`${filledLength} ${circumference}`}
          transform={`rotate(150 ${cx} ${cy})`}
          style={{ transition: 'stroke-dasharray 140ms linear, stroke 200ms ease' }}
        />

        {/* High-contrast needle tick & tip marker */}
        <circle
          cx={tipX}
          cy={tipY}
          r="3.8"
          fill={needleColor}
          fillOpacity={isDarkSky ? '0.38' : '0.26'}
        />
        <line
          x1={innerX}
          y1={innerY}
          x2={outerX}
          y2={outerY}
          stroke={needleColor}
          strokeWidth="2.2"
          strokeLinecap="round"
        />
        <circle
          cx={tipX}
          cy={tipY}
          r="1.7"
          fill="#ffffff"
          stroke={needleColor}
          strokeWidth="1.0"
        />
      </svg>

      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center pt-1">
        <span
          className={`text-[7px] font-bold tracking-wider uppercase ${
            isDarkSky ? 'text-slate-300/90' : 'text-slate-800'
          }`}
        >
          {label}
        </span>
        <span
          className={`font-mono-tech text-[11px] leading-tight font-bold tabular-nums ${
            isDarkSky ? 'drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]' : ''
          } ${resolvedValueClass}`}
        >
          {value}
        </span>
        <span className={`font-mono-tech text-[8px] leading-none font-bold ${unitClassName}`}>
          {unit}
        </span>
      </div>
    </div>
  );
};

/**
 * Compact SpaceX circular dot-matrix Raptor engine cluster graphic (33 Booster / 6 Ship)
 */
const RaptorEngineClusterGraphic: React.FC<{
  focusVehicle: ActiveFocusVehicle;
  activeEngines: number;
  isDarkSky: boolean;
}> = ({ focusVehicle, activeEngines, isDarkSky }) => {
  const isShip = focusVehicle === 'SHIP';

  const boosterDots = useMemo(() => {
    const dots: Array<{ x: number; y: number; ring: 'center' | 'mid' | 'outer'; index: number }> = [];
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 - Math.PI / 2;
      dots.push({ x: 30 + Math.cos(a) * 4.4, y: 30 + Math.sin(a) * 4.4, ring: 'center', index: i });
    }
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
      dots.push({ x: 30 + Math.cos(a) * 12.2, y: 30 + Math.sin(a) * 12.2, ring: 'mid', index: i });
    }
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2 - Math.PI / 2;
      dots.push({ x: 30 + Math.cos(a) * 20.5, y: 30 + Math.sin(a) * 20.5, ring: 'outer', index: i });
    }
    return dots;
  }, []);

  const shipDots = useMemo(() => {
    const dots: Array<{ x: number; y: number; ring: 'center' | 'rvac'; index: number }> = [];
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 - Math.PI / 2;
      dots.push({ x: 30 + Math.cos(a) * 6.4, y: 30 + Math.sin(a) * 6.4, ring: 'center', index: i });
    }
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + Math.PI / 6;
      dots.push({ x: 30 + Math.cos(a) * 16.5, y: 30 + Math.sin(a) * 16.5, ring: 'rvac', index: i });
    }
    return dots;
  }, []);

  const isBoosterDotLit = (ring: 'center' | 'mid' | 'outer', index: number): boolean => {
    if (activeEngines <= 0) return false;
    if (ring === 'center') return index < Math.min(3, activeEngines);
    if (ring === 'mid') {
      const rem = activeEngines - 3;
      if (rem <= 0) return false;
      if (rem >= 10) return true;
      if (rem === 2) return index === 0 || index === 5;
      return index < rem;
    }
    const outerRem = activeEngines - 13;
    return outerRem > 0 && index < outerRem;
  };

  const isShipDotLit = (ring: 'center' | 'rvac', index: number): boolean => {
    if (activeEngines <= 0) return false;
    if (ring === 'center') return index < Math.min(3, activeEngines);
    return index < Math.max(0, activeEngines - 3);
  };

  const totalEngines = isShip ? 6 : 33;

  return (
    <div
      className={`flex shrink-0 items-center gap-1.5 rounded-full border py-1 pr-2.5 pl-1.5 ${
        isDarkSky
          ? 'border-white/16 bg-slate-950/50 shadow-[inset_0_1px_2px_rgba(0,0,0,0.5)]'
          : 'border-white/50 bg-white/25 shadow-[inset_0_1px_1px_rgba(255,255,255,0.68)]'
      }`}
      title={`Cụm động cơ Raptor: ${activeEngines}/${totalEngines} đang hoạt động`}
    >
      <svg viewBox="0 0 60 60" className="h-[46px] w-[46px]">
        <circle
          cx="30"
          cy="30"
          r="26"
          fill={isDarkSky ? 'rgba(15, 23, 42, 0.72)' : 'rgba(255, 255, 255, 0.38)'}
          stroke={isDarkSky ? 'rgba(148, 163, 184, 0.28)' : 'rgba(15, 23, 42, 0.22)'}
          strokeWidth="1.1"
        />

        {isShip
          ? shipDots.map((dot) => {
              const lit = isShipDotLit(dot.ring, dot.index);
              const radius = dot.ring === 'rvac' ? 5.2 : 3.2;
              return (
                <g key={`${dot.ring}-${dot.index}`}>
                  {lit && (
                    <circle
                      cx={dot.x}
                      cy={dot.y}
                      r={radius + 2.4}
                      fill={isDarkSky ? 'rgba(239, 68, 68, 0.48)' : 'rgba(234, 88, 12, 0.42)'}
                    />
                  )}
                  <circle
                    cx={dot.x}
                    cy={dot.y}
                    r={radius}
                    fill={
                      lit
                        ? isDarkSky
                          ? '#fb923c'
                          : '#ea580c'
                        : isDarkSky
                          ? '#1e293b'
                          : '#334155'
                    }
                    stroke={
                      lit
                        ? isDarkSky
                          ? '#fef08a'
                          : '#dc2626'
                        : isDarkSky
                          ? 'rgba(148, 163, 184, 0.38)'
                          : '#1e293b'
                    }
                    strokeWidth={lit ? '1.0' : '0.85'}
                  />
                </g>
              );
            })
          : boosterDots.map((dot) => {
              const lit = isBoosterDotLit(dot.ring, dot.index);
              const radius = dot.ring === 'outer' ? 2.1 : 2.3;
              return (
                <g key={`${dot.ring}-${dot.index}`}>
                  {lit && (
                    <circle
                      cx={dot.x}
                      cy={dot.y}
                      r={radius + 1.8}
                      fill={isDarkSky ? 'rgba(239, 68, 68, 0.48)' : 'rgba(234, 88, 12, 0.42)'}
                    />
                  )}
                  <circle
                    cx={dot.x}
                    cy={dot.y}
                    r={radius}
                    fill={
                      lit
                        ? isDarkSky
                          ? '#fb923c'
                          : '#ea580c'
                        : isDarkSky
                          ? '#1e293b'
                          : '#334155'
                    }
                    stroke={
                      lit
                        ? isDarkSky
                          ? '#ef4444'
                          : '#dc2626'
                        : isDarkSky
                          ? 'rgba(148, 163, 184, 0.36)'
                          : '#1e293b'
                    }
                    strokeWidth={lit ? '0.85' : '0.7'}
                  />
                </g>
              );
            })}
      </svg>

      <div className="flex flex-col justify-center">
        <span
          className={`text-[8px] font-bold tracking-wider uppercase ${
            isDarkSky ? 'text-slate-300/90' : 'text-slate-800'
          }`}
        >
          {isShip ? 'Ship' : 'Booster'}
        </span>
        <span
          className={`font-mono-tech text-[11px] font-bold tabular-nums ${
            isDarkSky
              ? `drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)] ${
                  activeEngines > 0 ? 'text-amber-300' : 'text-white'
                }`
              : 'text-slate-950'
          }`}
        >
          {activeEngines}/{totalEngines}
        </span>
        <span
          className={`text-[8px] font-bold ${
            isDarkSky ? 'text-orange-300/90' : 'text-orange-700'
          }`}
        >
          Raptor
        </span>
      </div>
    </div>
  );
};

export const MissionTimelineBar: React.FC<MissionTimelineBarProps> = ({
  snapshot,
  cameraMode,
  visuals,
  onJumpPhase,
  onChangeCamera,
  onToggleRun,
  onReset,
  onChangeTimeScale,
  onLaunch,
}) => {
  const setVisuals = useSimStore((s) => s.setVisuals);
  const [openPopover, setOpenPopover] = useState<PopoverType>(null);
  const dockRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openPopover) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (dockRef.current && !dockRef.current.contains(event.target as Node)) {
        setOpenPopover(null);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenPopover(null);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [openPopover]);

  const activeOrder = getPhaseOrder(snapshot.phase);
  const isStandby = !snapshot.hasLaunched;
  const isDarkSky = visuals.timeOfDay === 'night' || snapshot.atmosphereFactor < 0.35;

  const pillClass = isDarkSky ? 'liquid-glass-pill-dark' : 'liquid-glass-pill';
  const activePillClass = isDarkSky
    ? 'liquid-glass-active'
    : 'liquid-glass-active-light';
  const popoverClass = isDarkSky
    ? 'liquid-glass-popover-dark'
    : 'liquid-glass-popover';

  const currentPhaseMeta = MISSION_PHASES.find((p) => p.id === snapshot.phase);
  const currentPhaseLabel = isStandby
    ? '01 · Sẵn sàng phóng'
    : snapshot.phase === 'MISSION_COMPLETE'
      ? '11 · Hoàn tất nhiệm vụ'
      : snapshot.phase === 'ABORT_DIVERT'
        ? 'Hủy bắt né tháp'
        : currentPhaseMeta
          ? `${String(currentPhaseMeta.order).padStart(2, '0')} · ${currentPhaseMeta.shortLabel}`
          : '01 · Kích hoạt động cơ';

  const activeCameraMeta =
    CAMERA_ITEMS.find((c) => c.mode === cameraMode) ?? CAMERA_ITEMS[0];
  const ActiveCameraIcon = activeCameraMeta.icon;

  const activeEngines =
    snapshot.focusVehicle === 'SHIP'
      ? snapshot.ship.activeEngines
      : snapshot.booster.activeEngines;

  const isHighSpeed = snapshot.displaySpeedKmh >= 500;
  const speedValue = isHighSpeed
    ? Math.round(snapshot.displaySpeedKmh).toLocaleString('en-US')
    : (snapshot.displaySpeedKmh / 3.6).toFixed(0);
  const speedUnit = isHighSpeed ? 'km/h' : 'm/s';
  const speedProgress =
    snapshot.displaySpeedKmh <= 0.1
      ? 0
      : clamp01(Math.log10(1 + snapshot.displaySpeedKmh) / Math.log10(1 + 28000));

  const isHighAlt = snapshot.displayAltitudeKm >= 1;
  const altValue = isHighAlt
    ? snapshot.displayAltitudeKm.toFixed(1)
    : String(Math.max(0, Math.round(snapshot.displayAltitudeKm * 1000)));
  const altUnit = isHighAlt ? 'km' : 'm';
  const altProgress =
    snapshot.displayAltitudeKm <= 0.001
      ? 0
      : clamp01(Math.log10(1 + snapshot.displayAltitudeKm * 10) / Math.log10(1 + 2200));

  const gForceValue = snapshot.gForce.toFixed(1);
  const gForceProgress = clamp01(snapshot.gForce / 6);
  const isHighG = snapshot.gForce > 2.5;

  const showStarlink =
    snapshot.phase === 'ORBIT_STARLINK' || snapshot.ship.deployedStarlinkCount > 0;

  const handleLaunchClick = () => {
    rocketAudio.unlock();
    rocketAudio.playUiConfirm();
    onLaunch();
  };

  const handlePlayPause = () => {
    rocketAudio.unlock();
    rocketAudio.playUiClick();
    if (isStandby) {
      onLaunch();
    } else {
      onToggleRun();
    }
  };

  return (
    <div className="@container pointer-events-none relative flex w-full justify-center px-2.5 pb-3 sm:px-4">
      {/* Pre-Launch Standby Liquid Glass Launch Pill (Bottom-Right Corner) */}
      {isStandby && (
        <div className="pointer-events-none absolute right-4 bottom-full z-20 mb-3 flex justify-end sm:right-5">
          <button
            type="button"
            onClick={handleLaunchClick}
            onPointerMove={handleSpecularMove}
            className="liquid-glass-cta liquid-glass-interactive pointer-events-auto inline-flex items-center gap-2.5 rounded-full px-6 py-2.5 text-xs font-bold tracking-[0.12em] text-white uppercase transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.94] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/85"
          >
            <Rocket className="relative z-10 h-4 w-4 drop-shadow-[0_1px_4px_rgba(0,0,0,0.45)]" />
            <span className="relative z-10">Bắt đầu phóng</span>
          </button>
        </div>
      )}

      {/* Compact Centered Floating Liquid Glass V5 Dock + Popovers */}
      <div
        ref={dockRef}
        className="pointer-events-auto relative flex w-full max-w-[820px] flex-col items-center"
      >
        {/* Phase Selector Liquid Glass Popover (2-column grid of all 10 phases) */}
        {openPopover === 'phase' && (
          <div
            role="dialog"
            aria-label="Chọn giai đoạn nhiệm vụ"
            className={`${popoverClass} absolute bottom-full left-1/2 z-30 mb-2.5 w-[min(92vw,520px)] -translate-x-1/2 rounded-2xl p-3`}
          >
            <div className="mb-2 flex items-center justify-between px-1">
              <span
                className={`text-[11px] font-bold tracking-wider uppercase ${
                  isDarkSky ? 'text-slate-100' : 'text-slate-950'
                }`}
              >
                {MISSION_PHASES.length} giai đoạn nhiệm vụ
              </span>
              <span
                className={`font-mono-tech text-[10px] font-medium ${
                  isDarkSky ? 'text-slate-200/80' : 'text-slate-700'
                }`}
              >
                Chọn để nhảy nhanh
              </span>
            </div>

            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {MISSION_PHASES.map((phase) => {
                const isCurrent = snapshot.phase === phase.id && snapshot.hasLaunched;
                const isCompleted = snapshot.hasLaunched && activeOrder > phase.order;
                const num = String(phase.order).padStart(2, '0');

                return (
                  <button
                    key={phase.id}
                    type="button"
                    onClick={() => {
                      rocketAudio.unlock();
                      rocketAudio.playUiClick();
                      onJumpPhase(phase.id);
                      setOpenPopover(null);
                    }}
                    onPointerMove={handleSpecularMove}
                    className={`liquid-glass-interactive flex items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.94] focus-visible:outline-none focus-visible:ring-1 ${
                      isCurrent
                        ? isDarkSky
                          ? 'bg-white font-semibold text-slate-950 shadow-[inset_0_1px_0_rgba(255,255,255,1),0_6px_18px_rgba(255,255,255,0.24)] [text-shadow:none] focus-visible:ring-white/80'
                          : 'bg-slate-900 font-semibold text-white shadow-[0_6px_18px_rgba(15,23,42,0.28)] focus-visible:ring-slate-900/80'
                        : isCompleted
                          ? isDarkSky
                            ? 'border border-white/24 bg-white/[0.14] text-white hover:bg-white/[0.22] focus-visible:ring-white/80'
                            : 'border border-white/60 bg-white/50 text-slate-950 hover:bg-white/70 focus-visible:ring-slate-900/70'
                          : isDarkSky
                            ? 'border border-white/14 bg-white/[0.06] text-slate-100 hover:border-white/30 hover:bg-white/[0.16] hover:text-white focus-visible:ring-white/80'
                            : 'border border-white/45 bg-white/32 text-slate-900 hover:border-white/75 hover:bg-white/58 hover:text-slate-950 focus-visible:ring-slate-900/70'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        isCurrent
                          ? isDarkSky
                            ? 'bg-slate-950'
                            : 'bg-white'
                          : isCompleted
                            ? isDarkSky
                              ? 'bg-emerald-300'
                              : 'bg-emerald-600'
                            : isDarkSky
                              ? 'bg-white/45'
                              : 'bg-slate-600/60'
                      }`}
                    />
                    <span className="font-mono-tech shrink-0 text-[11px] font-bold tabular-nums opacity-85">
                      {num}
                    </span>
                    <span className="truncate font-semibold">{phase.shortLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Camera Selector Liquid Glass Popover (3-column grid of all 9 cameras) */}
        {openPopover === 'camera' && (
          <div
            role="dialog"
            aria-label="Chọn góc nhìn camera"
            className={`${popoverClass} absolute bottom-full left-1/2 z-30 mb-2.5 w-[min(92vw,460px)] -translate-x-1/2 rounded-2xl p-3`}
          >
            <div className="mb-2 flex items-center justify-between px-1">
              <span
                className={`text-[11px] font-bold tracking-wider uppercase ${
                  isDarkSky ? 'text-slate-100' : 'text-slate-950'
                }`}
              >
                9 góc máy theo dõi
              </span>
              <span
                className={`font-mono-tech text-[10px] font-medium ${
                  isDarkSky ? 'text-slate-200/80' : 'text-slate-700'
                }`}
              >
                Phím tắt 1 đến 7
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
              {CAMERA_ITEMS.map(({ mode, label, keyHint, icon: Icon }) => {
                const active = cameraMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => {
                      rocketAudio.playUiClick();
                      if (visuals.autoDirector) {
                        setVisuals({ autoDirector: false });
                      }
                      onChangeCamera(mode);
                      setOpenPopover(null);
                    }}
                    onPointerMove={handleSpecularMove}
                    className={`liquid-glass-interactive flex items-center justify-between gap-1.5 rounded-xl px-2.5 py-2 text-left text-xs font-semibold transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.94] focus-visible:outline-none focus-visible:ring-1 ${
                      active
                        ? isDarkSky
                          ? 'bg-white text-slate-950 shadow-[inset_0_1px_0_rgba(255,255,255,1),0_6px_18px_rgba(255,255,255,0.24)] [text-shadow:none] focus-visible:ring-white/80'
                          : 'bg-slate-900 text-white shadow-[0_6px_18px_rgba(15,23,42,0.28)] focus-visible:ring-slate-900/80'
                        : isDarkSky
                          ? 'border border-white/16 bg-white/[0.07] text-slate-100 hover:border-white/32 hover:bg-white/[0.18] hover:text-white focus-visible:ring-white/80'
                          : 'border border-white/45 bg-white/34 text-slate-900 hover:border-white/75 hover:bg-white/60 hover:text-slate-950 focus-visible:ring-slate-900/70'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{label}</span>
                    </span>
                    {keyHint && (
                      <span
                        className={`font-mono-tech shrink-0 text-[10px] ${
                          active
                            ? isDarkSky
                              ? 'text-slate-600'
                              : 'text-slate-300'
                            : isDarkSky
                              ? 'text-slate-300/75'
                              : 'text-slate-600'
                        }`}
                      >
                        {keyHint}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Compact Floating Translucent Liquid Glass Capsule */}
        <footer
          aria-label="Điều khiển nhiệm vụ và thông số bay"
          className={`${
            isDarkSky ? 'liquid-glass-bar-dark' : 'liquid-glass-bar'
          } flex w-full items-center justify-between gap-2 rounded-3xl px-2.5 py-2 sm:gap-3 sm:rounded-full sm:px-3.5`}
        >
          {/* Left Compact Telemetry Gauges (Speed & Altitude) */}
          <div className="hidden shrink-0 items-center gap-1.5 @3xl:flex">
            <CircularDialGauge
              label="TỐC ĐỘ"
              value={speedValue}
              unit={speedUnit}
              progress={speedProgress}
              arcColor={isDarkSky ? '#38bdf8' : '#0284c7'}
              needleColor={isDarkSky ? '#f43f5e' : '#dc2626'}
              unitClassName={isDarkSky ? 'text-sky-300' : 'text-sky-700'}
              valueClassName={isDarkSky ? 'text-white' : 'text-slate-950'}
              isDarkSky={isDarkSky}
              size={58}
            />
            <CircularDialGauge
              label="ĐỘ CAO"
              value={altValue}
              unit={altUnit}
              progress={altProgress}
              arcColor={isDarkSky ? '#34d399' : '#059669'}
              needleColor={isDarkSky ? '#6ee7b7' : '#dc2626'}
              unitClassName={isDarkSky ? 'text-emerald-300' : 'text-emerald-700'}
              valueClassName={isDarkSky ? 'text-white' : 'text-slate-950'}
              isDarkSky={isDarkSky}
              size={58}
            />
          </div>

          {/* Center Controls: Phase Popover + Camera Popover + Director + Playback */}
          <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-1.5">
            {/* Top Row: Two Sleek Popover Selectors + Director Pill */}
            <div className="flex max-w-full flex-wrap items-center justify-center gap-1.5">
              {/* Phase Selector Trigger */}
              <button
                type="button"
                onClick={() => {
                  rocketAudio.playUiClick();
                  setOpenPopover((prev) => (prev === 'phase' ? null : 'phase'));
                }}
                onPointerMove={handleSpecularMove}
                aria-expanded={openPopover === 'phase'}
                aria-haspopup="dialog"
                title="Chọn giai đoạn nhiệm vụ"
                className={`${
                  openPopover === 'phase' ? activePillClass : pillClass
                } liquid-glass-interactive h-7 max-w-[205px] px-2.5 text-[11px] font-semibold active:scale-[0.94] transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]`}
              >
                <Layers className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{currentPhaseLabel}</span>
                <ChevronUp
                  className={`h-3.5 w-3.5 shrink-0 transition-transform duration-200 ${
                    openPopover === 'phase' ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {/* Camera Selector Trigger */}
              <button
                type="button"
                onClick={() => {
                  rocketAudio.playUiClick();
                  setOpenPopover((prev) => (prev === 'camera' ? null : 'camera'));
                }}
                onPointerMove={handleSpecularMove}
                aria-expanded={openPopover === 'camera'}
                aria-haspopup="dialog"
                title="Chọn góc nhìn camera"
                className={`${
                  openPopover === 'camera' ? activePillClass : pillClass
                } liquid-glass-interactive h-7 px-2.5 text-[11px] font-semibold active:scale-[0.94] transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]`}
              >
                <ActiveCameraIcon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{activeCameraMeta.label}</span>
                <ChevronUp
                  className={`h-3.5 w-3.5 shrink-0 transition-transform duration-200 ${
                    openPopover === 'camera' ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {/* Compact Auto Director Toggle */}
              <button
                type="button"
                onClick={() => {
                  rocketAudio.playUiClick();
                  setVisuals({ autoDirector: !visuals.autoDirector });
                }}
                onPointerMove={handleSpecularMove}
                aria-pressed={visuals.autoDirector}
                title="Tự động chuyển góc máy theo từng pha bay"
                className={`${
                  visuals.autoDirector ? activePillClass : pillClass
                } liquid-glass-interactive h-7 px-2.5 text-[11px] font-semibold active:scale-[0.94] transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]`}
              >
                <Clapperboard className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden @md:inline">Đạo diễn</span>
              </button>
            </div>

            {/* Bottom Row: Compact Playback & Speed Controls */}
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              <div
                className={`flex shrink-0 items-center gap-0.5 rounded-full border p-0.5 ${
                  isDarkSky
                    ? 'border-white/18 bg-white/[0.08] shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]'
                    : 'border-white/48 bg-white/30 shadow-[inset_0_1px_0_rgba(255,255,255,0.68)]'
                }`}
              >
                <button
                  type="button"
                  onClick={handlePlayPause}
                  onPointerMove={handleSpecularMove}
                  aria-label={
                    isStandby
                      ? 'Bắt đầu phóng'
                      : snapshot.isRunning
                        ? 'Tạm dừng mô phỏng'
                        : 'Tiếp tục mô phỏng'
                  }
                  title={
                    isStandby
                      ? 'Bắt đầu phóng · Phím P'
                      : snapshot.isRunning
                        ? 'Tạm dừng · Phím P'
                        : 'Tiếp tục · Phím P'
                  }
                  className={`liquid-glass-interactive flex h-6 w-6 items-center justify-center rounded-full transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.94] focus-visible:outline-none focus-visible:ring-1 ${
                    isDarkSky
                      ? 'text-white hover:bg-white/20 focus-visible:ring-white/80'
                      : 'text-slate-950 hover:bg-white/50 focus-visible:ring-slate-900/70'
                  }`}
                >
                  {snapshot.isRunning && !isStandby ? (
                    <Pause className="h-3 w-3" />
                  ) : (
                    <Play className="h-3 w-3 translate-x-[0.5px]" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    rocketAudio.playUiClick();
                    onReset();
                  }}
                  onPointerMove={handleSpecularMove}
                  aria-label="Chạy lại kịch bản"
                  title="Chạy lại từ đầu · Phím R"
                  className={`liquid-glass-interactive flex h-6 w-6 items-center justify-center rounded-full transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.94] focus-visible:outline-none focus-visible:ring-1 ${
                    isDarkSky
                      ? 'text-slate-100/90 hover:bg-white/20 hover:text-white focus-visible:ring-white/80'
                      : 'text-slate-900 hover:bg-white/50 hover:text-slate-950 focus-visible:ring-slate-900/70'
                  }`}
                >
                  <RotateCcw className="h-3 w-3" />
                </button>

                <span
                  className={`mx-0.5 h-3 w-px ${
                    isDarkSky ? 'bg-white/22' : 'bg-slate-900/20'
                  }`}
                  aria-hidden="true"
                />

                <div
                  className="flex items-center gap-0.5"
                  role="group"
                  aria-label="Tốc độ mô phỏng"
                >
                  {TIME_SCALES.map((scale) => {
                    const active = Math.abs(visuals.timeScale - scale) < 0.05;
                    return (
                      <button
                        key={scale}
                        type="button"
                        onClick={() => {
                          rocketAudio.playUiClick();
                          onChangeTimeScale(scale);
                        }}
                        onPointerMove={handleSpecularMove}
                        className={`liquid-glass-interactive font-mono-tech h-6 rounded-full px-2 text-[10px] font-bold transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.94] focus-visible:outline-none focus-visible:ring-1 ${
                          active
                            ? isDarkSky
                              ? 'bg-white text-slate-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.98)] [text-shadow:none] focus-visible:ring-white/80'
                              : 'bg-slate-900 text-white shadow-[0_2px_8px_rgba(15,23,42,0.28)] focus-visible:ring-slate-900/70'
                            : isDarkSky
                              ? 'text-slate-100/90 hover:bg-white/18 hover:text-white focus-visible:ring-white/80'
                              : 'text-slate-900 hover:bg-white/48 hover:text-slate-950 focus-visible:ring-slate-900/70'
                        }`}
                      >
                        {scale}x
                      </button>
                    );
                  })}
                </div>
              </div>

              {showStarlink && (
                <div className={`${pillClass} h-7 px-2.5`}>
                  <Satellite className="h-3 w-3" />
                  <span className="font-mono-tech text-[11px] font-bold tabular-nums">
                    {snapshot.ship.deployedStarlinkCount}/{snapshot.ship.starlinks.length}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Right Compact Telemetry Gauges (G-Force + Raptor Dot-Matrix) */}
          <div className="hidden shrink-0 items-center gap-1.5 @3xl:flex">
            <div className="hidden @4xl:block">
              <CircularDialGauge
                label="G-FORCE"
                value={gForceValue}
                unit="G"
                progress={gForceProgress}
                arcColor={
                  isDarkSky
                    ? isHighG
                      ? '#ef4444'
                      : '#f59e0b'
                    : isHighG
                      ? '#dc2626'
                      : '#d97706'
                }
                needleColor={
                  isDarkSky
                    ? isHighG
                      ? '#f43f5e'
                      : '#fbbf24'
                    : '#dc2626'
                }
                unitClassName={
                  isDarkSky
                    ? isHighG
                      ? 'text-rose-300'
                      : 'text-amber-300'
                    : isHighG
                      ? 'text-red-700'
                      : 'text-amber-700'
                }
                valueClassName={
                  isDarkSky
                    ? isHighG
                      ? 'text-rose-100'
                      : 'text-white'
                    : isHighG
                      ? 'text-red-700'
                      : 'text-slate-950'
                }
                isDarkSky={isDarkSky}
                size={58}
              />
            </div>

            <RaptorEngineClusterGraphic
              focusVehicle={snapshot.focusVehicle}
              activeEngines={activeEngines}
              isDarkSky={isDarkSky}
            />
          </div>
        </footer>
      </div>
    </div>
  );
};

export default MissionTimelineBar;
