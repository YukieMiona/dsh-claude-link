// @vitest-environment jsdom
import { act } from 'react-dom/test-utils'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ClaudeActivityEvent } from '../src/events.ts'
import { en, zh, type ClaudeCodeSettingsKey } from '../src/client/locales.ts'
import type { ClaudeClientProjection } from '../src/client/projection.ts'
import { ClaudeActivityTail } from '../src/client/ClaudeActivityTail.tsx'
import { ClaudeWorkingDock } from '../src/client/ClaudeWorkingDock.tsx'
import { workingDock } from '../src/client/styles.ts'
import { blockingCommands, closingDuration, closingLine, closingReason, elapsedClock, workingState } from '../src/client/working-line.ts'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const fill = (table: Record<string, string>) => (key: ClaudeCodeSettingsKey, params?: Record<string, unknown>): string =>
  table[key]!.replace(/\{(\w+)\}/gu, (_, name: string) => String(params?.[name] ?? ''))
const t = fill(en)
const zhT = fill(zh)

let ordinal = 0
const at = (turn: number, fields: Partial<ClaudeActivityEvent>): ClaudeActivityEvent =>
  ({ turn, step: 1, ordinal: ordinal++, kind: 'status', ...fields }) as ClaudeActivityEvent
const started = (turn: number, time = 1_000): ClaudeActivityEvent =>
  at(turn, { kind: 'status', phase: 'started', title: 'Claude Code turn started', at: time })

describe('working state of the latest turn', () => {
  it('counts a call from its own start, not from the start of the turn', () => {
    const call = at(2, { kind: 'tool-call', phase: 'started', toolName: 'Bash', toolUseId: 'u1', at: 600_000 })
    expect(workingState([started(2, 9_000), call])).toEqual({ startedAt: 9_000, phase: { kind: 'tool', name: 'Bash', since: 600_000 } })
  })

  it('stays with the call that still runs after a permission answer or the result of another call', () => {
    const a = at(2, { kind: 'tool-call', phase: 'started', toolName: 'Bash', toolUseId: 'a', at: 10_000 })
    const asked = at(2, { kind: 'permission', phase: 'started', toolUseId: 'a' })
    const allowed = at(2, { kind: 'permission', phase: 'completed', toolUseId: 'a' })
    const bash = { kind: 'tool', name: 'Bash', since: 10_000 }
    expect(workingState([started(2), a, asked])?.phase).toEqual({ kind: 'waiting-you' })
    expect(workingState([started(2), a, asked, allowed])?.phase).toEqual(bash)
    expect(workingState([started(2), a, at(2, { kind: 'status', phase: 'updated', title: 'Claude Code reports progress' })])?.phase).toEqual(bash)
    const denied = at(2, { kind: 'permission', phase: 'denied', toolUseId: 'a' })
    const b = at(2, { kind: 'tool-call', phase: 'started', toolName: 'Read', toolUseId: 'b', at: 12_000 })
    const read = at(2, { kind: 'tool-result', phase: 'completed', toolUseId: 'b' })
    expect(workingState([started(2), a, b, read])?.phase).toEqual(bash)
    expect(workingState([started(2), a, denied])?.phase).toEqual({ kind: 'working' })
    expect(workingState([started(2), a, denied, b, read])?.phase).toEqual({ kind: 'working' })
    expect(workingState([started(2), a, b, read, at(2, { kind: 'tool-result', phase: 'completed', toolUseId: 'a' })])?.phase).toEqual({ kind: 'working' })
  })

  it('names the tool the main conversation runs, and goes back to working when it ends', () => {
    const call = at(2, { kind: 'tool-call', phase: 'started', toolName: 'Bash', toolUseId: 'u1' })
    expect(workingState([started(1, 5), at(1, { kind: 'status', phase: 'completed', title: 'Claude Code turn completed' }), started(2, 9_000), call]))
      .toEqual({ startedAt: 9_000, phase: { kind: 'tool', name: 'Bash' } })
    expect(workingState([started(2), call, at(2, { kind: 'tool-call', phase: 'completed', toolName: 'Bash', toolUseId: 'u1' })])?.phase)
      .toEqual({ kind: 'working' })
  })

  it('reads writing, a question, the wait for background tasks and the report after it', () => {
    // The supervisor writes a thinking record only when the block is done.
    expect(workingState([started(3), at(3, { kind: 'text', phase: 'updated' }), at(3, { kind: 'thinking', phase: 'completed' })])?.phase).toEqual({ kind: 'working' })
    expect(workingState([started(3), at(3, { kind: 'text', phase: 'updated' })])?.phase).toEqual({ kind: 'writing' })
    expect(workingState([started(3), at(3, { kind: 'question', phase: 'started' })])?.phase).toEqual({ kind: 'waiting-you' })
    const waiting = at(3, { kind: 'status', phase: 'updated', title: 'Claude Code is waiting for background tasks' })
    expect(workingState([started(3), waiting])?.phase).toEqual({ kind: 'waiting-tasks' })
    expect(workingState([started(3), waiting, at(3, { kind: 'status', phase: 'updated', title: 'Claude Code is reporting background task results' })])?.phase)
      .toEqual({ kind: 'working' })
  })

  it('keeps naming a long foreground Bash when the CLI adds a task record for it', () => {
    const call = at(7, { kind: 'tool-call', phase: 'started', toolName: 'Bash', toolUseId: 'u7' })
    const task = at(7, { kind: 'subagent', phase: 'started', taskId: 'bwo2dn2qo', title: 'Run a 75-second command' })
    expect(workingState([started(7), call, task])?.phase).toEqual({ kind: 'tool', name: 'Bash' })
    expect(workingState([started(7), call, task, at(7, { kind: 'subagent', phase: 'completed', taskId: 'bwo2dn2qo' })])?.phase).toEqual({ kind: 'tool', name: 'Bash' })
  })

  it('ignores what a subagent does inside its call', () => {
    const state = workingState([started(4), at(4, { kind: 'text', phase: 'updated' }), at(4, { kind: 'tool-call', phase: 'started', toolName: 'Read', parentToolUseId: 'agent-1' })])
    expect(state?.phase).toEqual({ kind: 'writing' })
  })

  it('has nothing for a closed turn or one recorded without a start time', () => {
    expect(workingState([started(5), at(5, { kind: 'status', phase: 'failed', title: 'Claude Code turn cancelled' })])).toBeUndefined()
    expect(workingState([started(5), at(5, { kind: 'error', phase: 'failed', title: 'Claude Code turn failed' })])).toBeUndefined()
    expect(workingState([started(5), at(5, { kind: 'status', phase: 'failed', title: 'Claude Code cancelled; process entry reset' })])).toBeUndefined()
    expect(workingState([at(6, { kind: 'status', phase: 'started', title: 'Claude Code turn started' })])).toBeUndefined()
    expect(workingState([])).toBeUndefined()
  })
})

