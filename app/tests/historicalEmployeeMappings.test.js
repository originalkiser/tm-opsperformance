import { InteractiveReportTable } from './helpers/reportTableLayoutBindings.js'
import { renderToStaticMarkup } from 'react-dom/server'
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildEmployeePerformance } from '../src/utils/employeePerformance.js'
import { mappedEmployeeLogs } from '../src/utils/employeeMappingAttribution.js'
import { consolidationCheckpointDigest, consolidationPreview, consolidationSuggestions, historicalReviewRows, historicalUsage, rosterHistoricalUsage, readMappings, loadMappingHistory, changeMapping } from '../src/utils/historicalEmployeeMappings.js'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'
const range = { start: '2026-01-01', end: '2026-12-31' }
const sites = [{ id: 'a', name: 'A', opportunities_formula: 'detailed' }, { id: 'b', name: 'B', opportunities_formula: 'simple' }]
function row(id, name, count, extra = {}) {
  return { id, employee_name: name, employee_id: null, location_id: 'a', log_date: '2026-01-01', time_slot: '08:00:00', split_index: 0,
    total_washes: count * 10, member_washes: count * 5, basic: count, good: 0, better: 0, best: 0, google_reviews: 0, ...extra }
}
const mapping = (original_name, employee_id = 'one', extra = {}) => ({ id: original_name, location_id: 'a', original_name, employee_id, employee_name: 'Official Employee', status: 'approved', start_date: null, end_date: null, ...extra })
const data = [row('1', 'Cam', 2), row('2', 'Camby', 5, { time_slot: '09:00:00' }), row('3', 'CAM', 6, { time_slot: '09:00:00', split_index: 1 })]

