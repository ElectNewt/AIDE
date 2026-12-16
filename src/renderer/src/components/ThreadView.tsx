import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { Item, PendingRequest, Skill, Thread } from '../../../shared/types'
import { permissionGroup } from '../../../shared/types'
import { describeTool, summarizeTools } from '../../../shared/tools'
import { api, attempt, useStore } from '../store'
import { bucketOf, duration, elapsed, mcpCommand, placeLabel, statusLabel, tokens, usageLevel } from '../util'
import { attachTerminal, disposeTerminal, focusTerminal } from '../terminals'
import { AttachButton, Shots, addImages, imagesIn, useDrop, useImages } from './Attachments'
import { DiffView } from './DiffView'
import { Badges, Icon, Ring, ThreadKey } from './icons'
import { RunPickers } from './Pickers'
import { PluginPages, TabStrip, usePieces } from './PluginTabs'
import { StatusMark } from './Sidebar'

const EMPTY: Item[] = []
const NO_SKILLS: Skill[] = []

/** Claude Code's `/mcp` needs its terminal, so AIDE answers it: the side panel shows the thread's MCP servers. */
const MCP_COMMAND: Skill = {
  name: 'mcp',
  description: 'Find an MCP server in the side panel and sign in to it',
  argumentHint: '[part of its name]',
  builtin: true
}

const Prose = memo(function Prose({ text }: { text: string }) {
  return (
    <div className="prose">
      <Markdown remarkPlugins={[remarkGfm]}>{text}</Markdown>
    </div>
  )
})

function ToolDetail({ item }: { item: Extract<Item, { kind: 'tool' }> }): React.JSX.Element {
  const { name, input } = item
  let body: React.JSX.Element
  if ((name === 'Bash' || name === 'PowerShell') && typeof input.command === 'string') {
    body = <pre className="code">{input.command}</pre>
  } else if (name === 'Edit' && typeof input.old_string === 'string') {
    body = (
      <pre className="code diff">
        {String(input.old_string).split('\n').map((line, i) => (
          <span key={`o${i}`} className="del">{`- ${line}\n`}</span>
        ))}
        {String(input.new_string ?? '').split('\n').map((line, i) => (
          <span key={`n${i}`} className="add">{`+ ${line}\n`}</span>
        ))}
      </pre>
    )
  } else if (name === 'Write' && typeof input.content === 'string') {
    body = <pre className="code">{input.content.length > 4000 ? input.content.slice(0, 4000) + '\n…' : input.content}</pre>
  } else {
    body = <pre className="code">{JSON.stringify(input, null, 2)}</pre>
  }
  return (
    <div className="tool-detail">
      {typeof input.file_path === 'string' && <div className="tool-path">{input.file_path}</div>}
      {body}
      {item.result && (
        <pre className={`code result ${item.isError ? 'err' : ''}`}>
          {item.result.length > 6000 ? item.result.slice(0, 6000) + '\n…' : item.result}
        </pre>
      )}
    </div>
  )
}

const ToolRow = memo(function ToolRow({ item }: { item: Extract<Item, { kind: 'tool' }> }) {
  const [open, setOpen] = useState(false)
  return (
    <div className={`tool ${item.isError ? 'tool-err' : ''}`} data-item={item.id}>
      <button className="tool-head" onClick={() => setOpen((v) => !v)}>
        <span className={`tool-state ${item.done ? (item.isError ? 'bad' : 'ok') : 'run'}`}>
          {item.done ? (item.isError ? '✕' : '✓') : ''}
        </span>
        <span className="tool-text">{describeTool(item.name, item.input)}</span>
        <span className="chev">{open ? '▾' : '▸'}</span>
      </button>
      {open && <ToolDetail item={item} />}
    </div>
  )
})

function ToolGroup({ tools, reveal }: { tools: Extract<Item, { kind: 'tool' }>[]; reveal: boolean }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  if (reveal && !open) setOpen(true)
  const running = tools.find((t) => !t.done)
  const failed = tools.filter((t) => t.isError).length
  const text = running ? describeTool(running.name, running.input) : summarizeTools(tools)
  return (
    <div className={`tools ${open ? 'open' : ''}`}>
      <button className="tool-head tools-head" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className={`tool-state ${running ? 'run' : failed ? 'bad' : 'ok'}`}>{running ? '' : failed ? '✕' : '✓'}</span>
        <span className="tool-text">{text}</span>
        {failed > 0 && !running && <span className="tools-failed">{failed} failed</span>}
        <span className="chev">{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div className="tools-list">
          {tools.map((tool) => (
            <ToolRow key={tool.id} item={tool} />
          ))}
        </div>
      )}
    </div>
  )
}

