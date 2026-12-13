// Shared motion helpers. Every one of them respects prefers-reduced-motion.
import { useEffect, useLayoutEffect, useRef } from 'react'

export const OUT = 'cubic-bezier(0.16, 1, 0.3, 1)'
export const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

const play = (el, frames, opts) => !still() && el.animate(frames, { duration: 380, easing: OUT, fill: 'backwards', ...opts })

/** Art that slides in once it has loaded, so it never animates while blank. Dire comes from the right. */
export const arrive = (e) => play(e.currentTarget, [{ opacity: 0, transform: `translateX(${e.currentTarget.closest('.d') ? 28 : -28}px)` }, { opacity: 1, transform: 'none' }], { duration: 450 })

/** Moves `el` from an earlier screen position (a DOMRect) to where it is now. */
export function land(el, from) {
  if (still()) return el.animate([{ opacity: 0 }, { opacity: 1 }], 200)
  const to = el.getBoundingClientRect()
  return el.animate([
    { transformOrigin: '0 0', transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})` },
    { transformOrigin: '0 0', transform: 'none' },
  ], { duration: 420, easing: OUT })
}

/**
 * Puts the active item's box on the container as --x --y --w --h (unitless px), for one
 * marker that slides between items. See [data-marked] in theme.css.
 */
export function useMarker() {
  const ref = useRef(null)
  const place = () => {
    const box = ref.current
    const on = box?.querySelector('[aria-current], [aria-pressed="true"], [aria-selected="true"]')
    if (!on) return
    const set = { x: on.offsetLeft, y: on.offsetTop, w: on.offsetWidth, h: on.offsetHeight }
    for (const k in set) box.style.setProperty(`--${k}`, set[k])
    box.dataset.marked = ''
  }
  useLayoutEffect(place)
  useEffect(() => {
    if (!ref.current) return
    const ro = new ResizeObserver(place) // fonts loading and window resizes move the items
    ro.observe(ref.current)
    for (const c of ref.current.children) ro.observe(c)
    return () => ro.disconnect()
  }, [])
  return ref
}

/** Children with data-id slide to their new place when `order` changes; new ones fade up. */
export function useReorder(order) {
  const ref = useRef(null)
  const tops = useRef({})
  useLayoutEffect(() => {
    const next = {}
    ;[...ref.current.children].forEach((el, i) => {
      const id = el.dataset.id, was = tops.current[id], top = el.offsetTop
      next[id] = top
      if (was === undefined) play(el, [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { delay: i * 35 })
      else if (was !== top) play(el, [{ transform: `translateY(${was - top}px)` }, { transform: 'none' }])
    })
    tops.current = next
  }, [order])
  return ref
}
