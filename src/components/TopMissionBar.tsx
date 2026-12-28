import React, { useState } from 'react';
import {
  SlidersHorizontal,
  Activity,
  BookOpen,
  Rocket,
  Box,
  Volume2,
  VolumeX,
  Sun,
  Sunset,
  MoonStar,
} from 'lucide-react';
import {
  MISSION_PHASES,
  type SimSnapshot,
  type TimeOfDay,
} from '../sim/types';
import { rocketAudio } from '../audio/rocketAudio';
import { useSimStore } from '../store/useSimStore';

const TIME_OF_DAY_OPTIONS: Array<{
  id: TimeOfDay;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'dawn', label: 'Ban ngày', icon: Sun },
  { id: 'golden', label: 'Hoàng hôn', icon: Sunset },
  { id: 'night', label: 'Ban đêm', icon: MoonStar },
];

export interface TopMissionBarProps {
  snapshot: SimSnapshot;
  isControlOpen: boolean;
  isTelemetryOpen: boolean;
  onToggleControl: () => void;
  onToggleTelemetry: () => void;
  onOpenInspector: () => void;
  onOpenPrinciples: () => void;
}

function formatMissionClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `T+${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const TopMissionBar: React.FC<TopMissionBarProps> = ({
  snapshot,
  isControlOpen,
  isTelemetryOpen,
  onToggleControl,
  onToggleTelemetry,
  onOpenInspector,
  onOpenPrinciples,
}) => {
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() =>
    rocketAudio.isEnabled(),
  );
  const timeOfDay = useSimStore((s) => s.visuals.timeOfDay);
  const setVisuals = useSimStore((s) => s.setVisuals);

  const handleToggleSound = () => {
    const next = !soundEnabled;
    rocketAudio.unlock();
    rocketAudio.setEnabled(next);
    setSoundEnabled(next);
  };

  const currentPhaseMeta = MISSION_PHASES.find((p) => p.id === snapshot.phase);

  const isStandby = !snapshot.hasLaunched;
  const isAbort = snapshot.phase === 'ABORT_DIVERT';
  const isComplete = snapshot.phase === 'MISSION_COMPLETE';
  const isDarkSky = timeOfDay === 'night' || snapshot.atmosphereFactor < 0.35;

  let statusDotClass = isDarkSky ? 'bg-white/90' : 'bg-slate-900';
  let phaseTooltip = currentPhaseMeta
    ? currentPhaseMeta.title
    : 'Sẵn sàng trên bệ phóng Starbase';

  if (isStandby) {
    statusDotClass = isDarkSky ? 'bg-white/80' : 'bg-slate-800';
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

  const pillClass = isDarkSky ? 'liquid-glass-pill-dark' : 'liquid-glass-pill';
  const activePillClass = isDarkSky
    ? 'liquid-glass-active'
    : 'liquid-glass-active-light';

  return (
    <header
      aria-label="Thanh tiêu đề nhiệm vụ"
      className="@container pointer-events-none flex w-full justify-center px-2 pt-2.5 sm:px-3"
    >
      <div
        className={`${
          isDarkSky ? 'liquid-glass-bar-dark' : 'liquid-glass-bar'
        } pointer-events-auto flex h-10 w-fit max-w-[calc(100vw-16px)] items-center gap-1.5 rounded-full px-2 sm:gap-2.5 sm:px-2.5`}
      >
        {/* Left: Brand + Live Mission Clock */}
        <div className="flex min-w-0 shrink-0 items-center gap-1.5">
          <div className="flex shrink-0 items-center gap-1.5">
            <span
              className={`flex h-6 w-6 items-center justify-center rounded-full border ${
                isDarkSky
                  ? 'border-white/24 bg-white/10 text-sky-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.34)]'
                  : 'border-white/55 bg-white/38 text-sky-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.75)]'
              }`}
            >
              <Rocket className="h-3.5 w-3.5" />
            </span>
            <span
              className={`font-display hidden text-xs font-bold tracking-[0.14em] @sm:inline ${
                isDarkSky ? 'text-white' : 'text-slate-950'
              }`}
            >
              STARSHIP
            </span>
          </div>

          <div
            className={`font-mono-tech flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-bold tabular-nums ${
              isDarkSky
                ? 'border-white/20 bg-white/[0.1] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]'
                : 'border-white/50 bg-white/35 text-slate-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.7)]'
            }`}
            title={`Đồng hồ nhiệm vụ: ${phaseTooltip}`}
          >
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDotClass}`} />
            <span>{isStandby ? 'T-00:00' : formatMissionClock(snapshot.time)}</span>
          </div>
        </div>

        {/* Center: Compact Icon-Only Time-of-Day Segmented Pill */}
        <div
          className={`flex h-7 shrink-0 items-center gap-0.5 rounded-full border p-0.5 ${
            isDarkSky
              ? 'border-white/20 bg-white/[0.08] shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]'
              : 'border-white/48 bg-white/28 shadow-[inset_0_1px_0_rgba(255,255,255,0.65)]'
          }`}
          role="group"
          aria-label="Chọn thời điểm ánh sáng"
        >
          {TIME_OF_DAY_OPTIONS.map(({ id, label, icon: Icon }) => {
            const active = timeOfDay === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setVisuals({ timeOfDay: id })}
                aria-pressed={active}
                aria-label={label}
                title={label}
                className={`flex h-6 w-6 items-center justify-center rounded-full transition-all duration-200 ease-out active:scale-[0.94] focus-visible:outline-none focus-visible:ring-1 ${
                  active
                    ? isDarkSky
                      ? 'bg-white text-slate-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.98),0_2px_10px_rgba(255,255,255,0.28)] [text-shadow:none] focus-visible:ring-white/80'
                      : 'bg-slate-900 text-white shadow-[0_2px_10px_rgba(15,23,42,0.28)] focus-visible:ring-slate-900/70'
                    : isDarkSky
                      ? 'text-slate-100 hover:bg-white/[0.16] hover:text-white focus-visible:ring-white/80'
                      : 'text-slate-900 hover:bg-white/45 hover:text-slate-950 focus-visible:ring-slate-900/60'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
              </button>
            );
          })}
        </div>

        {/* Right: Compact Liquid Glass Tool Pills */}
        <nav aria-label="Công cụ chính" className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={handleToggleSound}
            aria-pressed={soundEnabled}
            aria-label="Bật/tắt âm thanh"
            title="Bật/tắt âm thanh"
            className={`${pillClass} ${soundEnabled ? '' : 'opacity-60'} h-7 w-7 justify-center p-0`}
          >
            {soundEnabled ? (
              <Volume2 className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <VolumeX className="h-3.5 w-3.5 shrink-0" />
            )}
          </button>

          <button
            type="button"
            onClick={onOpenInspector}
            title="Cấu tạo 3D chi tiết"
            className={`${pillClass} h-7 px-2.5 py-1 text-[11px] font-semibold`}
          >
            <Box className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden @2xl:inline">Cấu tạo 3D</span>
          </button>

          <button
            type="button"
            onClick={onToggleTelemetry}
            aria-pressed={isTelemetryOpen}
            title="Biểu đồ thông số bay"
            className={`${isTelemetryOpen ? activePillClass : pillClass} h-7 px-2.5 py-1 text-[11px] font-semibold`}
          >
            <Activity className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden @2xl:inline">Biểu đồ</span>
          </button>

          <button
            type="button"
            onClick={onToggleControl}
            aria-pressed={isControlOpen}
            title="Bảng điều khiển kịch bản và PID"
            className={`${isControlOpen ? activePillClass : pillClass} h-7 px-2.5 py-1 text-[11px] font-semibold`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden @2xl:inline">Điều khiển</span>
          </button>

          <button
            type="button"
            onClick={onOpenPrinciples}
            title="Nguyên lý vật lý và thuật toán"
            className={`${pillClass} h-7 px-2.5 py-1 text-[11px] font-semibold`}
          >
            <BookOpen className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden @2xl:inline">Nguyên lý</span>
          </button>
        </nav>
      </div>
    </header>
  );
};

export default TopMissionBar;
