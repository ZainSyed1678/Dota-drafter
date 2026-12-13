import { useEffect, useRef, useState } from 'react'
import { still } from '../motion.js'

/** A number that runs from the value last shown (or `from`, at first) to `value`. */
export default function Count({ value, from = value, format, ms = 500 }) {
  const [v, setV] = useState(() => (still() ? value : from))
  const shown = useRef(v)
  useEffect(() => {
    const a = shown.current
    if (a === value) return
    const t0 = performance.now(), dur = still() ? 0 : ms
    let raf
    const tick = (now) => {
      const t = dur ? Math.min(1, Math.max(0, (now - t0) / dur)) : 1
      shown.current = t === 1 ? value : a + (value - a) * (1 - (1 - t) ** 3)
      setV(shown.current)
      if (t < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [value, ms])
  return format(v)
}
