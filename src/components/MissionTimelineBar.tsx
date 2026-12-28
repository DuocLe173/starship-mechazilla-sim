import React, { useMemo } from 'react';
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

const TIME_SCALES = [0.5, 1, 2] as const;

const CAMERA_ITEMS: Array<{
  mode: CameraMode;
  label: string;
  keyHint: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { mode: 'overview', label: 'Tổng quát', keyHint: '1', icon: Globe },
  { mode: 'chopsticks', label: 'Cánh tay', keyHint: '2', icon: Crosshair },
  { mode: 'booster_onboard', label: 'Thân tàu', keyHint: '3', icon: Video },
  { mode: 'flap_cam', label: 'Cánh tà', keyHint: '4', icon: Wind },
  { mode: 'tower_top', label: 'Đỉnh tháp', keyHint: '5', icon: TowerControl },
  { mode: 'return_cam', label: 'Trở về', keyHint: '6', icon: ArrowDownToLine },
  { mode: 'free', label: 'Tự do', keyHint: '7', icon: Orbit },
];

function getPhaseOrder(phase: MissionPhase): number {
  if (phase === 'MISSION_COMPLETE') return 11;
  const found = MISSION_PHASES.find((p) => p.id === phase);
  return found ? found.order : 0;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/**
 * SpaceX broadcast circular SVG arc dial gauge (240 deg sweep)
 */
const CircularDialGauge: React.FC<{
  label: string;
  value: string;
  unit: string;
  progress: number;
  size?: number;
}> = ({ label, value, unit, progress, size = 76 }) => {
  const r = 30;
  const cx = 38;
  const cy = 38;
  const circumference = 2 * Math.PI * r;
  const sweepFraction = 240 / 360;
  const arcLength = circumference * sweepFraction;
  const filledLength = arcLength * clamp01(progress);

  return (
    <div
      className="relative flex shrink-0 flex-col items-center justify-center"
      style={{ width: size, height: size }}
    >
      <svg
        viewBox="0 0 76 76"
        className="h-full w-full"
        aria-label={`${label}: ${value} ${unit}`}
      >
        <circle
          cx={cx}
          cy={cy}
          r={r}
          fill="none"
          stroke="rgba(255,255,255,0.14)"
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeDasharray={`${arcLength} ${circumference}`}
          transform={`rotate(150 ${cx} ${cy})`}
        />
        <circle
          cx={cx}
          cy={cy}
          r={r}
          fill="none"
          stroke="#ffffff"
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeDasharray={`${filledLength} ${circumference}`}
          transform={`rotate(150 ${cx} ${cy})`}
          style={{ transition: 'stroke-dasharray 140ms linear' }}
        />
      </svg>

      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center pt-1">
        <span className="text-[8px] font-medium tracking-wider text-neutral-400 uppercase">
          {label}
        </span>
        <span className="font-mono-tech text-[13px] leading-tight font-semibold text-white tabular-nums">
          {value}
        </span>
        <span className="font-mono-tech text-[9px] leading-none text-neutral-400">
          {unit}
        </span>
      </div>
    </div>
  );
};

/**
 * Live 2D Vehicle Attitude Silhouette rotating smoothly with live pitch
 */
const VehicleAttitudeIndicator: React.FC<{
  focusVehicle: ActiveFocusVehicle;
  pitchRad: number;
}> = ({ focusVehicle, pitchRad }) => {
  const pitchDeg = (-pitchRad * 180) / Math.PI;
  const displayDeg = Math.round(Math.abs((pitchRad * 180) / Math.PI));

  return (
    <div
      className="relative flex h-[72px] w-[62px] shrink-0 flex-col items-center justify-center rounded-2xl border border-white/14 bg-white/[0.04] shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]"
      title={`Góc nghiêng thân tàu: ${displayDeg}°`}
    >
      <svg viewBox="0 0 48 56" className="h-12 w-10 overflow-visible">
        <line
          x1="6"
          y1="28"
          x2="42"
          y2="28"
          stroke="rgba(255,255,255,0.14)"
          strokeWidth="0.75"
          strokeDasharray="2 2"
        />
        <g transform={`rotate(${pitchDeg.toFixed(1)} 24 28)`}>
          {focusVehicle === 'STACK' && (
            <>
              <path
                d="M24 5 C21.5 9 20.5 14 20.5 18 L20.5 25 L27.5 25 L27.5 18 C27.5 14 26.5 9 24 5 Z"
                fill="#f8fafc"
              />
              <polygon points="20.5,10 18.2,14 20.5,14" fill="#cbd5e1" />
              <polygon points="27.5,10 29.8,14 27.5,14" fill="#cbd5e1" />
              <polygon points="20.5,20 17.8,24.5 20.5,24.5" fill="#cbd5e1" />
              <polygon points="27.5,20 30.2,24.5 27.5,24.5" fill="#cbd5e1" />
              <rect x="20.5" y="26" width="7" height="23" rx="0.8" fill="#d4d4d8" />
              <rect x="17.8" y="27.5" width="2.4" height="2" fill="#a3a3a3" />
              <rect x="27.8" y="27.5" width="2.4" height="2" fill="#a3a3a3" />
            </>
          )}

          {focusVehicle === 'BOOSTER' && (
            <>
              <rect x="20" y="9" width="8" height="38" rx="1" fill="#e5e5e5" />
              <rect x="20" y="9" width="8" height="3.2" fill="#737373" />
              <rect x="16.5" y="13" width="3" height="2.6" fill="#a3a3a3" />
              <rect x="28.5" y="13" width="3" height="2.6" fill="#a3a3a3" />
              <rect x="21" y="47" width="6" height="2" fill="#a3a3a3" />
            </>
          )}

          {focusVehicle === 'SHIP' && (
            <>
              <path
                d="M24 8 C20.5 13 19.5 20 19.5 26 L19.5 46 L28.5 46 L28.5 26 C28.5 20 27.5 13 24 8 Z"
                fill="#f8fafc"
              />
              <polygon points="19.5,15 16,21 19.5,21.5" fill="#d4d4d8" />
              <polygon points="28.5,15 32,21 28.5,21.5" fill="#d4d4d8" />
              <polygon points="19.5,35 15,45 19.5,45.5" fill="#d4d4d8" />
              <polygon points="28.5,35 33,45 28.5,45.5" fill="#d4d4d8" />
            </>
          )}
        </g>
      </svg>
      <span className="font-mono-tech -mt-1 text-[9px] text-neutral-300 tabular-nums">
        {displayDeg}°
      </span>
    </div>
  );
};

/**
 * SpaceX circular dot-matrix Raptor engine cluster graphic (33 Booster / 6 Ship)
 */
const RaptorEngineClusterGraphic: React.FC<{
  focusVehicle: ActiveFocusVehicle;
  activeEngines: number;
}> = ({ focusVehicle, activeEngines }) => {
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
      className="flex shrink-0 items-center gap-2 rounded-2xl border border-white/14 bg-white/[0.04] px-2.5 py-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]"
      title={`Cụm động cơ Raptor: ${activeEngines}/${totalEngines} đang hoạt động`}
    >
      <svg viewBox="0 0 60 60" className="h-[60px] w-[60px]">
        <circle
          cx="30"
          cy="30"
          r="26"
          fill="rgba(255,255,255,0.02)"
          stroke="rgba(255,255,255,0.16)"
          strokeWidth="1"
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
                      r={radius + 2}
                      fill="rgba(196, 181, 253, 0.35)"
                    />
                  )}
                  <circle
                    cx={dot.x}
                    cy={dot.y}
                    r={radius}
                    fill={lit ? '#ffffff' : '#262626'}
                    stroke={lit ? '#ddd6fe' : 'rgba(255,255,255,0.18)'}
                    strokeWidth="0.8"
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
                      r={radius + 1.5}
                      fill="rgba(196, 181, 253, 0.35)"
                    />
                  )}
                  <circle
                    cx={dot.x}
                    cy={dot.y}
                    r={radius}
                    fill={lit ? '#ffffff' : '#262626'}
                    stroke={lit ? '#ddd6fe' : 'rgba(255,255,255,0.16)'}
                    strokeWidth="0.6"
                  />
                </g>
              );
            })}
      </svg>

      <div className="hidden flex-col justify-center sm:flex">
        <span className="text-[9px] font-medium tracking-wider text-neutral-400 uppercase">
          {isShip ? 'Starship' : 'Super Heavy'}
        </span>
        <span className="font-mono-tech text-xs font-semibold text-white tabular-nums">
          {activeEngines}/{totalEngines}
        </span>
        <span className="text-[9px] text-neutral-400">Raptor</span>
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
  const activeOrder = getPhaseOrder(snapshot.phase);
  const isStandby = !snapshot.hasLaunched;

  const activeEngines =
    snapshot.focusVehicle === 'SHIP'
      ? snapshot.ship.activeEngines
      : snapshot.booster.activeEngines;

  const activePitch =
    snapshot.focusVehicle === 'SHIP'
      ? snapshot.ship.pitch
      : snapshot.booster.pitch;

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

  const showStarlink =
    snapshot.phase === 'ORBIT_STARLINK' || snapshot.ship.deployedStarlinkCount > 0;

  const handleLaunchClick = () => {
    rocketAudio.unlock();
    onLaunch();
  };

  const handlePlayPause = () => {
    rocketAudio.unlock();
    if (isStandby) {
      onLaunch();
    } else {
      onToggleRun();
    }
  };

  return (
    <div className="relative w-full">
      {/* Pre-Launch Standby Liquid Glass Launch Pill (Bottom-Right Corner) */}
      {isStandby && (
        <div className="pointer-events-none absolute right-5 bottom-full z-20 mb-4 flex justify-end">
          <button
            type="button"
            onClick={handleLaunchClick}
            className="liquid-glass-cta pointer-events-auto inline-flex items-center gap-2.5 rounded-full px-6 py-2.5 text-xs font-bold tracking-[0.12em] text-white uppercase transition-all duration-200 ease-out hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.94] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
          >
            <Rocket className="relative z-10 h-4 w-4 drop-shadow-[0_1px_4px_rgba(0,0,0,0.4)]" />
            <span className="relative z-10">Bắt đầu phóng</span>
          </button>
        </div>
      )}

      {/* Clean SpaceX Broadcast Bottom Bar */}
      <footer
        aria-label="Dòng thời gian nhiệm vụ và thông số bay"
        className="w-full border-t border-white/12 bg-gradient-to-t from-black/88 via-neutral-950/78 to-neutral-950/55 px-3 py-2 backdrop-blur-xl sm:px-5"
      >
        <div className="flex items-center justify-between gap-3">
          {/* Left Gauge Cluster: Speed & Altitude */}
          <div className="hidden shrink-0 items-center gap-1.5 md:flex">
            <CircularDialGauge
              label="TỐC ĐỘ"
              value={speedValue}
              unit={speedUnit}
              progress={speedProgress}
            />
            <CircularDialGauge
              label="ĐỘ CAO"
              value={altValue}
              unit={altUnit}
              progress={altProgress}
            />
          </div>

          {/* Center: 10-Phase Timeline + Compact Playback & 7-Camera Pill Row */}
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            {/* 10-Phase Interactive Mission Timeline */}
            <div className="relative flex items-center justify-between gap-1">
              <div
                className="pointer-events-none absolute top-1/2 right-2 left-2 h-px -translate-y-1/2 bg-white/14"
                aria-hidden="true"
              />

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
                      onJumpPhase(phase.id);
                    }}
                    title={`${num}. ${phase.title}`}
                    className={`group relative z-10 flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] transition-all duration-200 ease-out active:scale-[0.94] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/60 ${
                      isCurrent
                        ? 'border-white bg-white text-neutral-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_2px_10px_rgba(255,255,255,0.22)]'
                        : isCompleted
                          ? 'border-white/25 bg-neutral-950/90 text-neutral-200 hover:-translate-y-[0.5px] hover:border-white/45 hover:text-white'
                          : 'border-white/14 bg-neutral-950/80 text-neutral-400 hover:-translate-y-[0.5px] hover:border-white/30 hover:text-neutral-200'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        isCurrent
                          ? 'bg-neutral-950'
                          : isCompleted
                            ? 'bg-white/75'
                            : 'bg-neutral-600 group-hover:bg-neutral-400'
                      }`}
                    />
                    <span className="font-mono-tech font-medium tabular-nums">{num}</span>
                    <span
                      className={`max-w-[96px] truncate ${
                        isCurrent ? 'inline font-semibold text-neutral-950' : 'hidden 2xl:inline'
                      }`}
                    >
                      {phase.shortLabel}
                    </span>

                    {!isCurrent && (
                      <span className="pointer-events-none absolute bottom-full left-1/2 mb-2 -translate-x-1/2 whitespace-nowrap rounded-full border border-white/18 bg-neutral-950/95 px-2.5 py-1 text-[11px] text-neutral-100 opacity-0 shadow-lg transition-opacity duration-150 group-hover:opacity-100 2xl:hidden">
                        {num} · {phase.shortLabel}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Compact Playback (Play/Pause, Reset, Speed) + 7-Camera Pill Switcher */}
            <div className="flex flex-wrap items-center justify-center gap-2">
              {/* Playback & Speed Pill Dock */}
              <div className="pill-dock flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={handlePlayPause}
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
                  className="flex h-7 w-7 items-center justify-center rounded-full text-white transition-all duration-200 ease-out hover:bg-white/14 active:scale-[0.92] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/60"
                >
                  {snapshot.isRunning && !isStandby ? (
                    <Pause className="h-3.5 w-3.5" />
                  ) : (
                    <Play className="h-3.5 w-3.5 translate-x-[0.5px]" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={onReset}
                  aria-label="Chạy lại kịch bản"
                  title="Chạy lại từ đầu · Phím R"
                  className="flex h-7 w-7 items-center justify-center rounded-full text-neutral-300 transition-all duration-200 ease-out hover:bg-white/14 hover:text-white active:scale-[0.92] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/60"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>

                <span className="mx-0.5 h-3.5 w-px bg-white/14" aria-hidden="true" />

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
                        onClick={() => onChangeTimeScale(scale)}
                        className={`font-mono-tech h-7 rounded-full px-2 text-[11px] font-medium transition-all duration-200 ease-out active:scale-[0.94] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/60 ${
                          active
                            ? 'bg-white text-neutral-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]'
                            : 'text-neutral-300 hover:bg-white/12 hover:text-white'
                        }`}
                      >
                        {scale}x
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 7-Camera Tactile Pill Switcher */}
              <div
                className="pill-dock flex items-center gap-0.5"
                role="group"
                aria-label="Chuyển góc nhìn camera"
              >
                {CAMERA_ITEMS.map(({ mode, label, keyHint, icon: Icon }) => {
                  const active = cameraMode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => onChangeCamera(mode)}
                      title={`Phím ${keyHint}: ${label}`}
                      className={`flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition-all duration-200 ease-out active:scale-[0.94] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/60 ${
                        active
                          ? 'bg-white text-neutral-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_2px_10px_rgba(255,255,255,0.2)]'
                          : 'text-neutral-300 hover:bg-white/12 hover:text-white'
                      }`}
                    >
                      <Icon className="h-3 w-3 shrink-0" />
                      <span className="hidden lg:inline">{label}</span>
                    </button>
                  );
                })}
              </div>

              {showStarlink && (
                <div className="pill-btn h-8 px-2.5 text-white">
                  <Satellite className="h-3 w-3" />
                  <span className="font-mono-tech text-[11px] font-semibold tabular-nums">
                    {snapshot.ship.deployedStarlinkCount}/{snapshot.ship.starlinks.length}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Right SpaceX Flight-Status Cluster: Attitude + G-Force + Raptor Dot-Matrix */}
          <div className="hidden shrink-0 items-center gap-2 lg:flex">
            <VehicleAttitudeIndicator
              focusVehicle={snapshot.focusVehicle}
              pitchRad={activePitch}
            />

            <CircularDialGauge
              label="G-FORCE"
              value={gForceValue}
              unit="G"
              progress={gForceProgress}
              size={72}
            />

            <RaptorEngineClusterGraphic
              focusVehicle={snapshot.focusVehicle}
              activeEngines={activeEngines}
            />
          </div>
        </div>
      </footer>
    </div>
  );
};

export default MissionTimelineBar;
