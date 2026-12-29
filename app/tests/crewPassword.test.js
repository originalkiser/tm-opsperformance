import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,pbkdf2Sync} from 'node:crypto'
import {handlePassword} from '../supabase/functions/crew-password/handler.js'

const origin='https://crew.example'
const username='tm0000000001'
const temporary='Synthetic temporary credential'
const digest=value=>createHash('sha256').update(value).digest('hex')
function fixture(row={version:1,verifier:digest(temporary),salt:null}){
  const finishes=[]
  const rpc=async(host,operation,args)=>{
    assert.equal(host,origin)
    assert.equal(args.username,username)
    if(operation==='attempt')return row
    assert.equal(operation,'finish')
    finishes.push(args)
    row={...row,...args}
    return true
  }
  const login=(password,replacement)=>handlePassword(new Request(origin+'/login',{
    method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
    body:JSON.stringify({action:'login',username,password,replacement})
  }),rpc)
  return {login,finishes}
}

test('Crew gateway rejects short, padded, common and repeated new passwords',async()=>{
  const {login,finishes}=fixture()
  for(const replacement of ['Z7m!pQ2',' Z7m!pQ2 ','12345678','87654321','abcdefgh','password','password8','  password  ','qwerty12','aaaaaa12',temporary]){
    const response=await login(temporary,replacement)
    assert.equal(response.status,422)
    assert.equal(finishes.length,0)
  }
})

test('Crew gateway activates an eight-character password and verifies returning sign-in',async()=>{
  const {login,finishes}=fixture()
  const password='Z7m!pQ2x'
  assert.deepEqual(await (await login(temporary)).json(),{changeRequired:true})
  const activation=await login(temporary,password)
  assert.equal(activation.status,200)
  const {token}=await activation.json()
  assert.match(token,/^[a-f0-9]{64}$/)
  assert.equal(finishes[0].digest,digest(token))
  assert.equal(finishes[0].verifier,pbkdf2Sync(password,finishes[0].salt,600000,32,'sha256').toString('hex'))
  assert.equal((await login(temporary)).status,401)
  assert.equal((await login(password)).status,200)
})

test('Crew gateway still accepts existing longer passwords without requiring a change',async()=>{
  const password='Synthetic longer legacy phrase'
  const salt='synthetic legacy salt'
  const {login,finishes}=fixture({version:1,salt,verifier:pbkdf2Sync(password,salt,600000,32,'sha256').toString('hex')})
  assert.equal((await login(password)).status,200)
  assert.equal(finishes.length,1)
  assert.equal(finishes[0].verifier,undefined)
})
