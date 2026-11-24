import type { Metadata, Viewport } from 'next';

export const metadata: Metadata = {
  title: 'Aurivon Tracking',
  description: 'Sledování stavu zakázky v ateliéru Aurivon',
  icons: {
    icon: [
      { url: '/favicon-32.png?v=aurivon2026', sizes: '32x32', type: 'image/png' },
      { url: '/favicon-16.png?v=aurivon2026', sizes: '16x16', type: 'image/png' },
      { url: '/icon.png?v=aurivon2026', sizes: '32x32', type: 'image/png' },
      { url: '/favicon.ico?v=aurivon2026' },
    ],
    apple: [
      { url: '/apple-touch-icon.png?v=aurivon2026', sizes: '180x180', type: 'image/png' },
    ],
    shortcut: [
      { url: '/favicon-32.png?v=aurivon2026', type: 'image/png' },
    ],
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
      <style>{`
        html, body {
          position: static !important;
          inset: auto !important;
          width: 100% !important;
          height: auto !important;
          min-height: 100% !important;
          overflow-y: auto !important;
          overflow-x: hidden !important;
          -webkit-overflow-scrolling: touch !important;
          background-color: #f1e9dc !important;
          overscroll-behavior-y: auto !important;
          touch-action: pan-y !important;
        }
      `}</style>
      <script
        dangerouslySetInnerHTML={{
          __html: `
            try {
              document.documentElement.classList.remove('dark');
              document.documentElement.style.backgroundColor = '#f1e9dc';
              document.documentElement.style.position = 'static';
              document.documentElement.style.overflowY = 'auto';
              document.documentElement.style.height = 'auto';
              if (document.body) {
                document.body.style.backgroundColor = '#f1e9dc';
                document.body.style.position = 'static';
                document.body.style.overflowY = 'auto';
                document.body.style.height = 'auto';
              }
            } catch(e) {}
          `,
        }}
      />
      {children}
    </>
  );
}