test('no mappings and unapproved proposals retain the complete existing report result', () => {
  const baseline = buildEmployeePerformance(data, sites, range)
  assert.deepEqual(buildEmployeePerformance(data, sites, range, []), baseline)
  assert.deepEqual(buildEmployeePerformance(data, sites, range, [mapping('Cam', 'one', { status: 'proposed' }), mapping('Camby', 'one', { status: 'rejected' })]), baseline)
})
test('explicit aliases combine split-shift deltas once, preserving every source field', () => {
  const original = structuredClone(data)
  const result = buildEmployeePerformance(data, sites, range, [mapping('Cam'), mapping('Camby'), mapping('CAM')])
  assert.equal(result.rows.length, 1)
  assert.equal(result.rows[0].ms, 6) // 2 + (5-2) + (6-5), never 2+5+6
  assert.equal(result.rows[0].total_washes, 60)
  assert.equal(result.rows[0].name, 'Official Employee')
  assert.deepEqual(data, original)
})
test('same exact alias can resolve to different people on disjoint inclusive dates', () => {
  const logs = [row('1', 'Cam', 2), row('2', 'Cam', 3, { log_date: '2026-01-02' }), row('3', 'Cam', 4, { log_date: '2026-01-03' })]
  const result = buildEmployeePerformance(logs, sites, range, [mapping('Cam', 'one', { end_date: '2026-01-01' }), mapping('Cam', 'two', { employee_name: 'Other Employee', start_date: '2026-01-02', end_date: '2026-01-02' })])
  assert.deepEqual(result.rows.map(r => [r.name, r.ms]), [['Official Employee', 2], ['Other Employee', 3], ['Cam', 4]])
})
test('same-day overlap fails closed even when both mappings target the same employee', () => {
  assert.throws(() => buildEmployeePerformance(data, sites, range, [mapping('Cam'), mapping('Cam', 'one', { status: 'locked' })]), /Overlapping/)
})
test('approved mapping never matches another location or an unapproved spelling automatically', () => {
  const logs = [row('1', 'Cam', 2), row('2', 'cam', 3, { log_date: '2026-01-02' }), row('3', 'Cam', 4, { location_id: 'b' })]
  const result = buildEmployeePerformance(logs, sites, range, [mapping('Cam')])
  assert.equal(result.rows.length, 3)
  assert.equal(result.rows.reduce((n, r) => n + r.ms, 0), 9)
  assert.equal(result.rows.find(r => r.locationId === 'b').name, 'Cam')
})
test('mapped and unapproved same-display-name identities cannot accidentally combine', () => {
  const logs = [row('1', 'Alias', 2), row('2', 'Official Employee', 3, { log_date: '2026-01-02' })]
  const result = buildEmployeePerformance(logs, sites, range, [mapping('Alias')])
  assert.equal(result.rows.length, 2)
  assert.notEqual(result.rows[0].key, result.rows[1].key)
})
test('identical duplicate source IDs still count once after mapping', () => {
  const result = buildEmployeePerformance([data[0], { ...data[0] }], sites, range, [mapping('Cam')])
  assert.equal(result.rows[0].ms, 2)
})
test('mapping preserves uncertainty rather than inventing historical corrected sales', () => {
  const logs = [row('1', 'Cam', 5), row('2', 'Camby', 2, { time_slot: '09:00:00' })]
  assert.equal(buildEmployeePerformance(logs, sites, range, [mapping('Cam'), mapping('Camby')]).rows[0].ms, null)
})
test('blank names remain unassigned; mapped target must be visible', () => {
  const logs = [row('1', null, 2), row('2', 'Alias', 3, { time_slot: '09:00:00' })]
  assert.equal(buildEmployeePerformance(logs, sites, range, [mapping('Alias')]).rows[0].ms, 1)
  assert.throws(() => mappedEmployeeLogs(logs, [mapping('Alias', 'one', { employee_name: null })]), /unavailable/)
})
test('historical inventory retains exact spelling, counts appearances and reports delta sales', () => {
  const usage = historicalUsage(data, 'a').aliases
  assert.equal(usage.length, 3)
  assert.equal(usage.find(r => r.original_name === 'Cam').memberships, 2)
  assert.equal(usage.find(r => r.original_name === 'Camby').memberships, 3)
  assert.equal(usage.find(r => r.original_name === 'CAM').memberships, 1)
})
test('roster usage separates original ID-linked activity from shared name-only duplicates', () => {
  const logs = [row('1', 'Cam', 2, { employee_id: 'one' }), row('2', 'CAM', 5, { time_slot: '09:00:00' }), row('3', 'Cam', 7, { time_slot: '10:00:00', employee_id: 'two' })]
  assert.deepEqual(rosterHistoricalUsage(logs, { id: 'one', name: 'Cam', location_id: 'a' }), { appearances: 1, memberships: 2, last_date: '2026-01-01', shared_name_appearances: 1, shared_name_memberships: 3 })
  assert.equal(rosterHistoricalUsage(logs, { id: 'two', name: 'Cam', location_id: 'a' }).memberships, 2)
})
test('mapping proposal validates confirmation/evidence and passes exact alias and version', async () => {
  const calls = [], client = { rpc: async (...args) => { calls.push(args); return { data: {} } } }
  const args = { action: 'propose', locationId: 'a', originalName: ' Cam ', employeeId: 'one', endDate: '2026-01-01', note: 'Known identity', confirmed: true }
  await changeMapping(client, args)
  assert.equal(calls[0][1].recorded_name, ' Cam ')
  assert.equal(calls[0][1].through_date, '2026-01-01')
  await assert.rejects(changeMapping(client, { ...args, confirmed: false }), /Confirm/)
  await assert.rejects(changeMapping(client, { ...args, note: ' ' }), /reason/)
  await assert.rejects(changeMapping(client, { ...args, startDate: '2026-02-01' }), /start date/)
  await changeMapping(client, { ...args, action: 'correct', mapping: { id: 'm', version: 9 } })
  assert.equal(calls[1][1].expected_version, 9)
})
test('revoked assignment prevents any historical table reads', async () => {
  await assert.rejects(loadMappingHistory({ rpc: async () => ({ data: false }), from() { throw new Error('Should never read') } }, 'other'), /not assigned/)
})
function paged(pages) {
  let i = 0
  const calls = []
  const query = { select(...args) { calls.push(['select', ...args]); return this }, in(...args) { calls.push(['in', ...args]); return this }, order() { return this }, range: async () => pages[i++] }
  return { client: { from: () => query }, calls }
}
test('proposal reads paginate below server cap and never hide read failures', async () => {
  const { client, calls } = paged([{ data: [{ id: '1', employees: { name: 'One' } }], count: 2 }, { data: [{ id: '2', employees: { name: 'Two' } }], count: 2 }])
  assert.equal((await readMappings(client, ['a'])).length, 2)
  assert.ok(calls.some(row => row[1] === 'location_id'))
  await assert.rejects(readMappings(paged([{ data: [], count: 2 }]).client, ['a']), /Incomplete/)
  await assert.rejects(readMappings(paged([{ error: new Error('offline') }]).client, ['a']), /offline/)
})

