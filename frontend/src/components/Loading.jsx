/** Waiting state: ten slots light up in turn, like a draft filling. */
export default function Loading({ children }) {
  return (
    <div className="loading pad" role="status">
      <div className="ldraft" aria-hidden="true">{Array.from({ length: 10 }, (_, i) => <i key={i} style={{ '--i': i }} />)}</div>
      <p>{children}</p>
    </div>
  )
}
