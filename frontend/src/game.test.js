import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ROUNDS, drafts, judge, tally } from './game.js'

const P = {
  side: 'dire', at: 1, radiantWin: true, final: 0.55, picks: [[1, 'radiant'], [2, 'dire']],
  pool: [[3, 0.6, []], [2, 0.55, []], [4, 0.5, []]],
}

test('a pick is ranked by the model and compared with the real one', () => {
  const r = judge(P, 3, 'radiant')
  assert.equal(r.mine.rank, 1)
  assert.equal(r.real.rank, 2)
  assert.equal(r.gain.toFixed(1), '5.0')
  assert.equal(judge(P, 2, 'dire').gain, 0)
})

test('winner calls are judged by the real result, and the model can be wrong', () => {
  const r = judge(P, 3, 'radiant')
  assert.equal(r.modelCall, 'dire') // 55% for Dire, but Radiant won
  assert.equal(r.modelRight, false)
  assert.equal(r.callRight, true)
  const t = tally([r, judge(P, 4, 'dire')])
  assert.deepEqual([t.you, t.model, t.better, t.gain.toFixed(1)], [1, 0, 1, '0.0'])
  assert.equal(tally([]).gain, 0)
})

test('games run through every draft, then start over', () => {
  const all = Array.from({ length: 20 }, (_, i) => i)
  assert.deepEqual(drafts(all, 1), [5, 6, 7, 8, 9])
  assert.deepEqual(drafts(all, 4), drafts(all, 0))
})

test('every bundled draft can be played', () => {
  const { puzzles } = JSON.parse(readFileSync(new URL('./puzzles.json', import.meta.url)))
  assert.ok(puzzles.length >= ROUNDS && puzzles.length % ROUNDS === 0)
  assert.equal(new Set(puzzles.map((p) => p.id)).size, puzzles.length)
  for (const p of puzzles) {
    const gone = new Set([...p.picks.slice(0, p.at).map((x) => x[0]), ...p.bans])
    assert.equal(p.picks.length, 10)
    assert.equal(p.picks[p.at][1], p.side)
    assert.ok(!p.picks.slice(p.at + 1).some((x) => x[1] === p.side), 'it is that team\'s last pick')
    assert.ok(p.pool.every((r, i) => !gone.has(r[0]) && (i === 0 || r[1] <= p.pool[i - 1][1])))
    assert.ok(judge(p, p.pool[0][0], 'radiant').real.rank > 0)
  }
})
