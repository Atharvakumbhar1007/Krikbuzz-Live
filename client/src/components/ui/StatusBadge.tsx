import type { ReactNode } from 'react';
import styles from './Ui.module.css';

export type BadgeTone = 'live' | 'ai' | 'warning' | 'danger' | 'info' | 'neutral';

export interface StatusBadgeProps {
  tone?: BadgeTone;
  children: ReactNode;
  className?: string;
}

function getToneClass(tone: BadgeTone): string {
  switch (tone) {
    case 'live':
      return styles.badgeLive ?? '';
    case 'ai':
      return styles.badgeAi ?? '';
    case 'warning':
      return styles.badgeWarning ?? '';
    case 'danger':
      return styles.badgeDanger ?? '';
    case 'info':
      return styles.badgeInfo ?? '';
    case 'neutral':
      return styles.badgeNeutral ?? '';
  }
}

export function StatusBadge({ tone = 'neutral', children, className }: StatusBadgeProps) {
  return (
    <span className={[styles.badge ?? '', getToneClass(tone), className ?? ''].filter(Boolean).join(' ')}>
      {children}
    </span>
  );
}
