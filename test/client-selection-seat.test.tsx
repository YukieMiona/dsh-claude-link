// @vitest-environment jsdom
import { act } from 'react-dom/test-utils'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ClaudeSelectionActions } from '../src/client/ClaudeSelectionActions.tsx'
import { ClaudeSelectionAsk } from '../src/client/ClaudeSelectionAsk.tsx'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const t = ((key: string) => key) as never
const roots: Root[] = []
const mount = (node: React.ReactElement): { host: HTMLElement; end: () => void } => {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  roots.push(root)
  act(() => { root.render(node) })
  return { host, end: () => { act(() => { root.render(null) }) } }
}

describe('one toolbar for a selection', () => {
  const written: string[] = []
  beforeEach(() => {
    vi.useFakeTimers()
    written.length = 0
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { written.push(text) } } })
    Range.prototype.getBoundingClientRect = () => ({ top: 200, left: 50, width: 80, bottom: 220 }) as DOMRect
    document.body.innerHTML = '<div data-chat-flow-kind="assistant-step"><p>The answer is here.</p></div>'
  })
  afterEach(() => {
    act(() => { for (const root of roots.splice(0)) root.unmount() })
    vi.useRealTimers()
  })

  const select = (from = 0): void => {
    const range = document.createRange()
    range.setStart(document.querySelector('p')!.firstChild!, from)
    range.setEnd(document.querySelector('p')!.firstChild!, 19)
    document.getSelection()!.removeAllRanges()
    document.getSelection()!.addRange(range)
    act(() => {
      document.dispatchEvent(new Event('selectionchange'))
      vi.advanceTimersByTime(200)
    })
  }
  const ask = <ClaudeSelectionAsk t={t} currentSessionId={() => 's1'} ownsSession={() => true} />

  it('shows its own toolbar only while the Host has no bar', () => {
    const own = mount(ask)
    select()
    expect(own.host.querySelector('[role=toolbar]')).not.toBeNull()
    const seat = mount(<ClaudeSelectionActions t={t} sessionId="s1" dismiss={() => {}} />)
    expect(own.host.querySelector('[role=toolbar]')).toBeNull()
    expect(seat.host.querySelectorAll('button')).toHaveLength(2)
    // A press beside the Host's bar closes it: the same selection stays without a toolbar.
    seat.end()
    select()
    expect(own.host.querySelector('[role=toolbar]')).toBeNull()
    select(3)
    expect(own.host.querySelector('[role=toolbar]')).not.toBeNull()
  })

  it('copies and asks from the bar of the Host, and closes that bar for the question', async () => {
    const own = mount(ask)
    select()
    const dismiss = vi.fn()
    const seat = mount(<ClaudeSelectionActions t={t} sessionId="s1" dismiss={dismiss} />)
    const [copy, question] = seat.host.querySelectorAll('button')
    await act(async () => { copy!.click() })
    expect(written).toEqual(['The answer is here.'])
    expect(dismiss).not.toHaveBeenCalled()
    act(() => { question!.click() })
    expect(dismiss).toHaveBeenCalledOnce()
    expect(own.host.querySelector('[role=dialog]')?.textContent).toContain('The answer is here.')
  })

  it('adds nothing to the bar in a session of another kind', () => {
    mount(<ClaudeSelectionAsk t={t} currentSessionId={() => 's1'} ownsSession={() => false} />)
    select()
    expect(mount(<ClaudeSelectionActions t={t} sessionId="s1" dismiss={() => {}} />).host.querySelector('button')).toBeNull()
    mount(ask)
    select()
    expect(mount(<ClaudeSelectionActions t={t} sessionId="s2" dismiss={() => {}} />).host.querySelector('button')).toBeNull()
  })
})
