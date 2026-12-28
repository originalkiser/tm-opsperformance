import React,{useEffect,useRef,useState} from 'react'
import './messages.css'

// Poll the directory while closed. Fetch message text only for an open thread.
export function useInbox(request,open){
 const api=useRef(request)
 api.current=request
 const [to,choose]=useState('team'),[box,set]=useState(null)
 const [busy,wait]=useState(false),[error,fail]=useState('')
 const [alerts,enable]=useState(false)
 const generation=useRef(0),sending=useRef(false),last=useRef(null)
 async function load(extra={}){
   if(sending.current)return false
   const write='body' in extra || 'seen' in extra
   if(write){sending.current=true;wait(true)}
   const token=++generation.current
   try{
     const result=await api.current({to:open?to:'team',summary:!open,...extra})
     if(token!==generation.current)return false
     if(!Array.isArray(result?.contacts))throw Error()
     set({...result,to:open?to:null})
     fail('')
     const latest=result.contacts.filter(c=>c.unread).map(c=>c.latest).sort().join(',')
     if(alerts && latest && last.current!==null && latest!==last.current && document.hidden){
       try{new Notification('TM Crew',{body:'You have unread messages.',tag:'tm-crew'})}catch{enable(false)}
     }
     last.current=latest
     return true
   }catch{
     if(token===generation.current){
       set(null)
       fail('Messages unavailable. Refresh and check the conversation before sending again.')
     }
     return false
   }finally{if(write){sending.current=false;wait(false)}}
 }
 useEffect(()=>{
   const refresh=()=>{if(!document.hidden||alerts)load()}
   refresh()
   const timer=setInterval(refresh,open?10000:30000)
   document.addEventListener('visibilitychange',refresh)
   return ()=>{generation.current++;clearInterval(timer);document.removeEventListener('visibilitychange',refresh)}
 },[to,open,alerts])
 const unread=box?.contacts.filter(c=>c.unread).length
 return {label:unread?'Messages ('+unread+')':'Messages',to,choose,box:box?.to===to?box:null,
   error,busy,load,alerts,enable}
}

export default function Messages({inbox,manager=false}){
 const {box,to,choose,load,busy,error,alerts,enable}=inbox
 const [draft,setDraft]=useState(''),[notice,say]=useState('')
 const list=useRef(null)
 const latest=box?.items.at(-1)?.id
 useEffect(()=>{if(list.current)list.current.scrollTop=list.current.scrollHeight},[latest,to])
 const shared=box?.contacts.find(c=>c.id.startsWith('shared:'))
 const contact=box?.contacts.find(c=>c.id===to)
 async function submit(e){
   e.preventDefault()
   if(!busy&&draft.trim()&&await load({body:draft.trim()}))setDraft('')
 }
 return <section className="crew-inbox card">
  <h2>Messages · {box?.site||'Home site'}</h2>
  <div className="inbox-tools">
   <button type="button" disabled={busy} onClick={()=>{choose('team');setDraft('');if(to==='team')load()}}>Site team</button>
   {shared&&<button type="button" disabled={busy} onClick={()=>{choose(shared.id);setDraft('')}}>Shared team{shared.unread?' • New':''}</button>}
   <button type="button" disabled={busy} onClick={()=>load()}>Refresh</button>
   {typeof Notification!=='undefined'&&<button type="button" disabled={busy} onClick={async()=>{
     if(alerts){enable(false);say('');return}
     try{if(await Notification.requestPermission()==='granted'){enable(true);say('Alerts work while this page stays open.');return}}catch{}
     say('Browser alerts unavailable. Check the Messages count here.')
   }}>{alerts?'Turn alerts off':'Enable browser alerts'}</button>}
  </div>
  <small role="status">{error||notice||(!box?'Loading…':'Unread conversations appear in the Messages count.')}</small>
  {box&&<>
   <label>Conversation
    <select value={to} disabled={busy} onChange={e=>{choose(e.target.value);setDraft('')}}>
     {box.contacts.map(c=><option key={c.id} value={c.id}>{c.name}{c.unread?' • New':''}</option>)}
    </select>
   </label>
   <small>{to==='team'?'Only this site’s crew and managers can read this chat.':
    to===shared?.id?'Everyone on both rosters with Crew access and both sites’ managers can read this chat.':
    to.startsWith('managers')?(manager?'Both sites’ managers can read this conversation.':'Only you and the selected site’s managers can read this conversation.'):
    manager?'Shared with this site’s managers and the selected employee.':'Only you and this coworker can read this conversation in Crew.'}</small>
   <div className="inbox-log" ref={list} role="log" aria-label="Recent messages">
    {!latest&&<p>No messages yet.</p>}
    {box.items.map(m=><div className={m.mine?'outgoing':''} key={m.id}>
      <b>{m.mine&&!manager?'You':m.name}</b> <small>{new Date(m.sent).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}</small>
      <div>{m.body}</div>
    </div>)}
   </div>
   {latest&&contact?.unread&&<button type="button" disabled={busy} onClick={()=>load({seen:latest})}>Mark read</button>}
   <form onSubmit={submit}>
    <textarea aria-label="Message" maxLength={500} rows={2} placeholder="Write a message…" disabled={busy} value={draft} onChange={e=>setDraft(e.target.value)}/>
    <button className="primary" disabled={busy||!draft.trim()}>Send to {to===shared?.id?'shared team':contact?.name}</button>
   </form>
  </>}
 </section>
}
