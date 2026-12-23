// Wording and labels for the Findings page. The numbers are recalculated every week, so every sentence that draws a
// conclusion is chosen here from the numbers and stops being shown when they no longer support it.

export function pairsText(counters, duos) {
  const size = counters.spread / duos.spread, kept = counters.kept - duos.kept
  const values = `${counters.kept.toFixed(2)} for counters and ${duos.kept.toFixed(2)} for combos`
  return {
    title: size > 1.15 ? 'Counters matter more than combos' : size < 0.87 ? 'Combos matter more than counters' : 'Counters and combos matter about as much',
    kept: Math.abs(kept) < 0.05
      ? `Both carry over from one patch to the next about equally: the edges on the two patches correlate at ${values}.`
      : `${kept > 0 ? 'Counters' : 'Combos'} carry over better from one patch to the next: the edges on the two patches correlate at ${values}.`,
  }
}

export function popularText(corr) {
  if (Math.abs(corr) < 0.3) return { title: "Popular heroes don't win more", link: 'pick rate and win rate have little to do with each other' }
  return corr > 0
    ? { title: 'Popular heroes tend to win more', link: 'heroes picked more often also tend to win more' }
    : { title: 'Popular heroes tend to win less', link: 'heroes picked more often tend to win less' }
}

/** What the newest patch did to Radiant's lead over 50%. Under half a point counts as no change. */
export function sideText({ old, new: now }, patch) {
  const was = old - 0.5, is = now - 0.5
  if (is < -0.005) return was < -0.005 ? `Dire is still ahead on patch ${patch}` : `Patch ${patch} put Dire ahead`
  if (Math.abs(is - was) < 0.005) return `Patch ${patch} left Radiant's edge about the same`
  if (is > was) return `Patch ${patch} helped Radiant`
  return is < was / 2 ? `Patch ${patch} took most of Radiant's edge` : `Patch ${patch} cut into Radiant's edge`
}

export const byPick = (all) => [...all].sort((a, b) => b[1] - a[1])

/**
 * Heroes named on the chart: the most picked, the best and the worst. Returns id -> which side of its dot the
 * label ends on. `spot` gives a hero's place on the chart; a name that would run into another one is left out.
 */
export function labelled(all, spot) {
  const wins = [...all].sort((a, b) => b[2] - a[2]), out = new Map(), taken = []
  const picks = byPick(all)
  for (const h of [picks[0], wins[0], wins.at(-1), ...picks.slice(1, 5), wins[1], wins[2]]) {
    const [x, y] = spot(h)
    if (out.has(h[0]) || taken.some(([a, b]) => Math.abs(a - x) < 110 && Math.abs(b - y) < 18)) continue
    taken.push([x, y])
    out.set(h[0], x > 600 ? 'end' : 'start')
  }
  return out
}
