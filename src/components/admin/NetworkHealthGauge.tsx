import React from 'react';

interface NetworkHealthGaugeProps {
  active: number;
  total: number;
  size?: number;
  onDarkSurface?: boolean;
}

export const NetworkHealthGauge: React.FC<NetworkHealthGaugeProps> = ({
  active,
  total,
  size = 60,
  onDarkSurface = true,
}) => {
  const percentage = total > 0 ? Math.round((active / total) * 100) : 0;
  const strokeWidth = 6;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (percentage / 100) * circumference;

  let color = 'text-emerald-400';
  if (percentage < 50) color = 'text-rose-400';
  else if (percentage < 80) color = 'text-amber-400';

  return (
    <div
      role="progressbar"
      aria-label={`Network health: ${active} of ${total} peripherals online (${percentage}%)`}
      aria-valuenow={percentage}
      aria-valuemin={0}
      aria-valuemax={100}
      className="relative flex items-center justify-center"
      style={{ width: size, height: size }}
    >
      <svg className="transform -rotate-90 w-full h-full" aria-hidden="true">
        <circle
          className={onDarkSurface ? 'text-slate-700/70' : 'text-border'}
          strokeWidth={strokeWidth}
          stroke="currentColor"
          fill="transparent"
          r={radius}
          cx={size / 2}
          cy={size / 2}
        />
        <circle
          className={`${color} transition-all duration-500 ease-out`}
          strokeWidth={strokeWidth}
          strokeDasharray={circumference}
          strokeDashoffset={strokeDashoffset}
          strokeLinecap="round"
          stroke="currentColor"
          fill="transparent"
          r={radius}
          cx={size / 2}
          cy={size / 2}
        />
      </svg>
      <span
        className={`absolute text-[10px] font-bold font-mono tabular-nums ${
          onDarkSurface ? 'text-white' : 'text-text'
        }`}
      >
        {percentage}%
      </span>
    </div>
  );
};
