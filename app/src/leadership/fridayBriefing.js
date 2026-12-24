export const briefingField = 'briefing_content'
export const gmPdfBucket = 'leadership-gm-pdfs'

export async function validMeetingPdf(file) {
  return file.type === 'application/pdf' && file.size <= maxBriefingImageBytes &&
    await file.slice(0, 5).text() === '%PDF-'
}

export const briefingBucket = 'leadership-briefing-images'
export const allowedBriefingImages = ['image/png', 'image/jpeg', 'image/webp']
export const maxBriefingImageBytes = 8 * 1024 * 1024
export const maxBriefingImages = 12

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export function briefingBlocks(body) {
  try {
    const parsed = JSON.parse(body?.[briefingField])
    if (!Array.isArray(parsed)) return []
    return parsed.filter(block => block && uuid.test(block.id) &&
      (block.kind === 'text' && typeof block.text === 'string' ||
       (block.kind === 'image' || (block.kind === 'pdf' && block.section === 'content')) && typeof block.caption === 'string'))
  } catch {
    return []
  }
}

export function briefingImagePath(entryId, imageId) {
  if (!uuid.test(entryId) || !uuid.test(imageId)) throw new Error('Invalid briefing image reference.')
  return entryId + '/' + imageId
}

export function insertBriefingBlocks(blocks, afterId, inserted) {
  const index = blocks.findIndex(block => block.id === afterId)
  const position = index < 0 ? blocks.length : index + 1
  return [...blocks.slice(0, position), ...inserted, ...blocks.slice(position)]
}

export function moveBriefingBlock(blocks, index, step) {
  const destination = index + step
  if (destination < 0 || destination >= blocks.length) return blocks
  const next = [...blocks]
  next[destination] = blocks[index]
  next[index] = blocks[destination]
  return next
}

export function briefingLines(text) {
  const blocks = []
  for (const line of text.split('\n')) {
    const heading = /^#{1,2} (.*)$/.exec(line)
    const bullet = /^[-*] (.*)$/.exec(line)
    if (heading) blocks.push({ kind: 'heading', text: heading[1] })
    else if (bullet) {
      if (blocks.at(-1)?.kind !== 'list') blocks.push({ kind: 'list', items: [] })
      blocks.at(-1).items.push(bullet[1])
    } else if (line.trim()) blocks.push({ kind: 'paragraph', text: line })
  }
  return blocks
}

export function pasteBriefingImages(blocks, afterId, images, caret) {
  const block = blocks.find(item => item.id === afterId)
  if (block?.kind !== 'text' || caret == null || caret >= block.text.length) {
    return insertBriefingBlocks(blocks, afterId, images)
  }
  const before = blocks.map(item => item === block ? { ...item, text: item.text.slice(0, caret) } : item)
  return insertBriefingBlocks(before, afterId, [...images, {
    kind: 'text', id: crypto.randomUUID(), text: block.text.slice(caret),
  }])
}

export const fridayReviewSections = [
  ['market_reviews', 'Market Review Summary'],
  ['five_star', 'Five-Star Review Recognition'],
  ['one_star', 'One-Star Review Coaching and Service Recovery'],
]

export function sectionBriefingBlocks(body, section) {
  return briefingBlocks(body).filter(block => (block.section || 'briefing') === section)
}

export function replaceBriefingSection(body, section, blocks) {
  return JSON.stringify([
    ...briefingBlocks(body).filter(block => (block.section || 'briefing') !== section),
    ...blocks.map(block => ({ ...block, section })),
  ])
}
