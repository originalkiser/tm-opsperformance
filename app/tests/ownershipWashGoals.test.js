import test from 'node:test'
import assert from 'node:assert/strict'
import { ownershipHarness } from './helpers/ownershipHarness.js'

function harness(failSave = false) {
  const writes = []
  const row = { location_id: 'wash', goal_1: 'Improve conversion', goal_2: 'Grow members', goal_3: 'Better service', updated_at: 'original' }
  const supabase = { from(table) {
    assert.equal(table, 'ownership_wash_goals')
    let payload, filters = []
    const query = { select() { return query }, eq(key, value) { filters.push([key, value]); return query }, maybeSingle() { return Promise.resolve({ data: row }) }, update(value) { payload = value; return query }, insert(value) { payload = value; return query }, single() { writes.push({ payload, filters }); return Promise.resolve(failSave ? { error: new Error('conflict') } : { data: { ...payload, updated_at: 'new' } }) } }
    return query
  } }
  const h = ownershipHarness('OwnershipWashGoals', { locationId: 'wash' }, { supabase })
  const button = label => h.find(node => node.type === 'button' && node.props.children === label)
  return { ...h, button, writes, async load() { h.render(); await h.flush() } }
}

test('persistent goals load locked; explicit editing and Cancel preserve stored values', async () => {
  const h = harness(); await h.load()
  let goal = h.find(node => node.type === 'textarea')
  assert.equal(goal.props.value, 'Improve conversion'); assert.equal(goal.props.readOnly, true)
  h.button('Edit goals').props.onClick()
  goal = h.find(node => node.type === 'textarea'); assert.equal(goal.props.readOnly, false)
  goal.props.onChange({ target: { value: 'Unsaved replacement' } })
  h.button('Cancel').props.onClick()
  assert.equal(h.find(node => node.type === 'textarea').props.value, 'Improve conversion')
  assert.equal(h.writes.length, 0)
})

test('goal saves use separate site storage, protect concurrent edits and relock after success', async () => {
  const h = harness(); await h.load(); h.button('Edit goals').props.onClick()
  h.find(node => node.type === 'textarea').props.onChange({ target: { value: ' New goal ' } })
  await h.button('Save goals').props.onClick()
  assert.equal(h.writes[0].payload.goal_1, 'New goal')
  assert.deepEqual(h.writes[0].filters, [['location_id', 'wash'], ['updated_at', 'original']])
  assert.equal(h.find(node => node.type === 'textarea').props.readOnly, true)
  assert.ok(!('log_date' in h.writes[0].payload))
})

test('failed goal saves leave draft editable and show an error', async () => {
  const h = harness(true); await h.load(); h.button('Edit goals').props.onClick()
  await h.button('Save goals').props.onClick()
  assert.equal(h.find(node => node.type === 'textarea').props.readOnly, false)
  assert.match(h.find(node => node.props?.role === 'alert').props.children, /not saved/)
})
