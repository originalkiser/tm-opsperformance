import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import { UPDATE_PARAM, hasUpdateWork, isUpdateScreen, loadedUpdate, updateUrl, withUpdateWork } from '../src/utils/applicationUpdate.js'

const source = readFileSync(new URL('../src/hooks/useVersionCheck.js', import.meta.url), 'utf8')
  .replace(/^import .+$/gm, '')
  .replace('export function useVersionCheck', 'function useVersionCheck')
  .replace('import.meta.env.BASE_URL', '"/tm-opsperformance/"')
  .replace('import.meta.env.DEV', 'false')

function mount({ build = '100', marker = '', path = '/reports', hidden = false, offline = false } = {}) {
  let now = 0
  const window = new EventTarget()
  const document = Object.assign(new EventTarget(), { hidden, report: 'sites', blocked: false })
  document.querySelector = selector => selector === '[data-update-block]'
    ? document.blocked
    : selector === '[data-update-safe-view]' ? document.safeView : { dataset: { report: document.report } }
  const routerState = { usr: { report: 'sites' }, idx: 3 }
  window.location = { href: 'https://local.test/tm-opsperformance/?keep=1' + marker + '#/reports?view=1' }
  let reloads = 0
  window.location.reload = () => { reloads++ }
  window.history = {
    state: routerState,
    replaceState: (state, _, url) => {
      if (state.tmMeeting) {
        assert.equal(state.usr, routerState.usr)
        assert.equal(state.idx, routerState.idx)
        window.history.state = state
      } else assert.equal(state, routerState)
      window.location.href = url.href
    },
  }
  const state = [], timers = new Map(), intervals = new Map(), requests = []
  let target = '200', shell = async () => target, failing = offline, pending = false
  let nextTimer = 0
  const context = {
    Date: { now: () => now }, window, document, navigator: { onLine: true }, Event, URL, AbortController, BUILD_ID: build,
    UPDATE_PARAM, isUpdateScreen, updateUrl, loadedUpdate, hasUpdateWork,
    pendingViewWrites: () => pending,
    DOMParser: class {
      parseFromString(content) { return { querySelector: () => ({ content }) } }
    },
    fetch: async (url, options) => {
      requests.push(String(url))
      assert.equal(options.cache, 'no-store')
      if (failing) throw new Error('Offline')
      if (String(url).includes('version.json')) return { ok: true, json: async () => ({ v: target }) }
      return { ok: true, text: shell }
    },
    useState: initial => {
      const index = state.length
      state.push(typeof initial === 'function' ? initial() : initial)
      return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value }]
    },
    useRef: current => ({ current }),
    useEffect: callback => callback(),
    useLayoutEffect: callback => callback(),
    setTimeout: (callback, delay) => { const id = ++nextTimer; timers.set(id, { callback, delay }); return id },
    clearTimeout: id => timers.delete(id),
    setInterval: (callback, delay) => { intervals.set(delay, callback); return delay },
    clearInterval: delay => intervals.delete(delay),
  }
  const hook = runInNewContext(source + '\nuseVersionCheck(path, true)', { ...context, path })
  return {
    window, document, hook, state, requests,
    advance: ms => { now += ms },
    idle: async (ms=10000) => { now += ms; intervals.get(1000)(); await settle() },
    get reloads() { return reloads },
    set target(value) { target = value },
    set shell(value) { shell = value },
    set failing(value) { failing = value },
    set pending(value) { pending = value },
    interval: delay => intervals.get(delay)(),
    fire: async delay => {
      for (const [id, timer] of timers) {
        if (timer.delay !== delay) continue
        timers.delete(id)
        await timer.callback()
      }
    },
  }
}
const settle = () => new Promise(resolve => setImmediate(resolve))

test('checks every minute and on focus and foreground, skipping hidden checks', async () => {
  const app = mount({ hidden: true })
  assert.equal(app.requests.length, 0)
  await app.interval(60_000)
  assert.equal(app.requests.length, 0)
  app.document.hidden = false
  app.document.dispatchEvent(new Event('visibilitychange'))
  await settle()
  assert.equal(app.requests.length, 1)
  app.window.dispatchEvent(new Event('focus'))
  await settle()
  assert.equal(app.requests.length, 2)
  await app.interval(60_000)
  assert.equal(app.requests.length, 3)
})

