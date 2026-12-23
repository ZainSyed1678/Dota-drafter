// Rules of "Beat the model": no page code, so they can be tested on their own.
export const ROUNDS = 5

/** The five drafts of game number `game`; games run through the whole set, then start over. */
export function drafts(all, game) {
  const games = Math.max(1, Math.floor(all.length / ROUNDS))
  const from = (((game % games) + games) % games) * ROUNDS
  return all.slice(from, from + ROUNDS)
}

/** A win-chance difference in points, to one decimal; `+ 0` turns -0 into 0. */
const points = (x) => Math.round(1000 * x) / 10 + 0

const other = (side) => (side === 'radiant' ? 'dire' : 'radiant')

/**
 * One finished round. `hero` is the player's pick for `p.side`; `call` is the team they think won.
 * Picks are judged by the model's estimate, winners by the real result, so only the winner calls can beat the model.
 */
export function judge(p, hero, call) {
  const entry = (id) => {
    const i = p.pool.findIndex((r) => r[0] === id)
    return { hero: id, win: p.pool[i][1], pairs: p.pool[i][2], rank: i + 1 }
  }
  const mine = entry(hero), real = entry(p.picks[p.at][0]), best = entry(p.pool[0][0])
  const winner = p.radiantWin ? 'radiant' : 'dire'
  const modelCall = p.final >= 0.5 ? p.side : other(p.side)
  return {
    mine, real, best, of: p.pool.length, winner, call, modelCall,
    modelChance: Math.max(p.final, 1 - p.final),
    callRight: call === winner, modelRight: modelCall === winner,
    gain: points(mine.win - real.win), // points of win chance over the real pick
  }
}

/** Totals over the finished rounds. */
export function tally(results) {
  const n = results.length
  return {
    you: results.filter((r) => r.callRight).length,
    model: results.filter((r) => r.modelRight).length,
    better: results.filter((r) => r.gain > 0).length,
    gain: n ? points(results.reduce((s, r) => s + r.gain, 0) / n / 100) : 0,
  }
}