describe('clock and closing text', () => {
  it('formats the running clock and the finished length', () => {
    expect(elapsedClock(7_400)).toBe('0:07')
    expect(elapsedClock(754_000)).toBe('12:34')
    expect(elapsedClock(3_723_000)).toBe('1:02:03')
    expect(closingDuration(200, t)).toBe('1s')
    expect(closingDuration(27_000, t)).toBe('27s')
    expect(closingDuration(201_000, t)).toBe('3m 21s')
    expect(closingDuration(3_720_000, t)).toBe('1h 2m')
    expect(closingDuration(201_000, zhT)).toBe('3 分 21 秒')
  })

  it('reads the end reason as the Host header does', () => {
    expect(closingReason('aborted')).toBe('stopped')
    expect(closingReason('interrupted')).toBe('stopped')
    expect(closingReason('error')).toBe('failed')
    expect(closingReason('completed')).toBe('completed')
    expect(closingReason(undefined)).toBe('completed')
  })

  it('writes how the turn ended and how long it took, with no end time', () => {
    expect(closingLine('completed', 27_000, t)).toBe('Took 27s')
    expect(closingLine('stopped', 10_000, t)).toBe('Stopped after 10s')
    expect(closingLine('failed', 5_000, t)).toBe('Failed after 5s')
    expect(closingLine('completed', 201_000, zhT)).toBe('用时 3 分 21 秒')
  })
})

type Sessions = { byId: Record<string, { running?: boolean } | undefined> }

function stores(projection: ClaudeClientProjection, sessions: Sessions) {
  return {
    useClaudeProjection: (<T,>(select: (value: ClaudeClientProjection) => T) => select(projection)) as never,
    useSessions: (<T,>(select: (value: Sessions) => T) => select(sessions)) as never,
  }
}

