import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { withViewWrite } from '../utils/managerViewPolicy'
import { gmPdfBucket, validMeetingPdf, allowedBriefingImages, briefingBlocks, briefingBucket, briefingImagePath, briefingLines, insertBriefingBlocks, maxBriefingImageBytes, maxBriefingImages, moveBriefingBlock, pasteBriefingImages, sectionBriefingBlocks } from './fridayBriefing'
import { sharedFields } from './meetingModel'

const input = 'w-full rounded-md border border-slate-400 bg-transparent p-2 text-sm'
const button = 'min-h-11 rounded-md border border-slate-400 px-3 text-sm disabled:opacity-50'
const imageAccept = allowedBriefingImages.join(',')

function InlineText({ text }) {
  return text.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/).map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) return <strong key={index}>{part.slice(2, -2)}</strong>
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) return <em key={index}>{part.slice(1, -1)}</em>
    return part
  })
}

function BriefingText({ text }) {
  return briefingLines(text).map((line, index) => {
    if (line.kind === 'list') return <ul key={index} className="list-disc pl-6">{line.items.map((item, itemIndex) =>
      <li key={itemIndex}><InlineText text={item} /></li>)}</ul>
    if (line.kind === 'heading') return <h4 key={index} className="text-base font-bold"><InlineText text={line.text} /></h4>
    return <p key={index} className="whitespace-pre-wrap"><InlineText text={line.text} /></p>
  })
}

function MeetingPdf({ entryId, block }) {
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  async function download() {
    setLoading(true)
    setFailed(false)
    try {
      const { data, error } = await supabase.storage.from(gmPdfBucket).download(briefingImagePath(entryId, block.id))
      if (error || !data || !await validMeetingPdf(data)) throw new Error()
      const link = document.createElement('a')
      link.href = URL.createObjectURL(data)
      link.download = (block.caption.trim().replace(/\.pdf$/i, '') || 'Meeting attachment') + '.pdf'
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    } catch { setFailed(true) }
    finally { setLoading(false) }
  }
  return <div className="min-w-0 space-y-1">
    <p className="break-all font-semibold">{block.caption || 'Meeting attachment'}</p>
    <button type="button" className={button} disabled={loading || !entryId} onClick={download}>{loading ? 'Downloading…' : 'Download PDF'}</button>
    {failed && <p role="alert">PDF unavailable. Check your access and try again.</p>}
  </div>
}

function BriefingAttachment({ entryId, block }) {
  return block.kind === 'pdf' ? <MeetingPdf entryId={entryId} block={block} /> : <BriefingImage entryId={entryId} block={block} />
}

function BriefingImage({ entryId, block }) {
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  const dialog = useRef(null)
  useEffect(() => {
    if (!entryId) return
    setUrl('')
    setFailed(false)
    let alive = true, preview
    supabase.storage.from(briefingBucket).download(briefingImagePath(entryId, block.id)).then(({ data, error }) => {
      if (!alive) return
      if (error || !data || !allowedBriefingImages.includes(data.type)) { setFailed(true); return }
      preview = URL.createObjectURL(data)
      setUrl(preview)
    }).catch(() => { if (alive) setFailed(true) })
    return () => { alive = false; if (preview) URL.revokeObjectURL(preview) }
  }, [entryId, block.id])
  return <figure className="space-y-1">
    {url ? <>
      <button type="button" className="rounded-md border p-1" aria-label={block.caption ? 'Enlarge image: ' + block.caption : 'Enlarge briefing image'}
        onClick={() => dialog.current.showModal()}>
        <img src={url} alt={block.caption || 'Briefing attachment'} className="max-h-56 max-w-full object-contain" />
      </button>
      <dialog ref={dialog} aria-label="Briefing image" className="max-h-[95dvh] max-w-[95vw] rounded-xl p-3 backdrop:bg-black/80">
        <button type="button" className={button} autoFocus onClick={() => dialog.current.close()}>Close image</button>
        <img src={url} alt={block.caption || 'Briefing attachment'} className="mt-2 max-h-[78dvh] max-w-full object-contain" />
      </dialog>
    </> : <p role="status">{failed ? 'Image unavailable.' : 'Loading image…'}</p>}
    {block.caption && <figcaption className="text-sm">{block.caption}</figcaption>}
  </figure>
}

