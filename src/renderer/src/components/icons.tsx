import type { LinkBadge, LinkState } from '../../../shared/types'

const DOT = 1.6

/** Drawn at 16×16; the colour comes from the state class. */
function shape(kind: 'ticket' | 'pr', state: LinkState): React.JSX.Element {
  if (kind === 'ticket') {
    if (state === 'done') {
      return (
        <>
          <circle cx="8" cy="8" r="6" fill="currentColor" stroke="none" />
          <path d="M5.2 8.2 7.2 10.2 10.9 6.2" stroke="var(--panel)" />
        </>
      )
    }
    if (state === 'progress') {
      return (
        <>
          <circle cx="8" cy="8" r="6" />
          <path d="M8 2a6 6 0 0 1 0 12z" fill="currentColor" stroke="none" />
        </>
      )
    }
    return <circle cx="8" cy="8" r="6" strokeDasharray="2.4 2" />
  }
  if (state === 'merged') {
    return (
      <>
        <circle cx="4" cy="3.5" r={DOT} />
        <circle cx="4" cy="12.5" r={DOT} />
        <circle cx="12" cy="8.5" r={DOT} />
        <path d="M4 5.2v5.6M4 5.2c0 2.6 2.6 3.3 6.3 3.3" />
      </>
    )
  }
  if (state === 'closed') {
    return (
      <>
        <circle cx="4" cy="3.5" r={DOT} />
        <circle cx="4" cy="12.5" r={DOT} />
        <circle cx="12" cy="12.5" r={DOT} />
        <path d="M4 5.2v5.6M12 10.8V8.5M10.2 2.2l3.6 3.6M13.8 2.2l-3.6 3.6" />
      </>
    )
  }
  return (
    <>
      <circle cx="4" cy="3.5" r={DOT} />
      <circle cx="4" cy="12.5" r={DOT} />
      <circle cx="12" cy="12.5" r={DOT} />
      <path d="M4 5.2v5.6" />
      {/* A draft's incoming line is dashed: not ready yet. */}
      <path d="M12 10.8V6.5a2.5 2.5 0 0 0-2.5-2.5H8.2" strokeDasharray={state === 'draft' ? '1.6 1.8' : undefined} />
      {state !== 'draft' && <path d="M9.8 2.2 8 4l1.8 1.8" />}
    </>
  )
}

/** The icon of a ticket or pull request, drawn and coloured by its state. */
export function StateIcon({
  kind,
  state,
  title
}: {
  kind: 'ticket' | 'pr'
  state: LinkState
  title?: string
}): React.JSX.Element {
  return (
    <svg
      className={`state-icon state-${state}`}
      viewBox="0 0 16 16"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      role="img"
      aria-label={title}
    >
      {title && <title>{title}</title>}
      {shape(kind, state)}
    </svg>
  )
}

/** A thread's ticket and pull request states at a glance, for lists. */
export function Badges({ badges }: { badges: LinkBadge[] }): React.JSX.Element | null {
  if (!badges.length) return null
  return (
    <span className="badges">
      {badges.map((badge) => (
        <StateIcon
          key={badge.url}
          kind={badge.kind}
          state={badge.state}
          title={`${badge.label}${badge.status ? ` · ${badge.status}` : ''}`}
        />
      ))}
    </span>
  )
}
