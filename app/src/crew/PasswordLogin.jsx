import React,{useState} from 'react'

export default function PasswordLogin({gateway,onLogin}){
 const [change,changeMode]=useState(false),[busy,wait]=useState(false),[status,msg]=useState('')
 async function submit(e){
   e.preventDefault()
   const fields=e.currentTarget.elements
   const username=fields.username.value.trim(),password=fields.password.value
   const replacement=change?fields.replacement.value:undefined
   if(change&&replacement!==fields.confirmation.value)return msg('The new passwords do not match.')
   if(change&&([...replacement.trim()].length<8||replacement.trim().toLowerCase()===password.toLowerCase()))
     return msg('Use a different password of at least 8 characters.')
   wait(true);msg('')
   try{
     const res=await fetch(gateway,{method:'POST',headers:{'Content-Type':'application/json'},
       body:JSON.stringify({action:'login',username,password,replacement}),credentials:'omit',
       redirect:'error',signal:AbortSignal.timeout(15000)})
     if(res.status===422)return msg('Use at least 8 characters, including six different characters. Avoid common or easily guessed passwords.')
     if(!res.ok)throw Error()
     const result=await res.json()
     if(result.changeRequired){changeMode(true);return}
     if(!/^[a-f0-9]{64}$/.test(result.token))throw Error()
     onLogin(result.token)
   }catch{
     msg('Unable to sign in. Check your details. After repeated attempts, wait 15 minutes or ask your home manager for a reset.')
   }finally{wait(false)}
 }
 return <form className="card login" onSubmit={submit}>
   <h1>{change?'Choose your password':'Welcome to TM Crew'}</h1>
   <p>{change?'Use a unique password of at least 8 characters with six different characters. Longer passwords are encouraged. Your temporary password will stop working when you save.':
    'Use the username and password from your home manager the first time you sign in.'}</p>
   <label>Username<input name="username" required autoCapitalize="none" autoComplete="username" spellCheck={false} readOnly={change}/></label>
   <label hidden={change}>Password<input type="password" name="password" required readOnly={change} autoComplete="current-password" maxLength={128}/></label>
   {change&&<>
     <label>New password<input autoFocus type="password" name="replacement" autoComplete="new-password" required minLength={8} maxLength={128}/></label>
     <label>Confirm new password<input type="password" name="confirmation" autoComplete="new-password" required maxLength={128}/></label>
   </>}
   <button className="primary" disabled={busy}>{change?'Save and sign in':'Sign in'}</button>
   {change&&<button type="reset" disabled={busy} onClick={()=>{changeMode(false);msg('')}}>Start over</button>}
   <p role="status">{status}</p>
 </form>
}