/** Folds runs of consecutive tool calls into one quiet block between the prose. */
function groupItems(items: Item[]): (Item | Extract<Item, { kind: 'tool' }>[])[] {
  const out: (Item | Extract<Item, { kind: 'tool' }>[])[] = []
  for (const item of items) {
    const last = out[out.length - 1]
    if (item.kind === 'tool') {
      if (Array.isArray(last)) last.push(item)
      else out.push([item])
    } else out.push(item)
  }
  return out
}

function Conversation({ thread }: { thread: Thread }): React.JSX.Element {
  const items = useStore((s) => s.items[thread.id]) ?? EMPTY
  const loaded = useStore((s) => thread.id in s.items)
  const stream = useStore((s) => s.stream[thread.id]) ?? ''
  const focusItem = useStore((s) => (s.focusItem?.threadId === thread.id ? s.focusItem.itemId : null))
  const scroller = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  const groups = useMemo(() => groupItems(items), [items])

  useLayoutEffect(() => {
    const el = scroller.current
    if (el && pinned.current) el.scrollTop = el.scrollHeight
  }, [items, stream, thread.pending, loaded])

  // Arriving from a search hit: show that message instead of the end of the conversation.
  useEffect(() => {
    if (!focusItem || !loaded) return
    const target = scroller.current?.querySelector(`[data-item="${CSS.escape(focusItem)}"]`)
    useStore.getState().clearFocusItem()
    if (!target) return
    pinned.current = false
    target.scrollIntoView({ block: 'center' })
    target.classList.add('flash')
    const timer = setTimeout(() => target.classList.remove('flash'), 2400)
    return () => clearTimeout(timer)
  }, [focusItem, loaded])

  return (
    <div
      className="conversation"
      ref={scroller}
      onScroll={(e) => {
        const el = e.currentTarget
        pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
      }}
    >
      <div className="conversation-inner">
        {groups.map((entry) => {
          if (Array.isArray(entry)) {
            return <ToolGroup key={entry[0].id} tools={entry} reveal={entry.some((t) => t.id === focusItem)} />
          }
          if (entry.kind === 'user') {
            return (
              <div className="msg user" key={entry.id} data-item={entry.id}>
                <Shots owner={thread.id} images={entry.images} />
                {entry.text && <div className="bubble">{entry.text}</div>}
              </div>
            )
          }
          if (entry.kind === 'assistant') {
            return (
              <div className="msg assistant" key={entry.id} data-item={entry.id}>
                <Prose text={entry.text} />
              </div>
            )
          }
          if (entry.kind === 'notice') {
            return (
              <div className={`notice ${entry.level}`} key={entry.id} data-item={entry.id}>
                {entry.text}
              </div>
            )
          }
          return null
        })}
        {stream && (
          <div className="msg assistant streaming">
            <Prose text={stream} />
          </div>
        )}
        {thread.run === 'working' && !stream && <WorkingLine thread={thread} />}
        <BackgroundWork thread={thread} />
        {thread.pending && <PendingCard thread={thread} request={thread.pending} />}
      </div>
    </div>
  )
}

/** What the agent is doing right now, and for how long this turn has been running. */
function WorkingLine({ thread }: { thread: Thread }): React.JSX.Element {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return (
    <div className="working-line">
      <span className="spinner" />
      <span className="working-text">{thread.activity || 'Working…'}</span>
      {thread.turnStartedAt && <span className="working-time">{elapsed(now - thread.turnStartedAt)}</span>}
    </div>
  )
}

/** Work the agent left running in the background, such as a build. It goes on between turns; each has its own stop. */
function BackgroundWork({ thread }: { thread: Thread }): React.JSX.Element | null {
  const tasks = thread.background ?? []
  if (!tasks.length) {
    return null
  }
  return (
    <div className="background-work">
      {tasks.map((task) => (
        <div className="background-task" key={task.id}>
          <span className="spinner" />
          <span className="working-text">{task.description}</span>
          <span className="background-label">in the background</span>
          <button className="link background-stop" title="Stop this" onClick={() => void attempt(api.stopTask(thread.id, task.id))}>
            <Icon name="stop" />
          </button>
        </div>
      ))}
    </div>
  )
}

