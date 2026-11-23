import type { Metadata, Viewport } from 'next';

export const metadata: Metadata = {
  title: 'Aurivon Tracking',
  description: 'Sledování stavu zakázky v ateliéru Aurivon',
  icons: {
    icon: [
      { url: '/logo.webp', type: 'image/webp' },
      { url: '/favicon-32.webp', sizes: '32x32', type: 'image/webp' },
      { url: '/favicon-16.webp', sizes: '16x16', type: 'image/webp' },
    ],
    apple: [
      { url: '/favicon-180.webp', sizes: '180x180', type: 'image/webp' },
      { url: '/logo.webp', type: 'image/webp' },
    ],
    shortcut: '/logo.webp',
  },
};

export const viewport: Viewport = {
  themeColor: '#f1e9dc',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: 'cover',
};

export default function TrackLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <script
        dangerouslySetInnerHTML={{
          __html: `
            try {
              document.documentElement.classList.remove('dark');
              document.documentElement.style.backgroundColor = '#f1e9dc';
              if (document.body) document.body.style.backgroundColor = '#f1e9dc';
            } catch(e) {}
          `,
        }}
      />
      {children}
    </>
  );
}