const textOf = node => node?.type === InteractiveReportTable ? textOf(InteractiveReportTable(node.props)) : typeof node === 'string' ? node : Array.isArray(node) ? node.map(textOf).join('') : node?.props ? textOf(node.props.children) : ''
function ui(isAdmin = false, extra = {}) {
  const actions = []
  const globals = { supabase: {}, loadMappingHistory: async () => ({ logs: data, mappings: [mapping('Cam', 'one', { id: 'm', version: 1, status: 'proposed' })] }),
    loadRoster: async () => [{ id: 'one', name: 'Official Employee', is_active: true }], historicalReviewRows,
    EmployeeConsolidation: ()=>null, EmployeeConsolidationHistory: ()=>null,
    changeMapping: async (...args) => actions.push(args), readMappingAudit: async () => [], ...extra }
  const h = locationHelpHarness('components/HistoricalEmployeeMappings', globals, { locationId: 'a', isAdmin })
  h.render(); return { h, actions }
}
test('Store sees historical counts and proposal controls but no Admin decisions', async () => {
  const { h } = ui(); await h.flush()
  const buttons = h.all(n => n.type === 'button').map(textOf)
  assert.ok(buttons.includes('Propose date-scoped mapping'))
  for (const adminAction of ['Approve', 'Reject', 'Lock', 'Correct']) assert.ok(!buttons.includes(adminAction))
  assert.match(renderToStaticMarkup(h.find(node => node.type === InteractiveReportTable)), /Membership sales/)
})
test('proposal uses no automatic target, defaults through last activity, and cancel never writes', async () => {
  const { h, actions } = ui(); await h.flush()
  h.find(n => n.type === 'button' && textOf(n) === 'Propose date-scoped mapping').props.onClick()
  assert.equal(h.find(n => n.type === 'select').props.value, '')
  assert.equal(h.all(n => n.type === 'input' && n.props.type === 'date')[1].props.value, '2026-01-01')
  assert.equal(h.find(n => n.type === 'button' && textOf(n) === 'Confirm propose').props.disabled, true)
  h.find(n => n.type === 'button' && textOf(n) === 'Cancel').props.onClick()
  assert.equal(actions.length, 0)
})
test('Admin approval requires evidence and identity acknowledgement before RPC', async () => {
  const { h, actions } = ui(true); await h.flush()
  h.find(n => n.type === 'button' && textOf(n) === 'Approve').props.onClick()
  assert.equal(h.find(n => n.type === 'button' && textOf(n) === 'Confirm approve').props.disabled, true)
  h.find(n => n.type === 'textarea').props.onChange({ target: { value: 'Confirmed with manager' } })
  h.find(n => n.type === 'input' && n.props.type === 'checkbox' && !n.props['aria-label']).props.onChange({ target: { checked: true } })
  assert.equal(h.find(n => n.type === 'button' && textOf(n) === 'Confirm approve').props.disabled, false)
  await h.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} })
  assert.equal(actions[0][1].action, 'approve')
  assert.equal(actions[0][1].mapping.version, 1)
})
test('unmounted historical read cannot restore another location', async () => {
  let resolve
  const { h } = ui(false, { loadMappingHistory: () => new Promise(r => { resolve = r }) })
  h.unmount(); resolve({ logs: data, mappings: [] }); await h.flush()
  assert.equal(h.all(n => n.type === 'tbody').length, 0)
})

