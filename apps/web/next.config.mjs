const isM6Development =
  process.env.NODE_ENV === "development" &&
  process.env.STORVEX_M6_WEB === "true";

const nextConfig = {
  ...(isM6Development
    ? { distDir: ".next-m6" }
    : {}),

  reactStrictMode: true,
  poweredByHeader: false,

  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders(),
      },
      {
        source: "/app/:path*",
        headers: privateRouteHeaders(),
      },
      ...[
        "/login",
        "/signup",
        "/verify-otp",
        "/confirm-signup",
        "/owner-payment",
        "/forgot-password",
        "/reset-password",
        "/renew",
        "/offline",
      ].map((source) => ({
        source,
        headers: privateRouteHeaders(),
      })),
      {
        source: "/marketplace/account/:path*",
        headers: privateRouteHeaders(),
      },
      {
        source: "/marketplace/orders/:path*",
        headers: trackingRouteHeaders(),
      },
      {
        source: "/manifest.webmanifest",
        headers: [
          {
            key: "Content-Type",
            value: "application/manifest+json; charset=utf-8",
          },
          {
            key: "Cache-Control",
            value: "public, max-age=0, must-revalidate",
          },
        ],
      },
      {
        source: "/sw.js",
        headers: [
          {
            key: "Content-Type",
            value: "application/javascript; charset=utf-8",
          },
          {
            key: "Cache-Control",
            value: "public, max-age=0, must-revalidate",
          },
          {
            key: "Service-Worker-Allowed",
            value: "/",
          },
        ],
      },
      {
        source: "/pwa-icon-:size.png",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      {
        source: "/pwa-maskable-icon-512.png",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
    ];
  },

  async redirects() {
    return [
      {
        source: "/manifest.json",
        destination: "/manifest.webmanifest",
        permanent: true,
      },
    ];
  },
};

function securityHeaders() {
  const isDevelopment =
    process.env.NODE_ENV === "development";

  const scriptSources = [
    "'self'",
    "'unsafe-inline'",
    "https://connect.facebook.net",
    ...(isDevelopment
      ? [
          "'unsafe-eval'",
          "https://checkout.flutterwave.com",
        ]
      : []),
  ].join(" ");

  const connectSources = [
    "'self'",
    "https:",
    "wss:",
    ...(isM6Development
      ? [
          "http://localhost:5109",
          "http://127.0.0.1:5109",
          "http://localhost:3001",
          "http://127.0.0.1:3001",
          "ws://localhost:3001",
          "ws://127.0.0.1:3001",
        ]
      : []),
    ...(isDevelopment
      ? [
          "http://localhost:5000",
          "http://127.0.0.1:5000",
          "http://localhost:3000",
          "http://127.0.0.1:3000",
          "ws://localhost:5000",
          "ws://127.0.0.1:5000",
          "ws://localhost:3000",
          "ws://127.0.0.1:3000",
        ]
      : []),
  ].join(" ");

  const frameSources = [
    "'self'",
    ...(isDevelopment
      ? [
          "http://localhost:5000",
          "http://127.0.0.1:5000",
          "https://checkout.flutterwave.com",
          "https://checkout-v2.dev-flutterwave.com",
          "https://checkout-v3.flutterwave.com",
        ]
      : []),
  ]
    .filter(Boolean)
    .join(" ");

  const contentSecurityPolicy = [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    `script-src ${scriptSources}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    `img-src 'self' data: blob: https:${isDevelopment ? " http://127.0.0.1:4569 http://localhost:4569" : ""}`,
    `connect-src ${connectSources}`,
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "media-src 'self' blob: https:",
    `frame-src ${frameSources}`,
    ...(!isDevelopment
      ? ["upgrade-insecure-requests"]
      : []),
  ].join("; ");

  return [
    {
      key: "Content-Security-Policy",
      value: contentSecurityPolicy,
    },
    {
      key: "X-Frame-Options",
      value: "DENY",
    },
    {
      key: "X-Content-Type-Options",
      value: "nosniff",
    },
    {
      key: "Referrer-Policy",
      value: "strict-origin-when-cross-origin",
    },
    {
      key: "Permissions-Policy",
      value: [
        "camera=()",
        "microphone=()",
        "geolocation=()",
        "payment=()",
        "usb=()",
        "browsing-topics=()",
      ].join(", "),
    },
  ];
}

function privateRouteHeaders() {
  return [
    {
      key: "X-Robots-Tag",
      value: "noindex, nofollow, noarchive",
    },
  ];
}

function trackingRouteHeaders() {
  return [
    ...privateRouteHeaders(),
    {
      key: "Referrer-Policy",
      value: "no-referrer",
    },
    {
      key: "Cache-Control",
      value: "private, no-store",
    },
  ];
}

export default nextConfig;