export function FridayBriefingView({ body, entryId, section = 'briefing' }) {
  return <div className="space-y-3 break-words">
    {sectionBriefingBlocks(body, section).map(block => block.kind === 'text' ? <div key={block.id} className="space-y-2">
      <BriefingText text={block.text} />
    </div> : <BriefingAttachment key={block.id} entryId={entryId} block={block} />)}
    {section === 'briefing' && sharedFields.friday.filter(([key]) => body?.[key]).map(([key, label]) => <div key={key}>
      <h4 className="font-semibold">{label}</h4><p className="whitespace-pre-wrap">{body[key]}</p>
    </div>)}
  </div>
}

export default function FridayBriefingEditor({ body, entryId, review, update, ensureDraft, onUploading, section = 'briefing', busy = false }) {
  const allowPdf = section === 'content'
  const actionItems = section === 'new_actions'
  const [starter] = useState(() => actionItems ? { kind: 'text', id: crypto.randomUUID(), text: '' } : null)
  const saved = sectionBriefingBlocks(body, section).filter(block => !block.photoFlag)
  // Give a new GM section a paste target without modifying an untouched meeting.
  const blocks = actionItems && !saved.length ? [starter] : saved
  const totalBlocks = briefingBlocks(body)
  const current = useRef(blocks)
  current.current = blocks
  const selected = useRef(null)
  const textareas = useRef(new Map())
  const uploader = useRef(false)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const [focusId, setFocusId] = useState(null)
  useEffect(() => { if (focusId) textareas.current.get(focusId)?.focus() }, [focusId])

  function save(next) {
    current.current = next
    update(next)
  }

  function patch(id, change) {
    save(current.current.map(block => block.id === id ? { ...block, ...change } : block))
  }

  function addText() {
    const id = crypto.randomUUID()
    save(insertBriefingBlocks(current.current, selected.current, [{ kind: 'text', id, text: '' }]))
    selected.current = id
    setFocusId(id)
  }

  function format(id, before, after = '') {
    const textarea = textareas.current.get(id)
    const { selectionStart: start, selectionEnd: end, value } = textarea
    patch(id, { text: value.slice(0, start) + before + value.slice(start, end) + after + value.slice(end) })
    textarea.focus()
    requestAnimationFrame(() => textarea.setSelectionRange(start + before.length, end + before.length))
  }

  async function upload(files, afterId, caret, evidence, caption = '') {
    if (busy || uploader.current || !files.length) return
    if (files.some(file => !(allowedBriefingImages.includes(file.type) || (allowPdf && file.type === 'application/pdf')) || !file.size || file.size > maxBriefingImageBytes)) {
      setError(allowPdf ? 'Choose a PDF, PNG, JPEG or WebP up to 8 MB each.' : 'Choose PNG, JPEG or WebP images up to 8 MB each.')
      return
    }
    if (totalBlocks.filter(block => block.kind !== 'text').length + files.length > maxBriefingImages) {
      setError('A meeting can contain up to 12 attachments.')
      return
    }
    if (totalBlocks.length + files.length + (caret == null ? 0 : 1) > 32) {
      setError('Remove a block before adding more content.')
      return
    }
    uploader.current = true
    setUploading(true)
    onUploading(true)
    setError('')
    try {
      for (const file of files) {
        if (file.type === 'application/pdf' && !await validMeetingPdf(file)) throw new Error('Choose a valid PDF file.')
      }
      const meetingId = entryId || await ensureDraft()
      if (!meetingId) throw new Error('Complete the meeting details and save the draft before adding attachments.')
      let anchor = afterId
      for (const file of files) {
        const id = crypto.randomUUID()
        const pdf = file.type === 'application/pdf'
        const path = briefingImagePath(meetingId, id)
        await withViewWrite(() => supabase.storage.from(pdf ? gmPdfBucket : briefingBucket).upload(path, file, { upsert: false, contentType: file.type })
          .then(({ error }) => { if (error) throw new Error('The attachment could not be uploaded. Check your access and try again.') }))
        save(pasteBriefingImages(current.current.filter(block => block !== starter), anchor, [pdf ? { id, kind: 'pdf', caption: file.name.slice(0, 500) } : { id, kind: 'image', caption, evidence }], caret))
        caret = null
        anchor = id
      }
    } catch (err) {
      setError(err.message)
    } finally {
      uploader.current = false
      setUploading(false)
      onUploading(false)
    }
  }

  return <details open className="space-y-3" data-update-block={uploading || undefined}>
    <summary className="cursor-pointer font-semibold">{actionItems ? 'Edit action items' : section === 'briefing' ? 'Edit briefing' : 'Edit content'}</summary>
    {review?.((blob, id, label) => upload([blob], null, null, id, label), blocks)}
    <div className="space-y-3" onPaste={event => {
      const images = Array.from(event.clipboardData.files)
      if (!images.length) return
      event.preventDefault()
      void upload(images, selected.current, event.target instanceof HTMLTextAreaElement ? event.target.selectionStart : null)
    }} onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault() }}
    onDrop={event => {
      if (!event.dataTransfer.files.length) return
      event.preventDefault()
      void upload(Array.from(event.dataTransfer.files), event.target.closest('[data-briefing-block]')?.dataset.briefingBlock ?? selected.current)
    }}>
      {blocks.map((block, index) => <div key={block.id} data-briefing-block={block.id} className="grid gap-2 rounded-lg border p-3"
        onFocus={() => { selected.current = block.id }}>
        {block.kind === 'text' ? <>
          <div className="flex flex-wrap gap-2" role="group" aria-label={'Format text block ' + (index + 1)}>
            {[['Bold', '**', '**'], ['Italic', '*', '*'], ['Heading', '\n## '], ['Bullet', '\n- ']].map(([label, before, after]) =>
              <button key={label} type="button" className={button} disabled={uploading} onClick={() => format(block.id, before, after)}>{label}</button>)}
          </div>
          <textarea className={input} rows={5} maxLength={6000} readOnly={uploading} placeholder={actionItems ? 'Type an action item or paste a screenshot…' : undefined}
            aria-label={(actionItems ? 'New action item text ' : 'Briefing text ') + (index + 1)} value={block.text}
            ref={node => { if (node) textareas.current.set(block.id, node); else textareas.current.delete(block.id) }}
            onChange={event => patch(block.id, { text: event.target.value })} />
          {!!block.text && <div className="space-y-2 rounded border p-2 text-sm" aria-label="Formatted preview"><BriefingText text={block.text} /></div>}
        </> : <>
          <BriefingAttachment entryId={entryId} block={block} />
          <label className="grid gap-1 text-sm">{block.kind === 'pdf' ? 'PDF name' : 'Image caption'} <input className={input} maxLength={500} value={block.caption}
            onChange={event => patch(block.id, { caption: event.target.value })} /></label>
        </>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={uploading || index === 0}
            onClick={() => save(moveBriefingBlock(current.current, index, -1))}>Move up</button>
          <button type="button" className={button} disabled={uploading || index === blocks.length - 1}
            onClick={() => save(moveBriefingBlock(current.current, index, 1))}>Move down</button>
          <button type="button" className={button} disabled={uploading}
            onClick={() => save(current.current.filter(item => item.id !== block.id))}>Remove {block.kind === 'pdf' ? 'PDF' : block.kind}</button>
        </div>
      </div>)}
      <label className="block rounded-lg border border-dashed p-3 text-sm">
        {allowPdf ? 'Add images or PDFs (up to 8 MB each). Paste a screenshot or drop files here.' :
          'Add images. Paste a screenshot into a text block with Ctrl+V or Command+V, or drop images after the desired block.'}
        <input className="mt-2 block max-w-full" type="file" accept={allowPdf ? imageAccept + ',application/pdf' : imageAccept} multiple disabled={busy || uploading}
          onChange={event => { const files = Array.from(event.target.files); event.target.value = ''; void upload(files, selected.current) }} />
      </label>
      <button type="button" className={button} disabled={busy || uploading || totalBlocks.length >= 32} onClick={addText}>Add text</button>
      {uploading && <p role="status">Uploading attachments…</p>}
      {error && <p role="alert">{error}</p>}
    </div>
    {section === 'briefing' && sharedFields.friday.some(([key]) => body?.[key]) && <details>
      <summary className="cursor-pointer">Previously saved briefing fields</summary>
      <FridayBriefingView body={Object.fromEntries(sharedFields.friday.map(([key]) => [key, body[key]]))} entryId={entryId} />
    </details>}
  </details>
}
