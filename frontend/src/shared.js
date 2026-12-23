import { createContext, useContext } from 'react'

export const HeroesContext = createContext({ list: [], byId: {} })
export const useHeroes = () => useContext(HeroesContext)

/** Client-side navigation without a router: push history, then tell App to re-read the URL. */
export function navigate(to) {
  window.history.pushState({}, '', to)
  window.dispatchEvent(new PopStateEvent('popstate')) // App also scrolls to the top
}

/** Notice for drafts with heroes too new for the model, or null. */
export function newHeroNote(ids, byId) {
  const names = [...new Set(ids)].filter((id) => byId[id]?.suggestable === false).map((id) => byId[id].name)
  if (!names.length) return null
  return `Too little match data for ${names.join(', ')} yet. The model counts ${names.length > 1 ? 'them' : 'this hero'} as about average.`
}

export const pct = (p) => `${(100 * p).toFixed(1)}%`
export const cap = (s) => s[0].toUpperCase() + s.slice(1)
/** The reviewed side's pick that moved the estimate most. */
export const keyPick = (steps) => steps.filter((s) => s.ours).reduce((b, s) => (Math.abs(s.swing) > Math.abs(b.swing) ? s : b))
/** How to introduce the key pick: the opponent may have made the bigger move. */
export const keyNote = (data, side) => (keyPick(data.steps).order === data.biggest_swing ? 'the one that moved it most' : `${cap(side)}'s biggest move`)
export const signed = (x) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(1)}`

/** Hero attributes in the game's own order: key, name, icon. */
export const ATTRS = [['str', 'Strength', 'hero_strength'], ['agi', 'Agility', 'hero_agility'],
  ['int', 'Intelligence', 'hero_intelligence'], ['all', 'Universal', 'hero_universal']]
export const attrIcon = (icon) => `https://cdn.cloudflare.steamstatic.com/apps/dota2/images/dota_react/icons/${icon}.png`

/** Available heroes matching the typed text, names that start with it first. */
export function findHeroes(list, used, query) {
  if (!query) return []
  const all = list.filter((h) => !used.has(h.id) && matches(h.name, query))
  const pre = all.filter((h) => h.name.toLowerCase().startsWith(query))
  return [...pre, ...all.filter((h) => !pre.includes(h))]
}

/** Dota's hero-grid search: the typed text matches the start of the name or of any word in it. */
export function matches(name, q) {
  const n = name.toLowerCase().replace(' & ', ' ') // "bex bogg" finds Bex & Bogg
  return n.startsWith(q) || n.split(/[\s-]+/).some((w) => w.startsWith(q))
}
