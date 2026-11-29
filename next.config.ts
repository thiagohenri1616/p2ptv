import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  /* config options here */
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
  // undici (ProxyAgent do proxy de saída dos streams) não deve ser bundled
  serverExternalPackages: ["undici"],
};

export default nextConfig;