interface Question {
  question: string
  header?: string
  multiSelect?: boolean
  options: { label: string; description?: string }[]
}

function QuestionCard({ thread, request }: { thread: Thread; request: PendingRequest }): React.JSX.Element {
  const questions = (Array.isArray(request.input.questions) ? request.input.questions : []) as Question[]
  const [picked, setPicked] = useState<Record<string, string[]>>({})
  const [other, setOther] = useState<Record<string, string>>({})

  const answerOf = (q: Question): string =>
    [...(picked[q.question] ?? []), other[q.question]?.trim()].filter(Boolean).join(', ')
  const complete = questions.every((q) => answerOf(q))

  const toggle = (q: Question, label: string): void =>
    setPicked((prev) => {
      const current = prev[q.question] ?? []
      const next = q.multiSelect
        ? current.includes(label)
          ? current.filter((l) => l !== label)
          : [...current, label]
        : [label]
      return { ...prev, [q.question]: next }
    })

  return (
    <div className="pending question">
      <div className="pending-kicker">The agent is asking you</div>
      {questions.map((q) => (
        <div className="q" key={q.question}>
          <div className="q-text">{q.question}</div>
          <div className="q-options">
            {q.options.map((option) => (
              <button
                key={option.label}
                className={`option ${(picked[q.question] ?? []).includes(option.label) ? 'on' : ''}`}
                onClick={() => toggle(q, option.label)}
              >
                <span className="option-label">{option.label}</span>
                {option.description && <span className="option-desc">{option.description}</span>}
              </button>
            ))}
          </div>
          <input
            className="input"
            placeholder="Or answer in your own words"
            value={other[q.question] ?? ''}
            onChange={(e) => setOther((prev) => ({ ...prev, [q.question]: e.target.value }))}
          />
        </div>
      ))}
      <div className="pending-actions">
        <button
          className="btn primary"
          disabled={!complete}
          onClick={() =>
            void attempt(
              api.respond(thread.id, request.id, {
                allow: true,
                answers: Object.fromEntries(questions.map((q) => [q.question, answerOf(q)]))
              })
            )
          }
        >
          Send answer
        </button>
        <button
          className="btn ghost"
          onClick={() => void attempt(api.respond(thread.id, request.id, { allow: false, message: 'The user skipped the question.' }))}
        >
          Skip
        </button>
      </div>
    </div>
  )
}

function PendingCard({ thread, request }: { thread: Thread; request: PendingRequest }): React.JSX.Element {
  const [reason, setReason] = useState('')
  if (request.kind === 'question') return <QuestionCard thread={thread} request={request} />

  const respond = (allow: boolean, always = false): void =>
    void attempt(api.respond(thread.id, request.id, { allow, always, message: allow ? undefined : reason.trim() || undefined }))

  if (request.kind === 'plan') {
    return (
      <div className="pending plan">
        <div className="pending-kicker">Plan ready for your review</div>
        <Prose text={String(request.input.plan ?? '(The plan was written to a file; ask the agent to show it.)')} />
        <input
          className="input"
          placeholder="What should change? (used if you send it back)"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <div className="pending-actions">
          <button className="btn primary" onClick={() => respond(true)}>
            Approve and build
          </button>
          <button className="btn ghost" onClick={() => respond(false)}>
            Keep planning
          </button>
        </div>
      </div>
    )
  }

  const { input } = request
  if (request.kind === 'signin') {
    return (
      <div className="pending permission">
        <div className="pending-kicker">{request.toolName} asks you to sign in</div>
        {typeof input.message === 'string' && <div className="pending-title">{input.message}</div>}
        <div className="tool-path">{String(input.url ?? '')}</div>
        <div className="pending-actions">
          <button className="btn primary" onClick={() => respond(true)}>
            Open the page
          </button>
          <button className="btn ghost" onClick={() => respond(false)}>
            Decline
          </button>
        </div>
      </div>
    )
  }
  return (
    <div className="pending permission">
      <div className="pending-kicker">Needs your permission</div>
      <div className="pending-title">{request.title || describeTool(request.toolName, input)}</div>
      {/* Show exactly what would run or change, the same way a finished tool call is shown. */}
      <ToolDetail item={{ id: request.id, kind: 'tool', name: request.toolName, input, done: false, ts: 0 }} />
      <input
        className="input"
        placeholder="If you deny: tell the agent what to do instead (optional)"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      <div className="pending-actions">
        <button className="btn primary" onClick={() => respond(true)}>
          Allow
        </button>
        {request.canAlways && (
          <button className="btn" title="In this thread, without asking again" onClick={() => respond(true, true)}>
            Always allow {permissionGroup(request.toolName).label}
          </button>
        )}
        <button
          className="btn"
          title="Allows this and everything else in this thread, and never asks again"
          onClick={() => void attempt(api.updateThread(thread.id, { permissionMode: 'bypassPermissions' }))}
        >
          Allow all
        </button>
        <button className="btn ghost" onClick={() => respond(false)}>
          Deny
        </button>
      </div>
    </div>
  )
}

