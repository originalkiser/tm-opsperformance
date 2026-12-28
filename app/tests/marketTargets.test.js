import test from 'node:test'
import assert from 'node:assert/strict'
import { marketBand, performanceBand } from '../src/leadership/marketTargets.js'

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

test('site and GM metric aliases share the meeting scale without coloring raw member counts', () => {
  for (const [metric, key] of [['memberGrowthPct','growth'], ['netNewDaily','netDaily'], ['rating','rating'],
    ['retailMix','retailMix'], ['comparison','comparison'], ['p_mix','p_mix'], ['conversion','conversion']]) {
    for (const value of [null, -0.11, 0, .08, .1, .5, .6, 1, 2, 4.8]) {
      assert.equal(performanceBand(metric, value), marketBand(key, value))
    }
  }
  assert.equal(performanceBand('growth', 2), null)
  assert.equal(performanceBand('netNewDaily', 11, 6), 3)
  assert.equal(performanceBand('netNewDaily', 12, 6), 4)
})

test('labor without salary is green through 100%, yellow through 102% and red above', () => {
  assert.deepEqual([0, .9, 1, 1.0001, 102 / 100, 1.0201, 1.3].map(value => marketBand('hourlyUsed', value)), [4,4,4,2,2,0,0])
  assert.equal(marketBand('hourlyUsed', null), null)
  assert.equal(marketBand('laborUsed', 1.3), null)
})
