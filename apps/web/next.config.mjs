/** @type {import('next').NextConfig} */
const nextConfig = {
  // Produces a minimal self-contained server bundle for the container image.
  output: process.env.NEXT_OUTPUT === 'standalone' ? 'standalone' : undefined,
  reactStrictMode: true,
  // `pg` reaches for node:fs and node:net at require time. Leaving it external
  // keeps webpack from trying to bundle it and preserves ordinary Node
  // resolution inside the standalone output.
  serverExternalPackages: ['pg'],
  poweredByHeader: false,
  outputFileTracingRoot: new URL('../../', import.meta.url).pathname,
};

// Server Actions are not used anywhere in this app: every mutation goes through
// the same /api/v1 route handlers that an API key or the MCP server would use,
// so there is one authorisation path rather than two.

export default nextConfig;
