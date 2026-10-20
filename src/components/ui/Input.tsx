import { InputHTMLAttributes } from 'react';

export function Input({ className = '', ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input 
      className={`w-full px-4 py-2 bg-[var(--bg-card)] border border-[var(--border-strong)] text-sm text-[var(--text-main)] focus:outline-none focus:border-blue-500 transition-colors ${className}`}
      {...props}
    />
  );
}
