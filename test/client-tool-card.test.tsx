// @vitest-environment jsdom
import { act } from 'react-dom/test-utils'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ClaudeOpenAgentContext, ClaudeTranscriptToolGroup, ClaudeTranscriptToolItem } from '../src/client/ClaudeActivityNode.tsx'
import type { ClaudeTranscriptTool } from '../src/client/conversation-sidecar.ts'
import { en } from '../src/client/locales.ts'

const t = ((key: keyof typeof en, params?: Record<string, unknown>) => {
  const copy = en[key]
  return params === undefined ? copy : copy.replace(/\{(\w+)\}/gu, (_match, name: string) => String(params[name]))
}) as never

function card(tool: Partial<ClaudeTranscriptTool>): string {
  return renderToStaticMarkup(<ClaudeTranscriptToolItem t={t} tool={{
    toolUseId: 'call-1',
    toolName: 'Bash',
    description: 'Ran a command',
    subcalls: [],
    ...tool,
  }} />)
}

describe('ClaudeTranscriptToolItem', () => {
  it('writes a command the way it was typed, at a prompt', () => {
    const markup = card({
      input: JSON.stringify({ command: 'pnpm run check', description: 'Run full check' }),
      output: JSON.stringify({ stdout: 'Test Files  76 passed' }),
    })

    expect(markup).toContain('dsh-claude-tool-terminal')
    expect(markup).toContain('pnpm run check')
    expect(markup).toContain('Test Files  76 passed')
    // The command belongs to the prompt line, not to the field table under it,
    // and the description is already the card's own title.
    expect(markup).not.toContain('>command<')
    expect(markup).not.toContain('>description<')
  })

  it('still draws the tools that are not a shell', () => {
    const markup = card({
      toolName: 'Read',
      description: 'Read /tmp/x',
      input: JSON.stringify({ file_path: '/tmp/x' }),
      output: JSON.stringify({ file: { filePath: '/tmp/x', content: 'hello' } }),
    })

    expect(markup).toContain('/tmp/x')
    expect(markup).toContain('hello')
    expect(markup).not.toContain('dsh-claude-tool-terminal')
  })

  it('still draws an edit as a diff card', () => {
    const markup = card({
      toolName: 'Edit',
      description: 'Edited /tmp/x',
      diffs: [{ path: '/tmp/x', oldText: 'before\n', newText: 'after\n' }],
    })

    expect(markup).toContain('data-diff')
    expect(markup).toContain('after')
  })
})

describe('a message to another session', () => {
  const sent = (tool: Partial<ClaudeTranscriptTool>): string => renderToStaticMarkup(<ClaudeTranscriptToolGroup t={t} tools={[{
    toolUseId: 'call-1',
    toolName: 'SendMessage',
    description: 'Sent a message to Reviews',
    subcalls: [],
    phase: 'completed',
    input: JSON.stringify({ to: 'Reviews', summary: 'x', message: 'The build is green.' }),
    ...tool,
  }]} />)

  it('shows who got it and the text without a click', () => {
    const markup = sent({ output: JSON.stringify({ success: true, message: 'Message queued' }) })
    expect(markup).toContain('Sent a message')
    expect(markup).toContain('Reviews: The build is green.')
    expect(markup).not.toContain(en.usedTool)
    expect(sent({ toolName: 'mcp__dsh__message_session' })).toContain('Reviews: The build is green.')
  })

  it('says when it was not sent, also when the tool call itself succeeded', () => {
    expect(sent({ output: JSON.stringify({ success: false, message: 'No agent named Reviews' }) })).toContain(en.sentMessageFailed)
    expect(sent({ isError: true, output: 'refused' })).toContain(en.sentMessageFailed)
  })

  it('keeps the tool card for a protocol message, which has no text', () => {
    expect(sent({ input: JSON.stringify({ to: 'lead', message: { type: 'shutdown_response' } }) })).toContain(en.usedTool)
  })
})

