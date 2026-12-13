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
