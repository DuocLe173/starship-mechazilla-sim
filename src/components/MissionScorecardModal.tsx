import React, { useEffect } from 'react';
import {
  X,
  RotateCcw,
  Award,
  AlertTriangle,
  Mountain,
  Gauge,
  Fuel,
  Crosshair,
} from 'lucide-react';
import type { MissionScorecardStats } from '../sim/types';
import { rocketAudio } from '../audio/rocketAudio';

export interface MissionScorecardModalProps {
  isOpen: boolean;
  stats: MissionScorecardStats;
  onReplay: () => void;
  onClose: () => void;
}

export const MissionScorecardModal: React.FC<MissionScorecardModalProps> = ({
  isOpen,
  stats,
  onReplay,
  onClose,
}) => {
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        rocketAudio.playUiClick();
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const isClean = stats.recoveredCleanly;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Bảng tổng kết thông số nhiệm vụ"
      onClick={() => {
        rocketAudio.playUiClick();
        onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm transition-opacity duration-200"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="liquid-glass-bar-dark relative w-full max-w-[440px] overflow-hidden rounded-3xl border border-white/24 p-5 text-slate-100 shadow-[0_24px_64px_rgba(0,0,0,0.62)]"
        style={{
          animation: 'glassPopIn 240ms cubic-bezier(0.22, 1, 0.36, 1) forwards',
        }}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-white/14 pb-3.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold tracking-wide ${
                  isClean
                    ? 'border-emerald-400/45 bg-emerald-500/20 text-emerald-200'
                    : 'border-amber-400/45 bg-amber-500/20 text-amber-200'
                }`}
              >
                {isClean ? (
                  <Award className="h-3 w-3 shrink-0" />
                ) : (
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                )}
                <span>{isClean ? 'Thu hồi đạt chuẩn' : 'Hoàn tất có lưu ý'}</span>
              </span>
            </div>
            <h2 className="font-display mt-2 text-base font-bold tracking-tight text-white">
              Tổng kết đo xa nhiệm vụ
            </h2>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-300">
              {stats.outcomeLabel}
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              rocketAudio.playUiClick();
              onClose();
            }}
            aria-label="Đóng bảng tổng kết"
            className="liquid-glass-pill-dark liquid-glass-interactive h-8 w-8 shrink-0 p-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Metrics Grid */}
        <div className="mt-4 grid grid-cols-2 gap-2.5">
          <div className="rounded-2xl border border-white/14 bg-white/[0.05] p-3">
            <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-slate-300">
              <Mountain className="h-3.5 w-3.5 text-sky-300" />
              <span>Độ cao cực đại</span>
            </div>
            <div className="font-mono-tech mt-1.5 text-lg font-bold text-white tabular-nums">
              {stats.maxAltitudeKm.toFixed(1)}{' '}
              <span className="text-xs font-semibold text-sky-300">km</span>
            </div>
          </div>

          <div className="rounded-2xl border border-white/14 bg-white/[0.05] p-3">
            <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-slate-300">
              <Gauge className="h-3.5 w-3.5 text-amber-300" />
              <span>Gia tốc cực đại</span>
            </div>
            <div className="font-mono-tech mt-1.5 text-lg font-bold text-white tabular-nums">
              {stats.peakGForce.toFixed(2)}{' '}
              <span className="text-xs font-semibold text-amber-300">G</span>
            </div>
          </div>

          <div className="rounded-2xl border border-white/14 bg-white/[0.05] p-3">
            <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-slate-300">
              <Fuel className="h-3.5 w-3.5 text-emerald-300" />
              <span>Nhiên liệu khi bắt</span>
            </div>
            <div className="mt-1.5 space-y-0.5 text-[11px]">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Tầng đẩy</span>
                <span className="font-mono-tech font-bold text-white tabular-nums">
                  {stats.boosterFuelAtCatchPct.toFixed(1)}%
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Tàu Ship</span>
                <span className="font-mono-tech font-bold text-white tabular-nums">
                  {stats.shipFuelAtCatchPct.toFixed(1)}%
                </span>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-white/14 bg-white/[0.05] p-3">
            <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-slate-300">
              <Crosshair className="h-3.5 w-3.5 text-violet-300" />
              <span>Sai số tâm kẹp</span>
            </div>
            <div className="mt-1.5 space-y-0.5 text-[11px]">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Tầng đẩy</span>
                <span className="font-mono-tech font-bold text-white tabular-nums">
                  {stats.boosterCatchErrorCm.toFixed(1)} cm
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Tàu Ship</span>
                <span className="font-mono-tech font-bold text-white tabular-nums">
                  {stats.shipCatchErrorCm.toFixed(1)} cm
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Single Action Footer */}
        <div className="mt-5 flex items-center justify-end border-t border-white/14 pt-3.5">
          <button
            type="button"
            onClick={() => {
              rocketAudio.playUiConfirm();
              onReplay();
            }}
            className="liquid-glass-active liquid-glass-interactive h-9 w-full px-4 text-xs font-bold"
          >
            <RotateCcw className="h-3.5 w-3.5 shrink-0" />
            <span>Phóng lại nhiệm vụ</span>
          </button>
        </div>
      </div>
    </div>
  );
};

export default MissionScorecardModal;
