import { gridUrl, sampleGrid } from './mrmsGrid.js'

// Decode one national grid at a time away from the UI. Return only wash readings.
self.onmessage=async ({data:hours})=>{
  for (const start of hours) {
    let readings=null
    try {
      const response=await fetch(gridUrl(start),{credentials:'omit',referrerPolicy:'no-referrer',
        redirect:'error',signal:AbortSignal.timeout(18000)})
      if (response.status===429 || response.status===403) break
      if (response.ok) {
        const stream=response.body.pipeThrough(new DecompressionStream('gzip'))
        readings=sampleGrid(new Uint8Array(await new Response(stream).arrayBuffer()),start)
      }
    } catch { /* Leave this hour to station observations. */ }
    self.postMessage({start,readings})
  }
  self.postMessage({done:true})
}
