import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Providers } from "@/components/layout/providers";

export const metadata: Metadata = {
  title: "OrbitSentry",
  applicationName: "OrbitSentry",
  description: "Discord community monitoring and account management with OrbitSentry.",
  icons: {
    icon: "/orbitsentry-logo.png?v=transparent-red",
    apple: "/orbitsentry-logo.png?v=transparent-red",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FAF9F6" },
    { media: "(prefers-color-scheme: dark)", color: "#262624" },
  ],
};

// Applies the saved appearance before first paint so a dark-theme preference does not flash light.
const appearanceScript = `try{var s=JSON.parse(localStorage.getItem("communeai:ui")||"{}"),d=document.documentElement;if(s.theme)d.dataset.theme=s.theme;if(s.density)d.dataset.density=s.density;if(s.reducedMotion)d.dataset.motion="reduced";}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: appearanceScript }} /></head>
      <body><Providers>{children}</Providers></body>
    </html>
  );
}
