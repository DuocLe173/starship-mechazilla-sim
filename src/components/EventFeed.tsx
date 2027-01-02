import React from 'react';
import type { SimEvent } from '../sim/types';

export interface EventFeedProps {
  events: SimEvent[];
}

const DOT_COLOR: Record<SimEvent['level'], string> = {
  info: 'bg-white/80',
  warn: 'bg-amber-400',
  success: 'bg-emerald-400',
  danger: 'bg-rose-400',
};

const TEXT_COLOR: Record<SimEvent['level'], string> = {
  info: 'text-neutral-100',
  warn: 'text-amber-200',
  success: 'text-emerald-200',
  danger: 'text-rose-200',
};

export const EventFeed: React.FC<EventFeedProps> = ({ events }) => {
  const latest = events.slice(-3);

  if (latest.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-label="Thông báo nhiệm vụ gần nhất"
      className="pointer-events-none fixed bottom-[104px] left-4 sm:left-[84px] z-20 flex w-[340px] max-w-[calc(100vw-32px)] sm:max-w-[calc(100vw-100px)] flex-col gap-1.5"
    >
      {latest.map((evt, idx) => {
        const isNewest = idx === latest.length - 1;
        return (
          <div
            key={`${evt.time}-${idx}-${evt.message.slice(0, 14)}`}
            className={`flex items-center gap-2 rounded-lg border border-white/15 bg-neutral-950/75 px-2.5 py-1.5 backdrop-blur-md transition-opacity ${
              isNewest ? 'opacity-100' : idx === latest.length - 2 ? 'opacity-75' : 'opacity-50'
            }`}
          >
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT_COLOR[evt.level]}`} />
            <span className="font-mono-tech shrink-0 text-[10px] text-neutral-400 tabular-nums">
              T+{evt.time.toFixed(1)}s
            </span>
            <span className={`truncate text-[11px] leading-snug ${TEXT_COLOR[evt.level]}`}>
              {evt.message}
            </span>
          </div>
        );
      })}
    </div>
  );
};

export default EventFeed;
