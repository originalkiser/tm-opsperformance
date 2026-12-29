import { timingSafeEqual } from 'node:crypto'

const bytes = s => new TextEncoder().encode(s)
const hex = b => Array.from(new Uint8Array(b),n=>n.toString(16).padStart(2,'0')).join('')
const random = n => hex(crypto.getRandomValues(new Uint8Array(n)))
const digest = async s => hex(await crypto.subtle.digest('SHA-256',bytes(s)))
async function derive(password,salt) {
  const key=await crypto.subtle.importKey('raw',bytes(password),'PBKDF2',false,['deriveBits'])
  return hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:bytes(salt),iterations:600000},key,256))
}
const validNew = p => typeof p==='string' && p.length<=128 &&
  [...p.trim()].length>=8 && new Set(p.trim().toLowerCase()).size>=6 &&
  !/^(password|trademark|tmcrew|12345678|87654321|abcdefgh|qwerty|letmein|carwash|iloveyou|welcome|admin|abc123|football)[\W\d]*$/i.test(p.trim())

// CORS is not authentication. SQL requires a pilot site matching this exact origin,
// a current roster link, and either a verified login or an unexpired session.
export async function handlePassword(req,rpc) {
  const origin=req.headers.get('Origin')
  if(!origin || !/^https:\/\/[a-z0-9.-]+$/.test(origin)) return new Response(null,{status:403})
  const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization, content-type',
    'Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store','Vary':'Origin'}
  const reply=(status,data=null)=>Response.json(data,{status,headers})
  if(req.method==='OPTIONS')return reply(200)
  if(req.method!=='POST')return reply(405)
  if(!req.headers.get('content-type')?.startsWith('application/json')||Number(req.headers.get('content-length'))>8192)return reply(400)
  try {
    const input=await req.json().catch(()=>null)
    if(!input||typeof input.action!=='string'||JSON.stringify(input).length>4096)return reply(400)
    if(input.action==='login'){
      const username=String(input.username||'').toLowerCase().trim()
      const {password,replacement}=input
      if(!/^tm[0-9a-f]{10}$/.test(username)||typeof password!=='string'||!password||password.length>128)return reply(401)
      const row=await rpc(origin,'attempt',{username})
      if(!row)return reply(401)
      const candidate=row.salt?await derive(password,row.salt):await digest(password)
      if(!timingSafeEqual(bytes(row.verifier),bytes(candidate)))return reply(401)
      const token=random(32)
      const finish={username,version:row.version,digest:await digest(token)}
      if(!row.salt){
        if(!replacement)return reply(200,{changeRequired:true})
        if(!validNew(replacement)||replacement.trim().toLowerCase()===password.toLowerCase())return reply(422)
        finish.salt=random(16)
        finish.verifier=await derive(replacement,finish.salt)
      }else if(replacement!==undefined)return reply(401)
      if(await rpc(origin,'finish',finish)!==true)return reply(401)
      return reply(200,{token})
    }
    const token=req.headers.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1]
    if(!token)return reply(401)
    const result=await rpc(origin,'session',{digest:await digest(token),action:input.action,
      data:input.data??{},week:input.week??null})
    return result==null?reply(401):reply(200,result)
  }catch(e){return reply(e.message==='denied'?403:409)}
}
