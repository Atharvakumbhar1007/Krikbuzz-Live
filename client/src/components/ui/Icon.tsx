import type { SVGProps } from 'react';

export type IconName =
  | 'brand'
  | 'cricketBall'
  | 'sparkle'
  | 'live'
  | 'offline'
  | 'sync'
  | 'install'
  | 'trophy'
  | 'chat'
  | 'target'
  | 'eye'
  | 'eyeOff'
  | 'user'
  | 'check'
  | 'alert'
  | 'send'
  | 'refresh';

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'name'> {
  name: IconName;
  size?: number;
}

export function Icon({ name, size = 16, ...rest }: IconProps) {
  const baseProps: SVGProps<SVGSVGElement> = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.9,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
    ...rest,
  };

  switch (name) {
    case 'brand':
      return (
        <svg {...baseProps} viewBox="0 0 28 28">
          <rect x="2" y="2" width="24" height="24" rx="7" fill="#111E31" stroke="#26384F" strokeWidth="1.5" />
          <path d="M9.5 19.5V9.5M14 19.5V8.5M18.5 19.5V9.5" stroke="#F5F8FC" strokeWidth="1.75" />
          <path d="M8.5 9.2h11" stroke="#36E39A" strokeWidth="1.9" />
          <circle cx="19.8" cy="18.2" r="3.4" fill="#36E39A" stroke="#080F1C" strokeWidth="1.4" />
        </svg>
      );
    case 'cricketBall':
      return (
        <svg {...baseProps}>
          <circle cx="12" cy="12" r="9" />
          <path d="M7.5 4.8c2.6 3.8 2.6 10.6 0 14.4M16.5 4.8c-2.6 3.8-2.6 10.6 0 14.4" />
        </svg>
      );
    case 'sparkle':
      return (
        <svg {...baseProps}>
          <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" />
          <path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z" />
        </svg>
      );
    case 'live':
      return (
        <svg {...baseProps}>
          <circle cx="12" cy="12" r="2.3" fill="currentColor" stroke="none" />
          <path d="M7.8 16.2a6 6 0 0 1 0-8.4M16.2 7.8a6 6 0 0 1 0 8.4" />
          <path d="M5 19a10 10 0 0 1 0-14M19 5a10 10 0 0 1 0 14" />
        </svg>
      );
    case 'offline':
      return (
        <svg {...baseProps}>
          <path d="M3 3l18 18" />
          <path d="M16.7 16.7A6.5 6.5 0 0 1 6.2 9.4M9.5 6.4A6.5 6.5 0 0 1 18.5 14" />
        </svg>
      );
    case 'sync':
      return (
        <svg {...baseProps}>
          <path d="M20 7v5h-5" />
          <path d="M4 17v-5h5" />
          <path d="M5.6 9A7.5 7.5 0 0 1 19.5 11.5M18.4 15A7.5 7.5 0 0 1 4.5 12.5" />
        </svg>
      );
    case 'install':
      return (
        <svg {...baseProps}>
          <path d="M12 4v11" />
          <path d="M7.5 11.5L12 16l4.5-4.5" />
          <path d="M5 19h14" />
        </svg>
      );
    case 'trophy':
      return (
        <svg {...baseProps}>
          <path d="M7 4h10v5a5 5 0 0 1-10 0V4z" />
          <path d="M7 6H4.5a1.5 1.5 0 0 0 0 3H7M17 6h2.5a1.5 1.5 0 0 1 0 3H17" />
          <path d="M12 14v5M8.5 20h7" />
        </svg>
      );
    case 'chat':
      return (
        <svg {...baseProps}>
          <path d="M5 6.5h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H9l-4 3v-3a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z" />
        </svg>
      );
    case 'target':
      return (
        <svg {...baseProps}>
          <circle cx="12" cy="12" r="8.5" />
          <circle cx="12" cy="12" r="4.2" />
          <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'eye':
      return (
        <svg {...baseProps}>
          <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z" />
          <circle cx="12" cy="12" r="2.6" />
        </svg>
      );
    case 'eyeOff':
      return (
        <svg {...baseProps}>
          <path d="M3 3l18 18" />
          <path d="M10.6 6.2A9.8 9.8 0 0 1 12 6c6 0 9.5 6 9.5 6a16.7 16.7 0 0 1-3.2 3.9M6.2 8.2C3.9 10 2.5 12 2.5 12s3.5 6 9.5 6c1.7 0 3.2-.5 4.5-1.2" />
        </svg>
      );
    case 'user':
      return (
        <svg {...baseProps}>
          <circle cx="12" cy="8.5" r="3.5" />
          <path d="M5 19.5c1.5-3.3 4.2-4.8 7-4.8s5.5 1.5 7 4.8" />
        </svg>
      );
    case 'check':
      return (
        <svg {...baseProps}>
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      );
    case 'alert':
      return (
        <svg {...baseProps}>
          <path d="M12 4L3.5 19h17L12 4z" />
          <path d="M12 10v4.2M12 17h.01" />
        </svg>
      );
    case 'send':
      return (
        <svg {...baseProps}>
          <path d="M4 12l16-7-4 14-4-5-8-2z" />
        </svg>
      );
    case 'refresh':
      return (
        <svg {...baseProps}>
          <path d="M20 5v5h-5" />
          <path d="M19.2 14A7.5 7.5 0 1 1 17 7.2L20 10" />
        </svg>
      );
  }
}
