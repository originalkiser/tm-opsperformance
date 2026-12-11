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
