import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

test('all five helpers require an active account and retain distinct site scopes', async () => {
  const { PGlite } = await import(pathToFileURL(process.env.PGLITE_MODULE).href)
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create schema tm_ops_authorization;
      alter default privileges revoke execute on functions from public;
      alter default privileges grant execute on functions to authenticated;
      create function auth.uid() returns uuid language sql as
        $$select nullif(current_setting('test.actor'),'')::uuid$$;
      create table user_profiles(id uuid,role text,location_id uuid,is_active boolean,deleted_at timestamptz);
      create table manager_locations(manager_id uuid,location_id uuid);
      create function tm_ops_authorization.active_account() returns boolean language sql security definer as
        $$select current_setting('test.guest')='no' and exists(select from public.user_profiles where id=auth.uid()
          and is_active and deleted_at is null and role in ('store','admin','area_manager'))$$;
      insert into user_profiles select md5(k)::uuid,case when k='admin' then 'admin' else 'store' end,
        md5('home')::uuid,k<>'inactive',case when k='deleted' then now() end
        from unnest(array['admin','store','inactive','deleted']) k;
      insert into manager_locations select id,md5('assigned')::uuid from user_profiles;
    `)
    const migration = await readFile(new URL('../../app/supabase/migrations/20261214235500_active_role_helpers.sql',import.meta.url),'utf8')
    await db.exec(migration)
    await db.exec(migration)
    await db.exec('set role authenticated')
    for (const actor of ['admin','store','inactive','deleted','missing','guest']) {
      await db.query("select set_config('test.actor',md5($1),false),set_config('test.guest',$2,false)",
        [actor==='guest'?'admin':actor,actor==='guest'?'yes':'no'])
      const role = ['admin','store'].includes(actor) ? actor : null
      for (const site of ['home','assigned','other']) {
        const { rows:[result] } = await db.query(`select current_user_role() as current_role_label,get_user_role() as label,
          user_manages_location(loc) as assigned,user_can_edit_location(loc) as edit,user_can_manage_location(loc) as manage
          from (select md5($1)::uuid loc) s`,[site])
        assert.deepEqual(result,{current_role_label:role,label:role,assigned:!!role && site!=='other',
          edit:role==='admin'||!!role && site!=='other',manage:role==='admin'||!!role && site==='assigned'},actor+' '+site)
      }
    }
  } finally { await db.close() }
})
