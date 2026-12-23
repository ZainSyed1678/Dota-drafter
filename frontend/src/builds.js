// Item builds and vision for a parsed match, set against OpenDota's own counts. Read straight from the browser.
const OD = 'https://api.opendota.com/api'
const DAY = 24 * 3600 * 1000
export const FEW_GAMES = 50 // a timing window with fewer games than this is shown as "too few games"

/**
 * Item list from /constants/items, cut down to what the build review needs.
 * Core items: built-up items costing 800+ gold, any item costing 2,000+, and Aghanim's Shard.
 * Consumables (wards, Smoke, Moon Shard), recipes and secret-shop parts (Ultimate Orb, Reaver…) are left out.
 */
export function trimItems(all) {
  const byKey = {}, byId = {}
  for (const [key, it] of Object.entries(all || {})) {
    if (!it || it.id == null) continue
    const qual = it.qual || ''
    const cost = it.cost || 0
    const core = !key.startsWith('recipe_') && !qual.includes('consumable') && qual !== 'secret_shop'
      && (key === 'aghanims_shard' || cost >= 2000 || (Boolean(it.created) && cost >= 800))
    byKey[key] = { id: it.id, name: it.dname || key, cost, core, parts: (it.components || []).filter(Boolean) }
    byId[it.id] = key
  }
  return { byKey, byId }
}

/**
 * A player's core items in the order bought (first purchase of each), and the six items they ended with.
 * A part that later went into a bigger core item they bought (Sange before Sange and Yasha) is left out.
 */
export function playerBuild(p, items) {
  const seen = new Set()
  const core = []
  for (const x of (p.purchase_log || []).slice().sort((a, b) => a.time - b.time)) {
    if (!items.byKey[x.key]?.core || seen.has(x.key)) continue
    seen.add(x.key)
    core.push({ key: x.key, time: x.time })
  }
  const usedUp = (c, i) => core.slice(i + 1).some((later) => items.byKey[later.key].parts?.includes(c.key))
  const final = [0, 1, 2, 3, 4, 5].map((i) => items.byId[p[`item_${i}`]]).filter(Boolean)
  return { core: core.filter((c, i) => !usedUp(c, i)), final }
}

const times = (log) => (log || []).map((x) => x.time)

/** Wards, dewards, Smoke and Dust for one player, with the first ten minutes split out. */
export function vision(p) {
  const obs = times(p.obs_log), sen = times(p.sen_log)
  const smokeTimes = (p.purchase_log || []).filter((x) => x.key === 'smoke_of_deceit').map((x) => x.time)
  const early = (ts) => ts.filter((t) => t < 600).length
  return {
    obs: p.obs_placed ?? obs.length,
    sen: p.sen_placed ?? sen.length,
    dewards: (p.observer_kills || 0) + (p.sentry_kills || 0),
    smokes: p.purchase?.smoke_of_deceit ?? smokeTimes.length,
    dust: p.purchase?.dust || 0,
    early: { obs: early(obs), sen: early(sen), smokes: early(smokeTimes) },
    firstObs: obs.length ? Math.min(...obs) : null,
  }
}

/** One team's vision: the players' numbers added up, and the team's first observer ward. */
export function teamVision(list) {
  const sum = (f) => list.reduce((s, v) => s + f(v), 0)
  const firsts = list.map((v) => v.firstObs).filter((t) => t != null)
  return {
    obs: sum((v) => v.obs), sen: sum((v) => v.sen), dewards: sum((v) => v.dewards),
    smokes: sum((v) => v.smokes), dust: sum((v) => v.dust),
    early: { obs: sum((v) => v.early.obs), sen: sum((v) => v.early.sen), smokes: sum((v) => v.early.smokes) },
    firstObs: firsts.length ? Math.min(...firsts) : null,
  }
}

const EDGES = [450, 600, 720, 900, 1200, 1500, 1800] // OpenDota's window ends in seconds; it counts nothing bought after 30 min

/**
 * How a purchase at `time` compares with every player of this hero who bought the item.
 * rows: /scenarios/itemTimings for one hero. Each row counts purchases up to `time` seconds and after the
 * previous window's end. A purchase after the last window is `late`: there is nothing to compare it with.
 */
