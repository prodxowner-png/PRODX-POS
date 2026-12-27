import React from 'react';

interface HardwareHealthChartProps {
  data: { idle: number; active: number; error: number };
}

export const HardwareHealthChart: React.FC<HardwareHealthChartProps & { theme?: 'light' | 'dark' }> = ({
  data,
  theme = 'dark',
}) => {
  const segments = [
    { name: 'Idle', value: Math.max(0, data.idle), color: '#10B981' },
    { name: 'Active', value: Math.max(0, data.active), color: '#6366F1' },
    { name: 'Error', value: Math.max(0, data.error), color: '#F43F5E' },
  ];
  const total = segments.reduce((sum, item) => sum + item.value, 0);
  const size = 200;
  const strokeWidth = 28;
  const radius = (size - strokeWidth) / 2 - 8;
  const circumference = 2 * Math.PI * radius;

  if (total === 0) {
    return (
      <div
        role="status"
        className="w-[200px] h-[200px] rounded-full border-2 border-dashed border-border flex items-center justify-center text-xs font-semibold text-brand-text-secondary text-center px-4"
      >
        No peripheral telemetry
      </div>
    );
  }

  let cumulativeOffset = 0;

  return (
    <div className="inline-flex flex-col items-center gap-3">
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label={`Hardware health distribution: ${data.active} active, ${data.idle} idle, ${data.error} error out of ${total} peripherals`}
      >
        <title>Hardware Health Distribution</title>
        <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
          {segments
            .filter((seg) => seg.value > 0)
            .map((seg) => {
              const fraction = seg.value / total;
              const dashLength = fraction * circumference;
              const dashOffset = -cumulativeOffset;
              cumulativeOffset += dashLength;
              return (
                <circle
                  key={seg.name}
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  fill="transparent"
                  stroke={seg.color}
                  strokeWidth={strokeWidth}
                  strokeDasharray={`${dashLength} ${circumference - dashLength}`}
                  strokeDashoffset={dashOffset}
                />
              );
            })}
        </g>
        <text
          x="50%"
          y="48%"
          textAnchor="middle"
          dominantBaseline="central"
          className="font-mono font-bold text-lg"
          fill={theme === 'dark' ? '#f2ede4' : '#20242b'}
        >
          {total}
        </text>
        <text
          x="50%"
          y="60%"
          textAnchor="middle"
          dominantBaseline="central"
          className="text-[10px] font-semibold uppercase"
          fill={theme === 'dark' ? '#b5bbc4' : '#5a616d'}
        >
          Devices
        </text>
      </svg>

      {/* Accessible text legend so status never relies solely on color */}
      <ul className="flex flex-wrap items-center justify-center gap-3 text-[11px] font-semibold text-text">
        {segments.map((seg) => (
          <li key={seg.name} className="inline-flex items-center gap-1.5">
            <span
              className="inline-block w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: seg.color }}
              aria-hidden="true"
            />
            <span>{seg.name}:</span>
            <span className="font-mono tabular-nums font-bold">{seg.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
};
