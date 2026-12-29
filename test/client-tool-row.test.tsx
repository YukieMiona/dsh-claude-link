// @vitest-environment jsdom
import { act } from 'react-dom/test-utils'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CLAUDE_TOOL_ROWS, ClaudeToolRow } from '../src/client/ClaudeToolRow.tsx'
import { en } from '../src/client/locales.ts'

const t = (key: keyof typeof en): string => en[key]
const started = (toolName: string, input: unknown) => ({ toolName, phase: 'start' as const, block: { callId: 'c1', argsRaw: JSON.stringify(input) } })
const ended = (toolName: string, input: unknown, text: string, more: object = {}) => ({
  toolName, phase: 'result' as const,
  block: { kind: 'tool-result', callId: 'c1', call: { argsRaw: JSON.stringify(input) }, content: [{ type: 'text', text }], ...more },
})
const words = (markup: string): string => markup.replace(/<style[\s\S]*?<\/style>/gu, '').replace(/<[^>]*>/gu, ' ').replace(/\s+/gu, ' ').trim()
const row = (props: Parameters<typeof ClaudeToolRow>[0] extends infer P ? Omit<P & object, 't'> : never) => words(renderToStaticMarkup(<ClaudeToolRow {...props as never} t={t} />))

describe('the row of a Claude Code tool that DSH has no card for', () => {
  it('has a title and says what the call is about', () => {
    expect(row(started('ToolSearch', { query: 'select:TaskCreate,TaskUpdate' }))).toBe('Load tools TaskCreate, TaskUpdate')
    expect(row(ended('Skill', { skill: 'tiered-review' }, 'Launching skill: tiered-review'))).toBe('Use skill tiered-review')
    expect(row(started('TaskCreate', { subject: 'Check the build', description: 'long text' }))).toBe('New task Check the build')
    expect(row(ended('TaskUpdate', { taskId: '4', status: 'completed' }, 'Updated task #4'))).toBe('Update task #4 · Completed')
    expect(row(ended('ListAgents', {}, 'two sessions'))).toBe('List other sessions')
    expect(row(started('mcp__dsh__listen', { file: '/tmp/a b/probe.wav', question: 'How many beeps?' }))).toBe('Listen to a sound probe.wav · How many beeps?')
  })

  it('names no English tool in place of a title', () => {
    for (const [name, look] of Object.entries(CLAUDE_TOOL_ROWS)) {
      expect(row({ toolName: name, phase: 'preparing' })).toBe(en[look.title])
    }
  })

  it('shows why a call failed, and that a call was stopped', () => {
    expect(row(ended('TaskStop', { task_id: 'b1' }, 'No task found with ID: b1\nmore', { isError: true }))).toBe('Stop background task b1 · No task found with ID: b1')
    expect(row(ended('TaskStop', { task_id: 'b1' }, 'interrupted', { isError: true, error: { code: 'interrupted' } }))).toBe(`Stop background task b1 · ${en.teamStatusStopped}`)
  })

  it('survives arguments that are incomplete, of another shape or gone', () => {
    expect(row({ toolName: 'TaskCreate', phase: 'start', block: { callId: 'c1', argsRaw: '{"subject":"Ch' } })).toBe('New task')
    expect(row(started('TaskUpdate', { taskId: 4, status: 'constructor' }))).toBe('Update task')
    expect(row(started('ToolSearch', null))).toBe('Load tools')
    expect(row({ toolName: 'TaskList', phase: 'result', block: { kind: 'tool-result', callId: 'c1', call: null, content: [] } })).toBe('Read task list')
  })

  it('keeps the open state and the inspect action of DSH', async () => {
    const host = document.createElement('div')
    const root = createRoot(host)
    const calls: string[] = []
    const props = { ...ended('TaskGet', { taskId: '7' }, 'Task #7: Ship it'), inspect: () => { calls.push('inspect') }, useDisclosure: () => ({ expanded: true, toggle: () => { calls.push('toggle') } }) }
    await act(async () => { root.render(<ClaudeToolRow {...props as never} t={t} />) })
    expect(host.textContent).toContain('Ship it')
    const button = [...host.querySelectorAll('button')].find(item => `${item.textContent ?? ''}${item.getAttribute('aria-label') ?? ''}`.includes(en.toolInspect))
    // The Host's style shows the button on hover inside this scope only.
    expect(button!.closest('[data-inspect-scope]')).not.toBeNull()
    await act(async () => { button!.click() })
    await act(async () => { (host.querySelector('[aria-expanded]') as HTMLElement).click() })
    expect(calls).toEqual(['inspect', 'toggle'])
    await act(async () => { root.unmount() })
  })

  it('opens to the arguments and the result', async () => {
    const host = document.createElement('div')
    const root = createRoot(host)
    await act(async () => { root.render(<ClaudeToolRow {...ended('TaskGet', { taskId: '7' }, 'Task #7: Ship it') as never} t={t} />) })
    expect(host.textContent).not.toContain('Ship it')
    await act(async () => { (host.querySelector('[aria-expanded]') as HTMLElement).click() })
    expect(host.textContent).toContain('"taskId": "7"')
    expect(host.textContent).toContain('Ship it')
    await act(async () => { root.unmount() })
  })
})
