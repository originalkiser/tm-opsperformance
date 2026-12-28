import Messages,{useInbox} from './Messages'
import React,{useState,useEffect,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import {createClient} from '@supabase/supabase-js'
import {days,addDays,clock,minutes,shiftPaidMinutes} from '../utils/laborPlanner'
import {getEffectiveSchedule,DEFAULT_TIMEZONE} from '../utils/operatingHours'
import {useForecast,WeatherDay,ForecastInfo} from './Forecast'
import {describe,span} from './schedule'
import './crew.css'
import PasswordLogin from './PasswordLogin'
const passwordGateway=import.meta.env.VITE_CREW_PASSWORD_GATEWAY

const {VITE_CREW_AUTH_URL:url,VITE_CREW_AUTH_PUBLISHABLE_KEY:key,VITE_CREW_GATEWAY:gateway}=import.meta.env
const client=url&&key&&gateway?createClient(url,key,{auth:{detectSessionInUrl:false,storageKey:'tm-crew-shared-v1'}}):null

function Login(){
 const [email,set]=useState(''), [sent,send]=useState(false), [status,msg]=useState(''),[busy,wait]=useState(false)
 async function submit(e){
   e.preventDefault()
   const token=e.currentTarget.elements.code?.value.trim()
   wait(true)
   try{
     if(!sent){
       const response=await fetch(gateway,{method:'POST',headers:{'Content-Type':'application/json'},
         credentials:'omit',redirect:'error',body:JSON.stringify({action:'code',email}),signal:AbortSignal.timeout(15000)})
       if(!response.ok)throw Error()
       send(true);msg('If your manager enabled this email, check your inbox for a one-time code.')
       return
     }
     const result=await client.auth.verifyOtp({email,token,type:'email'})
     if(result.error)throw result.error
     if(result.data.user?.role!=='crew_employee'){
       await client.auth.signOut({scope:'local'})
       throw Error()
     }

   }catch{msg('Unable to sign in. Check your email or code and try again.')}
   finally{wait(false)}
 }
 return <form className="card login" onSubmit={submit}><h1>Welcome to TM Crew</h1>
   <p>Use the personal email linked by your manager.</p>
   <label>Email<input type="email" autoComplete="email" required readOnly={sent} value={email} onChange={e=>set(e.target.value)}/></label>
   {sent&&<label>One-time code<input name="code" inputMode="numeric" autoComplete="one-time-code" required/></label>}
   <button disabled={busy} className="primary">{sent?'Sign in':'Email my code'}</button>
   {sent&&<button type="button" onClick={()=>{send(false);msg('')}}>Start over</button>}
   <p role="status">{status}</p></form>
}
function Availability({initial,save}){
 const [hours,set]=useState(initial||days.map(()=>null))
 const change=(i,h)=>set(hours.map((old,j)=>i===j?h:old))
 return <section className="card"><h2>Weekly availability</h2><p>Choose one recurring window per day. Unchecked days are unavailable. Changes do not remove published shifts.</p>
 {days.map((d,i)=><div className="line" key={d}><label><input type="checkbox" checked={!!hours[i]} onChange={e=>change(i,e.target.checked?[480,1200]:null)}/>{d.slice(0,3)}</label>
 {hours[i]?.map((n,k)=><input aria-label={d+(k?' end':' start')} key={k} type="time" value={clock(n)} onChange={e=>change(i,hours[i].map((t,j)=>j===k?minutes(e.target.value):t))}/> )}</div>)}
 <button className="primary" disabled={hours.some(h=>h&&(h.includes(null)||h[0]>=h[1]))} onClick={()=>save('availability',{hours})}>Save availability</button></section>
}
const wash=<svg aria-hidden="true" className="scene" viewBox="0 0 190 170"><circle cx="117" cy="109" r="90" fill="#387c90"/><path fill="#56bfbd" d="M34 170V79l74-34 75 34v91"/><path fill="#16455c" d="M55 170V95h106v75"/><path fill="#105269" stroke="#b9f6ec" strokeWidth="7" d="M27 81l81-37 79 37"/><path stroke="#4fc0bb" strokeWidth="4" strokeDasharray="6 4" d="M65 101v39m14-39v20m57-20v19m14-19v38"/><g fill="#b4f8e7"><circle cx="49" cy="118" r="7"/><circle cx="163" cy="105" r="4"/><circle cx="31" cy="130" r="4"/><path d="M47 165v-23l13-6 15-23h58l14 23 12 5v24Z"/></g><path fill="#123955" d="M70 135l10-17h49l10 17Zm12 14h43v8H82z"/><path stroke="white" strokeWidth="7" d="M53 148h19m62 0h19"/><path stroke="#071e35" strokeWidth="8" d="M48 166h20m69 0h20"/><path fill="#ffd370" d="M105 61l4 10 11 1-9 6 3 11-9-6-10 6 3-11-8-6 11-1Z"/></svg>

function Board({board:b,run,requestMessages}){
 const [tab,select]=useState('Home'),[day,pick]=useState(null),[team,all]=useState(false)
 const [idx,index]=useState(Math.max(0,days.findIndex((_,i)=>addDays(b.week,i)>=b.today))),[kind,type]=useState('Time off')
 const inbox=useInbox(requestMessages,tab==='Messages')
 const loc=b.location,tz=loc.timezone||DEFAULT_TIMEZONE
 const f=useForecast(loc.code,tz,getEffectiveSchedule(b.network,loc),b.week)
 const name=id=>b.team.find(e=>e.id===id)?.name||'Former employee'
 const mine=b.shifts.filter(s=>s.employeeId===b.id).sort((a,c)=>a.day-c.day||a.start-c.start)
 const date=d=>addDays(b.week,d)
 const now=new Date().toLocaleTimeString('en-GB',{timeZone:tz,hourCycle:'h23'})
 const next=mine.find(s=>date(s.day)>b.today||(date(s.day)===b.today&&s.end>minutes(now)))
 const target=kind==='Swap'||kind==='Cover'
 const published=new Date(b.published).toLocaleString('en-US',{timeZone:tz,month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})
 function request(e){
   e.preventDefault()
   const data=Object.fromEntries(new FormData(e.currentTarget))
   run('request',{...data,revision:b.revision,kind,day:idx})
 }
 return <>
 <div className="between"><div><h2>{name(b.id)}</h2><small>{loc.name} · {tz}</small></div><button onClick={()=>run('read')}>Refresh</button></div>
 {tab!=='Messages'&&b.sites?.length>1&&<section className="card">
  <b>My shifts at both locations</b>
  {b.sites.map(site=><div key={site.id} style={{marginTop:8}}>
   <button aria-pressed={site.id===loc.id} onClick={()=>run('read',{site:site.id})}>{site.name} {site.id===loc.id?'✓':'→'} {site.pending>0&&(' · '+site.pending+' offers')}</button>
   {site.mine.length===0&&<small> No published shifts</small>}
   {site.mine.slice().sort((a,c)=>a.day-c.day||a.start-c.start).map(s=><div key={s.day+'-'+s.start}>{days[s.day]} · {span([s.start,s.end])}</div>)}
  </div>)}
  <small>Choose a location to view its week and requests. Availability applies to both.</small>
 </section>}
 <nav>{['Home','Schedule','Requests','Availability','Messages'].map(t=><button key={t} aria-pressed={t===tab} onClick={()=>select(t)}>{t==='Messages'?inbox.label:t}</button>)}</nav>
 {tab==='Messages'?<Messages inbox={inbox}/>:<div className="between week"><button aria-label="Previous week" onClick={()=>run('read',{},date(-7))}>‹</button><b>{date(0).slice(5)} – {date(6).slice(5)} · {date(6).slice(0,4)}</b><button aria-label="Next week" onClick={()=>run('read',{},date(7))}>›</button><button onClick={()=>run('read',{},null)}>Today</button></div>}
 {tab==='Home'&&<section className="hero">{wash}<small>{next?'Upcoming shift · '+days[next.day]:'My week'}</small>
 <h1>{!b.revision?'Not published yet':next?span([next.start,next.end]):'No upcoming shifts'}</h1>
 {b.revision&&<><p>{+(mine.reduce((a,s)=>a+shiftPaidMinutes(s),0)/60).toFixed(2)} scheduled hours<br/>Published {published}</p>
 <button disabled={b.ack} onClick={()=>run('ack',{revision:b.revision})}>{b.ack?'Acknowledged ✓':'Acknowledge schedule'}</button></>}</section>}
 {(tab==='Schedule'||tab==='Home')&&<section className="card">
 <div className="between"><h2>{team?'Team schedule':'My schedule'}</h2><button onClick={()=>all(!team)}>{team?'My shifts':'Team shifts'}</button></div>
 <ForecastInfo forecast={f} selected={null} close={()=>pick(null)} shifts={b.shifts}/>
 {days.map((d,i)=>{
   const rows=(team?b.shifts:mine).filter(s=>s.day===i).sort((a,c)=>a.start-c.start)
   return <article key={d}><div className="between"><b>{d} · {date(i).slice(5)}</b><div><WeatherDay data={f.days?.[i]} onClick={()=>pick(day===i?null:i)}/></div></div>
    {!rows.length&&<small>{!b.revision?'Unpublished':team?'No shifts':'Off'}</small>}
    {rows.map((s,k)=><div className="line" key={k}><div>{team&&<b>{name(s.employeeId)}<br/></b>}{span([s.start,s.end])} <small>{s.role}</small></div>
    {s.employeeId===b.id&&date(i)>=b.today&&<button onClick={()=>{select('Requests');index(i);type('Change')}}>Options</button>}</div>)}
    {day===i&&<ForecastInfo inline forecast={f} selected={i} close={()=>pick(null)} shifts={b.shifts}/>}</article>
 })}</section>}
 {tab==='Availability'&&<Availability initial={b.availability} save={run}/>}
 {tab==='Requests'&&<>
 <form className="card" onSubmit={request}><h2>New request</h2>
 <label>Day<select value={idx} onChange={e=>{index(+e.target.value);type('Time off')}}>{days.map((d,i)=><option key={d} value={i}>{d} · {date(i)}</option>)}</select></label>
 <label>Request<select value={kind} onChange={e=>type(e.target.value)}>{['Time off','Change','Cover','Swap'].map(k=><option disabled={k!=='Time off'&&!mine.some(s=>s.day===idx)} key={k}>{k}</option>)}</select></label>
 {target&&<label>Coworker<select name="partner" required><option value="">Choose a coworker</option>{b.team.filter(t=>t.linked&&t.id!==b.id).map(t=>{
    const shifts=b.shifts.filter(s=>s.day===idx&&s.employeeId===t.id)
    return (!!shifts.length===(kind==='Swap'))&&<option value={t.id} key={t.id}>{t.name} · {shifts.map(s=>span([s.start,s.end])).join(', ')||'Off'}</option>
 })}</select></label>}
 <label>Details {target?'(visible to coworker and manager)':''}<input name="note" maxLength="400" required={kind==='Change'}/></label>
 <p>{mine.filter(s=>s.day===idx).map(s=>span([s.start,s.end])).join(', ')}</p><p>Requests cover the entire day. Keep your assigned shifts until your manager approves.</p>
 <button disabled={date(idx)<b.today} className="primary">Submit request</button></form></>}
 {(tab==='Requests'||tab==='Home')&&<section className="card"><h2>Requests this week</h2>
 {!b.requests.length&&<p>No requests</p>}
 {b.requests.map(r=><article key={r.id}><b>{days[r.day]} · {r.kind} · {r.status==='Pending'?'Manager review':r.status}</b>
 <p>{name(r.employee)} {r.partner&&' / '+name(r.partner)}<br/>{describe(r)} {r.note}</p>
 {r.partner===b.id&&r.status==='Offered'&&<><button onClick={()=>run('accept',{id:r.id})}>Accept</button> <button onClick={()=>run('reject',{id:r.id})}>Decline</button></>}
 {r.employee===b.id&&['Offered','Pending'].includes(r.status)&&<button onClick={()=>run('cancel',{id:r.id})}>Cancel request</button>}</article>)}</section>}
 </>
}
function Session({session,expired}){
 const [b,set]=useState(null),[message,msg]=useState(''),[busy,wait]=useState(false)
 async function requestMessages(data){
   const res=await fetch(session.password?passwordGateway:gateway,{
     method:'POST',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(12000),
     headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},
     body:JSON.stringify({action:'messages',data})
   })
   if(!res.ok)throw Error()
   return res.json()
 }
 const guard=useRef(false)
 async function run(action='read',data={},week=b?.week,quiet=false){
   if(guard.current)return
   guard.current=true;if(!quiet)wait(true)
   try{
     const res=await fetch(session.password?passwordGateway:gateway,{method:'POST',headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},
       body:JSON.stringify({action,data:{site:b?.location.id,...data},week}),credentials:'omit',redirect:'error',signal:AbortSignal.timeout(15000)})
     if(res.status===401&&session.password){expired();return}
     if([401,403].includes(res.status)){set(null);msg('Access unavailable. Check your access with your manager or sign in again.');return}
     if(!res.ok)throw Error()
     const result=await res.json()
     set(result);if(!quiet||action==='read'&&!b)msg(action==='read'?'':'Saved')
   }catch{set(null);msg('Could not update. Check your connection, existing requests and shift dates. Refresh before retrying.')}
   finally{guard.current=false;wait(false)}
 }
 useEffect(()=>{
   const refresh=()=>{if(!document.hidden)run('read',{},b?.week,true)}
   refresh()
   const timer=setInterval(refresh,60000)
   document.addEventListener('visibilitychange',refresh)
   return ()=>{clearInterval(timer);document.removeEventListener('visibilitychange',refresh)}
 },[session,b?.week,b?.location.id])
 return <><p role="status">{message}</p><fieldset disabled={busy}>{b?<Board key={b.week+b.location.id} board={b} run={run} requestMessages={requestMessages}/>:<button onClick={()=>run()}>Reload schedule</button>}</fieldset></>
}
function App(){
 const [emailSession,set]=useState(null),[password,remember]=useState(null)
 const [emailMode,toggle]=useState(!passwordGateway),[notice,msg]=useState('')
 useEffect(()=>{if(client){const sub=client.auth.onAuthStateChange((_,s)=>set(s?.user?.role==='crew_employee'?s:null));return ()=>sub.data.subscription.unsubscribe()}},[])
 const session=password||emailSession
 function expire(){remember(null);msg('Session ended. Sign in again or check access with your manager.')}
 async function signOut(){
   if(!password)return client.auth.signOut({scope:'local'})
   remember(null)
   try{
     const res=await fetch(passwordGateway,{method:'POST',credentials:'omit',redirect:'error',
       headers:{Authorization:'Bearer '+password.access_token,'Content-Type':'application/json'},
       body:JSON.stringify({action:'logout'}),signal:AbortSignal.timeout(10000)})
     if(!res.ok&&res.status!==401)throw Error()
   }catch{msg('Signed out on this phone. Server sign-out could not be confirmed.')}
 }
 return <><header><strong>TM <span>Crew</span></strong>{session&&<button onClick={signOut}>Sign out</button>}</header>
 <main>{session?<Session key={session.password?'password':session.user.id} session={session} expired={expire}/>:<>
  {notice&&<p role="status">{notice}</p>}
  {client&&passwordGateway&&<nav aria-label="Sign-in method">
    <button aria-pressed={!emailMode} onClick={()=>toggle(false)}>Username</button>
    <button aria-pressed={emailMode} onClick={()=>toggle(true)}>Email code</button>
  </nav>}
  {emailMode?(client?<Login/>:'Crew sign-in has not been configured.'):
   <PasswordLogin gateway={passwordGateway} onLogin={token=>{msg('');remember({password:true,access_token:token})}}/>}
 </>}</main></>
}
createRoot(document.getElementById('root')).render(<App/>)
