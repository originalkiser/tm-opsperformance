import test from 'node:test'
import assert from 'node:assert/strict'
import { marketBand } from '../src/leadership/marketTargets.js'

test('meeting colors use raw ratios and keep missing figures neutral', () => {
  for (const [key, value] of Object.entries({ retailMix: .5, p_mix: .6, conversion: .1, rating: 4.8, netDaily: 2 })) {
    assert.equal(marketBand(key, value), 4)
    assert.equal(marketBand(key, value - .00001), 3)
    assert.equal(marketBand(key, null), null)
  }
  for (const key of ['comparison', 'growth']) {
    assert.equal(marketBand(key, 0), 3)
    assert.equal(marketBand(key, .00001), 4)
  }
  assert.equal(marketBand('redeemMix', 1), null)
  assert.deepEqual([.06, .07, .08, .09, .10].map(value => marketBand('conversion', value)), [0,1,2,3,4])
})
test('net new daily market target scales with the full location count', () => {
  assert.equal(marketBand('netDaily', 12, 6), 4)
  assert.equal(marketBand('netDaily', 11, 6), 3)
  assert.equal(marketBand('netDaily', 2, 6), 1)
})
