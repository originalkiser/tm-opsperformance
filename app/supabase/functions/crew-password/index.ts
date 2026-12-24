import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { projectKeys } from '../_shared/keys.ts'
import { handlePassword } from './handler.js'

Deno.serve(async req => {
  const {url,secretKey}=projectKeys()
  const server=createClient(url,secretKey,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}})
  return handlePassword(req, async (origin:string, op:string, args:object) => {
    const {data,error}=await server.rpc('crew_password_gateway',{p_origin:origin,p_op:op,p_args:args})
    if(error) throw new Error(error.code==='42501'?'denied':'unavailable')
    return data
  })
})
