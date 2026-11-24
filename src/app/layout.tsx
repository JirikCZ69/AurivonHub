import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { IOSPwaShield } from "@/components/IOSPwaShield";
import { OrientationGuard } from "@/components/OrientationGuard";

const inter = Inter({ subsets: ["latin", "latin-ext"] });

export const metadata: Metadata = {
  title: "Aurivon Hub",
  description: "Správa zakázek hodinářského ateliéru Aurivon",
  manifest: "/manifest.json?v=aurivon2026",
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
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Aurivon Hub",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: "#0a0f1d",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="cs" suppressHydrationWarning className="dark">
      <head>
        <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png?v=aurivon2026" />
        <link rel="icon" type="image/png" sizes="16x16" href="/favicon-16.png?v=aurivon2026" />
        <link rel="icon" href="/icon.png?v=aurivon2026" />
        <link rel="shortcut icon" href="/favicon.ico?v=aurivon2026" />
        <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png?v=aurivon2026" />
        <link rel="manifest" href="/manifest.json?v=aurivon2026" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta name="apple-mobile-web-app-title" content="Aurivon Hub" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="format-detection" content="telephone=no" />
        <meta name="color-scheme" content="dark" />
        <script
          dangerouslySetInnerHTML={{
            __html: `
              try {
                if (localStorage.theme === 'light') {
                  document.documentElement.classList.remove('dark');
                  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', 'light');
                } else {
                  document.documentElement.classList.add('dark');
                  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', 'dark');
                }
              } catch (_) {}
            `,
          }}
        />
      </head>
      <body className={`${inter.className} min-h-screen bg-[var(--bg-main)] text-[var(--text-main)] transition-colors duration-200 m-0 p-0`}>
        <IOSPwaShield />
        <OrientationGuard />
        {children}
        <div className="ambient-light" aria-hidden="true" />
      </body>
    </html>
  );
}
