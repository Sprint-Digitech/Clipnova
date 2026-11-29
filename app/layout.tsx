import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Vocalix Studio - AI Captions for Short-Form Video",
  description: "Next-generation local AI video editor for auto-captions, word animations, and hook openers.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    // suppressHydrationWarning: browser extensions inject attributes into <html>/<body>
    // before React hydrates; it only silences attribute mismatches on these two tags.
    <html lang="en" className="dark" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Anton&family=Bebas+Neue&family=Inter:wght@400;500;600;700;800&family=Montserrat:wght@600;700;800;900&family=Outfit:wght@500;600;700;800&family=Permanent+Marker&family=Poppins:wght@700&family=Kanit:wght@700&family=Hind:wght@700&family=Archivo+Black&family=Bangers&family=Luckiest+Guy&family=Bungee&family=Righteous&family=Black+Ops+One&family=Titan+One&family=Alfa+Slab+One&family=Pacifico&family=Lobster&family=Press+Start+2P&display=swap"
          rel="stylesheet"
        />
      </head>
      <body suppressHydrationWarning className="min-h-screen bg-ink text-paper antialiased">
        {children}
      </body>
    </html>
  );
}
