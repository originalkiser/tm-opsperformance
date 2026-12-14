import assert from 'node:assert/strict'
import test from 'node:test'
import { securityHeadersPlugin } from '../scripts/securityHeadersPlugin.js'

test('production policy permits current integrations on exact origins and keeps camera and PDF workflows', () => {
  const plugin = securityHeadersPlugin('https://synthetic.supabase.co')
  const [csp, referrer] = plugin.transformIndexHtml.handler()
  assert.equal(plugin.apply, 'build')
  assert.equal(csp.injectTo, 'head-prepend')
  assert.match(csp.attrs.content, /connect-src 'self' https:\/\/api\.jotform\.com https:\/\/synthetic\.supabase\.co wss:\/\/synthetic\.supabase\.co https:\/\/synthetic\.storage\.supabase\.co https:\/\/mesonet\.agron\.iastate\.edu https:\/\/api\.weather\.gov https:\/\/noaa-mrms-pds\.s3\.amazonaws\.com;/)
  assert.match(csp.attrs.content, /img-src 'self' data: blob:/)
  assert.match(csp.attrs.content, /frame-src 'self' blob:/)
  assert.match(csp.attrs.content, /script-src 'self';/)
  assert.doesNotMatch(csp.attrs.content, /frame-ancestors/)
  assert.equal(referrer.attrs.content, 'no-referrer')
  const assets = []
  plugin.generateBundle.call({ emitFile: asset => assets.push(asset) })
  assert.equal(assets[0].fileName, '_headers')
  assert.ok(assets[0].source.includes(`Content-Security-Policy: ${csp.attrs.content}; frame-ancestors 'none'`))
  assert.match(assets[0].source, /X-Frame-Options: DENY/)
  assert.match(assets[0].source, /camera=\(self\), microphone=\(\), geolocation=\(\)/)
})