/** Skills whose name matches what was typed after the slash; names that start with it come first. */
function matchSkills(skills: Skill[], typed: string): Skill[] {
  const q = typed.toLowerCase()
  const starts = skills.filter((s) => s.name.toLowerCase().startsWith(q) || s.name.toLowerCase().includes(`:${q}`))
  const contains = skills.filter((s) => !starts.includes(s) && s.name.toLowerCase().includes(q))
  return [...starts, ...contains].slice(0, 8)
}

/** Messages written while the agent was busy, waiting to be sent. */
function Queue({ thread, busy }: { thread: Thread; busy: boolean }): React.JSX.Element | null {
  if (!thread.queue.length) return null
  const preparing = thread.repos.some((repo) => repo.preparing)
  return (
    <div className="queue">
      <div className="queue-head">
        {busy ? 'Queued. Sent when this turn ends' : preparing ? 'Sent when the worktree is ready' : 'Not sent, because the turn did not finish'}
        {!busy && (
          <button className="link" onClick={() => void attempt(api.send(thread.id, ''))}>
            Send now
          </button>
        )}
      </div>
      {thread.queue.map((message) => (
        <div className="queued" key={message.id}>
          <Shots owner={thread.id} images={message.images} />
          <span className="queued-text">{message.text}</span>
          {busy && !message.text.startsWith('/') && (
            <button
              className="link"
              title="The agent reads it after its current step and goes on with its work"
              onClick={() => void attempt(api.sendNow(thread.id, message.id))}
            >
              Send now
            </button>
          )}
          <button
            className="link"
            title="Take it back into the box to change it"
            onClick={() => {
              const { drafts, setDraft, draftImages, setDraftImages } = useStore.getState()
              const draft = drafts[thread.id]?.trim()
              if (message.text) setDraft(thread.id, draft ? `${message.text}\n${draft}` : message.text)
              if (message.images?.length) setDraftImages(thread.id, [...message.images, ...(draftImages[thread.id] ?? [])])
              void attempt(api.unqueue(thread.id, message.id))
            }}
          >
            Edit
          </button>
          <button
            className="link"
            title="Remove"
            onClick={() => {
              void attempt(api.unqueue(thread.id, message.id))
              for (const image of message.images ?? []) void api.detach(thread.id, image.id).catch(() => undefined)
            }}
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  )
}

/** How full the session's context window is, at a glance; the numbers are in the tooltip and the side panel. */
function ContextMeter({ thread }: { thread: Thread }): React.JSX.Element | null {
  const context = thread.context
  if (!context) return null
  return (
    <span
      className={`context-meter usage-${usageLevel(context.percent)}`}
      title={`Context: ${tokens(context.tokens)} of ${tokens(context.max)} tokens used (${context.percent}%). Type /compact to make room.`}
    >
      <Ring percent={context.percent} />
      {context.percent}%
    </span>
  )
}

function Composer({ thread }: { thread: Thread }): React.JSX.Element {
  const text = useStore((s) => s.drafts[thread.id]) ?? ''
  const known = useStore((s) => s.skills[thread.id]) ?? NO_SKILLS
  const skills = useMemo(() => (known.some((skill) => skill.name === MCP_COMMAND.name) ? known : [...known, MCP_COMMAND]), [known])
  const setText = (value: string): void => useStore.getState().setDraft(thread.id, value)
  const { images, adding, remove, clear } = useImages(thread.id)
  const ref = useRef<HTMLTextAreaElement>(null)
  const [pick, setPick] = useState(0)
  const [closed, setClosed] = useState('')
  const busy = thread.run === 'working' || thread.run === 'blocked'

  // The skill menu is open while the message is just "/something", with no space typed yet.
  const typed = /^\/(\S*)$/.exec(text)?.[1]
  const options = useMemo(
    () => (typed === undefined || closed === text ? [] : matchSkills(skills, typed)),
    [skills, typed, closed, text]
  )
  const chosen = /^\/(\S+)\s/.exec(text)?.[1]
  const running = chosen ? skills.find((s) => s.name === chosen) : undefined

  useEffect(() => {
    ref.current?.focus()
  }, [thread.id])

  useEffect(() => setPick(0), [typed])

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, Math.max(220, Math.round(window.innerHeight * 0.4))) + 'px'
  }, [text])

  const send = (): void => {
    const value = text.trim()
    // An image that is still being read goes with the message, so the message waits for it.
    if ((!value && !images.length) || adding) return
    const mcp = images.length ? undefined : mcpCommand(value)
    if (mcp !== undefined) {
      // Not a message for the agent: it spends no turn, and works while the agent is busy too.
      setText('')
      useStore.getState().showMcp(thread.id, mcp)
      return
    }
    setText('')
    clear()
    useStore.getState().dismissReentry()
    // While the agent is busy this joins the queue instead.
    void attempt(api.send(thread.id, value, images))
  }

  const complete = (skill: Skill): void => {
    setText(`/${skill.name} `)
    ref.current?.focus()
  }

  return (
    <div className="composer-wrap">
      <Queue thread={thread} busy={busy} />
      {options.length > 0 && (
        <div className="skill-menu" role="listbox">
          {options.map((skill, i) => (
            <button
              key={skill.name}
              role="option"
              aria-selected={i === pick}
              className={`skill-option ${i === pick ? 'on' : ''}`}
              onMouseEnter={() => setPick(i)}
              onMouseDown={(e) => {
                e.preventDefault()
                complete(skill)
              }}
            >
              <span className="skill-name">
                /{skill.name}
                {skill.argumentHint && <span className="skill-args"> {skill.argumentHint}</span>}
              </span>
              <span className="skill-desc">{skill.description}</span>
            </button>
          ))}
        </div>
      )}
      {running && (
        <div className="skill-hint">
          <b>/{running.name}</b>
          {running.argumentHint && <span className="skill-args"> {running.argumentHint}</span>} — {running.description}
        </div>
      )}
      <div className="composer">
        <Shots owner={thread.id} images={images} adding={adding} onRemove={remove} />
        <textarea
          ref={ref}
          rows={1}
          value={text}
          onPaste={(e) => {
            const pasted = imagesIn(e.clipboardData)
            if (!pasted.length) return
            e.preventDefault()
            addImages(thread.id, pasted)
          }}
          placeholder={
            thread.run === 'blocked'
              ? 'Answer the request above. A message written here is sent after this turn'
              : thread.run === 'working'
                ? 'The agent is working. Write your next message; it is sent when this turn ends'
                : 'Tell the agent what to do next. Type / for a skill, paste or drop an image'
          }
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (options.length) {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                setPick((i) => (i + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length)
                return
              }
              if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
                e.preventDefault()
                complete(options[pick] ?? options[0])
                return
              }
              if (e.key === 'Escape') {
                e.stopPropagation()
                setClosed(text)
                return
              }
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              send()
            }
          }}
        />
        <div className="composer-bar">
          <RunPickers
            live
            model={thread.model}
            effort={thread.effort}
            mode={thread.permissionMode}
            activeModel={thread.activeModel}
            activeEffort={thread.activeEffort}
            onModel={(model) => void attempt(api.updateThread(thread.id, { model }))}
            onEffort={(effort) => void attempt(api.updateThread(thread.id, { effort }))}
            onMode={(permissionMode) => void attempt(api.updateThread(thread.id, { permissionMode }))}
          />
          <span className="grow" />
          <AttachButton onPick={(files) => addImages(thread.id, files)} />
          <ContextMeter thread={thread} />
          {busy && (
            <button className="send stop" title="Stop the agent" onClick={() => void attempt(api.stop(thread.id))}>
              <Icon name="stop" />
            </button>
          )}
          <button
            className="send"
            disabled={(!text.trim() && !images.length) || adding > 0}
            title={adding ? 'Reading the image…' : busy ? 'Queue: sent when this turn ends (Enter)' : 'Send (Enter)'}
            onClick={send}
          >
            <Icon name="send" />
          </button>
        </div>
      </div>
    </div>
  )
}

