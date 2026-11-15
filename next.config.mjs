/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: false,
  experimental: {
    serverActions: {
      bodySizeLimit: '500mb',
    },
  },
  async rewrites() {
    return {
      // Runtime uploads/exports are not served from public/ in production builds,
      // and should only be visible to their owner, so route them through the API.
      beforeFiles: [
        { source: '/uploads/:file', destination: '/api/media/uploads/:file' },
        { source: '/exports/:file', destination: '/api/media/exports/:file' },
      ],
    };
  },
};

export default nextConfig;
