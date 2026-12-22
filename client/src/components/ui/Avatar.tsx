import styles from './Ui.module.css';

export type AvatarSize = 'sm' | 'md' | 'lg';
export type AvatarTone = 'emerald' | 'amber' | 'cyan' | 'violet' | 'coral' | 'slate';

export interface AvatarProps {
  name: string;
  size?: AvatarSize | undefined;
  tone?: AvatarTone | undefined;
  className?: string | undefined;
}

function getSizeClass(size: AvatarSize): string {
  switch (size) {
    case 'sm':
      return styles.avatarSm ?? '';
    case 'md':
      return styles.avatarMd ?? '';
    case 'lg':
      return styles.avatarLg ?? '';
  }
}

const TONE_STYLES: Record<AvatarTone, { background: string; color: string }> = {
  emerald: { background: 'rgba(54, 227, 154, 0.16)', color: '#8ef5c7' },
  amber: { background: 'rgba(245, 158, 11, 0.18)', color: '#fcd34d' },
  cyan: { background: 'rgba(56, 189, 248, 0.18)', color: '#bae6fd' },
  violet: { background: 'rgba(167, 139, 250, 0.2)', color: '#ddd6fe' },
  coral: { background: 'rgba(251, 113, 133, 0.18)', color: '#fecdd3' },
  slate: { background: 'rgba(148, 163, 184, 0.18)', color: '#e2e8f0' },
};

const TONES: readonly AvatarTone[] = ['emerald', 'amber', 'cyan', 'violet', 'coral'];

function computeInitials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0);
  const first = words[0];
  const last = words[words.length - 1];
  if (!first || !last) return 'KB';
  if (words.length === 1) {
    return first.slice(0, 2).toUpperCase();
  }
  return `${first.charAt(0)}${last.charAt(0)}`.toUpperCase();
}

function hashTone(name: string): AvatarTone {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return TONES[hash % TONES.length] ?? 'slate';
}

export function Avatar({ name, size = 'md', tone, className }: AvatarProps) {
  const resolvedTone = tone ?? hashTone(name);
  const palette = TONE_STYLES[resolvedTone];

  return (
    <span
      className={[styles.avatar ?? '', getSizeClass(size), className ?? '']
        .filter(Boolean)
        .join(' ')}
      style={{ backgroundColor: palette.background, color: palette.color }}
      aria-hidden="true"
    >
      {computeInitials(name)}
    </span>
  );
}
