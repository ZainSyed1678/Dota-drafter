// node --test: what the Review input accepts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clock, parseInput } from './opendota.js'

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

test('anything else is refused', () => {
  assert.equal(parseInput(''), null)
  assert.equal(parseInput('pudge'), null)
})

test('clock', () => assert.equal(clock(927), '15:27'))
