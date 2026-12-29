import {shiftPaidMinutes} from "../src/utils/laborPlanner.js"
import {partnerConflict} from "../src/crew/schedule.js"
import test from 'node:test'
import assert from 'node:assert/strict'
import {locationHelpHarness as ui} from './helpers/locationHelpHarness.js'

test('Crew first login requires a matching new password and keeps credentials out of URLs',async()=>{
 const calls=[]
 let signed
 const gateway='https://pilot.example/crew-password'
 const client=ui('crew/PasswordLogin',{fetch:async(url,options)=>{
   assert.equal(url,gateway)
   assert.equal(options.credentials,'omit')
   calls.push(JSON.parse(options.body))
   return Response.json(calls.length===1?{changeRequired:true}:{token:'a'.repeat(64)})
 }},{gateway,onLogin:token=>signed=token})
 const fields={username:{value:'tm1234567890'},password:{value:'private temporary value'}}
 const submit=()=>client.render().props.onSubmit({preventDefault(){},currentTarget:{elements:fields}})
 await submit()
 assert.equal(signed,undefined)
 assert.equal(client.find(n=>n.props.name==='replacement').props.minLength,8)
 fields.replacement={value:'Z7m!pQ2'}
 fields.confirmation={value:fields.replacement.value}
 await submit()
 assert.equal(calls.length,1)
 fields.replacement.value='Z7m!pQ2x'
 fields.confirmation={value:'Mismatch'}
 await submit()
 assert.equal(calls.length,1)
 fields.confirmation.value=fields.replacement.value
 await submit()
 assert.equal(calls[1].replacement,fields.replacement.value)
 assert.equal(signed,'a'.repeat(64))
})
test('home manager can display once and hide, visitor cannot issue and email stays gated',async()=>{
 const employee={name:'Test',id:'employee'}
 const props={site:'site',employee,access:{url:'https://pilot.example'},refresh:async()=>{}}
 let request
 const client=ui('crew/Manager',{partnerConflict,useInbox:()=>({label:'Messages'}),window:{confirm:()=>true},document:{addEventListener(){},removeEventListener(){}},
   supabase:{rpc:async(name,args)=>{
     request={name,args}
     return {data:{username:'sample',temporary:'synthetic'}}
   }}},props,'TeamAccess')
 const button=text=>client.find(n=>n.type==='button'&&n.props.children===text)
 try{
   assert.ok(!button('Link email'))
   await button('Issue login').props.onClick()
   assert.equal(request.name,'crew_credentials')
   assert.deepEqual(request.args,{p_site:'site',p_employee:'employee',p_action:'issue',p_email:undefined})
   assert.ok(client.find(n=>n.type==='code'&&n.props.children==='synthetic'))
   button('Hide credentials').props.onClick()
   assert.ok(!client.find(n=>n.type==='code'))
   client.props({...props,employee:{...employee,home:'1528'}})
   assert.ok(!button('Issue login'))
   client.props({...props,member:{active:true},access:{...props.access,emailReady:true,accounts:{employee:{username:'sample'}}}})
   assert.ok(button('Reset password'))
   assert.ok(button('Switch to email'))
 }finally{client.unmount()}
})

test('planner separates saving and posting, using the saved revision even with availability warnings',async()=>{
 const calls=[]
 const props={site:'site',week:'2026-12-20',revision:0,unsaved:true,tab:'Schedule',
   roster:[{id:'e',name:'Example'}],plan:{shifts:[{employeeId:'e',day:5,start:450,end:900}]},
   warnings:[],save:()=>calls.push('save'),view:t=>calls.push(t)}
 const board={members:[{id:'e',availability:{5:[480,1200]}}],requests:[]}
 const client=ui('crew/Manager',{partnerConflict,useInbox:()=>({label:'Messages'}),days:['Sun','Mon','Tue','Wed','Thu','Fri','Sat'],span:h=>h.join('-'),
   window:{confirm:()=>true},supabase:{rpc:async(n,a)=>{
     if(a.p_action==='publish')calls.push(a.p_data.revision)
     return {data:board}
   }}},props)
 const button=label=>client.find(n=>n.type==='button'&&n.props.children===label)
 const publish=()=>button('Publish to TM Crew')
 await client.flush()
 assert.equal(publish().props.disabled,true)
 button('Save draft').props.onClick()
 assert.deepEqual(calls,['save'])
 client.props({...props,revision:3,unsaved:false})
 await client.flush()
 assert.ok(client.find(n=>n.type==='summary'))
 assert.equal(publish().props.disabled,false)
 publish().props.onClick()
 await client.flush()
 assert.deepEqual(calls,['save',3])
 board.partnerShifts=props.plan.shifts
 assert.equal(publish().props.disabled,true)
 client.props({...props,saveError:'Save failed',tab:'Requests'})
 assert.ok(client.find(n=>n.props.role==='alert'&&n.props.children==='Save failed'))
 assert.ok(client.find(n=>n.props.children==='No requests this week.'))
})
test('draft save remains available when the Crew status read fails',async()=>{
 let saved=false
 const client=ui('crew/Manager',{partnerConflict,useInbox:()=>({label:'Messages'}),supabase:{rpc:async()=>({error:{message:'offline'}})}},{save:()=>{saved=true}})
 await client.flush()
 client.find(n=>n.props.children==='Save draft').props.onClick()
 assert.ok(saved)
 assert.ok(client.find(n=>n.props.children==='Retry'))
})

test('paired managers see a read-only published week without draft actions',async()=>{
 const props={site:'home',week:'2026-12-20',revision:2,tab:'Shared',plan:{shifts:[]},
   roster:[{id:'p',home:'1529',name:'Partner'},{id:'local',name:'Local'}]}
 const board={members:[],requests:[],partnerShifts:[{day:2,start:480,end:960,employeeId:'p'}]}
 const client=ui('crew/Manager',{partnerConflict,useInbox:()=>({label:'Messages'}),
   shiftPaidMinutes,LaborScheduleMatrix:'matrix',addDays:()=> '2026-12-26',supabase:{rpc:async()=>({data:board})}},props)
 await client.flush()
 const matrix=client.find(n=>n.type==='matrix')
 assert.equal(matrix.props.disabled,true)
 assert.equal(matrix.props.combined,480)
 assert.deepEqual(matrix.props.roster.map(e=>e.id),['p'])
 assert.ok(!client.find(n=>n.props.children==='Publish to TM Crew'))
 client.props({...props,roster:[props.roster[1]]})
 assert.ok(!client.find(n=>n.type==='matrix'))
})