describe('commands that hold up the turn', () => {
  const bash = (toolUseId: string, extra: Partial<ClaudeActivityEvent> = {}) => at(2, { kind: 'tool-call', phase: 'started', toolName: 'Bash', toolUseId, detail: '{"command":"sleep 60"}', ...extra })

  it('are the running foreground commands of the main conversation', () => {
    expect(blockingCommands([
      started(1), at(1, { kind: 'tool-call', phase: 'started', toolName: 'Bash', toolUseId: 'old' }), started(2),
      bash('done'), at(2, { kind: 'tool-result', phase: 'completed', toolUseId: 'done' }),
      bash('nested', { parentToolUseId: 'agent-1' }),
      bash('detached', { detail: '{"command":"x","run_in_background":true}' }),
      bash('read', { toolName: 'Read' }),
      bash('refused'), at(2, { kind: 'permission', phase: 'denied', toolUseId: 'refused' }),
      bash('a'), bash('b'),
    ])).toEqual(['a', 'b'])
  })

  it('are none after the turn', () => {
    expect(blockingCommands([started(2), bash('a'), at(2, { kind: 'status', phase: 'failed', title: 'Claude Code turn cancelled' })])).toEqual([])
    expect(blockingCommands([])).toEqual([])
  })
})

const backgroundCall = vi.fn(async (_toolUseId: string) => 'moved')

