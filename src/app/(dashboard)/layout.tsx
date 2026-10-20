export const dynamic = "force-dynamic";

import { Suspense } from 'react';
import { DashboardShell } from '@/components/DashboardShell';

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <Suspense fallback={<div className="h-screen w-screen bg-[var(--bg-main)]" />}>
      <DashboardShell>
        {children}
      </DashboardShell>
    </Suspense>
  );
}
