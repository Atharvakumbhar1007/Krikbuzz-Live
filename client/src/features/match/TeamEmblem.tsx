import { getTeamIdentity } from './teamIdentity';

export interface TeamEmblemProps {
  teamName: string;
  size?: number;
}

export function TeamEmblem({ teamName, size = 38 }: TeamEmblemProps) {
  const identity = getTeamIdentity(teamName);

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      aria-hidden="true"
      focusable="false"
      style={{ flexShrink: 0, display: 'block' }}
    >
      <rect
        x="1"
        y="1"
        width="34"
        height="34"
        rx="10"
        fill={identity.softBg}
        stroke={identity.borderHex}
        strokeWidth="1.35"
      />
      {identity.motif === 'comet' && (
        <>
          <path
            d="M8.5 23.5L19.5 12.5M11.5 25.5L21 16"
            stroke={identity.accentHex}
            strokeOpacity="0.65"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
          <circle cx="24" cy="12" r="4.3" fill={identity.accentHex} />
        </>
      )}
      {identity.motif === 'wave' && (
        <>
          <path
            d="M7 15.5c2.5-2.6 5.2-2.6 7.7 0s5.2 2.6 7.7 0 4.5-2.2 6.6-.4"
            fill="none"
            stroke={identity.accentHex}
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path
            d="M7 21.5c2.5-2.3 5.2-2.3 7.7 0s5.2 2.3 7.7 0 4.5-1.9 6.6-.3"
            fill="none"
            stroke={identity.accentHex}
            strokeOpacity="0.7"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </>
      )}
      {identity.motif === 'crest' && (
        <text
          x="18"
          y="22"
          textAnchor="middle"
          fill={identity.accentHex}
          fontSize="12"
          fontWeight="800"
          fontFamily="var(--font-sans)"
        >
          {identity.shortCode}
        </text>
      )}
    </svg>
  );
}
