import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gameClock, minutes, playerBuild, popularItems, teamVision, timingStat, trimItems, vision } from './builds.js'

const ITEMS = trimItems({
  blink: { id: 1, dname: 'Blink Dagger', cost: 2250, qual: 'component', created: false },
  black_king_bar: { id: 116, dname: 'Black King Bar', cost: 4050, qual: 'epic', created: true },
  urn_of_shadows: { id: 92, dname: 'Urn of Shadows', cost: 875, qual: 'rare', created: true },
  glimmer_cape: { id: 254, dname: 'Glimmer Cape', cost: 2150, qual: 'rare', created: true },
  bracer: { id: 73, dname: 'Bracer', cost: 505, qual: 'common', created: true },
  ogre_axe: { id: 21, dname: 'Ogre Axe', cost: 1000, qual: 'component', created: false },
  ultimate_orb: { id: 24, dname: 'Ultimate Orb', cost: 2800, qual: 'secret_shop', created: false },
  moon_shard: { id: 247, dname: 'Moon Shard', cost: 4000, qual: 'consumable', created: true },
  ward_observer: { id: 42, dname: 'Observer Ward', cost: 0, qual: 'consumable', created: false },
  aghanims_shard: { id: 609, dname: "Aghanim's Shard", cost: 1400, qual: 'rare', created: false },
  recipe_black_king_bar: { id: 115, dname: 'Recipe', cost: 1375, created: false },
})

test('core items: built-up 800+, anything 2,000+, Shard; no consumables, parts or recipes', () => {
  const core = Object.entries(ITEMS.byKey).filter(([, v]) => v.core).map(([k]) => k).sort()
  assert.deepEqual(core, ['aghanims_shard', 'black_king_bar', 'blink', 'glimmer_cape', 'urn_of_shadows'])
  assert.equal(ITEMS.byId[116], 'black_king_bar')
})

test('a build lists each core item once, by first purchase, plus the final six', () => {
  const p = {
    purchase_log: [
      { key: 'black_king_bar', time: 1500 }, { key: 'ward_observer', time: 100 }, { key: 'urn_of_shadows', time: 400 },
      { key: 'ogre_axe', time: 1100 }, { key: 'urn_of_shadows', time: 2000 }, { key: 'blink', time: 900 },
    ],
    item_0: 116, item_1: 1, item_2: 0, item_3: 92, item_4: 9999, item_5: 0,
  }
  const b = playerBuild(p, ITEMS)
  assert.deepEqual(b.core, [{ key: 'urn_of_shadows', time: 400 }, { key: 'blink', time: 900 }, { key: 'black_king_bar', time: 1500 }])
  assert.deepEqual(b.final, ['black_king_bar', 'blink', 'urn_of_shadows'])
})

test('a part is dropped once the bigger item it went into is bought', () => {
  const items = trimItems({
    sange: { id: 162, dname: 'Sange', cost: 2050, qual: 'common', created: true },
    yasha: { id: 170, dname: 'Yasha', cost: 2050, qual: 'common', created: true },
    sange_and_yasha: { id: 154, dname: 'Sange and Yasha', cost: 4100, qual: 'artifact', created: true, components: ['sange', 'yasha'] },
  })
  const p = { purchase_log: [{ key: 'sange', time: 600 }, { key: 'yasha', time: 800 }, { key: 'sange_and_yasha', time: 800 }] }
  assert.deepEqual(playerBuild(p, items).core, [{ key: 'sange_and_yasha', time: 800 }])
  assert.deepEqual(playerBuild({ purchase_log: p.purchase_log.slice(0, 1) }, items).core, [{ key: 'sange', time: 600 }])
})

test('vision counts and the first ten minutes', () => {
  const p = {
    obs_placed: 3, sen_placed: 2, observer_kills: 1, sentry_kills: 2, purchase: { smoke_of_deceit: 2, dust: 1 },
    obs_log: [{ time: -50 }, { time: 337 }, { time: 900 }], sen_log: [{ time: 500 }, { time: 700 }],
    purchase_log: [{ key: 'smoke_of_deceit', time: 341 }, { key: 'smoke_of_deceit', time: 1200 }],
  }
  const v = vision(p)
  assert.deepEqual(v, { obs: 3, sen: 2, dewards: 3, smokes: 2, dust: 1, early: { obs: 2, sen: 1, smokes: 1 }, firstObs: -50 })
  const t = teamVision([v, vision({})])
  assert.equal(t.obs, 3)
  assert.equal(t.early.sen, 1)
  assert.equal(t.firstObs, -50)
  assert.equal(teamVision([vision({})]).firstObs, null)
})

