export type TeamAccent = 'amber' | 'cyan' | 'emerald' | 'violet';
export type TeamMotif = 'comet' | 'wave' | 'crest';

export interface TeamIdentity {
  name: string;
  shortCode: string;
  accent: TeamAccent;
  motif: TeamMotif;
  accentHex: string;
  softBg: string;
  borderHex: string;
}

const KNOWN_TEAMS: Record<string, Omit<TeamIdentity, 'name'>> = {
  'deccan comets': {
    shortCode: 'DC',
    accent: 'amber',
    motif: 'comet',
    accentHex: '#F59E0B',
    softBg: 'rgba(245, 158, 11, 0.14)',
    borderHex: 'rgba(245, 158, 11, 0.42)',
  },
  'coastal strikers': {
    shortCode: 'CS',
    accent: 'cyan',
    motif: 'wave',
    accentHex: '#38BDF8',
    softBg: 'rgba(56, 189, 248, 0.14)',
    borderHex: 'rgba(56, 189, 248, 0.42)',
  },
};

const FALLBACK_STYLES: readonly Omit<TeamIdentity, 'name' | 'shortCode' | 'motif'>[] = [
  {
    accent: 'emerald',
    accentHex: '#36E39A',
    softBg: 'rgba(54, 227, 154, 0.14)',
    borderHex: 'rgba(54, 227, 154, 0.4)',
  },
  {
    accent: 'violet',
    accentHex: '#A78BFA',
    softBg: 'rgba(167, 139, 250, 0.14)',
    borderHex: 'rgba(167, 139, 250, 0.4)',
  },
  {
    accent: 'amber',
    accentHex: '#F59E0B',
    softBg: 'rgba(245, 158, 11, 0.14)',
    borderHex: 'rgba(245, 158, 11, 0.4)',
  },
  {
    accent: 'cyan',
    accentHex: '#38BDF8',
    softBg: 'rgba(56, 189, 248, 0.14)',
    borderHex: 'rgba(56, 189, 248, 0.4)',
  },
];

export function computeTeamShortCode(teamName: string): string {
  const words = teamName
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0);
  const first = words[0];
  const second = words[1];
  if (!first) return 'TM';
  if (!second) {
    return first.slice(0, 2).toUpperCase();
  }
  return `${first.charAt(0)}${second.charAt(0)}`.toUpperCase();
}

export function getTeamIdentity(teamName: string): TeamIdentity {
  const normalized = teamName.trim().toLowerCase();
  const known = KNOWN_TEAMS[normalized];
  if (known) {
    return { name: teamName, ...known };
  }

  let hash = 0;
  for (let i = 0; i < normalized.length; i += 1) {
    hash = (hash * 31 + normalized.charCodeAt(i)) >>> 0;
  }
  const palette = FALLBACK_STYLES[hash % FALLBACK_STYLES.length] ?? {
    accent: 'emerald' as const,
    accentHex: '#36E39A',
    softBg: 'rgba(54, 227, 154, 0.14)',
    borderHex: 'rgba(54, 227, 154, 0.4)',
  };
  return {
    name: teamName,
    shortCode: computeTeamShortCode(teamName),
    motif: 'crest',
    ...palette,
  };
}
