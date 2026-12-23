import {defineConfig} from 'vite'
import react from '@vitejs/plugin-react'
import {copyFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'

export default defineConfig({
  root:resolve('crew'),base:'./',envDir:process.cwd(),envPrefix:'VITE_CREW_',publicDir:false,
  build:{outDir:resolve('dist-crew'),emptyOutDir:true},
  plugins:[react(),{name:'crew-home-screen',writeBundle(){
    const icons=[180,192,512].map(size=>{
      const src='tm-badge-'+size+'.png'
      copyFileSync('public/'+src,'dist-crew/'+src)
      return {src,sizes:size+'x'+size,type:'image/png'}
    })
    writeFileSync('dist-crew/manifest.webmanifest',JSON.stringify({name:'TM Crew',short_name:'TM Crew',
      start_url:'./',display:'standalone',background_color:'#f3f7fa',theme_color:'#102b46',icons}))
  }}]
})
