const backend = process.env.BACKEND_URL ?? "http://localhost:4001";

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  distDir: process.env.NEXT_BUILD_DIR ?? ".next",
  // Proxy the API so the session cookie is first-party to the dashboard origin.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${backend}/api/:path*` }];
  },
};
export default nextConfig;
