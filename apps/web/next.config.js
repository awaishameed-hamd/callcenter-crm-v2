/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  distDir: process.env.NEXT_DIST_DIR || '.next',   // deploy.sh builds beside the running site, then swaps
  transpilePackages: ['@crm/shared'],
  // "/" has no screen of its own. The session token lives in sessionStorage, which the
  // server cannot read, so AppLayout (client side) decides where a signed-in user goes.
  async redirects() {
    return [{ source: '/', destination: '/login', permanent: false }]
  },
}

module.exports = nextConfig
