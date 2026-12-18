import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    turbopackDetectGlobalVirtualStore: true,
  },
  // Loaded from node_modules at runtime instead of bundled into every route:
  // `pg` has optional native bindings, and unpdf ships a large PDF.js build.
  serverExternalPackages: ["pg", "unpdf"],
  poweredByHeader: false,
  // Keep the development indicator clear of the sidebar's platform status panel.
  devIndicators: { position: "bottom-right" },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
