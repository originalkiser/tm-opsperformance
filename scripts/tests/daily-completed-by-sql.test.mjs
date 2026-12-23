import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

test('daily attribution is required on inserts and retained across legacy upserts', { skip: !process.env.PGLITE_MODULE }, async t => {
  const { PGlite } = await import(pathToFileURL(process.env.PGLITE_MODULE).href)
  const db = new PGlite()
  t.after(() => db.close())
  const tables = ['budget_daily_entries', 'ownership_log_entries']
  await db.exec('create role anon; create role authenticated;')
  for (const table of tables) await db.exec(`
    create table public.${table}(id integer primary key, amount int, submitted_at date default '2026-10-01');
    grant select, insert, update on public.${table} to authenticated;
    insert into public.${table}(id, amount) values (1, 30);
  `)
  await db.exec(readFileSync(new URL('../../app/supabase/migrations/20261223190000_daily_completed_by.sql', import.meta.url), 'utf8'))
  await db.exec('set role authenticated')
  for (const table of tables) {
    const save = (id, name) => db.query(`insert into public.${table}(id, amount, completed_by_name)
      values ($1,40,$2) on conflict (id) do update set amount=excluded.amount, completed_by_name=excluded.completed_by_name
      returning completed_by_name, submitted_at::text, amount`, [id, name])
    assert.deepEqual((await save(1, null)).rows[0], { completed_by_name: null, submitted_at: '2026-10-01', amount: 40 })
    for (const bad of [null, '', '  ', '\t', 'x'.repeat(121)]) await assert.rejects(save(2, bad), e => ['23502','23514'].includes(e.code))
    assert.equal((await save(2, "Rae O'Neil")).rows[0].completed_by_name, "Rae O'Neil")
    await assert.rejects(save(2, null), { code: '23502' })
    assert.equal((await save(2, 'Rae Taylor')).rows[0].completed_by_name, 'Rae Taylor')
    await save(1, 'Alex Rivera')
    await assert.rejects(save(1, null), { code: '23502' })
  }
})
