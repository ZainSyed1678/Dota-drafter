import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { labelled, pairsText, popularText, sideText } from './findings.js'

const data = JSON.parse(readFileSync(new URL('./findings.json', import.meta.url)))
const share = (x) => typeof x === 'number' && x > 0 && x < 1

test('headlines follow the numbers', () => {
  assert.match(pairsText({ spread: 1.5, kept: 0.5 }, { spread: 1, kept: 0.3 }).title, /^Counters matter more/)
  assert.match(pairsText({ spread: 1, kept: 0.3 }, { spread: 1.5, kept: 0.5 }).title, /^Combos matter more/)
  assert.match(pairsText({ spread: 1, kept: 0.3 }, { spread: 1, kept: 0.32 }).kept, /^Both carry over/)
  assert.match(popularText(0.1).title, /don't win more/)
  assert.match(popularText(0.5).title, /win more/)
  assert.match(popularText(-0.5).title, /win less/)
  const side = (old, now) => sideText({ old, new: now }, '7.43')
  assert.equal(side(0.532, 0.508), "Patch 7.43 took most of Radiant's edge")
  assert.equal(side(0.532, 0.52), "Patch 7.43 cut into Radiant's edge")
  assert.equal(side(0.508, 0.51), "Patch 7.43 left Radiant's edge about the same")
  assert.equal(side(0.508, 0.53), 'Patch 7.43 helped Radiant')
  assert.equal(side(0.508, 0.49), 'Patch 7.43 put Dire ahead')
  assert.equal(side(0.49, 0.48), 'Dire is still ahead on patch 7.43')
})

test('names on the chart do not run into each other', () => {
  const all = [[1, 0.3, 0.5], [2, 0.1, 0.55], [3, 0.1, 0.549], [4, 0.05, 0.42]]
  const names = labelled(all, ([, x, y]) => [x * 2000, (1 - y) * 1000])
  assert.deepEqual([...names.keys()], [1, 2, 4])
})

// the weekly job runs this before it publishes new numbers
test('findings.json has everything the page shows', () => {
  assert.match(data.updated, /^\d{4}-\d\d-\d\d$/)
  assert.ok(data.patch && data.old_patch && data.patch !== data.old_patch)
  assert.ok(data.matches > 1e6 && data.heroes.matches >= 1e5 && data.heroes.all.length > 100)
  assert.ok(data.accuracy.matches >= 3000 && data.accuracy.right > 0.5 && data.accuracy.right < 0.7)
  assert.equal(data.accuracy.bins.reduce((a, b) => a + b.n, 0), data.accuracy.matches)
  assert.ok(data.accuracy.bins.every((b) => !b.n || share(b.right)))
  for (const k of ['counters', 'duos']) {
    assert.ok(data[k].spread > 0 && Number.isFinite(data[k].kept))
    assert.equal(data[k].top.length, 5)
    assert.ok(data[k].top.every((p) => [p.a, p.b, p.old, p.new, p.new_ci].every(Number.isFinite)))
  }
  assert.ok(data.heroes.all.every(([id, rate, wr]) => id > 0 && share(rate) && share(wr)))
  assert.ok(['old', 'new', 'last_before', 'first_after'].every((k) => share(data.sides[k])))
  assert.ok(data.sides.groups.some((g) => g.new) && data.sides.groups.some((g) => !g.new))
})
