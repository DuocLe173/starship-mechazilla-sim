import React, { useState } from 'react';
import {
  SlidersHorizontal,
  Activity,
  BookOpen,
  Rocket,
  Box,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  MISSION_PHASES,
  type SimSnapshot,
} from '../sim/types';
import { rocketAudio } from '../audio/rocketAudio';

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

  let statusDotClass = 'bg-white/90';
  let statusTextClass = 'text-neutral-200';
  let phaseTitle = currentPhaseMeta ? currentPhaseMeta.title : 'Sẵn sàng trên bệ phóng Starbase';

  if (isStandby) {
    statusDotClass = 'bg-white/75';
    phaseTitle = 'Sẵn sàng phóng tại Starbase';
  } else if (isAbort) {
    statusDotClass = 'bg-rose-400 animate-pulse';
    statusTextClass = 'text-rose-200';
    phaseTitle = 'Hủy bắt khẩn cấp, đang né tháp an toàn';
  } else if (isComplete) {
    statusDotClass = 'bg-emerald-400';
    statusTextClass = 'text-emerald-200';
    phaseTitle = 'Hoàn tất nhiệm vụ, thu hồi trọn vẹn';
  }

  return (
    <header
      aria-label="Thanh tiêu đề nhiệm vụ"
      className="flex h-11 w-full items-center justify-between gap-3 bg-gradient-to-b from-black/75 via-black/38 to-transparent px-4 sm:px-5"
    >
      {/* Left: Brand + Live Clock + Phase Title */}
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex shrink-0 items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-full border border-white/18 bg-white/[0.08] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] backdrop-blur-md">
            <Rocket className="h-3.5 w-3.5" />
          </span>
          <span className="font-display text-sm font-semibold tracking-[0.14em] text-white">
            STARSHIP
          </span>
        </div>

        <span className="hidden h-3.5 w-px bg-white/18 sm:block" aria-hidden="true" />

        <div
          className="font-mono-tech flex shrink-0 items-center gap-1.5 rounded-full border border-white/14 bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] backdrop-blur-md tabular-nums"
          title="Đồng hồ nhiệm vụ"
        >
          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDotClass}`} />
          <span>{isStandby ? 'T-00:00' : formatMissionClock(snapshot.time)}</span>
        </div>

        <span
          className={`hidden truncate text-xs font-medium tracking-tight md:block ${statusTextClass}`}
        >
          {phaseTitle}
        </span>
      </div>

      {/* Right: Sleek Tactile Aerospace Pill Buttons */}
      <nav aria-label="Công cụ chính" className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={handleToggleSound}
          aria-pressed={soundEnabled}
          aria-label={soundEnabled ? 'Tắt âm thanh động cơ' : 'Bật âm thanh động cơ'}
          title="Bật/tắt âm thanh"
          className={`${soundEnabled ? 'pill-btn' : 'pill-btn opacity-70'} h-8 px-2.5 text-xs font-medium`}
        >
          {soundEnabled ? (
            <Volume2 className="h-3.5 w-3.5" />
          ) : (
            <VolumeX className="h-3.5 w-3.5" />
          )}
          <span className="hidden xl:inline">Âm thanh</span>
        </button>

        <button
          type="button"
          onClick={onOpenInspector}
          title="Khảo sát 10 cụm cấu tạo 3D chi tiết"
          className="pill-btn h-8 px-3 text-xs font-medium"
        >
          <Box className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Cấu tạo 3D</span>
        </button>

        <button
          type="button"
          onClick={onToggleTelemetry}
          aria-pressed={isTelemetryOpen}
          title="Mở hoặc đóng biểu đồ thông số bay"
          className={`${isTelemetryOpen ? 'pill-btn-active' : 'pill-btn'} h-8 px-3 text-xs font-medium`}
        >
          <Activity className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Biểu đồ</span>
        </button>

        <button
          type="button"
          onClick={onToggleControl}
          aria-pressed={isControlOpen}
          title="Mở bảng điều khiển kịch bản, PID và hiển thị 3D"
          className={`${isControlOpen ? 'pill-btn-active' : 'pill-btn'} h-8 px-3 text-xs font-medium`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Điều khiển</span>
        </button>

        <button
          type="button"
          onClick={onOpenPrinciples}
          title="Xem nguyên lý vật lý và thuật toán điều khiển"
          className="pill-btn h-8 px-3 text-xs font-medium"
        >
          <BookOpen className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Nguyên lý</span>
        </button>
      </nav>
    </header>
  );
};

export default TopMissionBar;
