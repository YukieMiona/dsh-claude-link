import { useEffect, useState, useSyncExternalStore, type CSSProperties } from 'react'
import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots'
import type { ClaudeTurnModel } from '../constants.ts'
import type { ClaudeClientProjection } from './projection.ts'
import type { ClaudeCodeSettingsKey } from './locales.ts'

interface Selection { readonly provider: string; readonly model: string; readonly reasoningEffort?: string }

/** The part of the Host's model directory of one session that is read here. */
export interface ModelDirectoryView {
  readonly current: Selection | null
  readonly groups: readonly {
    readonly id: string
    readonly models: readonly { readonly id: string; readonly reasoning?: { readonly defaultEffort?: string } }[]
  }[]
}

export interface ModelDirectoryStore {
  getSnapshot(): ModelDirectoryView
  subscribe(listener: () => void): () => void
}

export interface ClaudeNextTurnHintInjected {
  t: (key: ClaudeCodeSettingsKey) => string
  directory?: ModelDirectoryStore
}

export interface ClaudeNextTurnHintProps extends ClaudeNextTurnHintInjected {
  sessionId: string
  useClaudeProjection: SnapshotSelectorHook<ClaudeClientProjection>
  useSessions: SnapshotSelectorHook<{ readonly byId: Readonly<Record<string, { readonly running?: boolean } | undefined>> }>
}

/** What the picker shows and the running turn does not use. */
export function waitsForNextTurn(turn: ClaudeTurnModel | undefined, view: ModelDirectoryView | undefined): 'model' | 'effort' | undefined {
  const current = view?.current
  if (turn === undefined || current === null || current === undefined) return undefined
  if (current.model !== turn.model) return 'model'
  const reasoning = view?.groups.find(group => group.id === current.provider)?.models.find(model => model.id === current.model)?.reasoning
  if (reasoning === undefined) return undefined
  // Without an effort of its own, either side runs with the default of the model, which can be unnamed.
  const effective = (effort: string | undefined): string | undefined => effort ?? reasoning.defaultEffort
  return effective(current.reasoningEffort) !== effective(turn.effort) ? 'effort' : undefined
}

/** A turn that begins reports its model a moment after the page sees it run. */
const SETTLE_MS = 700

const line: CSSProperties = {
  flex: '0 1 auto',
  minWidth: 0,
  height: 22,
  display: 'inline-flex',
  alignItems: 'center',
  padding: '0 2px',
  color: 'var(--dsw-alias-label-tertiary)',
  fontSize: 12,
  lineHeight: '20px',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
}

const NO_DIRECTORY: ModelDirectoryStore = { getSnapshot: () => EMPTY_VIEW, subscribe: () => () => undefined }
const EMPTY_VIEW: ModelDirectoryView = { current: null, groups: [] }

/** One line in the statistics row while the picker shows a model or an effort
 *  that Claude takes only with the next turn. */
export function ClaudeNextTurnHint({ sessionId, useClaudeProjection, useSessions, t, directory = NO_DIRECTORY }: ClaudeNextTurnHintProps) {
  const running = useSessions(value => value.byId[sessionId]?.running === true)
  const turn = useClaudeProjection(value => value.owned ? value.turnModel : undefined)
  const view = useSyncExternalStore(directory.subscribe, directory.getSnapshot)
  const waits = running ? waitsForNextTurn(turn, view) : undefined
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    if (waits === undefined) return
    const timer = setTimeout(() => { setSettled(true) }, SETTLE_MS)
    return () => {
      clearTimeout(timer)
      setSettled(false)
    }
  }, [waits])
  if (waits === undefined || !settled) return null
  return <span role="status" style={line} data-dsh-claude-next-turn="">{t(waits === 'model' ? 'nextTurnModel' : 'nextTurnEffort')}</span>
}
