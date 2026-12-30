import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { gmSectionNames, sectionOrder, templateFields, marketFields } from '../../src/leadership/meetingAgendaTools.js'

test('Sunday schedule creates scoped, editable, idempotent drafts and honors exceptions', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  const read = name => readFile(new URL(name, import.meta.url),'utf8')
  await db.exec(await read('workspace_postgres.sql'))
  for (const name of ['20261203232239_leadership_workspace','20261208010236_leadership_live_meeting_drafts',
    '20261208133749_leadership_delete_drafts','20261216020000_gm_master_template','20261216030000_market_templates',
    '20261226090000_recurring_meetings']) {
    const sql = await read('../../supabase/migrations/' + name + '.sql')
    // Embedded Postgres has no daemon. Exercise its exact command with a controlled clock below.
    await db.exec(sql.replace(/create extension if not exists pg_cron;[\s\S]*?commit;/,'commit;'))
  }
  const user = n => '00000000-0000-4000-8000-00000000000' + n
  const site = '10000000-0000-4000-8000-000000000001'
  const query = async (sql,...params) => (await db.query('select '+sql+' as value',params)).rows[0].value
  const actor = async n => {
    await db.exec('reset role; set role authenticated;')
    await query("set_config('request.jwt.claim.sub',$1,false)",user(n))
  }
  const schedule = input => query('leadership_schedule($1)',input && JSON.stringify(input))
  const generate = async time => {
    await db.exec('reset role')
    return query('leadership_private.prepare_meetings($1)', time)
  }
  const gm = { op:'add',kind:'one_on_one',location_id:site,gm_id:user(4),starts:'10:30',weekday:2 }
  const monday = { op:'add',kind:'monday',market:'North',zone:'America/New_York',starts:'09:00',weekday:1 }
  const friday = { ...monday,kind:'friday',weekday:5 }
  const settings = {intro:'Agenda',prompts:{test:'Review'},topicOrder:['test']}
  await db.query('update leadership_private.gm_template set settings=$1',[JSON.stringify(settings)])
  await actor(4)
  await assert.rejects(schedule(gm),/Access denied/)
  await actor(2)
  await assert.rejects(schedule(monday),/access/)
  await assert.rejects(schedule({...gm,gm_id:user(5)}),/active GM/)
  await actor(3)
  await assert.rejects(query('leadership_private.prepare_meetings(now())'),/permission/)
  await assert.rejects(schedule({...monday,zone:'invalid'}),/valid time zone/)
  const [one] = await schedule(gm)
  assert.equal(one.zone,'America/Chicago')
  assert.deepEqual(await schedule(null),[one])
  await schedule(monday)
  const rows = await schedule(friday)
  const push = rows.find(r=>r.kind==='friday')
  await actor(1)
  await assert.rejects(schedule({op:'pause',id:one.id}),/unavailable/)
  await assert.rejects(schedule(gm),/already schedules/)
  await actor(3)
  const week = '2030-01-07'
  await schedule({op:'skip',id:push.id,week})
  await schedule({op:'move',id:one.id,week,weekday:3,starts:'11:45'})
  await db.exec('reset role')
  await db.exec(await read('../../supabase/migrations/20261228150000_sunday_business_weeks.sql'))
  await actor(3)
  assert.equal((await schedule(null)).find(r=>r.id===one.id).exceptions[0].sunday,'2030-01-06')
  await schedule({op:'move',id:one.id,week:'2030-01-20',weekday:7,starts:'08:00'})
  assert.equal(await generate('2030-01-06 10:59Z'),0)
  assert.equal(await generate('2030-01-06 11:00Z'),1)
  assert.equal(await generate('2030-01-06 12:00Z'),1)
  assert.equal(await generate('2030-01-06 13:00Z'),0)
  await actor(3)
  const inbox = () => query('leadership_meeting_inbox()')
  const open = id => query('leadership_open_entry($1)',id)
  const [market,meeting] = await inbox()
  assert.equal(market.state,'Ready for review')
  assert.equal(meeting.date,'2030-01-09')
  assert.equal(meeting.starts,'11:45:00')
  const draft = await open(meeting.id)
  assert.equal(draft.status,'draft')
  // The server's default order may still name retired sections. The app leaves them out.
  assert.deepEqual({...draft.coaching,sectionOrder:sectionOrder(draft.coaching.sectionOrder,gmSectionNames(draft.body))},
    templateFields({settings,revision:0}).coaching)
  assert.equal(JSON.parse(draft.body.briefing_content)[0].text,'Agenda')
  assert.deepEqual((await open(market.id)).snapshot,marketFields('monday',{settings:{},revision:0}).snapshot)
  await assert.rejects(schedule({op:'skip',id:one.id,week}),/Already prepared/)
  const recap = await open(market.id)
  const save = value => query('leadership_save_entry($1)',JSON.stringify(value))
  const edited = await save({...recap,body:{leadership:'My notes'},scheduled_time:'09:45'})
  assert.equal(await generate('2030-01-08 13:00Z'),0)
  await actor(3)
  assert.equal((await open(recap.id)).body.leadership,'My notes')
  assert.equal((await inbox())[0].starts,'09:45:00')
  const snapshot = {periods:[{label:'WTD',rows:[]},{label:'MTD',rows:[]}]}
  const complete = await save({...edited,status:'complete',snapshot})
  assert.equal((await inbox()).find(m=>m.id===complete.id).state,'Completed')
  await assert.rejects(save(edited),/finalized/)
  assert.deepEqual((await open(complete.id)).snapshot,snapshot)
  await actor(2)
  assert.deepEqual(await inbox(),[])
  await assert.rejects(open(meeting.id),/unavailable/)
  await actor(3)
  await query('leadership_delete_draft($1)',meeting.id)
  assert.equal(await generate('2030-01-07 13:00Z'),0)
  await actor(3)
  await schedule({op:'pause',id:one.id})
  assert.equal(await generate('2030-01-13 13:00Z'),2)
  await actor(3)
  assert.equal((await inbox()).find(r=>r.kind==='friday').date,'2030-01-18')
  await schedule({...gm,op:'save',id:one.id})
  assert.equal(await generate('2030-01-20 12:00Z'),3)
  await actor(3)
  const sunday = await query('leadership_workspace($1)','2030-01-20')
  assert.deepEqual(sunday.entries.map(r=>r.meeting_date),['2030-01-20','2030-01-21','2030-01-25'])
  assert.equal((await query('leadership_workspace($1)','2030-01-26')).entries.length,3)
  assert.equal((await query('leadership_workspace($1)','2030-01-19')).entries.length,2)
  assert.equal(await generate('2030-01-26 21:00Z'),0)
  await db.exec("reset role; update user_profiles set is_active=false where role='store'")
  assert.equal(await generate('2030-07-07 10:00Z'),2)
  assert.equal(await generate('2030-07-07 11:00Z'),0)
  await actor(3)
  const workspace = await query('leadership_workspace($1)','2030-07-15')
  const manual = await save({draft_opened_at:workspace.draft_opened_at,kind:'monday',market:'North',meeting_date:'2030-07-15',status:'draft',
    body:{leadership:'Prepared early'},actions:[]})
  assert.equal(await generate('2030-07-14 10:00Z'),1)
  await actor(3)
  assert.equal((await open(manual.id)).body.leadership,'Prepared early')
  assert.equal((await inbox()).filter(m=>m.id===manual.id).length,1)
  assert.equal((await inbox()).find(m=>m.id===manual.id).starts,'09:00:00')
})
