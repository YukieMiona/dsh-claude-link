import { useEffect, useRef, useState } from 'react'
import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots'
import type { ClaudeCodeSettingsKey } from './locales.ts'
import type { ClaudeClientProjection } from './projection.ts'
import { floatSeat, workingDock as dockStyle } from './styles.ts'
import { elapsedClock, phaseLabel, workingState } from './working-line.ts'

export interface ClaudeWorkingDockInjected {
  t: (key: ClaudeCodeSettingsKey, params?: Record<string, unknown>) => string
}

export interface ClaudeWorkingDockProps extends ClaudeWorkingDockInjected {
  sessionId: string
  useClaudeProjection: SnapshotSelectorHook<ClaudeClientProjection>
  useSessions: SnapshotSelectorHook<{ readonly byId: Readonly<Record<string, { readonly running?: boolean } | undefined>> }>
}

/** The Host marks its chat root while it follows the newest output (ChatView).
 *  The other mark says that the chat is on the page: on the chat root itself,
 *  or from DSH 0.4.0-alpha.2 on the scrollport around it. */
const FOLLOWING = 'data-chat-following-tail'
const CHAT = '[data-conversation-overscroll]'

/** Whether the chat of this conversation follows its newest output. The search
 *  stays inside one conversation, so a split view never answers with the other
 *  pane's chat. A conversation that shows no chat counts as following. */
function followsTail(conversation: Element): boolean {
  const chat = conversation.closest(CHAT) ?? conversation.querySelector(CHAT)
  return chat === null || conversation.querySelector(`[${FOLLOWING}]`) !== null
}

/** Whether the owner reads the newest output. One observer for one attribute,
 *  no scroll listener and no per-frame work. Unknown counts as following, so
 *  the line never shows beside the Host's own. */
function useFollowingTail(anchor: React.RefObject<HTMLElement | null>, active: boolean): boolean {
  const [following, setFollowing] = useState(true)
  useEffect(() => {
    if (!active) return
    let conversation: Element | null = null
    const read = (): void => { setFollowing(conversation === null || followsTail(conversation)) }
    const observer = new MutationObserver(read)
    const attach = (): void => {
      const current = anchor.current?.closest('[data-conversation-content]') ?? null
      if (current !== conversation) {
        observer.disconnect()
        conversation = current
        if (current !== null) observer.observe(current, { attributes: true, attributeFilter: [FOLLOWING], subtree: true })
      }
      // The chat goes when the owner opens another view tab and comes back
      // later, which changes no attribute.
      read()
    }
    attach()
    // One cheap check a second while the turn runs.
    const check = setInterval(attach, 1000)
    return () => {
      clearInterval(check)
      observer.disconnect()
    }
  }, [anchor, active])
  return following
}

/** The running turn's working line, repeated above the composer while the
 *  owner has scrolled away from it. Static text: the clock ticks once a
 *  second only while the line shows, and nothing animates. */
export function ClaudeWorkingDock({ sessionId, useClaudeProjection, useSessions, t }: ClaudeWorkingDockProps) {
  const running = useSessions(value => value.byId[sessionId]?.running === true)
  const owned = useClaudeProjection(value => value.owned)
  const wait = useClaudeProjection(value => value.processWait)
  const state = useClaudeProjection(value => workingState(value.activities), sameWorkingState)
  const anchor = useRef<HTMLDivElement | null>(null)
  const active = running && owned && wait === undefined && state !== undefined
  const following = useFollowingTail(anchor, active)
  const shown = active && !following
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!shown) return
    setNow(Date.now())
    const timer = setInterval(() => { setNow(Date.now()) }, 1000)
    return () => { clearInterval(timer) }
  }, [shown])
  // Admission precedes the first activity. Show this even at the end of the chat.
  if (wait !== undefined && owned) return (
    <div style={floatSeat}>
      <div role="status" data-claude-process-wait="" style={dockStyle}>
        <span style={labelStyle}>{t('workingWaitingProcess', { busy: wait.busy, limit: wait.limit })}</span>
      </div>
    </div>
  )
  if (!active) return null
  return (
    // The inline display would beat the `hidden` attribute, so hiding is in
    // the style itself.
    <div style={floatSeat}>
      <div ref={anchor} data-claude-working-dock="" hidden={!shown} style={shown ? dockStyle : hiddenStyle}>
        <span aria-hidden="true" style={glyphStyle}>✻</span>
        <span style={labelStyle}>{phaseLabel(state.phase, t)}</span>
        <span aria-hidden="true">·</span>
        <span style={clockStyle}>{elapsedClock(now - state.startedAt)}</span>
      </div>
    </div>
  )
}

function sameWorkingState(a: ReturnType<typeof workingState>, b: ReturnType<typeof workingState>): boolean {
  if (a === b) return true
  if (a === undefined || b === undefined) return false
  return a.startedAt === b.startedAt && a.phase.kind === b.phase.kind
    && (a.phase.kind !== 'tool' || (b.phase.kind === 'tool' && a.phase.name === b.phase.name))
}

const hiddenStyle: React.CSSProperties = { display: 'none' }
const glyphStyle: React.CSSProperties = { flex: 'none', color: 'var(--dsw-alias-label-caption)' }
const labelStyle: React.CSSProperties = { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }
const clockStyle: React.CSSProperties = { flex: 'none', fontVariantNumeric: 'tabular-nums' }