test('timing stats: the purchase window, the usual window and the hero-wide rate', () => {
  const rows = [
    { item: 'blink', time: 900, games: 10, wins: 6 },
    { item: 'blink', time: 1200, games: 100, wins: 70 },
    { item: 'blink', time: 1500, games: 200, wins: 120 },
    { item: 'blink', time: 1800, games: 90, wins: 40 },
    { item: 'bkb', time: 720, games: 5, wins: 2 }, // only gives the 12-min edge
  ]
  const s = timingStat(rows, 'blink', 1330)
  assert.deepEqual(s.window, [1200, 1500])
  assert.equal(s.games, 200)
  assert.equal(s.rate, 0.6)
  assert.equal(s.few, false)
  assert.deepEqual(s.usual, [1200, 1500]) // 155 of 400 games by 20 min, 355 by 25
  assert.equal(s.all.games, 400)
  assert.equal(s.all.rate, 236 / 400)
  const early = timingStat(rows, 'blink', 800)
  assert.deepEqual(early.window, [720, 900])
  assert.equal(early.few, true)
  const late = timingStat(rows, 'blink', 2400) // OpenDota counts nothing after 30 min
  assert.equal(late.late, true)
  assert.equal(late.window, null)
  assert.equal(late.rate, null)
  assert.equal(late.all.games, 400)
  assert.equal(timingStat(rows, 'blink', 1800).late, false)
  assert.equal(timingStat(rows, 'manta', 1000), null)
})

test('clocks', () => {
  assert.equal(gameClock(-50), '-0:50')
  assert.equal(gameClock(1330), '22:10')
  assert.equal(minutes([1200, 1500]), '20–25 min')
  assert.equal(minutes([0, 450]), '0–7.5 min')
})

test('popular items: most bought mid-game core items, with their usual window and its win rate', () => {
  const items = trimItems({
    phase_boots: { id: 50, dname: 'Phase Boots', cost: 1500, qual: 'common', created: true },
    blink: { id: 1, dname: 'Blink Dagger', cost: 2250, qual: 'component', created: false },
    sange: { id: 162, dname: 'Sange', cost: 2050, qual: 'common', created: true },
    yasha: { id: 170, dname: 'Yasha', cost: 2050, qual: 'common', created: true },
    sange_and_yasha: { id: 154, dname: 'Sange and Yasha', cost: 4100, qual: 'artifact', created: true, components: ['sange', 'yasha'] },
    black_king_bar: { id: 116, dname: 'Black King Bar', cost: 4050, qual: 'epic', created: true },
    ogre_axe: { id: 21, dname: 'Ogre Axe', cost: 1000, qual: 'component', created: false },
  })
  const rows = [
    { item: 'phase_boots', time: 450, games: 900, wins: 450 }, // early: left out
    { item: 'ogre_axe', time: 900, games: 800, wins: 400 }, // not core
    { item: 'sange', time: 900, games: 500, wins: 250 }, // part of S&Y, which is bought often enough
    { item: 'sange_and_yasha', time: 1200, games: 300, wins: 180 },
    { item: 'blink', time: 1200, games: 150, wins: 90 },
    { item: 'blink', time: 1500, games: 150, wins: 60 },
    { item: 'black_king_bar', time: 1500, games: 200, wins: 110 },
    { item: 'yasha', time: 1500, games: 20, wins: 10 },
  ]
  const top = popularItems(rows, items)
  assert.deepEqual(top.map((t) => t.key), ['sange_and_yasha', 'blink', 'black_king_bar'])
  assert.deepEqual(top[0].window, [900, 1200])
  assert.equal(top[0].rate, 0.6)
  assert.deepEqual(top[1].window, [900, 1200]) // half of Blink's 300 games are in by 20 min
  assert.equal(top[1].rate, 0.6)
  assert.deepEqual(popularItems([], items), [])
})
