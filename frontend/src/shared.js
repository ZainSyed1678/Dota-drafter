import { createContext, useContext } from 'react'

export const HeroesContext = createContext({ list: [], byId: {} })
export const useHeroes = () => useContext(HeroesContext)

/** Client-side navigation without a router: push history, then tell App to re-read the URL. */
export function navigate(to) {
  window.history.pushState({}, '', to)
  window.dispatchEvent(new PopStateEvent('popstate'))
  window.scrollTo(0, 0)
}

/** Notice for drafts with heroes too new for the model, or null. */
export function newHeroNote(ids, byId) {
  const names = [...new Set(ids)].filter((id) => byId[id]?.suggestable === false).map((id) => byId[id].name)
  if (!names.length) return null
  return `Too little match data for ${names.join(', ')} yet. The model counts ${names.length > 1 ? 'them' : 'this hero'} as about average.`
}

export const signed = (x) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(1)}`
