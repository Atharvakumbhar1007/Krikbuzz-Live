import type { ButtonHTMLAttributes, ReactNode } from 'react';
import styles from './Ui.module.css';

export type ButtonVariant = 'primary' | 'secondary' | 'ai' | 'ghost';
export type ButtonSize = 'md' | 'sm';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  children: ReactNode;
}

function getVariantClass(variant: ButtonVariant): string {
  switch (variant) {
    case 'primary':
      return styles.btnPrimary ?? '';
    case 'secondary':
      return styles.btnSecondary ?? '';
    case 'ai':
      return styles.btnAi ?? '';
    case 'ghost':
      return styles.btnGhost ?? '';
  }
}

export function Button({
  variant = 'secondary',
  size = 'md',
  type = 'button',
  className,
  children,
  ...rest
}: ButtonProps) {
  const classes = [
    styles.button ?? '',
    getVariantClass(variant),
    size === 'sm' ? (styles.btnSm ?? '') : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button type={type} className={classes} {...rest}>
      {children}
    </button>
  );
}
