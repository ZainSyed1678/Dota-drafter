import { createContext, useContext } from 'react'

export const HeroesContext = createContext({ list: [], byId: {} })
export const useHeroes = () => useContext(HeroesContext)

/** Client-side navigation without a router: push history, then tell App to re-read the URL. */
export function navigate(to) {
  window.history.pushState({}, '', to)
  window.dispatchEvent(new PopStateEvent('popstate'))
  window.scrollTo(0, 0)
}

export const signed = (x) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(1)}`