function Header({ thread, inSplit }: { thread: Thread; inSplit: boolean }): React.JSX.Element {
  const [title, setTitle] = useState(thread.title)
  useEffect(() => setTitle(thread.title), [thread.title])
  const { setDialog } = useStore.getState()
  const bucket = bucketOf(thread)
  const terminal = useStore((s) => Boolean(s.terminals[thread.id]))
  const showContext = useStore((s) => s.showContext)
  const [menu, setMenu] = useState(false)

  const park =
    thread.state === 'open' ? (
      <button className="btn" title="Set this aside with a note, and take it off your mental load" onClick={() => setDialog('park')}>
        Park
      </button>
    ) : (
      <button className="btn" onClick={() => void attempt(api.updateThread(thread.id, { state: 'open' }))}>
        {thread.state === 'done' ? 'Reopen' : 'Resume'}
      </button>
    )
  const done = thread.state !== 'done' && (
    <button className="btn" title="Finished: nothing left to remember" onClick={() => void attempt(api.updateThread(thread.id, { state: 'done' }))}>
      Done
    </button>
  )

  const commitTitle = (): void => {
    if (title.trim() && title.trim() !== thread.title) void attempt(api.updateThread(thread.id, { title }))
    else setTitle(thread.title)
  }

  const first = thread.repos[0]
  const projects = useStore((s) => s.projects)
  return (
    <header className="thread-head">
      <div className="thread-head-main">
        <div className="title-line">
          <StatusMark thread={thread} />
          <ThreadKey thread={thread} className="title-ticket" />
          <input
            className="title-input"
            value={title}
            spellCheck={false}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={commitTitle}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
            }}
          />
        </div>
        <div className="thread-meta">
          <span className={`status-text status-${bucket} ${thread.run === 'error' ? 'status-error' : ''}`}>{statusLabel(thread)}</span>
          {thread.ticket && thread.badges.length > 0 && (
            <span className="meta-ticket" title={thread.ticketTitle}>
              <Badges badges={thread.badges} />
            </span>
          )}
          <button
            className="meta-place"
            title={`Open the project\n${thread.repos.map((r) => `${r.name}: ${r.cwd}`).join('\n') || thread.cwd}`}
            onClick={() => projects.some((p) => p.id === thread.projectId) && useStore.getState().openProject(thread.projectId)}
          >
            {placeLabel(thread, projects)}
          </button>
          {first?.branch && (
            <span className="mono meta-branch" title={thread.cwd}>
              {first.branch}
              {!first.isolated && ' · shared folder'}
            </span>
          )}
        </div>
      </div>
      <div className="thread-actions">
        {!inSplit && park}
        {!inSplit && done}
        <button
          className={`btn ghost icon ${terminal ? 'on' : ''}`}
          title={`Terminal in this thread's folder (Ctrl+\`)`}
          aria-pressed={terminal}
          onClick={() => useStore.getState().toggleTerminal(thread.id)}
        >
          <Icon name="terminal" />
        </button>
        {inSplit ? (
          <button className="btn ghost icon" title="Close this pane (Ctrl+\)" onClick={() => useStore.getState().closePane(thread.id)}>
            <Icon name="unsplit" />
          </button>
        ) : (
          <button className="btn ghost icon" title="Show another thread beside this one (Ctrl+\)" onClick={() => useStore.getState().toggleSplit()}>
            <Icon name="split" />
          </button>
        )}
        <button
          className={`btn ghost icon ${showContext ? 'on' : ''}`}
          title={showContext ? 'Hide the side panel' : 'Show the side panel'}
          aria-pressed={showContext}
          onClick={() => useStore.getState().setShowContext(!showContext)}
        >
          <Icon name="panel" />
        </button>
        <div className="menu-wrap" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setMenu(false)}>
          <button className="btn ghost icon" title="More" aria-expanded={menu} onClick={() => setMenu((v) => !v)}>
            <Icon name="more" />
          </button>
          {menu && (
            <div className="menu" onClick={() => setMenu(false)}>
              {inSplit && park}
              {inSplit && done}
              <button className="btn ghost danger-text" onClick={() => setDialog('delete')}>
                Delete thread…
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  )
}