test('mapping cannot conceal conflicting original-name copies of the same checkpoint ID', () => {
  const logs = [row('same', 'Cam', 2), row('same', 'Camby', 2)]
  const result = buildEmployeePerformance(logs, sites, range, [mapping('Cam'), mapping('Camby')])
  assert.equal(result.rows[0].ms, null)
  assert.match(result.attributionNotes[0].issues.join(' '), /conflicting/)
})

test('company reports use complete approved-only RPC and reject unexpected scopes or states', async () => {
  const approved = [mapping('Cam')]
  let sent
  const client = { rpc: async (name, args) => { sent = { name, args }; return { data: approved } } }
  assert.deepEqual(await readMappings(client, ['a'], true), approved)
  assert.equal(sent.name, 'approved_employee_name_mappings')
  assert.deepEqual(sent.args.location_ids, ['a'])
  await assert.rejects(readMappings({ rpc: async () => ({ data: [mapping('Cam', 'one', { location_id: 'b' })] }) }, ['a'], true), /verified/)
  await assert.rejects(readMappings({ rpc: async () => ({ data: [mapping('Cam', 'one', { status: 'proposed' })] }) }, ['a'], true), /verified/)
})

test('Store selects multiple exact names and opens the same consolidation dialog',async()=>{
 const {h,actions}=ui();await h.flush()
 const selectors=h.all(n=>n.type==='input'&&n.props['aria-label']?.startsWith('Select historical name'))
 assert.equal(selectors.length,3)
 for(const selector of selectors.slice(0,2))selector.props.onChange({target:{checked:true}})
 h.find(n=>n.type==='button'&&textOf(n)==='These are the same person').props.onClick()
 const dialogue=h.find(n=>n.props?.initialNames?.length===2)
 assert.equal(dialogue.props.locationId,'a')
 assert.equal(actions.length,0)
})
test('consolidation previews retain zero, distinguish unknown, and derive only observed dates',()=>{
 const zero=[row('1','Alias',0)]
 assert.equal(consolidationPreview(zero,'a',['Alias']).sales,0)
 const logs=[row('1','Cam',5),row('2','Camby',2,{time_slot:'09:00:00'}),row('3','Cam',2,{log_date:'2026-01-02'})]
 assert.equal(consolidationPreview(logs,'a',['Cam','Camby']).sales,null)
 const scoped=consolidationPreview(logs,'a',['Cam'],'2026-01-02','2026-01-31')
 assert.deepEqual(scoped.aliases.map(a=>[a.first_date,a.last_date,a.appearances]),[['2026-01-02','2026-01-02',1]])
 assert.equal(scoped.sales,2)
})

test('roster suggestions find exact normalized name-only logs for active and inactive duplicates without inferring a spelling match',()=>{
 const roster=[{id:'a',name:'Cam',is_active:true},{id:'b',name:'Cam B',is_active:false}]
 const logs=[
  row('1',' CAM ',1),
  row('2','Cam B',2),
  row('3','Older Name',3,{employee_id:'b'}),
  row('4','Cam Bee',4),
  row('5','Cam',5,{employee_id:'outsider'}),
 ]
 const suggestions=consolidationSuggestions(logs,roster)
 assert.deepEqual([...suggestions],[
  [' CAM ',{linked:0,nameOnly:1}],['Cam B',{linked:0,nameOnly:1}],['Older Name',{linked:1,nameOnly:0}],
 ])
})
test('checkpoint fingerprints detect same-count sales corrections by another name on the selected day',async()=>{
 const logs=[row('1','Selected',1),row('2','Other',2,{time_slot:'09:00:00'})]
 const aliases=[{name:'Selected',start:'2026-01-01',end:'2026-01-01'}]
 const before=await consolidationCheckpointDigest(logs,aliases)
 assert.match(before,/^[a-f0-9]{64}$/)
 assert.equal(await consolidationCheckpointDigest([...logs].reverse(),aliases),before)
 assert.notEqual(await consolidationCheckpointDigest([logs[0],{...logs[1],basic:8}],aliases),before)
 assert.equal(await consolidationCheckpointDigest([...logs,row('3','Other',3,{log_date:'2026-01-02'})],aliases),before)
})

