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
 assert.ok(client.find(n=>n.props.name==='replacement'))
 fields.replacement={value:'A private phrase for testing'}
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
 const client=ui('crew/Manager',{window:{confirm:()=>true},document:{addEventListener(){},removeEventListener(){}},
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
