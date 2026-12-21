import test from 'node:test'
import assert from 'node:assert/strict'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'

const range = { start:'2026-12-13', end:'2026-12-19' }
const old = { evidence_id:'older', period_date:'2026-12-01', addressed_at:null, reason:'quality' }
const done = { evidence_id:'resolved', period_date:'2026-12-16', addressed_at:'2026-12-17', reason:'incorrect' }
const articles = h => h.all(n=>n.type==='article')
const button = (h,label) => h.find(n=>n.type==='button' && n.props.children===label)
function market(selected=[],locked=false,toggle=()=>{}) {
  let data=[done,old]
  const rpc = async (name,args) => {
    if(name==='set_friday_photo_flag'){
      assert.equal(args.p_addressed,true)
      data=data.map(r=>r.evidence_id===args.p_attachment ? {...r,addressed_at:'2026-12-21'} : r)
      return {}
    }
    return {data}
  }
  return locationHelpHarness('leadership/FridayPhotoReview',{supabase:{rpc},withViewWrite:fn=>fn()},
    {market:'Market',range,userId:'viewer',selected,locked,toggle})
}

test('market drafts hide addressed flags even in range and clear older outstanding ones after saving',async()=>{
  const h=market()
  await h.flush()
  assert.equal(articles(h).length,1)
  assert.match(articles(h)[0].props.children[0].props.children,/2026-12-01/)
  await button(h,'Mark addressed').props.onClick()
  await h.flush()
  assert.equal(articles(h).length,0)
  assert.match(h.find(n=>n.props.role==='status').props.children,/No outstanding/)
})
test('explicit addressed summaries remain removable without showing a review card or modifying finalized content',async()=>{
  let removed
  const selected=[{photoFlag:done.evidence_id}]
  const h=market(selected,false,(row,include)=>{removed=[row.evidence_id,include]})
  await h.flush()
  assert.equal(articles(h).length,1)
  button(h,'Remove summary').props.onClick()
  assert.deepEqual(removed,['resolved',false])
  const locked=market(selected,true)
  await locked.flush()
  assert.equal(articles(locked).length,1)
  assert.equal(button(locked,'Mark addressed'),undefined)
  assert.equal(button(locked,'Remove summary'),undefined)
})
test('GM review never mounts resolved evidence and refresh removes newly addressed items',async()=>{
  let data=[done,old]
  const h=locationHelpHarness('leadership/MeetingSections',{supabase:{rpc:async()=>({data})}},
    {site:'site',...range,blocks:[]},'FlaggedPhotos')
  await h.flush()
  assert.deepEqual(h.all(n=>n.props.row).map(n=>n.props.row.evidence_id),['older'])
  data=[done]
  button(h,'Refresh flags').props.onClick()
  await h.flush()
  assert.equal(h.all(n=>n.props.row).length,0)
  assert.match(h.find(n=>n.props.role==='status').props.children,/No outstanding/)
})
