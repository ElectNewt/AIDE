import type { LinkBadge, LinkState, Thread } from '../../../shared/types'
import { keyLabel } from '../../../shared/types'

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

/** What a thread is filed under, before its title: the ticket key, or "61 -" for its GitHub issue. */
export function ThreadKey({ thread, className = '' }: { thread: Thread; className?: string }): React.JSX.Element | null {
  const label = keyLabel(thread)
  if (!label) return null
  return (
    <span className={`ticket-key ${className}`} title={thread.ticket ? thread.ticketTitle : thread.issue?.url}>
      {label}
    </span>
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

const PATHS = {
  search: <path d="M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10zm3.6-1.4L14 14" />,
  download: <path d="M8 2.4v7.8M4.8 7.2 8 10.4l3.2-3.2M3 13.4h10" />,
  gear: (
    <>
      <circle cx="8" cy="8" r="2.1" />
      <path d="M8 1.6v1.7M8 12.7v1.7M1.6 8h1.7M12.7 8h1.7M3.5 3.5l1.2 1.2M11.3 11.3l1.2 1.2M12.5 3.5l-1.2 1.2M4.7 11.3l-1.2 1.2" />
    </>
  ),
  plus: <path d="M8 3v10M3 8h10" />,
  image: (
    <>
      <rect x="2" y="3" width="12" height="10" rx="2" />
      <circle cx="5.8" cy="6.5" r="1.1" />
      <path d="m2.6 11.6 3.3-3 2.4 2 2.2-2.3 3 3" />
    </>
  ),
  attach: <path d="M13 7.6 8.1 12.5a3.2 3.2 0 0 1-4.6-4.6l5.1-5.1a2.1 2.1 0 0 1 3 3L6.5 10.9a1.1 1.1 0 0 1-1.5-1.5l4.6-4.6" />,
  file: <path d="M9.2 1.9H4.4c-.6 0-1 .4-1 1v10.2c0 .6.4 1 1 1h7.2c.6 0 1-.4 1-1V5.3zM9.2 1.9v3.4h3.4" />,
  home: <path d="M2.5 7.5 8 2.8l5.5 4.7M4 6.6V13h8V6.6" />,
  check: <path d="M3.2 8.4 6.4 11.5 12.8 4.8" />,
  terminal: (
    <>
      <rect x="1.7" y="2.7" width="12.6" height="10.6" rx="1.8" />
      <path d="M4.5 6.2 6.7 8 4.5 9.8M8.2 10h3" />
    </>
  ),
  split: (
    <>
      <rect x="1.7" y="2.7" width="12.6" height="10.6" rx="1.8" />
      <path d="M8 2.7v10.6" />
    </>
  ),
  unsplit: (
    <>
      <rect x="1.7" y="2.7" width="12.6" height="10.6" rx="1.8" />
      <path d="M8 2.7v10.6M10 6.4l2.4 3.2M12.4 6.4 10 9.6" />
    </>
  ),
  panel: (
    <>
      <rect x="1.7" y="2.7" width="12.6" height="10.6" rx="1.8" />
      <path d="M10.2 2.7v10.6" />
    </>
  ),
  folder: <path d="M1.8 4.2c0-.6.4-1 1-1h3l1.3 1.5h6.1c.6 0 1 .4 1 1v6.1c0 .6-.4 1-1 1H2.8c-.6 0-1-.4-1-1z" />,
  branch: (
    <>
      <circle cx="4.5" cy="3.6" r="1.6" />
      <circle cx="4.5" cy="12.4" r="1.6" />
      <circle cx="11.5" cy="5.6" r="1.6" />
      <path d="M4.5 5.2v5.6M11.5 7.2c0 2.4-3 2.2-7 3" />
    </>
  ),
  send: <path d="M8 13V3.4M3.8 7.4 8 3.2l4.2 4.2" />,
  stop: <rect x="4.2" y="4.2" width="7.6" height="7.6" rx="1.2" fill="currentColor" stroke="none" />,
  copy: (
    <>
      <rect x="5.4" y="5.4" width="8" height="8" rx="1.5" />
      <path d="M10.6 5.2V3.9c0-.7-.5-1.2-1.2-1.2H3.9c-.7 0-1.2.5-1.2 1.2v5.5c0 .7.5 1.2 1.2 1.2h1.3" />
    </>
  ),
  external: <path d="M9.2 2.8h4v4M13 3 7.6 8.4M11.4 9.4v2.8c0 .6-.4 1-1 1H3.8c-.6 0-1-.4-1-1V5.6c0-.6.4-1 1-1h2.8" />,
  more: (
    <>
      <circle cx="3.5" cy="8" r="1" fill="currentColor" stroke="none" />
      <circle cx="8" cy="8" r="1" fill="currentColor" stroke="none" />
      <circle cx="12.5" cy="8" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  close: <path d="M4 4l8 8M12 4l-8 8" />,
  refresh: <path d="M13 3.2v3.2H9.8M3 12.8V9.6h3.2M12.6 6.4A5 5 0 0 0 3.9 5M3.4 9.6a5 5 0 0 0 8.7 1.4" />,
  session: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M8 4.6V8l2.3 1.6" />
    </>
  )
}

export type IconName = keyof typeof PATHS

/** The app's small line icons, drawn at 16×16 in the colour of the text around them. */
export function Icon({ name, size = 15 }: { name: IconName; size?: number }): React.JSX.Element {
  return (
    <svg
      className="icon"
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {PATHS[name]}
    </svg>
  )
}

/** A ring that fills with a share of something, such as the context window. */
export function Ring({ percent, size = 16 }: { percent: number; size?: number }): React.JSX.Element {
  const r = 6
  const around = 2 * Math.PI * r
  return (
    <svg className="ring" viewBox="0 0 16 16" width={size} height={size} fill="none" strokeWidth="2.2" aria-hidden="true">
      <circle className="ring-track" cx="8" cy="8" r={r} />
      <circle
        className="ring-fill"
        cx="8"
        cy="8"
        r={r}
        strokeDasharray={`${(Math.max(0, Math.min(100, percent)) / 100) * around} ${around}`}
        strokeLinecap="round"
        transform="rotate(-90 8 8)"
      />
    </svg>
  )
}