/** A real shell in the thread's folder, under the conversation. It keeps running while hidden. */
function TerminalPanel({ thread }: { thread: Thread }): React.JSX.Element {
  const body = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState(() => Number(localStorage.getItem('aide.terminal.height')) || 280)

  useEffect(() => (body.current ? attachTerminal(thread.id, body.current) : undefined), [thread.id])

  const drag = (e: React.MouseEvent): void => {
    e.preventDefault()
    const from = e.clientY
    const start = height
    let latest = start
    const move = (ev: MouseEvent): void => {
      latest = Math.max(110, Math.min(window.innerHeight - 240, start + from - ev.clientY))
      setHeight(latest)
    }
    const up = (): void => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      localStorage.setItem('aide.terminal.height', String(Math.round(latest)))
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  const end = (): void => {
    void attempt(api.termKill(thread.id))
    disposeTerminal(thread.id)
    useStore.getState().toggleTerminal(thread.id)
  }

  return (
    <div className="terminal" style={{ height }}>
      <div className="terminal-grip" onMouseDown={drag} />
      <div className="terminal-bar">
        <span className="terminal-title">Terminal</span>
        <span className="mono muted terminal-cwd" title={thread.cwd}>
          {thread.cwd}
        </span>
        <button className="link" title="End the shell and close the panel" onClick={end}>
          End
        </button>
        <button className="link" title="Hide the panel; the shell keeps running" onClick={() => useStore.getState().toggleTerminal(thread.id)}>
          Hide
        </button>
      </div>
      <div className="terminal-body" ref={body} onMouseDown={() => setTimeout(() => focusTerminal(thread.id), 0)} />
    </div>
  )
}

/** What greets you when you come back to a thread you had left for a while. */
function ReentryBanner({ thread }: { thread: Thread }): React.JSX.Element | null {
  const reentry = useStore((s) => s.reentry)
  if (!reentry || reentry.threadId !== thread.id || !thread.recap) return null
  return (
    <div className="reentry">
      <div className="reentry-body">
        <div className="reentry-kicker">Welcome back. You were away {duration(reentry.awayMs)}.</div>
        <div className="reentry-summary">{thread.recap.summary}</div>
        {thread.recap.next && (
          <div className="reentry-next">
            <b>Next:</b> {thread.recap.next}
          </div>
        )}
        {thread.note.trim() && (
          <div className="reentry-next">
            <b>Your note:</b> {thread.note.trim()}
          </div>
        )}
      </div>
      <button className="btn ghost" onClick={() => useStore.getState().dismissReentry()}>
        Got it
      </button>
    </div>
  )
}

export function ThreadView({ thread, inSplit = false }: { thread: Thread; inSplit?: boolean }): React.JSX.Element {
  const openFile = useStore((s) => (s.openFile?.threadId === thread.id ? s.openFile : null))
  const terminal = useStore((s) => Boolean(s.terminals[thread.id]))
  // An image dropped anywhere on the thread lands in its message box.
  const drop = useDrop(thread.id)
  // What your plugins add to this thread: pages of their own beside the conversation.
  const tabs = usePieces({ thread }, 'page')
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const picked = useStore((s) => s.pluginTab[thread.id] ?? null)
  const tab = tabs.some((entry) => entry.key === picked) ? picked : null
  const pick = (key: string | null): void => {
    const state = useStore.getState()
    if (openFile) state.setOpenFile(null)
    state.setPluginTab(thread.id, key)
  }
  return (
    <div className={`thread ${drop.over ? 'dropping' : ''}`} data-thread={thread.id} {...drop.handlers}>
      <Header thread={thread} inSplit={inSplit} />
      {tabs.length > 0 && <TabStrip first="Conversation" tabs={tabs} active={openFile ? undefined : tab} onPick={pick} actions={setSlot} />}
      <div className="thread-body">
        {openFile ? (
          <DiffView thread={thread} target={openFile} />
        ) : (
          !tab && (
            <>
              <ReentryBanner thread={thread} />
              <Conversation thread={thread} />
              <Composer thread={thread} />
            </>
          )
        )}
        <PluginPages key={thread.id} at={{ thread }} tabs={tabs} active={openFile ? null : tab} slot={slot} />
      </div>
      {terminal && <TerminalPanel thread={thread} />}
    </div>
  )
}
