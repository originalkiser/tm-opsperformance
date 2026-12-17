import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'

test('Budget and GSR read effects do not restart whenever the live hourly log array changes', () => {
  const source = readFileSync(new URL('../src/hooks/useBudgetPerformance.js', import.meta.url),'utf8')
  const effects = []
  const bindings = {
    useState: value => [value, () => {}],
    useEffect: (load, deps) => effects.push({ load, deps }),
    isMtdRange: () => true,
    isDrbLocation: location => location.id === 'drb',
    commonReportingToday: () => '2026-12-17',
    completedCutoff: () => '2026-12-16',
    selectPerformanceSources: () => ({ totals: [], daily: [], notes: [], cutoff:'2026-12-16' }),
    toDayTotals: () => [],
    buildSitePerformance: () => [],
    selectedFinancialInputs: () => new Map(),
    siteActivityRows: () => [],
    selectFinancialRevenue: () => [],
    summarizeFinancialRevenue: () => ({}),
    revenuePartDays: () => 1,
    provisionalPerformanceRows: () => [],
  }
  const mod = { exports:{} }
  const js = transformSync(source.replace(/^import .*\n/gm,''),{format:'cjs'}).code
  new Function('module','exports',...Object.keys(bindings),js)(mod,mod.exports,...Object.values(bindings))
  const sites = [{ id:'drb', show_budget_tracking:true },{ id:'mla', show_budget_tracking:true }]
  const range = { start:'2026-12-01',end:'2026-12-17' }
  const render = (logs, selected=sites) => {
    effects.length = 0
    mod.exports.default(logs,selected,range,{gsrReporting:true})
    return effects.map(effect => effect.deps)
  }
  const first = render([])
  const second = render([{location_id:'drb',log_date:'2026-12-17',total_washes:5}])
  assert.deepEqual(first,second)
  assert.notDeepEqual(render([],sites.slice(0,1)),first)
  assert.equal((source.match(/watchBudgetReport\(load\)/g) || []).length,4)
})

test('DVT focus bursts serialize report batches and still read a new publication after the initial request', async () => {
  const source = readFileSync(new URL('../src/hooks/useSitePerformanceDvt.js', import.meta.url),'utf8')
  const requests = [], results = []
  let focus, stop
  const bindings = {
    useState: initial => [initial, result => results.push(result)],
    useEffect: effect => { stop = effect() },
    supabase: {},
    window: {
      addEventListener(type, fn) { assert.equal(type,'focus'); focus=fn },
      removeEventListener(type, fn) { assert.equal(fn,focus); focus=null },
    },
    readSitePerformanceDvt: (...args) => new Promise((resolve,reject) => requests.push({ args, resolve,reject })),
  }
  const mod = { exports:{} }
  new Function('module','exports',...Object.keys(bindings),transformSync(source.replace(/^import .*\n/gm,''),{format:'cjs'}).code)(mod,mod.exports,...Object.values(bindings))
  mod.exports.default([{id:'a'}],{start:'2026-12-01',end:'2026-12-16'},'profile')
  assert.equal(requests.length,1)
  await Promise.all([focus(),focus(),focus()])
  assert.equal(requests.length,1)
  requests[0].resolve({snapshot:1})
  await Promise.resolve()
  assert.equal(requests.length,2)
  assert.equal(results.length,0,'superseded result is not rendered')
  requests[1].resolve({snapshot:2})
  await Promise.resolve()
  assert.deepEqual(results.map(result=>result.data.snapshot),[2])
  focus(); await focus()
  stop()
  requests[2].resolve({snapshot:3})
  await Promise.resolve()
  assert.equal(requests.length,3,'unmount discards queued refresh')
  assert.deepEqual(results.map(result=>result.data.snapshot),[2])
})
