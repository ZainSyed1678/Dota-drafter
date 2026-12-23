// node --test: what the Review input accepts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clock, parseInput, readDraft } from './opendota.js'

test('match IDs and match links', () => {
  assert.deepEqual(parseInput('9124920727'), { kind: 'match', id: '9124920727' })
  assert.deepEqual(parseInput(' https://www.opendota.com/matches/9124920727 '), { kind: 'match', id: '9124920727' })
  assert.deepEqual(parseInput('https://www.dotabuff.com/matches/9124920727/builds'), { kind: 'match', id: '9124920727' })
  assert.deepEqual(parseInput('https://stratz.com/match/9124920727'), { kind: 'match', id: '9124920727' })
})

test('profile links and account IDs', () => {
  assert.deepEqual(parseInput('https://www.opendota.com/players/86745912'), { kind: 'player', id: '86745912' })
  assert.deepEqual(parseInput('https://stratz.com/player/86745912'), { kind: 'player', id: '86745912' })
  assert.deepEqual(parseInput('86745912'), { kind: 'player', id: '86745912' })
})

test('Steam profile links and 64-bit Steam IDs become OpenDota account IDs', () => {
  assert.deepEqual(parseInput('https://steamcommunity.com/profiles/76561198047011640/'), { kind: 'player', id: '86745912' })
  assert.deepEqual(parseInput('76561198047011640'), { kind: 'player', id: '86745912' })
  assert.deepEqual(parseInput('https://www.dotabuff.com/players/86745912'), { kind: 'player', id: '86745912' })
})

test('anything else is refused', () => {
  assert.equal(parseInput(''), null)
  assert.equal(parseInput('pudge'), null)
})

test('a pick voided by both teams choosing the same hero is dropped', () => {
  // Match 9124861974: 11 listed picks, nobody played hero 14
  const order = [[74, 0], [14, 1], [91, 1], [79, 1], [83, 0], [52, 1], [32, 1], [57, 0], [53, 0], [71, 0], [97, 1]]
  const m = {
    picks_bans: [...order.map(([hero_id, team], i) => ({ is_pick: true, hero_id, team, order: i })), { is_pick: false, hero_id: 145, team: 0, order: 11 }],
    players: order.filter(([h]) => h !== 14).map(([hero_id]) => ({ hero_id })),
  }
  const d = readDraft(m)
  assert.equal(d.picks.length, 10)
  assert.equal(d.picks[0].hero, 74)
  assert.equal(d.picks[1].hero, 91)
  assert.deepEqual(d.bans, [14, 145])
})

test('clock', () => assert.equal(clock(927), '15:27'))
