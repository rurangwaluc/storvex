import Script from "next/script";
import "../index.css";

import PwaBoot from "../components/pwa/PwaBoot";

const themeInitializationScript = `
(function () {
  var savedTheme = null;

  try {
    savedTheme = localStorage.getItem("storvex-theme");
  } catch (error) {
    // Storage may be restricted; use system preference.
  }

  var prefersDark = false;

  try {
    prefersDark = window.matchMedia(
      "(prefers-color-scheme: dark)"
    ).matches;
  } catch (error) {
    // Fall back to light.
  }

  var theme =
    savedTheme === "light" || savedTheme === "dark"
      ? savedTheme
      : prefersDark ? "dark" : "light";

  var root = document.documentElement;

  root.setAttribute("data-theme", theme);
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;
})();
`;

export const metadata = {
  title: "Storvex | Control your business. Save time. Sell more.",
  description:
    "Storvex helps store owners track sales, stock, cash, staff activity, and branch performance with real-time clarity.",
  applicationName: "Storvex",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "Storvex",
    statusBarStyle: "black-translucent",
  },
  icons: {
    icon: [
      { url: "/favicon.ico" },
      { url: "/storvex_icon.webp", type: "image/webp" },
      { url: "/pwa-icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/pwa-icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/pwa-icon-192.png", sizes: "192x192", type: "image/png" }],
  },
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#06111F",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" suppressHydrationWarning data-scroll-behavior="smooth">

      <head />
      <body>
          <Script
                              id="storvex-theme-initialization"
                              strategy="beforeInteractive"
                              dangerouslySetInnerHTML={{ __html: themeInitializationScript }}
                            />

        <PwaBoot />
        {children}
      </body>
    </html>
  );
}
