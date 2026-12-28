/** One toolbar for a selection in the chat.
 *
 *  The Host shows a bar of its own for a selection and lets a plugin add
 *  actions to it. The plugin's actions sit there when the Host has that bar;
 *  a floating toolbar of the plugin beside it covered half of it. The part
 *  that knows the selection and draws the answer is mounted elsewhere, so the
 *  two meet here. */

export interface SelectionActions {
  readonly sessionId: string
  /** Copies the text; false when the browser refused. */
  readonly copy: () => Promise<boolean>
  readonly ask: () => void
}

let seats = 0
let actions: SelectionActions | undefined
const listeners = new Set<() => void>()
const changed = (): void => { for (const listener of [...listeners]) listener() }

export function subscribeSelectionSeat(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Whether the Host's bar is on screen with a place for the actions. */
export const selectionSeated = (): boolean => seats > 0
export const offeredSelectionActions = (): SelectionActions | undefined => actions

/** The Host's bar came up; returns its removal. */
export function takeSelectionSeat(): () => void {
  let held = true
  seats += 1
  changed()
  return () => {
    if (!held) return
    held = false
    seats -= 1
    changed()
  }
}

/** The actions for the present selection; returns their withdrawal. */
export function offerSelectionActions(next: SelectionActions): () => void {
  actions = next
  changed()
  return () => {
    if (actions !== next) return
    actions = undefined
    changed()
  }
}