describe('working line above the composer', () => {
  let root: Root | undefined
  let host: HTMLElement | undefined
  afterEach(() => {
    act(() => { root?.unmount() })
    host?.remove()
    vi.useRealTimers()
  })

  /** `scrollport`: DSH 0.4.0-alpha.2 marks the scrollport around the chat root. */
  function mount(projection: ClaudeClientProjection, running: boolean, following: boolean, scrollport = false) {
    host = document.createElement('div')
    host.setAttribute('data-conversation-content', '')
    const chat = document.createElement('div')
    const port = scrollport ? document.createElement('div') : chat
    port.setAttribute('data-conversation-overscroll', 'none')
    if (scrollport) port.append(chat)
    if (following) chat.setAttribute('data-chat-following-tail', '')
    const seat = document.createElement('div')
    host.append(port, seat)
    document.body.append(host)
    root = createRoot(seat)
    act(() => {
      root!.render(<ClaudeWorkingDock sessionId="s1" t={t} backgroundCall={backgroundCall} {...stores(projection, { byId: { s1: { running } } })} />)
    })
    return { chat, seat }
  }

  const projection = (activities: ClaudeActivityEvent[]): ClaudeClientProjection =>
    ({ schemaVersion: 1, revision: 1, owned: true, commands: [], activities })

  it('shows the process wait before the first activity, even at the end of the chat', () => {
    const waiting = { ...projection([]), processWait: { busy: 8, limit: 8 } }
    const { seat } = mount(waiting, true, true)
    expect(seat.textContent).toContain('Waiting for a free Claude process (8/8)')
    const render = (value: ClaudeClientProjection) => act(() => {
      root!.render(<ClaudeWorkingDock sessionId="s1" t={zhT} backgroundCall={backgroundCall} {...stores(value, { byId: { s1: { running: true } } })} />)
    })
    render(waiting)
    expect(seat.textContent).toBe('正在等待空闲的 Claude 进程（8/8）')
    render(projection([]))
    expect(seat.textContent).toBe('')
  })

  it('blurs what lies behind its fill, which a theme can make translucent', () => {
    expect(workingDock.background).toContain('--dsw-specific-menu')
    expect(workingDock.backdropFilter).toBe('var(--dsw-menu-backdrop-filter)')
  })

  it('shows only while the owner has scrolled away, and ticks once a second', async () => {
    vi.useFakeTimers({ now: 61_000, toFake: ['Date', 'setInterval', 'clearInterval'] })
    const { chat, seat } = mount(projection([started(1, 1_000), at(1, { kind: 'tool-call', phase: 'started', toolName: 'Bash' })]), true, true)
    const line = seat.querySelector<HTMLElement>('[data-claude-working-dock]')!
    expect(line.style.display).toBe('none')
    await act(async () => { chat.removeAttribute('data-chat-following-tail'); await Promise.resolve() })
    expect(line.style.display).toBe('flex')
    expect(line.textContent).toBe('✻Running Bash·1:00')
    // Centred in the dock like the repository bar, not at the stack's left edge.
    expect(line.style.margin).toBe('0px auto')
    // Floats: showing it never moves the chat or the composer.
    expect(line.style.position).toBe('absolute')
    expect(line.parentElement!.style.height).toBe('0px')
    expect(line.style.maxWidth).toContain('--dsh-composer-card-max-width')
    act(() => { vi.advanceTimersByTime(2_000) })
    expect(line.textContent).toBe('✻Running Bash·1:02')
    await act(async () => { chat.setAttribute('data-chat-following-tail', ''); await Promise.resolve() })
    expect(line.style.display).toBe('none')
  })

  it('offers to move a command to the background after 3 seconds, also at the end of the chat', async () => {
    vi.useFakeTimers({ now: 1_000, toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    const { seat } = mount(projection([started(1, 1_000), at(1, { kind: 'tool-call', phase: 'started', toolName: 'Bash', toolUseId: 'u1' })]), true, true)
    act(() => { vi.advanceTimersByTime(2_900) })
    expect(seat.querySelector('button')).toBeNull()
    act(() => { vi.advanceTimersByTime(200) })
    const button = seat.querySelector('button')!
    expect(button.textContent).toBe('Move to background')
    expect((button.parentElement as HTMLElement).style.display).toBe('flex')
    backgroundCall.mockResolvedValueOnce('unavailable')
    await act(async () => { button.click(); await Promise.resolve() })
    expect(backgroundCall.mock.calls).toEqual([['u1']])
    await act(async () => { await Promise.resolve() })
    expect(button.textContent).toBe('Cannot move it')
    expect(button.disabled).toBe(false)
  })

  it('keeps the button while one of two commands ends, and one moved command is enough', async () => {
    vi.useFakeTimers({ now: 1_000, toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    const call = (toolUseId: string) => at(1, { kind: 'tool-call', phase: 'started', toolName: 'Bash', toolUseId })
    const calls = [started(1, 1_000), call('u1'), call('u2'), call('u3')]
    const { seat } = mount(projection(calls), true, true)
    act(() => { vi.advanceTimersByTime(3_100) })
    act(() => {
      root!.render(<ClaudeWorkingDock sessionId="s1" t={t} backgroundCall={backgroundCall} {...stores(projection([...calls, at(1, { kind: 'tool-result', phase: 'completed', toolUseId: 'u1' })]), { byId: { s1: { running: true } } })} />)
    })
    const button = seat.querySelector('button')!
    backgroundCall.mockClear()
    backgroundCall.mockResolvedValueOnce('moved').mockResolvedValueOnce('unavailable')
    await act(async () => { button.click(); await Promise.resolve() })
    await act(async () => { await Promise.resolve() })
    expect(backgroundCall.mock.calls).toEqual([['u2'], ['u3']])
    expect(button.textContent).toBe('Move to background')
  })

  it('offers nothing while a permission question waits for the owner', () => {
    vi.useFakeTimers({ now: 1_000, toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    const { seat } = mount(projection([
      started(1, 1_000), at(1, { kind: 'tool-call', phase: 'started', toolName: 'Bash', toolUseId: 'u1' }), at(1, { kind: 'permission', phase: 'started', toolUseId: 'u1' }),
    ]), true, true)
    act(() => { vi.advanceTimersByTime(5_000) })
    expect(seat.querySelector('button')).toBeNull()
  })

  it('reads the chat of a Host that marks the scrollport around it', async () => {
    const { chat, seat } = mount(projection([started(1, 1_000)]), true, true, true)
    const line = seat.querySelector<HTMLElement>('[data-claude-working-dock]')!
    expect(line.style.display).toBe('none')
    await act(async () => { chat.removeAttribute('data-chat-following-tail'); await Promise.resolve() })
    expect(line.style.display).toBe('flex')
    await act(async () => { chat.setAttribute('data-chat-following-tail', ''); await Promise.resolve() })
    expect(line.style.display).toBe('none')
  })

  it('ignores the chat of another pane and finds its own once it mounts', async () => {
    vi.useFakeTimers({ now: 61_000, toFake: ['Date', 'setInterval', 'clearInterval'] })
    // Another conversation beside this one, scrolled away.
    const other = document.createElement('div')
    other.setAttribute('data-conversation-content', '')
    const otherChat = document.createElement('div')
    otherChat.setAttribute('data-conversation-overscroll', 'none')
    other.append(otherChat)
    document.body.append(other)
    const { chat, seat } = mount(projection([started(1, 1_000)]), true, false)
    chat.remove()
    host!.removeChild(seat)
    act(() => { root!.unmount() })
    host!.append(seat)
    root = createRoot(seat)
    act(() => { root!.render(<ClaudeWorkingDock sessionId="s1" t={t} backgroundCall={backgroundCall} {...stores(projection([started(1, 1_000)]), { byId: { s1: { running: true } } })} />) })
    const line = seat.querySelector<HTMLElement>('[data-claude-working-dock]')!
    expect(line.style.display).toBe('none')
    // Its own chat mounts later, scrolled away.
    host!.prepend(chat)
    await act(async () => { vi.advanceTimersByTime(1_000); await Promise.resolve() })
    expect(line.style.display).toBe('flex')
    other.remove()
  })

  it('follows a new chat root after a view tab switch, and hides while no chat is shown', async () => {
    vi.useFakeTimers({ now: 61_000, toFake: ['Date', 'setInterval', 'clearInterval'] })
    const { chat, seat } = mount(projection([started(1, 1_000)]), true, false)
    const line = seat.querySelector<HTMLElement>('[data-claude-working-dock]')!
    expect(line.style.display).toBe('flex')
    // Another view tab: the chat root leaves the page.
    chat.remove()
    await act(async () => { vi.advanceTimersByTime(1_000); await Promise.resolve() })
    expect(line.style.display).toBe('none')
    // Back to the chat: a new root, at the tail.
    const next = document.createElement('div')
    next.setAttribute('data-conversation-overscroll', 'none')
    next.setAttribute('data-chat-following-tail', '')
    host!.prepend(next)
    await act(async () => { vi.advanceTimersByTime(1_000); await Promise.resolve() })
    expect(line.style.display).toBe('none')
    await act(async () => { next.removeAttribute('data-chat-following-tail'); await Promise.resolve() })
    expect(line.style.display).toBe('flex')
  })

  it('draws nothing when the session is not running', () => {
    const { seat } = mount(projection([started(1)]), false, false)
    expect(seat.innerHTML).toBe('')
  })

  it('draws nothing for a session this plugin does not own', () => {
    const { seat } = mount({ ...projection([started(1)]), owned: false }, true, false)
    expect(seat.innerHTML).toBe('')
  })
})

describe('closing line under a finished turn', () => {
  const turn = (data: Map<string, unknown>, reason: string) => ({
    data,
    start: { time: new Date(2026, 11, 5, 21, 1, 33).getTime() },
    end: { time: new Date(2026, 11, 5, 21, 2, 0).getTime(), data: { reason: { kind: reason } } },
  })
  const empty = { schemaVersion: 1, revision: 1, owned: true, commands: [], activities: [] } as ClaudeClientProjection
  const useClaudeProjection = (<T,>(select: (value: ClaudeClientProjection) => T) => select(empty)) as never

  it('draws the length of every Claude turn, without usage', () => {
    const html = renderToStaticMarkup(<ClaudeActivityTail turn={turn(new Map([['claudeCode', { turn: 3 }]]), 'completed') as never} useClaudeProjection={useClaudeProjection} t={t} />)
    expect(html).toContain('dsh-claude-turn-closing')
    expect(html).toContain('Took 27s')
    expect(html).not.toContain('21:02')
  })

  it('says a stopped turn stopped', () => {
    const html = renderToStaticMarkup(<ClaudeActivityTail turn={turn(new Map([['claudeCode', { turn: 3 }]]), 'aborted') as never} useClaudeProjection={useClaudeProjection} t={t} />)
    expect(html).toMatch(/Stopped after 27s/u)
  })

  it('draws nothing under a turn of another agent', () => {
    expect(renderToStaticMarkup(<ClaudeActivityTail turn={turn(new Map(), 'completed') as never} useClaudeProjection={useClaudeProjection} t={t} />)).toBe('')
  })
})