test('automatically applies matching build and preserves URL and router history state', async () => {
  const app = mount()
  await settle()
  assert.equal(app.state[0].seconds, 10)
  await app.idle(9000)
  assert.equal(app.reloads, 0)
  await app.idle(1000)
  assert.equal(app.reloads, 1)
  assert.equal(app.window.location.href, 'https://local.test/tm-opsperformance/?keep=1&tm-update=200&tm-retry=10000#/reports?view=1')
  await app.hook.applyNow()
  assert.equal(app.reloads, 1)
})

test('defers while a draft or database write exists and rechecks after reading the shell', async () => {
  const app = mount()
  const unload = event => event.preventDefault()
  app.window.addEventListener('beforeunload', unload)
  await settle()
  assert.equal(app.state[0].seconds, null)
  await app.hook.applyNow()
  assert.equal(app.requests.length, 1)
  app.window.removeEventListener('beforeunload', unload)
  app.pending = true
  app.interval(1000)
  assert.equal(app.state[0].seconds, null)
  app.pending = false
  app.interval(1000)
  app.shell = async () => {
    app.document.blocked = true
    return '200'
  }
  await app.idle()
  assert.equal(app.reloads, 0)
  app.interval(1000)
  assert.equal(app.state[0].seconds, null)
  app.document.blocked = false
  app.shell = async () => '200'
  app.interval(1000)
  await app.idle()
  assert.equal(app.reloads, 1)
})

test('retries network errors and waits for the app shell to reach the advertised build', async () => {
  const app = mount({ offline: true })
  await settle()
  assert.equal(app.state[0], null)
  app.failing = false
  app.shell = async () => '100'
  await app.interval(60_000)
  await app.idle()
  assert.equal(app.reloads, 0)
  app.shell = async () => '200'
  await app.interval(60_000)
  await app.idle(15000)
  assert.equal(app.reloads, 1)
})

test('confirms only the intended running build and guards against stale reload loops', async () => {
  const stale = mount({ marker: '&tm-update=200' })
  await settle()
  await stale.idle()
  assert.equal(stale.hook.updated, false)
  assert.equal(stale.state[0].stalled, true)
  assert.equal(stale.reloads, 0)
  stale.target = '300'
  await stale.interval(60_000)
  await stale.idle()
  assert.equal(stale.reloads, 1)
  const fresh = mount({ marker: '&tm-update=200', build: '200' })
  await settle()
  assert.equal(fresh.hook.updated, true)
  assert.equal(fresh.window.location.href, 'https://local.test/tm-opsperformance/?keep=1#/reports?view=1')
  await fresh.fire(5000)
  assert.equal(fresh.state[1], false)
})

test('editing routes and unverified reports default to protected', () => {
  for (const path of ['/', '/checklists', '/guest-checklists', '/employees', '/weekly-labor-planner',
    '/admin', '/am-entry/leadership', '/resources', '/daily-pos-import',
    '/import-center/official-dvt', '/pos-import-center', '/checklist-compliance']) {
    assert.equal(isUpdateScreen(path), false, path)
  }
  for (const report of ['checklist_compliance', 'unknown']) {
    assert.equal(isUpdateScreen('/reports', report), false, report)
  }
})

test('holds the update guard across sequential asynchronous work and releases after rejection', async () => {
  let finish
  const operation = withUpdateWork(async () => {
    await new Promise(resolve => { finish = resolve })
    assert.equal(hasUpdateWork(), true)
    throw new Error('Save failed')
  })
  assert.equal(hasUpdateWork(), true)
  finish()
  await assert.rejects(operation, /Save failed/)
  assert.equal(hasUpdateWork(), false)
})

test('one manual click waits through repeated activity without needing a two-second idle window', async () => {
  const app = mount()
  app.pending = true
  await settle()
  await app.hook.applyNow()
  assert.equal(app.state[0].queued, true)
  assert.equal(app.reloads, 0)
  app.pending = false
  app.shell = async () => { app.pending = true; return '200' }
  app.interval(1000)
  await settle()
  assert.equal(app.reloads, 0)
  app.pending = false
  app.shell = async () => '200'
  app.interval(1000)
  await settle()
  assert.equal(app.reloads, 1)
})

test('protected screens require explicit confirmation and recheck for work before reload', async () => {
  const app = mount({ path: '/pos-import-center' })
  await settle()
  await app.idle()
  assert.equal(app.reloads, 0)
  let prompts = 0
  app.window.confirm = () => { prompts++; return false }
  await app.hook.applyNow()
  assert.equal(prompts, 1)
  assert.equal(app.reloads, 0)
  app.window.confirm = () => { app.pending = true; return true }
  await app.hook.applyNow()
  assert.equal(app.reloads, 0)
  app.pending = false
  app.window.confirm = () => true
  await app.hook.applyNow()
  assert.equal(app.reloads, 1)
})

