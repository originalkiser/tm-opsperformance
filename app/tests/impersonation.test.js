import test from 'node:test'
import assert from 'node:assert/strict'
import { delegatedFetch } from '../src/utils/impersonation.js'
import { checklistAccess } from '../supabase/functions/checklist-access/handler.js'

const ticket = { id: 'test-ticket', expires: new Date(Date.now() + 60000).toISOString() }
const origin = 'https://example.invalid'
test('delegated reads and writes keep authentication and never forward unsupported calls as the owner', async () => {
  const calls = []
  const request = delegatedFetch(async (url, init) => calls.push(init.headers), ticket)
  for (const method of ['GET','POST','PATCH','DELETE']) {
    await request(origin + '/rest/v1/entries', { method, headers: { Authorization: 'fixture' } })
    assert.equal(calls.at(-1).get('x-tm-impersonation'), ticket.id)
    assert.equal(calls.at(-1).get('Authorization'), 'fixture')
  }
  for (const path of ['/auth/v1/user','/storage/v1/object/photo','/functions/v1/admin-users']) {
    assert.equal((await request(origin + path)).status, 403)
  }
  assert.equal(calls.length, 4)
  await request(origin + '/rest/v1/rpc/stop_impersonation')
  assert.equal(calls.at(-1), undefined)
  const expired = delegatedFetch(assert.fail, { ...ticket, expires: '2000-01-01' })
  assert.equal((await expired(origin + '/rest/v1/entries')).status, 403)
})

test('checklist service requires server resolution and discards supplied actor and ticket', async () => {
  const request = () => new Request(origin, { method:'POST', body:JSON.stringify({ action:'delegated:save', actor:'forged', ticket:ticket.id }) })
  const user = { auth: { getUser: async () => ({ data:{user:{id:'owner'}} }) },
    rpc: async (name,args) => {
      assert.equal(name,'impersonated_checklist_actor')
      assert.deepEqual(args,{ticket:ticket.id,action:'save'})
      return {data:'target'}
    } }
  let calls = 0
  const server = { rpc: async (_,args) => {
    calls++
    assert.equal(args.p_actor,'target')
    assert.deepEqual(args.p_body,{})
    return {data:{}}
  } }
  assert.equal((await checklistAccess(request(),user,server)).status,200)
  user.rpc = async () => ({error:{}})
  assert.equal((await checklistAccess(request(),user,server)).status,403)
  assert.equal(calls,1)
})
