import test from 'node:test'
import assert from 'node:assert/strict'
import { SITE_PREFERENCE_COLUMNS } from '../src/utils/performanceColumns.js'
import {
  comparisonExport, comparisonMetrics, comparisonPeriodValues, comparisonPreset, effectiveComparisonRanges,
  operatingThroughout, periodVariance, resolveComparisonPeriod,
} from '../src/utils/sitePeriodComparison.js'

test('comparison offers every numeric Site Performance column', () => {
  assert.deepEqual(comparisonMetrics.map(metric => metric.key).sort(),
    SITE_PREFERENCE_COLUMNS.filter(column => column.type !== 'text').map(column => column.key).sort())
})

test('independent calendar periods, including the existing Sunday-to-Saturday week', () => {
  assert.deepEqual(resolveComparisonPeriod({ type:'week', anchor:'2026-12-09' }),
    { start:'2026-12-06', end:'2026-12-12', preset:'week' })
  assert.deepEqual(resolveComparisonPeriod({ type:'quarter', anchor:'2026-12-09' }),
    { start:'2026-10-01', end:'2026-12-31', preset:'quarter' })
  assert.equal(resolveComparisonPeriod({ type:'custom', anchor:'2026-12-09', end:'2026-12-08' }), null)
})

test('two or three periods clip to the latest business date and can match elapsed days', () => {
  const selected = comparisonPreset('mom','2026-12-31',3).map(resolveComparisonPeriod)
  const actual = effectiveComparisonRanges(selected,'2026-12-07',true)
  assert.deepEqual(actual.map(range => range.end), ['2026-10-07','2026-11-07','2026-12-07'])
  assert.deepEqual(effectiveComparisonRanges(selected.slice(1),'2026-11-30',false), [selected[1],null])
  const yearly = comparisonPreset('yoy','2024-03-01',2).map(resolveComparisonPeriod)
  assert.deepEqual(effectiveComparisonRanges(yearly,'2024-03-01',true).map(range => range.end), ['2023-03-01','2024-02-29'])
})

test('ordinary months and years match completed elapsed days when requested', () => {
  const periods = type => [2024,2025,2026].map(year => resolveComparisonPeriod({ type, anchor: year + '-12-09' }))
  const ends = (type, match) => effectiveComparisonRanges(periods(type),'2026-12-07',match).map(range => range.end)
  assert.deepEqual(ends('month',true), ['2024-12-07','2025-12-07','2026-12-07'])
  assert.deepEqual(ends('month',false), ['2024-12-31','2025-12-31','2026-12-07'])
  assert.deepEqual(ends('year',true), ['2024-12-06','2025-12-07','2026-12-07'])
  assert.deepEqual(ends('year',false), ['2024-12-31','2025-12-31','2026-12-07'])
})

test('same-store eligibility checks acquisition and closure against every effective period', () => {
  const ranges = comparisonPreset('wow','2026-12-06',2).map(resolveComparisonPeriod)
  assert.equal(operatingThroughout({ takeover:'2026-11-29' },ranges),true)
  assert.equal(operatingThroughout({ takeover:'2026-11-30' },ranges),false)
  assert.equal(operatingThroughout({ takeover:'2025-01-01', closed:true, cutoff:'2026-12-11' },ranges),false)
  assert.equal(operatingThroughout({ takeover:'2025-01-01' },[ranges[0],null]),false)
})

test('shared DVT aggregation preserves monthly-only history, zero, and weighted conversion', () => {
  const daily = (date,values) => ({ date, grain:'daily', values })
  const sites = new Map([
    ['a',{ takeover:'2026-10-01', cutoff:'2026-12-06', periods:[
      { date:'2026-11-30', grain:'monthly', values:{ T:'100', H:'20', CR:'10', BF:'20', CX:'200' } },
      daily('2026-11-29',{ T:'8' }),
      daily('2026-12-01',{ T:'0', H:'30', CR:'6', BF:'30', CV:'0.2', CX:'190' }),
    ] }],
    ['b',{ takeover:'2026-10-01', cutoff:'2026-12-06', periods:[
      { date:'2026-11-30', grain:'monthly', values:{ T:'200', H:'80', CR:'20', BF:'80', CX:'100' } },
      daily('2026-12-01',{ T:'120', H:'10', CR:'5', BF:'10', CV:'0.5', CX:'100' }),
    ] }],
  ])
  const value = (ids, start, end) => comparisonPeriodValues(ids, {
    authority:{ enabled:true, byId:sites }, range:{ start,end }, sites:[], budgetRows:[],
  })
  const month = value(['a','b'],'2026-11-01','2026-11-30')
  assert.equal(month.revenue.value,300)
  assert.equal(month.conversion.value,0.3)
  assert.equal(month.rpc.value,3)
  assert.equal(value(['a'],'2026-11-30','2026-11-30').revenue.value,null)
  assert.equal(value(['a'],'2026-12-01','2026-12-01').revenue.value,0)
  assert.equal(value(['a','b'],'2026-12-01','2026-12-01').memberGrowthPct.value,-10/300)
})

test('export includes independent dates, coverage, and differences with a zero baseline', () => {
  assert.deepEqual(periodVariance(0,-2,false),{ delta:-2,relative:null })
  assert.equal(periodVariance(0.5,0.625,true).delta,12.5)
  assert.equal(periodVariance(null,10,false).delta,null)
  const periods = comparisonPreset('wow','2026-12-09',3).map(resolveComparisonPeriod)
  const spec = comparisonExport([{ label:'Market A', periods:[{ tw:{value:0,status:'complete'} },
    { tw:{value:10,status:'partial'} },{}] }], [comparisonMetrics.find(metric => metric.key === 'tw')], periods,
    effectiveComparisonRanges(periods,'2026-12-07'), 'Selected markets')
  assert.equal(spec.rows[0].length,spec.columns.length)
  assert.ok(spec.rows[2].includes('2026-12-06 to 2026-12-07'))
  assert.ok(spec.rows[1].includes('partial'))
  assert.ok(spec.rows[1].includes('+10'))
})
