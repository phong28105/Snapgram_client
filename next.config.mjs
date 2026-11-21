const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8080'
const storageUrl = process.env.NEXT_PUBLIC_STORAGE_API_URL || 'http://localhost:9000'
const wsUrl = apiUrl.replace(/^http/, 'ws') // http→ws, https→wss
const devStorageFallback = process.env.NODE_ENV !== 'production' ? 'http://localhost:9000' : ''

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-eval' 'unsafe-inline' https://challenges.cloudflare.com https://static.cloudflareinsights.com",
              "frame-src 'self' https://challenges.cloudflare.com",
              `connect-src 'self' ${apiUrl} ${wsUrl} ${storageUrl} ${devStorageFallback} https://challenges.cloudflare.com https://cloudflareinsights.com https://api.giphy.com data: blob:`.replace(/\s+/g, ' '),
              `img-src 'self' data: blob: ${storageUrl} ${devStorageFallback} https:`.replace(/\s+/g, ' '),
              `media-src 'self' blob: data: ${storageUrl} ${devStorageFallback} https:`.replace(/\s+/g, ' '),
              "style-src 'self' 'unsafe-inline'",
              "font-src 'self' data:",
            ].join('; '),
          },
        ],
      },
    ]
  },
}

export default nextConfig