describe('a subagent call', () => {
  const row = (tool: Partial<ClaudeTranscriptTool>) => (
    <ClaudeTranscriptToolGroup t={t} tools={[{
      toolUseId: 'call-1',
      toolName: 'Agent',
      description: 'Review the parser',
      subcalls: [],
      phase: 'completed',
      input: JSON.stringify({ description: 'Review the parser', prompt: 'Read the diff.' }),
      ...tool,
    }]} />
  )

  it('names the subagent, its time and its tokens without a click', () => {
    const markup = renderToStaticMarkup(row({ agent: { taskId: 'a1', status: 'completed', usage: { durationMs: 216_000, totalTokens: 107_000 } } }))
    expect(markup).toContain('Subagent')
    expect(markup).toContain('Review the parser · 3m 36s · 107')
    expect(markup).not.toContain(en.usedTool)
  })

  it('takes the state from the task board, not from the result that says "launched"', () => {
    const running = renderToStaticMarkup(row({ agent: { taskId: 'a1', status: 'running' } }))
    const done = renderToStaticMarkup(row({ agent: { taskId: 'a1', status: 'completed' } }))
    expect(running).not.toBe(done)
    expect(renderToStaticMarkup(row({ agent: { taskId: 'a1', status: 'running', usage: { durationMs: 548, totalTokens: 40_000 } } }))).not.toContain('548ms')
    expect(renderToStaticMarkup(row({ agent: { taskId: 'a1', status: 'failed' } }))).toContain('Review the parser · Failed')
    expect(renderToStaticMarkup(row({ agent: { taskId: 'a1', status: 'killed' } }))).toContain('Review the parser · Stopped')
  })

  it('keeps its own row beside other tools', () => {
    const markup = renderToStaticMarkup(<ClaudeTranscriptToolGroup t={t} tools={[
      { toolUseId: 'read-1', toolName: 'Read', description: 'Read a.ts', subcalls: [], phase: 'completed' },
      { toolUseId: 'call-1', toolName: 'Agent', description: 'Review the parser', subcalls: [], phase: 'completed', agent: { taskId: 'a1', status: 'failed' } },
    ]} />)
    expect(markup).toContain(en.usedTool)
    expect(markup).toContain('Review the parser · Failed')
  })

  it('opens the page of the subagent, and opens in place without one', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const openAgent = vi.fn()
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const click = async (): Promise<void> => {
      await act(async () => { host.querySelector<HTMLElement>('.dsh-claude-flow-title')!.click() })
    }
    await act(async () => { root.render(<ClaudeOpenAgentContext.Provider value={openAgent}>{row({ agent: { taskId: 'a1', status: 'running' } })}</ClaudeOpenAgentContext.Provider>) })
    await click()
    expect(openAgent).toHaveBeenCalledWith('a1')
    expect(host.textContent).not.toContain('Read the diff.')
    await act(async () => { root.render(<ClaudeOpenAgentContext.Provider value={openAgent}>{row({})}</ClaudeOpenAgentContext.Provider>) })
    await click()
    expect(openAgent).toHaveBeenCalledTimes(1)
    expect(host.textContent).toContain('Read the diff.')
    // The reason of a failed call is only in its result.
    await act(async () => { root.render(<ClaudeOpenAgentContext.Provider value={openAgent}>{row({ toolUseId: 'call-2', isError: true, phase: 'failed', description: 'Failed to review the parser', output: 'No such agent type.', agent: { taskId: 'a1', status: 'failed' } })}</ClaudeOpenAgentContext.Provider>) })
    expect(host.textContent).toContain('Review the parser · Failed')
    expect(host.textContent).not.toContain('Failed to')
    await click()
    expect(openAgent).toHaveBeenCalledTimes(1)
    expect(host.textContent).toContain('No such agent type.')
    await act(async () => { root.unmount() })
    host.remove()
  })

  it('leaves an opened group open when a subagent joins it', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const read: ClaudeTranscriptTool = { toolUseId: 'read-1', toolName: 'Read', description: 'Read a.ts', subcalls: [], phase: 'completed' }
    await act(async () => { root.render(<ClaudeTranscriptToolGroup t={t} tools={[read]} />) })
    await act(async () => { host.querySelector<HTMLElement>('.dsh-claude-flow-title')!.click() })
    expect(host.querySelector('.dsh-claude-tool-list')).not.toBeNull()
    await act(async () => { root.render(<ClaudeTranscriptToolGroup t={t} tools={[read, { ...read, toolUseId: 'call-1', toolName: 'Agent' }]} />) })
    expect(host.querySelector('.dsh-claude-tool-list')).not.toBeNull()
    await act(async () => { root.unmount() })
    host.remove()
  })
})
