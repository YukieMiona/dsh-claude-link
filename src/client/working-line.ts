import type { ClaudeActivityEvent } from '../events.ts'
import type { ClaudeCodeSettingsKey } from './locales.ts'

type Translate = (key: ClaudeCodeSettingsKey, params?: Record<string, unknown>) => string

/** What the running turn is doing now, for the working line above the composer. */
export type WorkingPhase =
  | { readonly kind: 'writing' | 'waiting-tasks' | 'waiting-you' | 'working' }
  /** `since`: when the call started. A record from before the field has none. */
  | { readonly kind: 'tool'; readonly name: string; readonly since?: number }

export interface WorkingState {
  readonly startedAt: number
  readonly phase: WorkingPhase
}

const TURN_STARTED = 'Claude Code turn started'
const WAITING_TASKS = 'Claude Code is waiting for background tasks'

/** Whether a record closes its turn: completed, failed (an error record),
 *  cancelled, or cancelled with the process entry reset. */
function closesTurn(activity: ClaudeActivityEvent): boolean {
  if (activity.kind !== 'status' && activity.kind !== 'error') return false
  if (activity.phase !== 'completed' && activity.phase !== 'failed') return false
  const title = activity.title ?? ''
  return title.startsWith('Claude Code turn ') || title.startsWith('Claude Code cancelled')
}

/** The latest turn's start time and current phase, or undefined when the
 *  latest turn carries no start time (a turn recorded before the field
 *  existed) or has closed. Nested subagent records do not set the phase: the
 *  line names what the main conversation is doing. */
export function workingState(activities: readonly ClaudeActivityEvent[]): WorkingState | undefined {
  let turn = -1
  for (const activity of activities) if (activity.turn > turn) turn = activity.turn
  if (turn < 0) return undefined
  let startedAt: number | undefined
  let phase: WorkingPhase = { kind: 'working' }
  // Calls without a result yet, oldest first.
  const open = new Map<string, WorkingPhase>()
  for (const activity of activities) {
    if (activity.turn !== turn || activity.parentToolUseId !== undefined) continue
    if (closesTurn(activity)) return undefined
    if (activity.kind === 'status') {
      if (activity.title === TURN_STARTED && activity.phase === 'started') {
        if (activity.at !== undefined) startedAt = activity.at
        phase = { kind: 'working' }
      } else if (activity.title === WAITING_TASKS) {
        phase = { kind: 'waiting-tasks' }
      } else if (activity.phase === 'updated' || activity.phase === 'started') {
        // Any other progress status, such as the report after the tasks.
        phase = [...open.values()][0] ?? { kind: 'working' }
      }
      continue
    }
    const next = phaseOf(activity)
    if (activity.toolUseId !== undefined && (activity.kind === 'tool-call' || activity.kind === 'tool-result')) {
      if (next?.kind === 'tool') open.set(activity.toolUseId, next)
      else open.delete(activity.toolUseId)
    }
    // A refused call can stay without a result.
    if (activity.kind === 'permission' && activity.phase === 'denied' && activity.toolUseId !== undefined) open.delete(activity.toolUseId)
    // An answered permission question and the result of one of several calls
    // both leave a call that still runs.
    if (next !== undefined) phase = next.kind === 'working' && activity.kind !== 'thinking' ? [...open.values()][0] ?? next : next
  }
  return startedAt === undefined ? undefined : { startedAt, phase }
}

/** The commands that hold up the latest turn: Bash calls of the main
 *  conversation that run and are not in the background. */
export function blockingCommands(activities: readonly ClaudeActivityEvent[]): readonly string[] {
  let turn = -1
  for (const activity of activities) if (activity.turn > turn) turn = activity.turn
  const running = new Set<string>()
  for (const activity of activities) {
    if (activity.turn !== turn || activity.parentToolUseId !== undefined) continue
    if (closesTurn(activity)) running.clear()
    if (activity.toolUseId === undefined) continue
    if (activity.kind === 'tool-call' && activity.phase === 'started') {
      if (activity.toolName === 'Bash' && !/"run_in_background":\s*true/u.test(activity.detail ?? '')) running.add(activity.toolUseId)
    // A refused call can stay without a result.
    } else if (activity.kind === 'tool-call' || activity.kind === 'tool-result' || (activity.kind === 'permission' && activity.phase === 'denied')) {
      running.delete(activity.toolUseId)
    }
  }
  return [...running]
}

function phaseOf(activity: ClaudeActivityEvent): WorkingPhase | undefined {
  switch (activity.kind) {
    // The thinking record is written once the block is complete, so it marks
    // the end of thinking, not its start: the line says Working meanwhile.
    case 'thinking':
      return { kind: 'working' }
    case 'text':
      return { kind: 'writing' }
    // A task record (taskId, no tool name) is the CLI's board entry for a
    // call already named by its tool-call record; a long foreground Bash gets
    // one too (seen live 2026-12-05), so it must not rename the line.
    case 'subagent':
      if (activity.toolName === undefined && activity.taskId !== undefined) return undefined
      // falls through
    case 'tool-call': {
      const done = activity.phase === 'completed' || activity.phase === 'failed' || activity.phase === 'denied'
      if (done) return { kind: 'working' }
      const name = activity.toolName ?? (activity.kind === 'subagent' ? 'Agent' : undefined)
      return name === undefined ? { kind: 'working' } : { kind: 'tool', name, ...(activity.at === undefined ? {} : { since: activity.at }) }
    }
    case 'tool-result':
      return { kind: 'working' }
    case 'permission':
    case 'question':
      return activity.phase === 'started' || activity.phase === 'updated' ? { kind: 'waiting-you' } : { kind: 'working' }
    default:
      return undefined
  }
}

export function phaseLabel(phase: WorkingPhase, t: Translate): string {
  switch (phase.kind) {
    case 'writing': return t('workingWriting')
    case 'waiting-tasks': return t('workingWaitingTasks')
    case 'waiting-you': return t('workingWaitingYou')
    case 'tool': return t('workingTool', { name: phase.name })
    case 'working': return t('working')
  }
}

/** A running clock: `0:07`, `12:34`, `1:02:03`. */
export function elapsedClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor(total / 60) % 60
  const seconds = String(total % 60).padStart(2, '0')
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`
}

/** A finished turn's length in the plugin's language: `27s`, `3m 21s`,
 *  `1h 2m`. At least one second, as the Host's own label. */
export function closingDuration(ms: number, t: Translate): string {
  const total = Math.max(1, Math.round(ms / 1000))
  if (total < 60) return t('durationSeconds', { s: total })
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor(total / 60) % 60
  if (hours > 0) return t('durationHours', { h: hours, m: minutes })
  return t('durationMinutes', { m: minutes, s: String(total % 60).padStart(2, '0') })
}

export type ClosingReason = 'completed' | 'stopped' | 'failed'

/** How the Host names a turn's end (`end.data.reason.kind`), as the Host's
 *  own turn header reads it. */
export function closingReason(kind: string | undefined): ClosingReason {
  if (kind === 'aborted' || kind === 'interrupted') return 'stopped'
  if (kind === 'error') return 'failed'
  return 'completed'
}

/** The closing line: how the turn ended and how long it took. The end time
 *  is the Host's, on the action row right under it. */
export function closingLine(reason: ClosingReason, durationMs: number, t: Translate): string {
  const duration = closingDuration(durationMs, t)
  const key = reason === 'stopped' ? 'closingStopped' : reason === 'failed' ? 'closingFailed' : 'closingDone'
  return t(key, { duration })
}
