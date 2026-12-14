import { resumableStorageUrl } from '../src/utils/resumableStorageUrl.js'

export function securityHeadersPlugin(supabaseUrl) {
  const backend = supabaseUrl ? new URL(supabaseUrl).origin : ''
  const storage = backend ? resumableStorageUrl(backend).origin : ''
  const socket = backend.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:')
  const policy = [
    "default-src 'self'",
    "base-uri 'none'",
    "object-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    "frame-src 'self' blob:",
    "worker-src 'self' blob:",
    ["connect-src 'self' https://api.jotform.com", ...new Set([backend, socket, storage].filter(Boolean)), 'https://mesonet.agron.iastate.edu', 'https://api.weather.gov', 'https://noaa-mrms-pds.s3.amazonaws.com'].join(' '),
    "form-action 'self'",
  ].join('; ')

  return {
    name: 'security-headers',
    apply: 'build',
    transformIndexHtml: {
      order: 'pre',
      handler() {
        return [
          { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' },
          { tag: 'meta', attrs: { name: 'referrer', content: 'no-referrer' }, injectTo: 'head-prepend' },
        ]
      },
    },
    generateBundle() {
      // GitHub Pages uses the HTML policy. Cloudflare Pages adds response-only directives.
      this.emitFile({
        type: 'asset',
        fileName: '_headers',
        source: [
          '/*',
          `  Content-Security-Policy: ${policy}; frame-ancestors 'none'`,
          '  X-Frame-Options: DENY',
          '  X-Content-Type-Options: nosniff',
          '  Referrer-Policy: no-referrer',
          '  Permissions-Policy: camera=(self), microphone=(), geolocation=()',
          '  Strict-Transport-Security: max-age=31536000',
          '',
        ].join('\n'),
      })
    },
  }
}