test('navigation, an open editor or a draft cancels a queued manual update', async () => {
  for (const reason of ['navigation', 'editor', 'draft']) {
    const app = mount({ path: '/admin' })
    app.window.confirm = () => true
    app.pending = true
    await settle()
    await app.hook.applyNow()
    if (reason === 'navigation') app.window.location.href += '&other=1'
    if (reason === 'editor') app.document.blocked = true
    const warn = event => event.preventDefault()
    if (reason === 'draft') app.window.addEventListener('beforeunload', warn)
    app.pending = false
    app.interval(1000)
    assert.equal(app.state[0].queued, false)
    app.document.blocked = false
    app.window.removeEventListener('beforeunload', warn)
    app.interval(1000)
    await settle()
    assert.equal(app.reloads, 0)
  }
})

test('Daily Entry automatically reloads after inactivity, including after typing interrupts a download', async () => {
  const app = mount({path:'/'})
  await settle()
  await app.idle(9999)
  assert.equal(app.state[0].seconds,1)
  app.document.dispatchEvent(new Event('input'))
  await app.idle(9999)
  assert.equal(app.reloads,0)
  app.shell = async () => { app.document.dispatchEvent(new Event('input')); return '200' }
  await app.idle(1)
  assert.equal(app.reloads,0)
  app.shell = async () => '200'
  app.document.dispatchEvent(new Event('wheel'))
  await app.idle()
  assert.equal(app.reloads,1)
})

test('a manual click and keyboard activation never trigger a confirmation on clean screens', async () => {
  for (const path of ['/', '/reports','/admin','/maintenance','/am-entry','/am-entry/leadership','/checklists','/employees']) {
    const app=mount({path})
    app.document.safeView=path!=='/reports'
    app.document.report='revenue_impact'
    await settle()
    app.document.dispatchEvent(new Event('pointerdown'))
    app.document.dispatchEvent(new Event('keydown'))
    await app.hook.applyNow()
    assert.equal(app.reloads,1,path)
  }
})

test('background work cannot strand updates and new input cancels even a requested download', async () => {
  const app=mount({path:'/'})
  app.pending=true
  await settle()
  await app.idle()
  assert.equal(app.reloads,0)
  app.pending=false
  app.shell=async()=>{app.document.dispatchEvent(new Event('input')); return '200'}
  await app.hook.applyNow()
  assert.equal(app.reloads,0)
  app.shell=async()=>'200'
  await app.idle()
  assert.equal(app.reloads,1)
})

test('a clean report retries automatically when the deployment catches up',async()=>{
  const app=mount()
  await settle()
  app.shell=async()=>'100'
  await app.idle()
  assert.equal(app.reloads,0)
  assert.match(app.state[0].failure,/reaching/)
  app.shell=async()=>'200'
  await app.idle(14999)
  assert.equal(app.reloads,0)
  await app.idle(1)
  assert.equal(app.reloads,1)
})

