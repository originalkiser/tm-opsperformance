import {createClient} from 'https://esm.sh/@supabase/supabase-js@2'
import {projectKeys} from '../_shared/keys.ts'

Deno.serve(async req=>{
  const origin=Deno.env.get('CREW_ORIGIN')
  const url=Deno.env.get('CREW_AUTH_URL')
  const key=Deno.env.get('CREW_AUTH_PUBLISHABLE_KEY')
  const ops=projectKeys()
  if(!origin || !url || !key || new URL(url).origin===new URL(ops.url).origin ||
      req.headers.get('Origin')!==origin) return new Response(null,{status:403})
  const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization, content-type',
    'Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store','Vary':'Origin'}
  const reply=(status:number,data:unknown=null)=>Response.json(data,{status,headers})
  if(req.method==='OPTIONS')return reply(200)
  if(req.method!=='POST')return reply(405)
  const token=req.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
  if(!token)return reply(401)
  const auth={persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}
  const {data:{user},error}=await createClient(url,key,{auth}).auth.getUser(token)
  if(error||!user?.email||!user.email_confirmed_at||user.is_anonymous)return reply(401)
  const input=await req.json().catch(()=>null)
  if(!input||typeof input.action!=='string'||JSON.stringify(input).length>3000)return reply(400)
  const result=await createClient(ops.url,ops.secretKey,{auth}).rpc('crew_access',{
    p_identity:user.id,p_email:user.email,p_action:input.action,p_data:input.data??{},p_week:input.week??null,
  })
  if(result.error)return reply(result.error.code==='42501'?403:409)
  return reply(200,result.data)
})
