import { ReactNode } from 'react';

type BadgeProps = {
  children: ReactNode;
  variant?: 'default' | 'success' | 'danger' | 'warning';
  className?: string;
};

export function Badge({ children, variant = 'default', className = '' }: BadgeProps) {
  const variants = {
    default: 'border-[var(--border-strong)] bg-[var(--bg-main)] text-[var(--text-main)]',
    success: 'border-emerald-500/50 text-emerald-400 bg-emerald-950/20',
    danger: 'border-red-500/50 text-red-400 bg-red-950/20',
    warning: 'border-orange-500/50 text-orange-400 bg-orange-950/20'
  };

  return (
    <span className={`text-[9px] uppercase tracking-[0.15em] border px-3 py-1.5 rounded-sm ${variants[variant]} ${className}`}>
      {children}
    </span>
  );
}
