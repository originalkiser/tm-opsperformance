import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { guideRoles, contentBlocks, guideSections, guideMatches, guideSearch, guideContents, createGuide } from '../src/guides/guideModel.js'
import { buildGuideIndex } from '../scripts/guideIndex.js'
import { createGuidePdf } from '../src/guides/guidePdf.js'

const root = new URL('../../documentation/tm-ops-user-guides/', import.meta.url)
const read = path => readFileSync(new URL(path, root), 'utf8')
const active = role => ({ role, is_active: true })
const roleLabels = { admin: 'Administrator guide', store: 'Store Manager guide' }

test('Help & Training respects active accounts, roles and Manager Preview', () => {
  assert.deepEqual(guideRoles(active('admin'), false), ['admin', 'store'])
  assert.deepEqual(guideRoles(active('admin'), true), ['store'])
  assert.deepEqual(guideRoles(active('store'), false), ['store'])
  for (const profile of [null, active('other'), { role: 'admin', is_active: false }, { ...active('store'), deleted_at: '2026-12-03' }]) {
    assert.deepEqual(guideRoles(profile, false), [])
  }
})

test('source index is alphabetical and excludes Administrator controls from Store edition', () => {
  const admin = buildGuideIndex(read('admin/control-index.csv'))
  const store = buildGuideIndex(read('store-manager/control-index.csv'))
  for (const index of [admin, store]) {
    assert.ok(index.length > 100)
    assert.deepEqual(index, [...index].sort((a, b) => a.label.localeCompare(b.label)))
    assert.ok(index.some(entry => entry.label === 'Sign Out'))
    assert.ok(index.some(entry => entry.label === 'Download searchable PDF'))
    assert.ok(index.every(entry => !/[{}<>`]/.test(entry.label)))
  }
  assert.ok(admin.some(entry => entry.label === 'Administration'))
  assert.ok(!store.some(entry => /Administration|Import Monthly Budget|Upload PDFs|Manage folders|Cancel pending upload/i.test(entry.label)))
})

test('guide search finds workflow, fields, metrics and multiword terms', () => {
  assert.ok(guideMatches('revenue per car', 'RPC (Revenue Per Car)', 'Site Performance'))
  assert.ok(guideMatches('click TRAINING', 'Click Help & Training'))
  assert.ok(!guideMatches('RPC password', 'RPC', 'Revenue per car'))
  const blocks = contentBlocks(['| Label | Purpose |', '| --- | --- |', '| Save | Save draft |', '- Review'])
  assert.deepEqual(blocks.map(block => block.type), ['table', 'list'])
  assert.deepEqual(blocks[0].items[1], ['Save', 'Save draft'])
})

test('search returns direct link targets for tasks, metrics and exact controls', () => {
  const guide = createGuide({
    role: 'store',
    roleGuide: read('store-manager/README.md'),
    shared: read('shared/workflows.md'),
    metrics: read('shared/metrics-and-dates.md'),
    training: JSON.parse(read('training.json')),
    release: JSON.parse(read('release.json')),
    controls: buildGuideIndex(read('store-manager/control-index.csv')),
    imageUrl: value => value,
  })
  assert.ok(guideSearch(guide, 'daily log').some(item => item.id === 'enter-and-review-a-daily-log'))
  assert.ok(guideSearch(guide, 'Save draft').some(item => /^control-\d+$/.test(item.id)))
  assert.ok(guideSearch(guide, 'revenue per car').some(item => item.id.endsWith('-site-performance')))
  assert.ok(guideContents(guide).some(item => item.title === 'Store Manager operating cadence'))
  assert.ok(guideContents(guide).some(item => item.title === 'Store Manager troubleshooting'))
  assert.ok(!guideContents(guide).some(item => item.title === 'Import Monthly Budget & Goals'))
  assert.deepEqual(guideSearch(guide, 'unmatched sentinel xyz'), [])
})

test('both PDF editions generate text, image annotations and internal contents links from guide sources', async () => {
  const release = JSON.parse(read('release.json'))
  const workflows = JSON.parse(read('training.json'))
  for (const role of ['admin', 'store']) {
    const folder = role === 'admin' ? 'admin' : 'store-manager'
    const training = workflows.filter(task => task.roles.includes(role)).map(item => ({ ...item, imageUrl: item.image }))
    const sections = guideSections(read(folder + '/README.md'), read('shared/workflows.md'), read('shared/metrics-and-dates.md'))
    const controls = buildGuideIndex(read(folder + '/control-index.csv'))
    const guide = { title: roleLabels[role], release, training, sections, controls }
    const pdf = await createGuidePdf(guide, async image => new Uint8Array(readFileSync(new URL(image, root))))
    const output = pdf.output()
    assert.match(output, /^%PDF-/)
    assert.match(output, /\/Subtype \/Link/)
    assert.match(output, /\/Subtype \/Image/)
    assert.ok(pdf.getNumberOfPages() > training.length)
    if (process.env.TM_GUIDE_PDF_OUTPUT) {
      const { writeFileSync } = await import('node:fs')
      writeFileSync(process.env.TM_GUIDE_PDF_OUTPUT + '/' + folder + '.pdf', Buffer.from(pdf.output('arraybuffer')))
    }
  }
})
