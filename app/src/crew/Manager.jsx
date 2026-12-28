import LaborScheduleMatrix from '../components/LaborScheduleMatrix'
import Messages,{useInbox} from './Messages'
import QRCode from 'qrcode'
import React,{useState,useEffect,useRef} from 'react'
import {supabase} from '../lib/supabase'
import {days,addDays,shiftPaidMinutes} from '../utils/laborPlanner'
import {describe,partnerConflict,prepareExchange,span} from './schedule'
function ShareCrew({url}){
 const [qr,setQR]=useState(''), [status,notice]=useState('')
 if(!url || !/^https:\/\/[^/?#@\s]+\/?$/i.test(url))return <p>Crew sign-in link is awaiting setup.</p>
 const message='Open TM Crew at '+url+' and sign in using the method arranged with your home manager. Never share your password or sign-in code.'
 return <div className="my-3">
   <p>{url}</p>
   <button className="underline mr-4" onClick={async()=>{try{await navigator.clipboard.writeText(message);notice('Invitation copied.')}catch{notice('Copy the link above.')}}}>Copy invite</button>
   <a className="underline mr-4" href={'mailto:?subject=Your%20TM%20Crew%20schedule&body='+encodeURIComponent(message)}>Draft email</a>
   <a className="underline mr-4" href={'sms:?body='+encodeURIComponent(message)}>Text link</a>
   <button className="underline" onClick={async()=>{try{setQR(qr?'':await QRCode.toDataURL(url,{width:240}))}catch{notice('Unable to display QR. Copy the link instead.')}}}>{qr?'Hide QR':'Show QR'}</button>
   {qr&&<img alt="Scan to open TM Crew sign-in" src={qr}/>}<p role="status">{status}</p>
 </div>
}
export function TeamAccess({site,employee,access,member,locked,button,refresh,provision,revoke}){
 const [busy,wait]=useState(false),[slip,show]=useState(null),[error,fail]=useState('')
 const id=employee.id,name=employee.name,account=access?.accounts?.[id]
 useEffect(()=>{
   if(!slip)return
   const hide=()=>show(null),timer=setTimeout(hide,60000)
   document.addEventListener('visibilitychange',hide)
   return ()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',hide)}
 },[slip])
 if(employee.home)return <small>Managed at {employee.home}</small>
 async function change(action,email){
   const prompt=action==='email'?'End password access and switch '+name+' to '+email+'?':
     action==='reset'?'End the current session and reset the password for '+name+'?':'Issue a private TM Crew login to '+name+'?'
   if(!window.confirm(prompt))return
   wait(true);show(null);fail('')
   try{
     const {data,error}=await supabase.rpc('crew_credentials',{p_site:site,p_employee:id,p_action:action,p_email:email})
     if(error||!data)throw Error()
     if(action==='email')await provision(id)
     else show(data)
     await refresh()
   }catch{fail('Could not confirm this change. Refresh Crew and check the employee’s home site and access.')}
   finally{wait(false)}
 }
 const disabled=locked||busy
 if(slip&&!locked)return <section className="rounded-lg p-3 border" role="status">
   <strong>Private login for {name}</strong>
   <p>Username <code>{slip.username}</code></p>
   <p>Temporary password <code style={{overflowWrap:'anywhere'}}>{slip.temporary}</code></p>
   <p>Expires in 24 hours. Hand it directly to {name}. This display closes in one minute.</p>
   <button className={button} onClick={()=>show(null)}>Hide credentials</button>
 </section>
 return <div className="flex flex-wrap gap-2 items-center">
   {account&&<span>{account.username} · {account.expired?'Temporary password expired':account.temporary?'Password change required':'Password active'}</span>}
   {access?.url&&(!member||account)&&<button type="button" disabled={disabled} className={button}
     onClick={()=>change(account?'reset':'issue')}>{account?'Reset password':'Issue login'}</button>}
   {member&&!member.active&&!account&&access?.emailReady&&<button className={button} disabled={disabled} onClick={()=>provision(id)}>Check sign-in</button>}
   {access?.emailReady&&(!member||account)&&<form onSubmit={ev=>{
     ev.preventDefault()
     const email=ev.currentTarget.elements.address.value.trim()
     if(account)change('email',email)
     else if(window.confirm('Allow '+email+' to see the published team schedule as '+name+'?'))refresh('invite',{employee:id,email})
   }}>
     <input type="email" name="address" required className={button} placeholder="Personal email" aria-label={'Personal email for '+name}/>
     <button disabled={disabled} className={button}>{account?'Switch to email':'Link email'}</button>
   </form>}
   {member&&<button disabled={disabled} className={button} onClick={()=>window.confirm('Revoke '+name+'’s Crew access and cancel pending requests?')&&revoke()}>Revoke</button>}
   {error&&<p role="alert">{error}</p>}
 </div>
}

export default function Manager({onPartnerBusy,site,week,revision,unsaved,locked,roster,plan,edit,warnings,button,tab,view,save,saveError,message,saving,block}){
 const [access,configure]=useState(null)
 const [board,set]=useState(null), [error,fail]=useState(''), [busy,wait]=useState(false)
 const partner=roster?.find(e=>e.home)?.home
 const inbox=useInbox(async payload=>{
   const {data,error}=await supabase.rpc('crew_manager_messages',{p_site:site,p_data:payload})
   if(error)throw error
   return data
 },tab==='Messages')
 const seq=useRef(0)
 async function provision(employee){
   wait(true);fail('')
   try{
     const res=await supabase.functions.invoke('crew-access',{body:{action:'provision',site,employee}})
     if(res.error||!res.data?.ready)throw Error()
     fail('Sign-in ready. Share the Crew link with this employee.')
   }catch{fail('Sign-in is still unavailable. Check Crew setup and try again.')}
   finally{wait(false)}
 }
 async function run(action='read',data={}){
   const id=++seq.current
   wait(true);fail('')
   try{
     const result=await supabase.rpc('crew_manage',{p_site:site,p_week:week,p_action:action,p_data:{...data,revision}})
     if(result.error)throw result.error
     if(seq.current===id){
       set(result.data)
       onPartnerBusy?.(result.data.partnerBusy ?? result.data.partnerShifts ?? [])
       if(action==='invite')await provision(data.employee)
     }
   }catch(e){if(id===seq.current)fail(e.code==='23505'?'That email or employee is already linked.':e.message)}
   finally{if(id===seq.current)wait(false)}
 }
 useEffect(()=>{
   let current=true
   configure(null)
   if(tab==='Team'&&!locked){
     supabase.rpc('crew_credentials',{p_site:site,p_action:'status'}).then(({data,error})=>{
       if(current)configure(error?{}:data)
     },()=>{if(current)configure({})})
   }
   return ()=>{current=false}
 },[site,tab,board,locked])
 useEffect(()=>{run();return ()=>{seq.current++}},[site,week,revision])
 const name=id=>roster.find(x=>x.id===id)?.name||'Inactive employee'
 const saveButton=<button type="button" disabled={locked} className={button+' crew-save'} data-next={unsaved||!revision} onClick={save}>Save draft</button>
 const feedback=<>
   {saveError&&<p role="alert">{saveError}</p>}
   {block&&<p role="status">{block}</p>}
   {saving?<p role="status">Working…</p>:message&&message!=='Draft saved.'&&<p role="status">{message}</p>}
   {error&&<p role="alert">{error}</p>}
 </>
 if(!board)return <div className="crew-board planner-actions bg-white dark:bg-tm-dark-surface">
   <div className="flex flex-wrap items-center gap-2">{saveButton}
    <span role="status">{error?'TM Crew unavailable. Draft tools remain available.':'Loading publication status…'}</span>
    {error&&<button onClick={()=>run()}>Retry</button>}
   </div>{feedback}
 </div>
 const conflicts=plan.shifts.filter(s=>{
   const a=board.members.find(m=>m.id===s.employeeId)?.availability
   return a && (!a[s.day]||s.start<a[s.day][0]||s.end>a[s.day][1])
 })
 const overlaps=plan.shifts.filter(s=>partnerConflict(s,board.partnerBusy ?? board.partnerShifts))
 const pending=board.requests.filter(r=>r.status==='Pending').length
 const published=revision>0 && board.revision===revision && !unsaved
 const canPublish=!overlaps.length&&revision>0&&!unsaved&&!busy&&!locked
 function release(r){
   const summary=[...(warnings.length?[warnings.length+' draft warnings. Check coverage and overtime before posting.',...warnings.slice(0,4)]:[]),...conflicts.map(s=>name(s.employeeId)+' outside availability on '+days[s.day])]
   if(window.confirm((r?'Approve '+r.kind+' for '+name(r.employee)+' and publish':'Publish')+' the entire saved week starting '+week+' to TM Crew?\n'+summary.join('\n')))
     run(r?'approve':'publish',r?{id:r.id}:{})
 }
 return <>
 <div className="crew-board planner-actions bg-white dark:bg-tm-dark-surface">
  <div className="flex flex-wrap items-center gap-2">
   {['Schedule','Requests','Team'].map(t=><button className={button} key={t} aria-pressed={tab===t} onClick={()=>view(t)}>{t}{t==='Requests'?' ('+pending+')':''}</button>)}
   {partner&&<button className={button} aria-pressed={tab==='Shared'} disabled={busy} onClick={()=>{view('Shared');run()}}>Shared schedule · {partner}</button>}
   <button className={button} aria-pressed={tab==='Messages'} onClick={()=>view('Messages')}>{inbox.label}</button>
   <button className={button} disabled={busy} onClick={()=>run()}>Refresh Crew</button>
   {tab!=='Shared'&&tab!=='Messages'&&<><b role="status" className="ml-auto">{unsaved||!revision?'Unsaved':published?'Published':overlaps.length?'Check overlaps':'Draft saved'}</b>
   {saveButton}
   <button disabled={!canPublish||published} className={button+' crew-publish'} data-next={canPublish&&!published} onClick={()=>release()}>Publish to TM Crew</button></>}
  </div>
  {feedback}
  {!!board.revision&&tab==='Team'&&<p>Published revision {board.revision} · {board.members.filter(m=>m.ack).length}/{board.members.length} acknowledged</p>}
  {!!overlaps.length&&<p role="alert">Resolve partner draft or published overlaps before saving or publishing · {overlaps.map(s=>name(s.employeeId)+' '+days[s.day]).join(', ')}</p>}
 </div>
 <div className="crew-board">
  {tab==='Messages'&&<Messages inbox={inbox} manager/>}
  {tab==='Shared'&&partner&&<section>
    <h3>Site {partner} · Published schedule · {week} through {addDays(week,6)} · View only</h3>
    {busy?'Refreshing…':error?'Refresh Crew to reload the partner schedule.':board.partnerShifts?.length?
      <LaborScheduleMatrix disabled week={week} roles={[]} shifts={board.partnerShifts}
        roster={roster.filter(e=>board.partnerShifts.some(s=>s.employeeId===e.id))}
        combined={board.partnerShifts.reduce((sum,s)=>sum+shiftPaidMinutes(s),0)}/>
      :<p>No published shifts for this week.</p>}
  </section>}
  {tab==='Schedule'&&conflicts.length>0&&<details className="crew-advisory">
    <summary className="cursor-pointer font-semibold">Outside availability ({conflicts.length}) · Advisory only</summary>
    {conflicts.map((s,i)=>{
      const available=board.members.find(m=>m.id===s.employeeId).availability[s.day]
      return <p key={i}>{name(s.employeeId)} · {days[s.day]} · Shift {span([s.start,s.end])} · {available?'Available '+span(available):'Off'}</p>
    })}
  </details>}
  {tab==='Requests'&&<><p>Requests for this week. Adjust shifts in the draft, check coverage and save before approving. Approval publishes the whole saved week.</p>
   {!board.requests.length&&<p>No requests this week.</p>}
   {board.requests.map(r=><div className="crew-line" key={r.id}>
    <div><strong>{r.kind} · {addDays(week,r.day)} · {name(r.employee)} {r.partner&&' / '+name(r.partner)}</strong>
    <p>{describe(r)} · {r.status}</p><p>{r.note}</p></div>
    {r.status==='Pending'&&<>
      {r.partner&&<button className={button} disabled={locked||busy} onClick={()=>{try{const next=prepareExchange(plan,r);edit(()=>next);view('Schedule');fail('')}catch(e){fail(e.message)}}}>Apply to draft</button>}
      <button className={button} disabled={busy||locked} onClick={()=>run('decline',{id:r.id})}>Decline</button>
      <button className={button} disabled={!canPublish} onClick={()=>release(r)}>Approve & publish</button>
    </>}
   </div>)}</>}
  {tab==='Team'&&<><p>Only the home site manages access. Verify the employee in person. Share the link separately from any temporary password.</p>
   {access?.url?<details><summary className="cursor-pointer font-semibold">Share Crew link</summary><ShareCrew url={access.url}/></details>:<p>{locked?'View only':access?'Sign-in setup is unavailable for this site or account.':'Checking access…'}</p>}
   {roster.map(e=>{
    const member=board.members.find(m=>m.id===e.id)
    const away=board.partnerShifts?.filter(s=>s.employeeId===e.id)||[]
    const total=[...away,...plan.shifts.filter(s=>s.employeeId===e.id)].reduce((n,s)=>n+shiftPaidMinutes(s),0)
    return <div className="crew-line" key={e.id}><div><b>{e.name}</b> · {member?.active?'Connected':member?'Linked · not signed in':'Not linked'} {member?.ack&&' · Acknowledged'}
    {away.length>0&&<p>Published at partner site · {away.map(s=>days[s.day]+' '+span([s.start,s.end])).join(', ')} · {(total/60).toFixed(2)} h including this draft</p>}
    {member?.availability&&<details><summary className="cursor-pointer">Availability</summary><p>{member.availability.map((h,d)=>days[d].slice(0,3)+' '+(h?span(h):'Off')).join(' · ')}</p></details>}</div>
    <TeamAccess key={site+e.id} site={site} employee={e} member={member} access={access}
      locked={locked||busy||!access} button={button} refresh={run} provision={provision}
      revoke={()=>run('revoke',{employee:e.id})}/></div>
   })}</>}
 </div>
 </>
}
