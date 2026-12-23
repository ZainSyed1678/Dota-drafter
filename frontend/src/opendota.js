// Public match data from OpenDota, read straight from the browser.
const OD = 'https://api.opendota.com/api'

const RANKED = 7
export const MODES = { 1: 'All Pick', 22: 'Ranked All Pick', 2: "Captains Mode", 3: 'Random Draft', 4: 'Single Draft', 5: 'All Random', 16: 'Captains Draft', 18: 'Ability Draft', 23: 'Turbo' }

async function get(path) {
  const res = await fetch(`${OD}${path}`)
  if (res.status === 404) throw new Error('OpenDota has no match or player with that ID.')
  if (res.status === 429) throw new Error('OpenDota is rate-limiting requests. Wait a minute and try again.')
  if (!res.ok) throw new Error(`OpenDota answered ${res.status}. Try again shortly.`)
  return res.json()
}

const STEAM64 = 76561197960265728n // Steam's 64-bit IDs are the 32-bit account ID plus this

/** A Steam profile's 64-bit ID as the 32-bit account ID OpenDota uses; anything shorter is returned as is. */
const accountId = (id) => (id.length === 17 && BigInt(id) > STEAM64 ? String(BigInt(id) - STEAM64) : id)

/** What the user typed: a match ID, a match link, or a profile link / account ID / Steam ID. */
export function parseInput(text) {
  const t = text.trim()
  let m = t.match(/(?:matches|match)\/(\d+)/i)
  if (m) return { kind: 'match', id: m[1] }
  m = t.match(/(?:players|player|profiles?)\/(\d+)/i)
  if (m) return { kind: 'player', id: accountId(m[1]) }
  if (/^7656\d{13}$/.test(t)) return { kind: 'player', id: accountId(t) }
  if (/^\d{9,12}$/.test(t) && Number(t) > 4e9) return { kind: 'match', id: t }
  if (/^\d{1,10}$/.test(t)) return { kind: 'player', id: t }
  return null
}

/**
 * Picks in draft order, and heroes that were off the table. When both teams pick the same hero at once the
 * pick is void, but OpenDota still lists it (about a third of ranked matches), so keep only heroes someone played.
 */
export function readDraft(m) {
  const pb = (m.picks_bans || []).slice().sort((a, b) => a.order - b.order)
  const listed = pb.filter((x) => x.is_pick)
  const played = new Set((m.players || []).map((p) => p.hero_id))
  const picks = listed.length > 10 ? listed.filter((x) => played.has(x.hero_id)) : listed
  return {
    picks: picks.map((x) => ({ hero: x.hero_id, team: x.team === 0 ? 'radiant' : 'dire' })),
    bans: pb.filter((x) => !picks.includes(x)).map((x) => x.hero_id),
  }
}

/** Picks in draft order and bans, plus the facts the review header needs. */
export async function getMatch(id) {
  const m = await get(`/matches/${id}`)
  if (m.game_mode === 23) throw new Error('This is a Turbo match. The model is trained on ranked All Pick only.')
  if (m.lobby_type !== RANKED) throw new Error('This feature is built only for ranked matches.')
  const { picks, bans } = readDraft(m)
  if (picks.length < 10) throw new Error('OpenDota has no pick order for this match yet. Request a parse on opendota.com, then try again.')
  return {
    id: String(m.match_id),
    picks,
    bans,
    radiantWin: m.radiant_win,
    duration: m.duration,
    mode: MODES[m.game_mode] || 'Other mode',
    notice: m.game_mode === 22 ? null : `${MODES[m.game_mode] || 'This mode'} differs from ranked All Pick, which the model is trained on. Read the numbers with care.`,
    patch: m.patch,
    players: (m.players || []).map((p) => ({ account: p.account_id, hero: p.hero_id, radiant: p.player_slot < 128 })),
    parsed: Boolean(m.version), // purchase times and ward logs exist only once OpenDota has parsed the replay
    detail: m.version ? m.players : null,
  }
}

export async function getRecentMatches(account) {
  const list = await get(`/players/${account}/recentMatches`)
  if (!list.length) throw new Error('No recent public matches for this profile. If it is yours, turn on Expose Public Match Data in Dota 2 (Settings, Options, Social), play a match, then try again.')
  return list.map((r) => ({
    id: String(r.match_id), hero: r.hero_id, radiant: r.player_slot < 128,
    won: r.radiant_win === (r.player_slot < 128), mode: MODES[r.game_mode] || 'Other mode',
    ranked: r.lobby_type === RANKED, start: r.start_time, duration: r.duration,
  }))
}

export const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