test('review defaults to uncovered history or pending approval and keeps approved actions accessible', async () => {
  const logs = [
    row('f1', 'Fully approved', 1), row('f2', 'Fully approved', 1, { log_date: '2026-01-03' }),
    row('p1', 'Partial', 1), row('p2', 'Partial', 1, { log_date: '2026-01-03' }),
    row('u1', 'Unmapped', 1), row('b1', 'Both', 1),
  ]
  const mappings = [
    mapping('Fully approved', 'one', { end_date: '2026-01-01' }),
    mapping('Fully approved', 'one', { id: 'f2', status: 'locked', start_date: '2026-01-03' }),
    mapping('Partial', 'one', { end_date: '2026-01-01' }),
    mapping('Pending with no logs', 'one', { status: 'proposed' }),
    mapping('Both'), mapping('Both', 'one', { id: 'b2', status: 'proposed' }),
  ]
  const { h, actions } = ui(true, { loadMappingHistory: async () => ({ logs, mappings }) })
  await h.flush()
  const button = label => h.find(n => n.type === 'button' && textOf(n) === label)
  const names = () => h.all(n => n.type === 'input' && n.props['aria-label']?.startsWith('Select historical name '))
    .map(n => n.props['aria-label'].slice('Select historical name '.length))
  assert.equal(button('Needs Review').props['aria-pressed'], true)
  assert.deepEqual(names(), ['Both', 'Partial', 'Pending with no logs', 'Unmapped'])
  assert.match(textOf(h.render()), /Partially mapped · 1\/2 appearances/)
  assert.match(textOf(h.render()), /Pending approval/)
  assert.equal(h.all(n => n.type === 'button' && textOf(n) === 'Approve').length, 2)
  button('Approved').props.onClick()
  assert.deepEqual(names(), ['Both', 'Fully approved', 'Partial'])
  assert.equal(button('Approve'), undefined)
  assert.ok(button('Audit'))
  assert.ok(button('Correct locked mapping'))
  assert.ok(h.find(n => n.type?.name === 'EmployeeConsolidationHistory'))
  button('All').props.onClick()
  assert.deepEqual(names(), ['Both', 'Fully approved', 'Partial', 'Pending with no logs', 'Unmapped'])
  assert.equal(actions.length, 0)
})

test('overlapping requests point to the broader decision and never become credit without approval',()=>{
  const short=mapping('kyle','one',{id:'short',status:'proposed',end_date:'2026-10-29'})
  const all=mapping('kyle','one',{id:'all',status:'proposed'})
  const review=rows=>historicalReviewRows([row('1','kyle',3)],rows,'a')[0]
  const pending=review([short,all])
  assert.equal(pending.covered,0)
  assert.match(pending.mappings[0].advice,/broader/)
  assert.equal(pending.mappings[1].blocked,false)
  const partial=review([{...short,status:'locked'},all])
  assert.match(partial.mappings[1].advice,/Merge history/)
  assert.equal(partial.mappings[1].blocked,true)
  assert.match(review([short,{...all,status:'approved'}]).mappings[0].advice,/redundant/)
  assert.match(review([short,{...all,status:'approved',employee_id:'two'}]).mappings[0].advice,/Another employee/)
})
