import type { NextConfig } from "next";

const supabaseHost = (() => {
  try {
    return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").hostname || "zsymxfommlxqqfywekuy.supabase.co";
  } catch {
    return "zsymxfommlxqqfywekuy.supabase.co";
  }
})();

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Shared code from the monorepo is TypeScript source, so Next compiles it.
  transpilePackages: ["@kwetuly/shared"],
  // Lets a phone on the same Wi-Fi open the dev server (http://<this computer's IP>:3000).
  allowedDevOrigins: ["192.168.1.131"],
  images: {
    // Stock photos (see src/lib/photos.ts) and guide photos stored in Supabase.
    // QA M1 (S6): optimised copies are kept at most an hour, like the photo files themselves.
    minimumCacheTTL: 3600,
    remotePatterns: [
      { protocol: "https", hostname: "images.unsplash.com" },
      // QA L8: the storage host comes from the project URL, so a test project works too.
      { protocol: "https", hostname: supabaseHost, pathname: "/storage/v1/object/public/**" },
    ],
  },
  experimental: {
    // Files (guide photos, ID scans, chat media) upload straight from the browser to Supabase
    // Storage; forms only send text, so this limit is just a safety margin.
    serverActions: { bodySizeLimit: "6mb" },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