export function timingStat(rows, key, time) {
  const mine = rows.filter((r) => r.item === key).sort((a, b) => a.time - b.time)
  if (!mine.length) return null
  const lo = (hi) => EDGES.filter((e) => e < hi).pop() ?? 0
  const games = mine.reduce((s, r) => s + r.games, 0)
  const wins = mine.reduce((s, r) => s + r.wins, 0)
  const hi = EDGES.find((e) => e >= time)
  const at = mine.find((r) => r.time === hi) || { games: 0, wins: 0 }
  let run = 0
  const usual = mine.find((r) => (run += r.games) >= games / 2)
  return {
    late: hi === undefined,
    window: hi === undefined ? null : [lo(hi), hi],
    games: at.games,
    rate: at.games ? at.wins / at.games : null,
    few: at.games < FEW_GAMES,
    usual: [lo(usual.time), usual.time],
    all: { games, rate: wins / games },
  }
}

/**
 * A hero's usual mid-game items for the Drafter: the most-bought core items whose usual window starts at 10 min or
 * later (so boots and early parts drop out), each with that window and the win rate in it.
 * A part is skipped when a bigger item it goes into is bought at least half as often (Sange next to Sange and Yasha).
 */
export function popularItems(rows, items, n = 3) {
  const totals = {}
  for (const r of rows) if (items.byKey[r.item]?.core) totals[r.item] = (totals[r.item] || 0) + r.games
  const keys = Object.keys(totals)
  const isPart = (k) => keys.some((o) => o !== k && items.byKey[o].parts?.includes(k) && totals[o] >= totals[k] / 2)
  const out = []
  for (const k of keys.sort((a, b) => totals[b] - totals[a])) {
    if (out.length >= n || isPart(k)) continue
    const s = timingStat(rows, k, timingStat(rows, k, 0).usual[1])
    if (s.window[0] >= 600) out.push({ key: k, ...s })
  }
  return out
}

const pending = new Map() // one request at a time per name, however many cards ask

/** localStorage for a day, so a review costs OpenDota a handful of calls at most. */
function cached(name, path, trim) {
  if (!pending.has(name)) pending.set(name, load(name, path, trim).finally(() => pending.delete(name)))
  return pending.get(name)
}

async function load(name, path, trim) {
  const key = `od:${name}`
  try {
    const hit = JSON.parse(localStorage.getItem(key))
    if (hit && Date.now() - hit.t < DAY) return hit.v
  } catch { /* nothing stored or storage blocked */ }
  const res = await fetch(`${OD}${path}`)
  if (!res.ok) throw new Error(`OpenDota answered ${res.status}.`)
  const v = trim(await res.json())
  try { localStorage.setItem(key, JSON.stringify({ t: Date.now(), v })) } catch { /* full or blocked: still works, just uncached */ }
  return v
}

export const getItems = () => cached('items', '/constants/items', trimItems)
export const getTimings = (hero) => cached(`timings:${hero}`, `/scenarios/itemTimings?hero_id=${hero}`,
  (rows) => (rows || []).map((r) => ({ item: r.item, time: Number(r.time), games: Number(r.games), wins: Number(r.wins) })))

/** Ask OpenDota to parse a match. Failure is fine: someone may already have asked. */
export async function requestParse(id) {
  try { await fetch(`${OD}/request/${id}`, { method: 'POST' }) } catch { /* the polling below still finds it if it gets parsed */ }
}

/** Check the match every 20 s for up to 20 min (OpenDota's queue can be that slow); the parsed match's players, or null if it is still not parsed. */
export async function waitForParse(id, { every = 20000, max = 20 * 60 * 1000, live = () => true } = {}) {
  const until = Date.now() + max
  while (Date.now() < until && live()) {
    await new Promise((r) => setTimeout(r, every))
    if (!live()) return null
    try {
      const res = await fetch(`${OD}/matches/${id}`, { cache: 'no-store' })
      if (res.ok) {
        const m = await res.json()
        if (m.version) return m.players
      }
    } catch { /* try again next round */ }
  }
  return null
}

/** Game time as m:ss; the pre-horn minute shows as "-0:50". */
export const gameClock = (s) => `${s < 0 ? '-' : ''}${Math.floor(Math.abs(s) / 60)}:${String(Math.abs(s) % 60).padStart(2, '0')}`
const min = (s) => String(Math.round(s / 6) / 10) // 450 s -> "7.5"
export const minutes = ([lo, hi]) => `${min(lo)}–${min(hi)} min`
export const itemIcon = (key) => `https://cdn.cloudflare.steamstatic.com/apps/dota2/images/dota_react/items/${key}.png`
