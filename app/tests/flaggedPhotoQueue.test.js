import test from 'node:test'
import assert from 'node:assert/strict'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'

test('outstanding photos filter by site, require confirmation and stay visible on failure', async () => {
  const Evidence = () => null
  const photos = ['A','B'].map(id => ({
    evidence_id:id, location_id:id, location_name:id, flagged_at:'2026-12-27T12:00:00Z',
  }))
  let confirm = false, fail = true
  const calls = []
  const h = locationHelpHarness('leadership/FlaggedPhotoQueue', {
    Evidence, window:{ confirm:() => confirm }, withViewWrite: fn => fn(),
    supabase:{ rpc:async (name,args) => {
      if (name === 'outstanding_photos') return { data:photos }
      calls.push([name,args])
      return { error: fail ? new Error('stale') : null }
    } },
  }, { viewer:'reviewer' })
  await h.flush()
  const cards = () => h.all(n => n.type === Evidence)
  assert.equal(cards().length,2)
  h.find(n => n.type === 'select').props.onChange({target:{value:'B'}})
  assert.deepEqual(cards().map(c => c.props.row.evidence_id),['B'])
  const remove = () => cards()[0].props.remove(photos[1])
  await remove()
  assert.equal(calls.length,0)
  confirm = true
  await remove()
  assert.ok(h.find(n => n.props.role === 'alert'))
  assert.equal(cards().length,1)
  fail = false
  await remove()
  assert.deepEqual(calls[1],['remove_photo_flag',{p_attachment:'B',p_flagged_at:photos[1].flagged_at}])
  assert.equal(cards().length,0)
  h.find(n => n.type === 'select').props.onChange({target:{value:''}})
  assert.equal(cards()[0].props.row.evidence_id,'A')
  h.unmount()
})
