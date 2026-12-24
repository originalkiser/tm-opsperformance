import assert from 'node:assert/strict'
import test from 'node:test'
import { briefingBlocks, briefingImagePath, briefingLines, moveBriefingBlock, pasteBriefingImages } from '../src/leadership/fridayBriefing.js'

const id = index => '00000000-0000-4000-8000-00000000000' + index

test('pasted images split a text block at the cursor and can be reordered', () => {
  const original = [{ kind: 'text', id: id(1), text: 'First\nSecond' }]
  const image = { kind: 'image', id: id(2), caption: '' }
  const next = pasteBriefingImages(original, id(1), [image], 6)
  assert.deepEqual(next.map(block => block.text ?? block.kind), ['First\n', 'image', 'Second'])
  assert.deepEqual(moveBriefingBlock(next, 1, 1).map(block => block.kind), ['text', 'text', 'image'])
  assert.equal(original[0].text, 'First\nSecond')
  assert.deepEqual(briefingBlocks({ briefing_content: JSON.stringify(next) }), next)
})

test('legacy body remains readable and markdown is parsed without HTML', () => {
  assert.deepEqual(briefingBlocks({ expectations: 'Retain legacy text' }), [])
  assert.deepEqual(briefingLines('## Focus\n- First\n- Second\n<img>'), [
    { kind: 'heading', text: 'Focus' },
    { kind: 'list', items: ['First', 'Second'] },
    { kind: 'paragraph', text: '<img>' },
  ])
  assert.equal(briefingImagePath(id(1), id(2)), id(1) + '/' + id(2))
  assert.throws(() => briefingImagePath(id(1), '../file'), /Invalid/)
})

test('GM action notes accept a clipboard image on a blank draft or inside existing text', async () => {
  const { locationHelpHarness } = await import('./helpers/locationHelpHarness.js')
  const helpers = await import('../src/leadership/fridayBriefing.js')
  class HTMLTextAreaElement { selectionStart = 2 }
  for (const text of ['', 'ABCD']) {
    const body = {briefing_content:JSON.stringify(text ? [{id:id(2),section:'new_actions',kind:'text',text}] : [])}
    let saved, uploaded
    const h = locationHelpHarness('leadership/FridayBriefingContent', {
      ...helpers, HTMLTextAreaElement, withViewWrite: fn => fn(),
      supabase:{storage:{from:()=>({upload:async path => {uploaded=path;return {error:null}}})}},
    }, {body,section:'new_actions',ensureDraft:async()=>id(1),onUploading:()=>{},update:blocks=>{saved=blocks}})
    const area = h.find(n => n.type==='textarea')
    assert.equal(area.props.value,text)
    h.find(n=>n.props?.['data-briefing-block']).props.onFocus()
    h.find(n=>n.props?.onPaste).props.onPaste({clipboardData:{files:[{type:'image/png',size:10}]},
      target:new HTMLTextAreaElement(),preventDefault(){}})
    await h.flush()
    assert.deepEqual(saved.map(b=>b.text ?? b.kind),text ? ['AB','image','CD'] : ['image'])
    assert.equal(uploaded,id(1)+'/'+saved.find(b=>b.kind==='image').id)
    h.unmount()
  }
})

test('PDF uploads are confined to GM content, checked before upload and preserved alongside images',async()=>{
  const { locationHelpHarness } = await import('./helpers/locationHelpHarness.js')
  const helpers = await import('../src/leadership/fridayBriefing.js')
  const pdf=new File(['%PDF-1.4\n%%EOF'],'Example.pdf',{type:'application/pdf'})
  assert.equal(await helpers.validMeetingPdf(new Blob(['wrong'],{type:pdf.type})),false)
  for(const section of ['new_actions','briefing','content']){
    let uploaded,blocks
    const h=locationHelpHarness('leadership/FridayBriefingContent',{
      ...helpers,sharedFields:{friday:[]},withViewWrite:fn=>fn(),
      supabase:{storage:{from:bucket=>({upload:async(path,file)=>{uploaded={bucket,path,file};return {}}})}},
    },{body:{},entryId:id(1),section,onUploading(){},update:next=>{blocks=next}})
    const input=h.find(n=>n.type==='input'&&n.props.type==='file')
    assert.equal(input.props.accept.includes('application/pdf'),section==='content')
    input.props.onChange({target:{files:[pdf]}})
    await h.flush()
    if(section!=='content'){assert.equal(uploaded,undefined);continue}
    assert.equal(uploaded.bucket,'leadership-gm-pdfs')
    assert.equal(uploaded.path,id(1)+'/'+blocks[0].id)
    const body={briefing_content:helpers.replaceBriefingSection({},section,blocks)}
    assert.deepEqual(briefingBlocks(body),[{...blocks[0],section}])
    assert.equal(blocks[0].caption,pdf.name)
  }
})
