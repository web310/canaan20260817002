import React from 'react';

interface SnowflakeSpec {
  id: number;
  left: string;
  size: number;
  duration: string;
  delay: string;
  opacity: number;
  drift: string;
}

const SNOWFLAKES: SnowflakeSpec[] = [
  { id: 1, left: '3%', size: 5, duration: '15s', delay: '-2s', opacity: 0.48, drift: '18px' },
  { id: 2, left: '8%', size: 3, duration: '21s', delay: '-9s', opacity: 0.34, drift: '-14px' },
  { id: 3, left: '13%', size: 6, duration: '17s', delay: '-5s', opacity: 0.52, drift: '22px' },
  { id: 4, left: '18%', size: 4, duration: '19s', delay: '-11s', opacity: 0.38, drift: '-16px' },
  { id: 5, left: '23%', size: 5, duration: '14s', delay: '-4s', opacity: 0.44, drift: '15px' },
  { id: 6, left: '28%', size: 3, duration: '23s', delay: '-14s', opacity: 0.3, drift: '-12px' },
  { id: 7, left: '33%', size: 6, duration: '16s', delay: '-7s', opacity: 0.5, drift: '20px' },
  { id: 8, left: '38%', size: 4, duration: '20s', delay: '-1s', opacity: 0.36, drift: '-18px' },
  { id: 9, left: '44%', size: 5, duration: '15.5s', delay: '-10s', opacity: 0.45, drift: '16px' },
  { id: 10, left: '49%', size: 3, duration: '22s', delay: '-6s', opacity: 0.32, drift: '-14px' },
  { id: 11, left: '54%', size: 6, duration: '17.5s', delay: '-13s', opacity: 0.48, drift: '19px' },
  { id: 12, left: '60%', size: 4, duration: '19.5s', delay: '-3s', opacity: 0.38, drift: '-20px' },
  { id: 13, left: '65%', size: 5, duration: '14.5s', delay: '-8s', opacity: 0.46, drift: '14px' },
  { id: 14, left: '71%', size: 3, duration: '24s', delay: '-16s', opacity: 0.32, drift: '-15px' },
  { id: 15, left: '76%', size: 6, duration: '16.5s', delay: '-4.5s', opacity: 0.52, drift: '21px' },
  { id: 16, left: '81%', size: 4, duration: '18.5s', delay: '-12s', opacity: 0.38, drift: '-17px' },
  { id: 17, left: '87%', size: 5, duration: '15s', delay: '-6.5s', opacity: 0.45, drift: '15px' },
  { id: 18, left: '92%', size: 3, duration: '21.5s', delay: '-15s', opacity: 0.34, drift: '-12px' },
  { id: 19, left: '96%', size: 5, duration: '18s', delay: '-9.5s', opacity: 0.44, drift: '12px' },
  { id: 20, left: '41%', size: 4, duration: '16s', delay: '-12.5s', opacity: 0.4, drift: '14px' },
  { id: 21, left: '57%', size: 4, duration: '20.5s', delay: '-7.5s', opacity: 0.36, drift: '-16px' },
  { id: 22, left: '84%', size: 6, duration: '17s', delay: '-2.5s', opacity: 0.48, drift: '-19px' },
];

export const ChristmasBackdrop: React.FC = () => {
  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none z-20 overflow-hidden select-none"
    >
      <div className="absolute -top-32 left-1/2 -translate-x-1/2 w-[90vw] max-w-5xl h-64 bg-gradient-to-b from-amber-300/12 via-red-500/5 to-transparent blur-3xl" />

      {SNOWFLAKES.map((flake) => (
        <span
          key={flake.id}
          className="xmas-snowflake"
          style={
            {
              left: flake.left,
              width: `${flake.size}px`,
              height: `${flake.size}px`,
              opacity: flake.opacity,
              animationDuration: flake.duration,
              animationDelay: flake.delay,
              '--xmas-drift': flake.drift,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
};
