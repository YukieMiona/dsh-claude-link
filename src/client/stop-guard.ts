/** The Host's composer has one round button: it sends, and once the box is empty
 *  and a turn runs it stops the turn. A second tap meant for the send then
 *  stops the turn, and the message that was just sent stays in the queue. */

/** How long the button takes no press after it became Stop. */
export const STOP_GUARD_MS = 500
/** A send can upload pictures first; after this long the button is given up. */
const WATCH_MS = 30_000

const PRIMARY = '[data-composer-card] button[class*="_primary"]'

/** The Host names the button in the language of the page; the square is the same in each. */
const stops = (button: Element): boolean => button.querySelector('svg > rect') !== null

/**
 * Take no Stop press in the moment after the button changed under the finger.
 * @param options.owns - whether this plugin runs the session.
 * @returns the disposer.
 */
export function installStopGuard(options: { root: Document; owns: (sessionId: string) => boolean; now?: () => number }): () => void {
  const now = options.now ?? (() => performance.now())
  let watch: { button: Element; observer: MutationObserver; timer: ReturnType<typeof setTimeout> } | undefined
  let changed: { button: Element; at: number } | undefined
  const unwatch = (): void => {
    watch?.observer.disconnect()
    clearTimeout(watch?.timer)
    watch = undefined
  }
  const onClick = (event: MouseEvent): void => {
    const button = event.target instanceof Element ? event.target.closest(PRIMARY) : null
    const session = button?.closest('[data-conversation-session]')?.getAttribute('data-conversation-session')
    if (button === null || session == null || !options.owns(session)) return
    if (stops(button)) {
      if (changed?.button !== button || now() - changed.at >= STOP_GUARD_MS) return
      event.preventDefault()
      event.stopImmediatePropagation()
      return
    }
    unwatch()
    changed = undefined
    const observer = new MutationObserver(() => {
      if (!stops(button)) return
      changed = { button, at: now() }
      unwatch()
    })
    observer.observe(button, { childList: true, subtree: true })
    watch = { button, observer, timer: setTimeout(unwatch, WATCH_MS) }
  }
  options.root.addEventListener('click', onClick, true)
  return () => {
    options.root.removeEventListener('click', onClick, true)
    unwatch()
  }
}
