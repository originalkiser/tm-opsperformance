import test from 'node:test'
import assert from 'node:assert/strict'
import {partnerConflict,prepareExchange,span} from '../src/crew/schedule.js'
import {summarizeForecast} from '../src/leadership/weekendWeather.js'
import {build} from 'esbuild'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

test('only accepted, still-matching exchanges move and the source stays unchanged',()=>{
 const plan={shifts:[{day:0,start:480,end:720,employeeId:'a',role:'CWA 1'},{day:0,start:720,end:900,employeeId:'b',role:'CWA 2'}]}
 const r={day:0,employee:'a',partner:'b',original:[[[480,720]],[[720,900]]],status:'Pending'}
 const next=prepareExchange(plan,r)
 assert.deepEqual(next.shifts.map(s=>s.employeeId),['b','a'])
 assert.equal(plan.shifts[0].employeeId,'a')
 assert.throws(()=>prepareExchange(next,r))
 assert.throws(()=>prepareExchange({...plan,pto:[{day:0,employeeId:'b'}]},r))
 assert.throws(()=>prepareExchange(plan,{...r,status:'Offered'}))
 assert.equal(span([720,780]),'12:00 PM – 1:00 PM')
})
test('hourly detail aligns to site hours and does not use overnight rain as a staffing signal',()=>{
 const hourly={properties:{periods:[['12',98],['14',0],['15',71],['16',null]].map(([h,v])=>({
    startTime:'2026-12-23T'+h+':00Z',probabilityOfPrecipitation:{value:v},temperature:51,temperatureUnit:'F'
 }))}}
 const [d]=summarizeForecast({hourly,dates:['2026-12-23'],location:{timezone:'America/Chicago'},settings:{active:'winter'},detail:true})
 assert.deepEqual(d.hours,[{time:'08:00',rain:0},{time:'09:00',rain:71},{time:'10:00',rain:null}])
 assert.equal(d.rain,71)
})
test('gateway enforces issuer, audience, roster authority and verified session',async()=>{
 const source=readFileSync(new URL('../supabase/functions/crew-access/index.ts',import.meta.url),'utf8').replace(/^import .*$/gm,'')
 const {outputFiles}=await build({stdin:{contents:source,loader:'ts'},write:false})
 let handle,called,created,allowed=false,route=null,delivery=null
 const env={CREW_ORIGIN:'https://crew.example',OPS_ORIGIN:'https://ops.example',CREW_ENABLED:'true'}
 const token='header.'+btoa(JSON.stringify({role:'crew_employee',session_id:'session',amr:[{method:'otp'}]}))+'.signature'
 const caller={
  auth:{resend:async options=>{delivery=options},signInWithOtp:async options=>{delivery=options},getUser:async t=>({data:{user:![token,'manager'].includes(t)?null:{
    id:'verified',email:'a@example.org',email_confirmed_at:'today',role:t===token?'crew_employee':'authenticated',
    app_metadata:t===token?{crew_employee_id:'member'}:{}
  }}})},
  rpc:async name=>({data:allowed&&name==='crew_provision_target'?{employee:'member',email:'roster@example.org'}:null})
 }
 const server={
  auth:{admin:{createUser:async data=>{created=data;return {data:{user:{role:data.role}}}}}},
  rpc:async(name,args)=>{if(name==='crew_code_route')return {data:route};assert.equal(name,'crew_session');called=args;return {data:{}}}
 }
 const context={Deno:{serve:f=>{handle=f},env:{get:k=>env[k]}},Response,URL,atob,
   projectKeys:()=>({url:'https://shared.example',secretKey:'server',publishableKey:'pub'}),
   createClient:(url,key)=>key==='pub'?caller:server}
 vm.runInNewContext(outputFiles[0].text,context)
 const send=(bearer,origin=env.CREW_ORIGIN,action='read')=>handle(new Request('https://shared.example',{method:'POST',
   headers:{origin,authorization:'Bearer '+bearer},body:JSON.stringify({action,p_identity:'fake',p_session:'fake',email:'fake@example.org'})}))
 const code=()=>send('',env.CREW_ORIGIN,'code')
 assert.equal((await code()).status,202)
 assert.equal(delivery,null)
 route='confirm'
 assert.equal((await code()).status,202)
 assert.equal(delivery.type,'signup')
 route='otp'
 assert.equal((await code()).status,202)
 assert.equal(delivery.options.shouldCreateUser,false)
 assert.equal((await send('bad')).status,401)
 assert.equal((await send(token,'https://wrong.example')).status,403)
 assert.equal((await send('manager')).status,403)
 assert.equal((await send(token,env.OPS_ORIGIN,'provision')).status,403)
 assert.equal((await send('manager',env.OPS_ORIGIN,'provision')).status,403)
 assert.equal(created,undefined)
 assert.equal(called,undefined)
 allowed=true
 assert.equal((await send('manager',env.OPS_ORIGIN,'provision')).status,200)
 assert.equal(created.email,'roster@example.org')
 assert.equal(created.role,'crew_employee')
 assert.equal(created.email_confirm,false)
 assert.equal((await send(token)).status,200)
 assert.equal(called.p_identity,'verified')
 assert.equal(called.p_session,'session')
 assert.equal(called.p_email,undefined)
 env.CREW_ENABLED='false'
 assert.equal((await send(token)).status,503)
})

test('only intersecting partner hours for the same employee and day conflict', () => {
 const other={employeeId:'a',day:2,start:480,end:720}
 const conflict=patch=>partnerConflict({...other,...patch},[other])
 assert.equal(conflict({start:479,end:481}),other)
 assert.equal(conflict({start:500,end:520}),other)
 assert.equal(conflict({start:720,end:900}),undefined)
 assert.equal(conflict({start:420,end:480}),undefined)
 assert.equal(conflict({employeeId:'b'}),undefined)
 assert.equal(conflict({day:3}),undefined)
})
