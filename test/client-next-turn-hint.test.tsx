// @vitest-environment jsdom
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ClaudeNextTurnHint, waitsForNextTurn, type ModelDirectoryView } from '../src/client/ClaudeNextTurnHint.tsx'
import { EMPTY_CLAUDE_PROJECTION, type ClaudeClientProjection } from '../src/client/projection.ts'
import { en, type ClaudeCodeSettingsKey } from '../src/client/locales.ts'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const groups = [{ id: 'claude', models: [{ id: 'opus', reasoning: { defaultEffort: 'medium' } }, { id: 'haiku' }, { id: 'sonnet', reasoning: {} }] }]
const picked = (model: string, reasoningEffort?: string): ModelDirectoryView =>
  ({ current: { provider: 'claude', model, ...(reasoningEffort === undefined ? {} : { reasoningEffort }) }, groups })

let mounted: Root | undefined
beforeEach(() => { vi.useFakeTimers() })
afterEach(() => {
  act(() => { mounted?.unmount() })
  mounted = undefined
  document.body.replaceChildren()
  vi.useRealTimers()
})

function mount(first: ModelDirectoryView, turnModel: ClaudeClientProjection['turnModel'], running = true) {
  let view = first
  const listeners = new Set<() => void>()
  const directory = {
    getSnapshot: () => view,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  mounted = root
  const render = (turn: ClaudeClientProjection['turnModel'], runs: boolean): void => {
    const projection: ClaudeClientProjection = { ...EMPTY_CLAUDE_PROJECTION, owned: true, ...(turn === undefined ? {} : { turnModel: turn }) }
    act(() => {
      root.render(<ClaudeNextTurnHint sessionId="s1" t={(key: ClaudeCodeSettingsKey) => en[key]} directory={directory}
        useClaudeProjection={(select => select(projection)) as never}
        useSessions={(select => select({ byId: { s1: { running: runs } } })) as never} />)
    })
  }
  render(turnModel, running)
  const pass = (ms: number): void => { act(() => { vi.advanceTimersByTime(ms) }) }
  return { host, render, pass, pick: (next: ModelDirectoryView) => { act(() => { view = next; for (const listener of listeners) listener() }) } }
}

describe('a choice in the picker during a turn', () => {
  it('says that a new effort waits, until the next turn has it or the choice goes back', () => {
    const page = mount(picked('opus'), { model: 'opus', effort: 'medium' })
    page.pass(5_000)
    expect(page.host.textContent).toBe('')
    page.pick(picked('opus', 'high'))
    page.pass(1_000)
    expect(page.host.textContent).toBe(en.nextTurnEffort)
    page.pick(picked('opus', 'medium'))
    expect(page.host.textContent).toBe('')
    page.pick(picked('haiku'))
    page.pass(1_000)
    expect(page.host.textContent).toBe(en.nextTurnModel)
    page.render({ model: 'haiku' }, true)
    expect(page.host.textContent).toBe('')
  })

  it('does not flash for the moment before a new turn reports its effort', () => {
    const page = mount(picked('opus', 'high'), { model: 'opus', effort: 'medium' })
    page.pass(300)
    page.render({ model: 'opus', effort: 'high' }, true)
    page.pass(5_000)
    expect(page.host.textContent).toBe('')
  })

  it('shows nothing between turns', () => {
    const page = mount(picked('opus', 'high'), { model: 'opus', effort: 'medium' }, false)
    page.pass(5_000)
    expect(page.host.textContent).toBe('')
  })

  it('counts the default of a model as a choice, also when it has no name', () => {
    expect(waitsForNextTurn({ model: 'opus' }, picked('opus', 'high'))).toBe('effort')
    expect(waitsForNextTurn({ model: 'opus' }, picked('opus', 'medium'))).toBeUndefined()
    expect(waitsForNextTurn({ model: 'sonnet', effort: 'off' }, picked('sonnet'))).toBe('effort')
    expect(waitsForNextTurn({ model: 'sonnet' }, picked('sonnet', 'off'))).toBe('effort')
    expect(waitsForNextTurn({ model: 'sonnet' }, picked('sonnet'))).toBeUndefined()
  })

  it('claims nothing when one side is unknown', () => {
    expect(waitsForNextTurn(undefined, picked('opus', 'high'))).toBeUndefined()
    expect(waitsForNextTurn({ model: 'opus', effort: 'low' }, { current: null, groups: [] })).toBeUndefined()
    expect(waitsForNextTurn({ model: 'haiku', effort: 'low' }, picked('haiku'))).toBeUndefined()
  })
})
