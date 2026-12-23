import {createClient} from 'https://esm.sh/@supabase/supabase-js@2'
import {projectKeys} from '../_shared/keys.ts'

// Auth.getUser verifies the exact bearer before we read its session claim.
// No caller-controlled email, role, site grant or user ID authenticates a request.
function sessionId(token:string){
  try {
    const payload=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')
    const claims=JSON.parse(atob(payload))
    return claims.role==='crew_employee' && Array.isArray(claims.amr) &&
      claims.amr.some((entry:{method:string})=>entry.method==='otp') && typeof claims.session_id==='string' ? claims.session_id : null
  } catch {return null}
}

Deno.serve(async req=>{
  const origin=req.headers.get('Origin')
  const manager=Deno.env.get('OPS_ORIGIN')
  const crew=Deno.env.get('CREW_ORIGIN')
  if(!crew||!manager||crew===manager||!origin||![manager,crew].includes(origin)) return new Response(null,{status:403})
  const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization, content-type, apikey, x-client-info',
    'Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store','Vary':'Origin'}
  const reply=(status:number,data:unknown=null)=>Response.json(data,{status,headers})
  if(req.method==='OPTIONS')return reply(200)
  if(req.method!=='POST')return reply(405)
  if(Deno.env.get('CREW_ENABLED')!=='true')return reply(503)
  const token=req.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
  const input=await req.json().catch(()=>null)
  if(!input||typeof input.action!=='string'||JSON.stringify(input).length>3000)return reply(400)
  const {url,publishableKey,secretKey}=projectKeys()
  const auth={persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}
  try {
    // This operation never returns account status or a session. Supabase
    // enforces the mail cooldown. Never send a management login from Crew.
    if(origin===crew && input.action==='code'){
      const email=String(input.email||'').trim().toLowerCase()
      if(email.length>254 || !email.includes('@'))return reply(400)
      const {data:route,error}=await createClient(url,secretKey,{auth}).rpc('crew_code_route',{p_email:email})
      if(error)return reply(503)
      const mail=createClient(url,publishableKey,{auth}).auth
      if(route==='confirm')await mail.resend({type:'signup',email})
      if(route==='otp')await mail.signInWithOtp({email,options:{shouldCreateUser:false}})
      return reply(202,{accepted:true})
    }
    if(!token)return reply(401)
    const caller=createClient(url,publishableKey,{auth,global:{headers:{Authorization:'Bearer '+token}}})
    const {data:{user},error}=await caller.auth.getUser(token)
    if(error||!user?.email||!user.email_confirmed_at||user.is_anonymous)return reply(401)
    const server=createClient(url,secretKey,{auth})
    if(origin===manager){
      if(input.action!=='provision'||user.role!=='authenticated')return reply(403)
      const {data:target,error:denied}=await caller.rpc('crew_provision_target',{
        p_site:input.site,p_employee:input.employee,
      })
      if(denied||!target?.employee||!target.email)return reply(403)
      if(!target.ready){
        const created=await server.auth.admin.createUser({
          role:'crew_employee',email:target.email,email_confirm:false,
          app_metadata:{crew_employee_id:target.employee},
        })
        if(created.error||created.data.user?.role!=='crew_employee')return reply(409)
      }
      return reply(200,{ready:true})
    }
    if(user.role!=='crew_employee'||!user.app_metadata?.crew_employee_id)return reply(403)
    const session=sessionId(token)
    if(!session)return reply(403)
    const result=await server.rpc('crew_session',{
      p_identity:user.id,p_session:session,p_action:input.action,p_data:input.data??{},p_week:input.week??null,
    })
    if(result.error)return reply(result.error.code==='42501'?403:409)
    return reply(200,result.data)
  } catch {return reply(503)}
})
