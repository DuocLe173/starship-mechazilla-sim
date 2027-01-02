import React, { useLayoutEffect, useRef, useState } from 'react';
import {
  SlidersHorizontal,
  Rocket,
  Box,
  Volume2,
  VolumeX,
  Sun,
  Sunset,
  Moon,
  CloudLightning,
  ChevronRight,
  Thermometer,
} from 'lucide-react';
import {
  MISSION_PHASES,
  type SimSnapshot,
  type TimeOfDay,
} from '../sim/types';
import { rocketAudio } from '../audio/rocketAudio';
import { useSimStore } from '../store/useSimStore';

type ExtendedTimeOfDay = TimeOfDay | 'storm';

const TIME_OF_DAY_OPTIONS: Array<{
  id: ExtendedTimeOfDay;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'dawn', label: 'Ban ngày', icon: Sun },
  { id: 'golden', label: 'Hoàng hôn', icon: Sunset },
  { id: 'night', label: 'Ban đêm', icon: Moon },
  { id: 'storm', label: 'Mưa bão', icon: CloudLightning },
];

type NavItemId = 'inspector' | 'control' | 'thermal' | 'sound';

interface NavItemConfig {
  id: NavItemId;
  label: string;
  tooltip: string;
  icon: React.FC<{ className?: string }>;
  active?: boolean;
  muted?: boolean;
  badge?: string;
  onClick: () => void;
}

export interface TopMissionBarProps {
  snapshot: SimSnapshot;
  isControlOpen: boolean;
  onToggleControl: () => void;
  onOpenInspector: () => void;
}

function formatMissionClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `T+${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function handleSpecularMove(e: React.PointerEvent<HTMLElement>): void {
  const rect = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty('--mx', `${e.clientX - rect.left}px`);
  e.currentTarget.style.setProperty('--my', `${e.clientY - rect.top}px`);
}

export const TopMissionBar: React.FC<TopMissionBarProps> = ({
  snapshot,
  isControlOpen,
  onToggleControl,
  onOpenInspector,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [hoveredId, setHoveredId] = useState<NavItemId | null>(null);
  const [lens, setLens] = useState<{ y: number; h: number; visible: boolean }>({
    y: 0,
    h: 40,
    visible: false,
  });
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() =>
    rocketAudio.isEnabled(),
  );

  const itemRefs = useRef<Partial<Record<NavItemId, HTMLButtonElement | null>>>(
    {},
  );

  const timeOfDay = useSimStore((s) => s.visuals.timeOfDay);
  const thermalMode = useSimStore((s) => s.visuals.thermalMode);
  const setVisuals = useSimStore((s) => s.setVisuals);

  const handleToggleControl = () => {
    rocketAudio.playUiWhoosh();
    if (!isControlOpen) {
      setExpanded(false);
    }
    onToggleControl();
  };

  const handleToggleSound = () => {
    const next = !soundEnabled;
    rocketAudio.unlock();
    rocketAudio.setEnabled(next);
    setSoundEnabled(next);
    if (next) {
      rocketAudio.playUiConfirm();
    }
  };

  const handleCycleTimeOfDay = () => {
    const idx = TIME_OF_DAY_OPTIONS.findIndex((opt) => opt.id === timeOfDay);
    const next = TIME_OF_DAY_OPTIONS[(idx + 1) % TIME_OF_DAY_OPTIONS.length];
    if (next.id === 'storm' || timeOfDay === 'storm') {
      rocketAudio.playUiConfirm();
    } else {
      rocketAudio.playUiClick();
    }
    setVisuals({ timeOfDay: next.id as TimeOfDay });
  };

  const currentPhaseMeta = MISSION_PHASES.find((p) => p.id === snapshot.phase);
  const currentTimeOption =
    TIME_OF_DAY_OPTIONS.find((opt) => opt.id === timeOfDay) ??
    TIME_OF_DAY_OPTIONS[0];
  const CurrentTimeIcon = currentTimeOption.icon;

  const isStandby = !snapshot.hasLaunched;
  const isAbort = snapshot.phase === 'ABORT_DIVERT';
  const isComplete = snapshot.phase === 'MISSION_COMPLETE';
  const isDarkSky =
    timeOfDay === 'night' ||
    (timeOfDay as string) === 'storm' ||
    snapshot.atmosphereFactor < 0.35;

  let statusDotClass = isDarkSky ? 'bg-sky-300' : 'bg-slate-900';
  let phaseTooltip = currentPhaseMeta
    ? currentPhaseMeta.title
    : 'Sẵn sàng trên bệ phóng Starbase';

  if (isStandby) {
    statusDotClass = isDarkSky ? 'bg-white/85' : 'bg-slate-800';
    phaseTooltip = 'Sẵn sàng phóng tại Starbase';
  } else if (isAbort) {
    statusDotClass = isDarkSky
      ? 'bg-rose-400 animate-pulse'
      : 'bg-red-600 animate-pulse';
    phaseTooltip = 'Hủy bắt khẩn cấp, đang né tháp an toàn';
  } else if (isComplete) {
    statusDotClass = isDarkSky ? 'bg-emerald-400' : 'bg-emerald-600';
    phaseTooltip = 'Hoàn tất nhiệm vụ, thu hồi trọn vẹn';
  }

  const activeNavId: NavItemId | null = isControlOpen
    ? 'control'
    : thermalMode
      ? 'thermal'
      : null;

  const targetLensId = hoveredId ?? activeNavId;

  useLayoutEffect(() => {
    if (!targetLensId) {
      setLens((prev) => (prev.visible ? { ...prev, visible: false } : prev));
      return;
    }

    const el = itemRefs.current[targetLensId];
    if (!el) return;

    setLens({
      y: el.offsetTop,
      h: el.offsetHeight,
      visible: true,
    });
  }, [targetLensId, expanded]);

  const navItems: NavItemConfig[] = [
    {
      id: 'inspector',
      label: 'Cấu tạo 3D',
      tooltip: 'Cấu tạo 3D chi tiết',
      icon: Box,
      onClick: () => {
        rocketAudio.playUiWhoosh();
        onOpenInspector();
      },
    },
    {
      id: 'control',
      label: 'Kỹ thuật & PID',
      tooltip: 'Kỹ thuật, biểu đồ và PID',
      icon: SlidersHorizontal,
      active: isControlOpen,
      onClick: handleToggleControl,
    },
    {
      id: 'thermal',
      label: 'Hồng ngoại',
      tooltip: thermalMode
        ? 'Hồng ngoại FLIR: Đang bật'
        : 'Chế độ tầm nhìn hồng ngoại',
      icon: Thermometer,
      active: thermalMode,
      badge: thermalMode ? 'FLIR' : undefined,
      onClick: () => {
        rocketAudio.playUiConfirm();
        setVisuals({ thermalMode: !thermalMode });
      },
    },
    {
      id: 'sound',
      label: 'Âm thanh',
      tooltip: soundEnabled ? 'Âm thanh: Đang bật' : 'Âm thanh: Đã tắt',
      icon: soundEnabled ? Volume2 : VolumeX,
      muted: !soundEnabled,
      badge: soundEnabled ? 'Bật' : 'Tắt',
      onClick: handleToggleSound,
    },
  ];

  const missionClockText = isStandby
    ? 'T-00:06'
    : snapshot.phase === 'PAD_IGNITION' && snapshot.countdownSec < -0.05
      ? `T-${Math.abs(snapshot.countdownSec).toFixed(1).padStart(4, '0')}s`
      : formatMissionClock(snapshot.time);

  const tooltipClass = isDarkSky
    ? 'liquid-glass-tooltip-dark'
    : 'liquid-glass-tooltip';

  return (
    <aside
      aria-label="Thanh điều hướng nhiệm vụ Starship"
      className={`${
        isDarkSky ? 'liquid-glass-bar-dark' : 'liquid-glass-bar'
      } fixed top-1/2 left-4 z-30 flex -translate-y-1/2 flex-col rounded-[28px] py-2.5 transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
        expanded ? 'w-[216px]' : 'w-[56px]'
      }`}
    >
      {/* Elastic Expand / Collapse Rim Badge Toggle */}
      <button
        type="button"
        onClick={() => {
          rocketAudio.playUiClick();
          setExpanded((prev) => !prev);
        }}
        onPointerMove={handleSpecularMove}
        aria-expanded={expanded}
        aria-label={expanded ? 'Thu gọn thanh bên' : 'Mở rộng thanh bên'}
        title={expanded ? 'Thu gọn thanh bên' : 'Mở rộng thanh bên'}
        className={`liquid-glass-interactive absolute top-4 -right-3 z-40 flex h-6 w-6 items-center justify-center rounded-full border backdrop-blur-xl transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.94] focus-visible:outline-none focus-visible:ring-2 ${
          isDarkSky
            ? 'border-white/30 bg-slate-900/80 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.42),0_4px_14px_rgba(0,0,0,0.45)] hover:border-white/55 hover:bg-slate-800/90 focus-visible:ring-white/80'
            : 'border-white/75 bg-white/70 text-slate-900 shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_4px_14px_rgba(15,23,42,0.18)] hover:border-white hover:bg-white/90 focus-visible:ring-slate-900/70'
        }`}
      >
        <ChevronRight
          className={`h-3.5 w-3.5 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            expanded ? 'rotate-180' : 'rotate-0'
          }`}
        />
      </button>

      {/* Header: Starship Emblem, Status Dot & Live Mission Clock */}
      <div className="group relative px-2 pb-2">
        <div
          className={`flex items-center ${
            expanded ? 'gap-2.5 px-1' : 'flex-col justify-center gap-1.5'
          }`}
        >
          <span
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-colors duration-200 ${
              isDarkSky
                ? 'border-white/24 bg-white/12 text-sky-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.36)]'
                : 'border-white/65 bg-white/45 text-sky-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.85)]'
            }`}
          >
            <Rocket className="h-4 w-4" />
          </span>

          {expanded ? (
            <div className="min-w-0 flex-1 overflow-hidden">
              <div
                className={`font-display truncate text-xs font-bold tracking-[0.14em] ${
                  isDarkSky ? 'text-white' : 'text-slate-950'
                }`}
              >
                STARSHIP
              </div>
              <div
                className={`font-mono-tech mt-0.5 flex items-center gap-1.5 text-[11px] font-bold tabular-nums ${
                  isDarkSky ? 'text-slate-200' : 'text-slate-800'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDotClass}`}
                />
                <span className="truncate">{missionClockText}</span>
              </div>
            </div>
          ) : (
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDotClass}`}
              aria-hidden="true"
            />
          )}
        </div>

        {/* Floating Glass Tooltip for Header when Collapsed */}
        {!expanded && (
          <div
            role="tooltip"
            className={`${tooltipClass} pointer-events-none absolute top-1/2 left-[66px] z-50 -translate-y-1/2 translate-x-[-4px] rounded-xl px-3 py-1.5 whitespace-nowrap opacity-0 transition-all duration-200 ease-out group-hover:translate-x-0 group-hover:opacity-100`}
          >
            <div className="flex items-center gap-2">
              <span className="font-display text-[11px] font-bold tracking-[0.12em]">
                STARSHIP
              </span>
              <span className="font-mono-tech text-[11px] font-bold tabular-nums opacity-90">
                {missionClockText}
              </span>
            </div>
            <div className="mt-0.5 text-[10px] opacity-75">{phaseTooltip}</div>
          </div>
        )}
      </div>

      {/* Subtle Hairline Divider */}
      <div
        className={`mx-3 mb-2 h-px ${
          isDarkSky ? 'bg-white/14' : 'bg-slate-900/12'
        }`}
      />

      {/* Vertical Navigation Items with Sliding Liquid Glass Highlight Lens */}
      <nav
        aria-label="Công cụ chính"
        className="relative flex flex-col gap-1 px-1"
        onMouseLeave={() => setHoveredId(null)}
      >
        {/* Animated Sliding Liquid Glass Lens */}
        <div
          aria-hidden="true"
          className={
            isDarkSky ? 'liquid-glass-lens-dark' : 'liquid-glass-lens'
          }
          style={{
            position: 'absolute',
            top: 0,
            left: 4,
            right: 4,
            pointerEvents: 'none',
            transform: `translateY(${lens.y}px)`,
            height: `${lens.h}px`,
            opacity: lens.visible ? 1 : 0,
            transition:
              'transform 280ms cubic-bezier(0.22, 1, 0.36, 1), height 220ms ease, opacity 180ms ease',
          }}
        />

        {navItems.map((item) => {
          const Icon = item.icon;
          const isTarget = targetLensId === item.id;
          return (
            <button
              key={item.id}
              ref={(el) => {
                itemRefs.current[item.id] = el;
              }}
              type="button"
              onClick={item.onClick}
              onPointerMove={handleSpecularMove}
              onMouseEnter={() => setHoveredId(item.id)}
              onFocus={() => setHoveredId(item.id)}
              onBlur={() => setHoveredId(null)}
              aria-pressed={item.active}
              aria-label={item.label}
              className={`liquid-glass-interactive group relative z-10 flex h-10 w-full items-center rounded-2xl transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.94] focus-visible:outline-none ${
                expanded ? 'gap-2.5 px-3' : 'justify-center px-0'
              } ${
                item.muted ? 'opacity-65 hover:opacity-100' : ''
              } ${
                isDarkSky
                  ? item.active || isTarget
                    ? 'text-white'
                    : 'text-slate-200/90'
                  : item.active || isTarget
                    ? 'text-slate-950'
                    : 'text-slate-800'
              }`}
            >
              <span className="relative flex h-5 w-5 shrink-0 items-center justify-center">
                <Icon className="h-[18px] w-[18px] shrink-0" />
                {item.active && !expanded && (
                  <span
                    className={`absolute -top-0.5 -right-0.5 h-1.5 w-1.5 rounded-full ${
                      isDarkSky
                        ? 'bg-sky-300 shadow-[0_0_6px_rgba(125,211,252,0.9)]'
                        : 'bg-sky-600 shadow-[0_0_6px_rgba(2,132,199,0.75)]'
                    }`}
                  />
                )}
              </span>

              {expanded && (
                <div className="flex min-w-0 flex-1 items-center justify-between gap-2 overflow-hidden">
                  <span className="truncate text-[12px] font-semibold">
                    {item.label}
                  </span>
                  {item.active && (
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        isDarkSky
                          ? 'bg-sky-300 shadow-[0_0_6px_rgba(125,211,252,0.9)]'
                          : 'bg-sky-600 shadow-[0_0_6px_rgba(2,132,199,0.75)]'
                      }`}
                    />
                  )}
                  {item.badge && (
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                        isDarkSky
                          ? 'bg-white/12 text-slate-200'
                          : 'bg-slate-900/10 text-slate-800'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </div>
              )}

              {/* Floating Liquid Glass Tooltip when Collapsed */}
              {!expanded && (
                <span
                  role="tooltip"
                  className={`${tooltipClass} pointer-events-none absolute top-1/2 left-[62px] z-50 -translate-y-1/2 translate-x-[-4px] rounded-full px-3 py-1 text-[11px] font-semibold whitespace-nowrap opacity-0 transition-all duration-200 ease-out group-hover:translate-x-0 group-hover:opacity-100`}
                >
                  {item.tooltip}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Subtle Hairline Divider */}
      <div
        className={`mx-3 my-2 h-px ${
          isDarkSky ? 'bg-white/14' : 'bg-slate-900/12'
        }`}
      />

      {/* Bottom Time & Weather Section */}
      <div className="px-2">
        {expanded ? (
          <div
            className={`grid grid-cols-4 gap-1 rounded-2xl border p-1 ${
              isDarkSky
                ? 'border-white/18 bg-white/[0.08] shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]'
                : 'border-white/55 bg-white/32 shadow-[inset_0_1px_0_rgba(255,255,255,0.75)]'
            }`}
            role="group"
            aria-label="Chọn thời điểm và thời tiết"
          >
            {TIME_OF_DAY_OPTIONS.map(({ id, label, icon: Icon }) => {
              const active = timeOfDay === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    if (id === 'storm' || timeOfDay === 'storm') {
                      rocketAudio.playUiConfirm();
                    } else {
                      rocketAudio.playUiClick();
                    }
                    setVisuals({ timeOfDay: id as TimeOfDay });
                  }}
                  onPointerMove={handleSpecularMove}
                  aria-pressed={active}
                  aria-label={label}
                  title={label}
                  className={`liquid-glass-interactive flex h-8 flex-col items-center justify-center rounded-xl transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.94] focus-visible:outline-none focus-visible:ring-1 ${
                    active
                      ? isDarkSky
                        ? 'bg-white text-slate-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.98),0_2px_10px_rgba(255,255,255,0.28)] [text-shadow:none] focus-visible:ring-white/80'
                        : 'bg-slate-900 text-white shadow-[0_2px_10px_rgba(15,23,42,0.28)] focus-visible:ring-slate-900/70'
                      : isDarkSky
                        ? 'text-slate-100 hover:bg-white/[0.16] hover:text-white focus-visible:ring-white/80'
                        : 'text-slate-900 hover:bg-white/50 hover:text-slate-950 focus-visible:ring-slate-900/60'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                </button>
              );
            })}
          </div>
        ) : (
          <div className="group relative flex justify-center">
            <button
              type="button"
              onClick={handleCycleTimeOfDay}
              onPointerMove={handleSpecularMove}
              aria-label={`Đổi thời điểm và thời tiết (hiện tại: ${currentTimeOption.label})`}
              className={`liquid-glass-interactive flex h-10 w-10 items-center justify-center rounded-full border transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.94] focus-visible:outline-none focus-visible:ring-2 ${
                isDarkSky
                  ? 'border-white/22 bg-white/12 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.34)] hover:border-white/45 hover:bg-white/22 focus-visible:ring-white/80'
                  : 'border-white/65 bg-white/42 text-slate-900 shadow-[inset_0_1px_0_rgba(255,255,255,0.85)] hover:border-white hover:bg-white/65 focus-visible:ring-slate-900/70'
              }`}
            >
              <CurrentTimeIcon className="h-[18px] w-[18px] shrink-0" />
            </button>

            <span
              role="tooltip"
              className={`${tooltipClass} pointer-events-none absolute top-1/2 left-[58px] z-50 -translate-y-1/2 translate-x-[-4px] rounded-full px-3 py-1 text-[11px] font-semibold whitespace-nowrap opacity-0 transition-all duration-200 ease-out group-hover:translate-x-0 group-hover:opacity-100`}
            >
              Thời tiết: {currentTimeOption.label}
            </span>
          </div>
        )}
      </div>
    </aside>
  );
};

export default TopMissionBar;
