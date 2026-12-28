import { useEffect, useState, useSyncExternalStore } from 'react'
import { AskIcon, CheckIcon, CopyIcon } from './ClaudeSelectionAsk.tsx'
import type { ClaudeCodeSettingsKey } from './locales.ts'
import { offeredSelectionActions, subscribeSelectionSeat, takeSelectionSeat } from './selection-seat.ts'
import * as styles from './styles.ts'

/** What the Host's selection bar hands to an action in it. */
export interface SelectionActionOwnerProps {
  readText: () => string | null
  clearSelection: () => void
  dismiss: () => void
}

export interface ClaudeSelectionActionsProps extends Pick<SelectionActionOwnerProps, 'dismiss'> {
  t: (key: ClaudeCodeSettingsKey, params?: Record<string, unknown>) => string
  sessionId: string
}

/** Copy and ask, inside the Host's selection bar. */
export function ClaudeSelectionActions({ t, sessionId, dismiss }: ClaudeSelectionActionsProps) {
  useEffect(() => takeSelectionSeat(), [])
  const actions = useSyncExternalStore(subscribeSelectionSeat, offeredSelectionActions, () => undefined)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => { setCopied(false) }, 1_200)
    return () => { clearTimeout(timer) }
  }, [copied])
  if (actions === undefined || actions.sessionId !== sessionId) return null
  // The press must not take the selection away before the click reads it.
  const keep = (event: { preventDefault: () => void }): void => { event.preventDefault() }
  return (
    <span data-dsh-claude-selection-actions="" style={styles.selectionActions}>
      <style>{styles.panelIconButtonCss}</style>
      <button type="button" className={styles.panelIconButtonClass} aria-label={t('copyTooltip')} title={t(copied ? 'askCopied' : 'copyTooltip')} onPointerDown={keep} onMouseDown={keep} onClick={() => { void actions.copy().then(setCopied) }}>
        {copied ? <CheckIcon /> : <CopyIcon />}
      </button>
      <button type="button" className={styles.panelIconButtonClass} aria-label={t('askTooltip')} title={t('askTooltip')} onPointerDown={keep} onMouseDown={keep} onClick={() => {
        actions.ask()
        dismiss()
      }}>
        <AskIcon />
      </button>
    </span>
  )
}
