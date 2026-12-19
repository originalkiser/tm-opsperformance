import { fileURLToPath } from 'node:url'

// Only this dashboard branch's unconfigured Cloudflare Pages build gets the demo.
// No URL parameter, local preference, or runtime auth failure can select it.
export function dashboardPreviewEnabled(command, env, pages) {
  return command === 'build' && pages.CF_PAGES === '1' &&
    pages.CF_PAGES_BRANCH === 'feature/dashboard-performance-overview' &&
    !env.VITE_SUPABASE_URL && !env.VITE_SUPABASE_PUBLISHABLE_KEY && !env.VITE_SUPABASE_ANON_KEY
}

const path = name => fileURLToPath(new URL(name, import.meta.url))
const previewDirectory = path('./').replaceAll('\\', '/')
const policy = [
  "default-src 'none'", "base-uri 'none'", "connect-src 'none'", "form-action 'none'",
  "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:",
  "font-src 'self'", "manifest-src 'self'",
].join('; ')

// Check the resolved Rollup module graph, including lazy imports, on every build.
export function dashboardBoundary(preview) {
  return {
    name: 'dashboard-build-boundary',
    apply: 'build',
    generateBundle() {
      for (const id of this.getModuleIds()) {
        const source = id.replaceAll('\\', '/')
        if (preview && /\/(src\/(lib\/supabase\.js|App\.jsx|contexts\/AuthContext\.jsx)|node_modules\/@supabase\/)/.test(source)) {
          this.error('The dashboard preview cannot include the connected application.')
        }
        if (!preview && source.startsWith(previewDirectory)) {
          this.error('The connected application cannot include the dashboard preview.')
        }
      }
    },
  }
}

export function dashboardPreviewPlugin() {
  return {
    name: 'isolated-dashboard-preview',
    enforce: 'pre',
    config() {
      return { resolve: { alias: [
        { find: /^\.\.\/lib\/supabase(?:\.js)?$/, replacement: path('./data.js') },
        { find: /^\.\.\/contexts\/AuthContext(?:\.jsx)?$/, replacement: path('./account.jsx') },
        { find: /^\.\/(SettingsModal|HelpPanel)(?:\.jsx)?$/, replacement: path('./Unavailable.jsx') },
      ] } }
    },
    transform(code, id) {
      if (id.endsWith('/src/index.css')) return code.replace(/^@import .*fonts\.googleapis\.com.*$/gm, '')
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        return {
          html: html.replace('/src/main.jsx', '/preview/main.jsx').replace('<title>', '<title>Preview · '),
          tags: [
            { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' },
            { tag: 'meta', attrs: { name: 'robots', content: 'noindex,nofollow' }, injectTo: 'head-prepend' },
            { tag: 'meta', attrs: { name: 'referrer', content: 'no-referrer' }, injectTo: 'head-prepend' },
          ],
        }
      },
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: '_headers', source: [
        '/*', `  Content-Security-Policy: ${policy}; frame-ancestors 'none'`,
        '  X-Frame-Options: DENY', '  X-Content-Type-Options: nosniff', '  Referrer-Policy: no-referrer',
        '  Permissions-Policy: camera=(), microphone=(), geolocation=()',
        '  Strict-Transport-Security: max-age=31536000', '  X-Robots-Tag: noindex, nofollow', '',
      ].join('\n') })
    },
  }
}
