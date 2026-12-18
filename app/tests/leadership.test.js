import assert from 'node:assert/strict'
import test from 'node:test'
import { agenda, gmMeetingWeeks, gmTeamSalesRange, leadershipAccountability, leadershipWeek, meetingAgenda, meetingKpiRanges, meetingRanges, meetingStandards, openActionsForMeeting, recapEmail } from '../src/leadership/meetingModel.js'

test('the weekly agenda retains every numbered section and three meeting standards', () => {
  assert.deepEqual(agenda.map(([title]) => title), [
    '1. Scheduling & Performance', '2. Compliance', '3. Current Challenges & Support', '4. Staffing & Coaching',
    '5. Ownership Log & Site Goals', '6. Reviews & Cancellations', '7. Damage Claims', '8. Improper Sales Audit',
  ])
  assert.equal(meetingStandards.length,3)
})

test('market operations use Sunday boundaries and the Thursday cutoff for Friday', () => {
  const locations = [{timezone:'America/Chicago'},{timezone:'America/Los_Angeles'}]
  const now = new Date('2026-12-03T07:00:00Z')
  assert.equal(leadershipWeek('2026-12-06'),'2026-11-30')
  assert.deepEqual(meetingRanges('friday','2026-12-11',locations,now), [
    {label:'WTD',start:'2026-12-06',end:'2026-12-10'},
    {label:'MTD',start:'2026-12-01',end:'2026-12-10'},
  ])
  assert.deepEqual(meetingRanges('monday','2026-12-07',locations,new Date('2026-12-07T15:00:00Z')), [
    {label:'Last Week',start:'2026-11-29',end:'2026-12-05'},
    {label:'MTD',start:'2026-12-01',end:'2026-12-05'},
  ])
  assert.equal(meetingRanges('one_on_one','2026-12-04',locations,now)[1].end, '2026-12-01')
})

test('only Friday KPI WTD starts Monday, including across a month boundary', () => {
  for (const [date, monday, thursday] of [['2026-12-18','2026-12-14','2026-12-17'], ['2026-12-04','2026-11-30','2026-12-03']]) {
    const ranges = meetingRanges('friday', date, [])
    const [wtd, mtd] = meetingKpiRanges('friday', date, ranges)
    assert.deepEqual(wtd, { label: 'WTD', start: monday, end: thursday })
    assert.deepEqual(mtd, { label: 'MTD', start: '2026-12-01', end: thursday })
    assert.equal(new Date(ranges[0].start).getUTCDay(), 0)
  }
  for (const kind of ['monday','one_on_one']) {
    const ranges = meetingRanges(kind, '2026-12-14', [])
    assert.equal(meetingKpiRanges(kind, '2026-12-14', ranges), ranges)
  }
})

test('recap includes explicit commitments and omits private form responses', () => {
  const text = recapEmail({meeting_date:'2026-12-03',body:{summary:'Agreed priorities',support:'Site visit'},
    coaching:{notes:'Confidential marker'}}, {gm:'GM',site:'Site',reviewer:'Reviewer'},
  [{action:'Schedule interview',owner:'GM',target:'Two candidates',due_date:'2026-12-06'}])
  assert.match(text,/Site visit/)
  assert.match(text,/Two candidates/)
  assert.doesNotMatch(text,/Confidential marker/)
})

test('accountability counts finalized occurrences and individual recipients once', () => {
  const sites = [{id:'north'},{id:'south'}]
  const entries = [
    {kind:'one_on_one',site_ids:['north'],location_id:'north',status:'complete'},
    {kind:'one_on_one',site_ids:['south'],location_id:'south',status:'draft'},
    {kind:'monday',site_ids:['north','south'],market:'Market',status:'complete'},
    {kind:'friday',site_ids:['north','south'],market:'Market',status:'published',recipients:[
      {location_id:'north',acknowledged_at:'2026-12-04'}, {location_id:'south'},
    ]},
  ]
  const counts = leadershipAccountability({sites,markets:['Market'],entries,assignments:[]})
  assert.deepEqual([counts.oneOnOnes,counts.monday,counts.friday,counts.acknowledgments,counts.recipients],[1,1,1,1,2])
})

test('carry-forward uses outstanding commitments in the same location or market', () => {
  const actions = [{id:'open',site_ids:['north'],market:'Market',meeting_date:'2026-11-30'},
    {id:'completed',site_ids:['north'],meeting_date:'2026-11-29',completed_at:'2026-12-01'},
    {id:'other',site_ids:['south'],market:'Elsewhere',meeting_date:'2026-12-01'},
    {id:'future',site_ids:['north'],market:'Market',meeting_date:'2026-12-20'}]
  const entry = {kind:'one_on_one',location_id:'north',meeting_date:'2026-12-03'}
  assert.deepEqual(openActionsForMeeting(actions,entry).map(action=>action.id),['open'])
  assert.deepEqual(openActionsForMeeting(actions,{...entry,kind:'friday',market:'Market'}).map(action=>action.id),['open'])
})


test('editable meetings omit PTO fields and finalized records retain saved answers', () => {
  const coaching = { pto: 'Yes', pto_details: 'Saved dates', shift_coverage: 'Yes' }
  const keys = (record, locked) => meetingAgenda(record, locked).flatMap(([, fields]) => fields.map(([key]) => key))
  const original = agenda.flatMap(([, fields]) => fields.map(([key]) => key))
  assert.deepEqual(keys(coaching, false), original.filter(key => !['pto', 'pto_details'].includes(key)))
  assert.deepEqual(keys(coaching, true), original)
  assert.deepEqual(keys({}, true), keys({}, false))
  assert.equal(coaching.pto_details, 'Saved dates')
})

test('meetings use the containing Sunday schedule and exactly four preceding complete weeks', () => {
  for (const date of ['2027-01-03', '2027-01-06', '2027-01-09']) {
    assert.deepEqual(gmMeetingWeeks(date), {
      scheduleStart: '2027-01-03', trends: { start: '2026-12-06', end: '2027-01-02' },
    })
  }
  assert.equal(gmMeetingWeeks('2027-01-10').scheduleStart, '2027-01-10')
})


test('Team Member Sales uses 14 site-local calendar days ending yesterday, including across midnight and months', () => {
  assert.deepEqual(gmTeamSalesRange('America/Chicago', new Date('2026-12-17T15:00:00Z')),
    {start:'2026-12-03',end:'2026-12-16'})
  const nearMidnight = new Date('2027-01-01T05:30:00Z')
  assert.deepEqual(gmTeamSalesRange('America/New_York', nearMidnight), {start:'2026-12-18',end:'2026-12-31'})
  assert.deepEqual(gmTeamSalesRange('America/Chicago', nearMidnight), {start:'2026-12-17',end:'2026-12-30'})
  assert.deepEqual(gmTeamSalesRange('America/Chicago', new Date('2026-03-09T13:00:00Z')),
    {start:'2026-02-23',end:'2026-03-08'})
})