test('a stalled release allows explicit cache-busting retry without an automatic loop', async () => {
  const app = mount({ marker: '&tm-update=200' })
  await settle()
  await app.idle()
  assert.equal(app.reloads, 0)
  app.pending = true
  await app.hook.applyNow()
  assert.equal(app.reloads, 0)
  app.pending = false
  app.interval(1000)
  await settle()
  assert.equal(app.reloads, 1)
  assert.match(app.window.location.href, /tm-update=200&tm-retry=10000#\/reports/)
})

test('explicit version check recovers from a failed check and distinguishes a current build', async () => {
  const app = mount({ offline: true })
  await settle()
  assert.equal(app.state[2], 'failed')
  app.failing = false
  app.target = '100'
  await app.hook.checkNow()
  assert.equal(app.state[2], 'checked')
  assert.equal(app.state[3], '100')
  assert.equal(app.state[0], null)
  app.target = '300'
  await app.hook.checkNow()
  assert.equal(app.state[0].version, '300')
})

test('a safe list can update after inactivity, but opening an editor cancels that reload', async () => {
  const app = mount({ path: '/checklists' })
  await settle()
  app.document.safeView = true
  app.shell = async () => { app.document.safeView=false; return '200' }
  await app.idle()
  assert.equal(app.reloads, 0)
  app.document.safeView=true
  app.shell = async () => '200'
  await app.idle()
  assert.equal(app.reloads, 1)
})

test('browser cancellation unlocks manual retry without a repeated automatic reload', async () => {
  const app = mount()
  await settle()
  await app.idle()
  await app.fire(12000)
  assert.equal(app.state[0].stalled, true)
  await app.idle()
  assert.equal(app.reloads, 1)
  await app.hook.applyNow()
  assert.equal(app.reloads, 2)
})

test('a write in progress at the deadline automatically resumes without a click', async () => {
  const app=mount({path:'/'})
  app.pending=true
  await settle()
  await app.idle(20000)
  assert.equal(app.reloads,0)
  app.pending=false
  await app.idle(1000)
  assert.equal(app.reloads,1)
})

test('hidden tabs and unfinished text composition cannot reload', async () => {
  const app=mount({path:'/'})
  await settle()
  app.document.hidden=true
  await app.idle()
  app.document.hidden=false
  app.document.dispatchEvent(new Event('compositionstart'))
  await app.idle()
  assert.equal(app.reloads,0)
  app.document.dispatchEvent(new Event('compositionend'))
  await app.idle()
  assert.equal(app.reloads,1)
})

import { meetingReady, meetingResume, reopenMeeting } from '../src/leadership/meetingUpdate.js'

test('Site Entry and Daily Log automatically resume after saves and errors clear', async () => {
  const app = mount({ path: '/' })
  let guard = '[data-update-save]'
  app.document.querySelectorAll = selector => selector === guard ? [{}] : []
  await settle()
  for (const [selector, reason] of [['[data-update-save]', 'saving'], ['[data-update-error]', 'error'], ['[data-update-log-warning]', 'log'], ['dialog[open]', 'editor']]) {
    guard = selector
    await app.idle(30000)
    assert.equal(app.state[0].reason, reason)
    assert.equal(app.reloads, 0)
  }
  guard = ''
  app.document.dispatchEvent(new Event('input'))
  await app.idle(9999)
  assert.equal(app.reloads, 0)
  await app.idle(1)
  assert.equal(app.reloads, 1)
})

test('clean editors can auto-update across routes and pause for staged imports', async () => {
  for (const path of ['/login','/guest-checklists','/admin','/resources','/pos-import-center','/import-center/monthly-budget',
    '/daily-pos-import','/sales-reconciliation','/am-entry/leadership/compliance','/checklists','/employees','/weekly-labor-planner']) {
    const app = mount({ path })
    app.document.safeView = true
    app.document.querySelectorAll = selector => selector === '[data-update-import]' ? [{}] : []
    await settle()
    await app.idle()
    assert.equal(app.reloads, 0, path)
    app.document.querySelectorAll = () => []
    await app.idle(1000)
    assert.equal(app.reloads, 1, path)
  }
})

test('admin edits remain protected until the control closes', async () => {
  const app = mount({path:'/admin'})
  app.document.safeView = true
  app.document.closest = () => true
  app.document.isConnected = true
  await settle()
  app.document.dispatchEvent(new Event('change'))
  await app.idle()
  assert.equal(app.reloads, 0)
  app.document.isConnected = false
  await app.idle(1000)
  assert.equal(app.reloads, 1)
})

test('a saved meeting resumes by pointer only after account and access checks', async () => {
  const app = mount({ path: '/am-entry/leadership/' })
  const record = { id:'m', kind:'monday', can_open:true, notes:'private' }
  const query = app.document.querySelector
  app.document.querySelector = selector => selector === '[data-update-meeting]' ? {dataset:{
    updateMeeting:'m', updateAccount:'a', updateKind:'monday', updateDate:'2026-12-14', notes:record.notes,
  }} : query(selector)
  await settle()
  for (const args of [[null,{}],[record,{pending:true}],[record,{status:'failed'}],[record,{},true],[record,{},false,true],[record,{},false,false,true]]) {
    app.document.safeView = meetingReady(...args)
    await app.idle()
    assert.equal(app.reloads, 0)
  }
  app.document.safeView = meetingReady(record, {status:'saved'})
  await app.idle(1000)
  assert.equal(app.reloads, 1)
  const state = app.window.history.state
  assert.equal(meetingResume(state,'b',true), null)
  assert.equal(meetingResume(state,'a',false), null)
  const pointer = meetingResume(state,'a',true)
  assert.deepEqual({...pointer}, {id:'m',account:'a',kind:'monday',date:'2026-12-14'})
  assert.equal(await reopenMeeting(pointer,[{...record,can_open:false}],assert.fail), null)
  assert.equal(await reopenMeeting(pointer,[record],async (name, params) => {
    assert.equal(name,'leadership_open_entry')
    assert.equal(params.p_id,'m')
    return record
  }), record)
})
