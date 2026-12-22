import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon';
import styles from './Ui.module.css';

export interface EmptyStateProps {
  title: string;
  description: string;
  icon?: IconName;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({
  title,
  description,
  icon = 'cricketBall',
  action,
  className,
}: EmptyStateProps) {
  return (
    <div className={[styles.emptyState, className ?? ''].filter(Boolean).join(' ')}>
      <div className={styles.emptyStateHeader}>
        <span className={styles.emptyStateIcon}>
          <Icon name={icon} size={17} />
        </span>
        <span>{title}</span>
      </div>
      <p className={styles.emptyStateBody}>{description}</p>
      {action ? <div>{action}</div> : null}
    </div>
  );
}
