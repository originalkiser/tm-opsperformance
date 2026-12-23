import test from 'node:test'
import assert from 'node:assert/strict'
import {prepareExchange,span} from '../src/crew/schedule.js'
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
test('Crew gateway rejects missing tokens and wrong origins and uses only verified identity',async()=>{
 const source=readFileSync(new URL('../supabase/functions/crew-access/index.ts',import.meta.url),'utf8').replace(/^import .*$/gm,'')
 const {outputFiles}=await build({stdin:{contents:source,loader:'ts'},write:false})
 let handle,called
 const env={CREW_ORIGIN:'https://crew.example',CREW_AUTH_URL:'https://auth.example',CREW_AUTH_PUBLISHABLE_KEY:'pub'}
 const context={Deno:{serve:f=>{handle=f},env:{get:k=>env[k]}},Response,URL,
   projectKeys:()=>({url:'https://ops.example',secretKey:'server'}),
   createClient:(url,key)=>url===env.CREW_AUTH_URL?{auth:{getUser:async token=>({data:{user:token==='yes'?{id:'verified',email:'a@example.org',email_confirmed_at:'today'}:null}})}}:
    {rpc:async(name,args)=>{assert.equal(key,'server');assert.equal(name,'crew_access');called=args;return {data:{}}}}}
 vm.runInNewContext(outputFiles[0].text,context)
 const send=(authorization,origin=env.CREW_ORIGIN)=>handle(new Request('https://ops.example',{method:'POST',headers:{origin,authorization},body:JSON.stringify({action:'read',p_identity:'fake',email:'fake'})}))
 assert.equal((await send('')).status,401)
 assert.equal((await send('Bearer no')).status,401)
 assert.equal((await send('Bearer yes','https://wrong.example')).status,403)
 assert.equal(called,undefined)
 assert.equal((await send('Bearer yes')).status,200)
 assert.equal(called.p_identity,'verified')
 assert.equal(called.p_email,'a@example.org')
})
