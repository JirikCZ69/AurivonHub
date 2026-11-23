import type { Metadata, Viewport } from 'next';

export const metadata: Metadata = {
  title: 'Aurivon Tracking',
  description: 'Sledování stavu zakázky v ateliéru Aurivon',
  icons: {
    icon: [
      { url: '/icon.png', sizes: '32x32', type: 'image/png' },
      { url: '/favicon.ico' },
    ],
    apple: [
      { url: '/apple-icon.png', sizes: '180x180', type: 'image/png' },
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
