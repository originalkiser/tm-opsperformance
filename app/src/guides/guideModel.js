import { resourceAccess } from '../utils/resourceLibrary.js'

export function guideRoles(profile, managerPreview) {
  if (!resourceAccess(profile)) return []
  return profile.role === 'admin' && !managerPreview ? ['admin', 'store'] : ['store']
}

export const guideId = name => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

export function markdownSections(source) {
  const sections = []
  let current = null
  for (const line of source.trim().split('\n')) {
    const heading = line.match(/^(#{1,3}) (.+)$/)
    if (heading) {
      current = { title: heading[2], level: heading[1].length, lines: [] }
      sections.push(current)
    } else if (current && line.trim() && !/^\[Contents\]/.test(line)) current.lines.push(line)
  }
  return sections.filter(section => section.lines.length)
}

export function guideSections(guide, shared, metrics) {
  return [
    ...markdownSections(guide),
    ...markdownSections(shared),
    ...markdownSections(metrics),
  ].map((section, index) => ({ ...section, id: `section-${index + 1}-${guideId(section.title)}` }))
}

const normalize = value => value.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim()
export function guideMatches(query, ...fields) {
  const text = normalize(fields.join(' '))
  return normalize(query).split(' ').every(word => text.includes(word))
}

export function plainText(value) {
  return value.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\*\*|`/g, '')
}

export function tableCells(line) {
  return line.trim().slice(1, -1).split('|').map(cell => cell.trim())
}

export function contentBlocks(lines) {
  const blocks = []
  for (const line of lines) {
    const type = line.startsWith('|') ? 'table' : line.startsWith('- ') ? 'list' : 'paragraph'
    if (type === 'table' && /^\|[\s|:-]+\|$/.test(line)) continue
    const value = type === 'table' ? tableCells(line) : type === 'list' ? line.slice(2) : line
    const previous = blocks.at(-1)
    if (type !== 'paragraph' && previous?.type === type) previous.items.push(value)
    else blocks.push({ type, items: [value] })
  }
  return blocks
}
