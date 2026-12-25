import type { Metadata, Viewport } from "next";
import dynamic from "next/dynamic";
import { Geist_Mono, Inter } from "next/font/google";

import "./globals.css";

// Behind the condition so the bundler drops it: a static import shipped 87 KB
// of dev toolbar to every visitor, even though it never rendered.
const DevToolbar =
  process.env.NODE_ENV === "development"
    ? dynamic(async () => {
        const { Agentation } = await import("agentation");
        return Agentation;
      })
    : null;

const inter = Inter({
  display: "swap",
  subsets: ["latin"],
  variable: "--font-inter",
});

const geistMono = Geist_Mono({
  display: "swap",
  subsets: ["latin"],
  variable: "--font-geist-mono",
});

const SITE_URL = "https://blode.co/moon";
// Sentence case, and led by the phrase people actually search ("moon phase
// tonight") rather than the product category. The old description ran to 164
// characters, past the point Google truncates it.
const TITLE = "Moon phase tonight: a 3D simulator for your location";
const DESCRIPTION =
  "See tonight’s moon phase, illumination and orientation in 3D for your exact location, then scrub up to two years either way. Free, no sign-up.";
const SOCIAL_DESCRIPTION =
  "The moon as it looks right now, from where you are standing. The phase isn’t animated, it’s computed from real orbital positions.";

export const metadata: Metadata = {
  // The zone URL, not the bare origin (Rule 11). Only correct because the card
  // is a generated `opengraph-image.tsx` route: Next does not prefix those with
  // `basePath`, so `metadataBase` supplies the prefix exactly once. Against the
  // static JPG this replaced, the two would have stacked into `/moon/moon/…`.
  metadataBase: new URL(SITE_URL),
  title: TITLE,
  description: DESCRIPTION,
  authors: [{ name: "Matthew Blode", url: "https://blode.co" }],
  creator: "Matthew Blode",
  // Absolute: a relative `/moon` would stack on zone `metadataBase`.
  alternates: { canonical: SITE_URL },
  // `max-image-preview` was already lifted; the snippet cap was not, and the
  // text cap is what AI surfaces read against when deciding how much of a page
  // they may quote. Nested under `googleBot` to match the other zones.
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
    "max-image-preview": "large",
  },
  openGraph: {
    type: "website",
    siteName: "Matthew Blode",
    locale: "en_US",
    url: SITE_URL,
    title: TITLE,
    description: SOCIAL_DESCRIPTION,
    // No `images` here: `app/opengraph-image.tsx` is the card. Next reuses it
    // for `twitter:image` too when there is no `twitter-image` file.
  },
  twitter: {
    card: "summary_large_image",
    site: "@mattblode",
    creator: "@mattblode",
    title: TITLE,
    description: SOCIAL_DESCRIPTION,
  },
  // Spelled with `/moon`: Next leaves icon URLs exactly as written, so without it
  // they resolve to blode.co's own icons rather than these.
  // File conventions also pick up favicon.ico / icon0.svg / icon1.png /
  // apple-icon.png from `app/`; this keeps the link tags explicit.
  icons: {
    icon: [
      { url: "/moon/icon0.svg", type: "image/svg+xml" },
      { url: "/moon/icon1.png", sizes: "96x96", type: "image/png" },
    ],
    apple: "/moon/apple-icon.png",
  },
  appleWebApp: {
    title: "Moon",
  },
};

export const viewport: Viewport = {
  colorScheme: "dark",
  themeColor: "#05060a",
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      className={`${inter.variable} ${geistMono.variable} dark h-full antialiased`}
      lang="en"
    >
      <body className="flex min-h-full flex-col">
        {children}
        {DevToolbar && <DevToolbar />}
      </body>
    </html>
  );
}
