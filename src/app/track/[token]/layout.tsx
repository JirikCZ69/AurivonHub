import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Aurivon Tracking', description: 'Stav opravy vašich hodinek', manifest: null, appleWebApp: { title: 'Aurivon', capable: false }, robots: { index: false, follow: false } };

export default function TrackLayout({ children }: { children: React.ReactNode }) {
  return children;
}
