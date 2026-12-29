// Fictional users only; never contacts production.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setup, actor, root, uuid, admin, store } from './helpers/checklistPhotoFixture.mjs'
const read = name => readFileSync(new URL(`../../app/supabase/migrations/${name}`, import.meta.url), 'utf8')
const inactive = uuid(5), deleted = uuid(6), ordinary = uuid(70), next = uuid(71)

test('only a Super Admin can list or grant, and only to an active Admin', async () => {
 const { db } = await setup()
 try {
  await db.exec('reset role')
  await db.exec(`alter table public.user_profiles add column email text; alter table public.user_profiles add column settings jsonb default '{}'; grant select,update,delete on public.user_profiles to authenticated; insert into public.user_profiles(id,role,is_active,name) values('${ordinary}','admin',true,'Ordinary'),('${next}','admin',true,'Next')`)
  await db.exec(read('20261118145030_super_admin_checklist_editor.sql'))
  await db.exec(read('20261229180000_super_admin_grants.sql'))
  await root(db, 'insert into configuration_private.super_admins(user_id) values($1)', [admin])
  const grant = id => db.query('select public.grant_super_admin($1)', [id])
  const list = async () => (await db.query('select super_admin_accounts id from public.super_admin_accounts()')).rows.map(r => r.id).sort()

  for (const id of [ordinary, store, inactive, '']) {
   await actor(db, id)
   await assert.rejects(grant(ordinary), /Super Admin required/)
   await assert.rejects(list(), /Super Admin required/)
  }
  for (const role of ['anon', 'service_role']) {
   await actor(db, role === 'anon' ? '' : admin, role)
   await assert.rejects(grant(ordinary), /permission denied/)
  }

  await actor(db, admin)
  assert.deepEqual(await list(), [admin])
  for (const id of [store, inactive, deleted, uuid(999), null]) await assert.rejects(grant(id), /Only an active Admin/)
  await db.query("select set_config('request.headers','{\"x-tm-impersonation\":\"x\"}',false)")
  await assert.rejects(grant(next), /Stop impersonating/)
  await db.query("select set_config('request.headers','{}',false)")
  assert.deepEqual(await list(), [admin])

  await grant(next); await grant(next)
  assert.deepEqual(await list(), [admin, next].sort())
  assert.equal((await root(db, 'select granted_by from configuration_private.super_admins where user_id=$1', [next]))[0].granted_by, admin)
  await assert.rejects(db.query('delete from configuration_private.super_admins'), /permission denied/)

  // The new Super Admin is protected at once and can pass the capability on.
  await actor(db, ordinary)
  await assert.rejects(db.query("update public.user_profiles set role='store' where id=$1", [next]), /Super Admin/)
  await actor(db, next)
  await grant(ordinary)
  assert.equal((await list()).length, 3)

  // Demotion removes the power without needing a revoke.
  await db.query("update public.user_profiles set role='store' where id=$1", [ordinary])
  await actor(db, ordinary)
  await assert.rejects(grant(next), /Super Admin required/)
 } finally { await db.close() }
})
