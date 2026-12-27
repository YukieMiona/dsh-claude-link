import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it, vi } from 'vitest'
import { CLAUDE_CODE_PRESET_ID } from '../src/constants.ts'
import * as plugin from '../src/index.ts'
import { ClaudeSupervisor } from '../src/supervisor.ts'

const homes: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
})

async function load(composedPreset: () => string | undefined = () => CLAUDE_CODE_PRESET_ID) {
  const home = mkdtempSync(join(tmpdir(), 'dshc-metadata-'))
  homes.push(home)
  vi.stubEnv('DSH_HOME', home)
  vi.stubEnv('DSH_CLAUDE_NATIVE_STEPS', '1')
  vi.stubEnv('IS_SANDBOX', '1')
  const host = new Context()
  const services = {
    llm: { registerAdapter: () => ({}) }, agents: { list: () => [], get: () => undefined },
    agentPresets: { composedPreset, serviceFor: () => ({ list: () => [] }) },
    commands: {}, approval: {}, userQuestions: {}, attachments: {},
    subprocess: { resolveExecutable: async () => undefined, spawn: () => { throw new Error('unexpected command') } },
  }
  for (const [name, service] of Object.entries(services)) host.provide(name, service)
  vi.spyOn(ClaudeSupervisor.prototype, 'supportedCommands').mockResolvedValue([])
  vi.spyOn(ClaudeSupervisor.prototype, 'planUsage').mockResolvedValue({})
  await host.plugin(plugin as never, { keeper: false } as never)
  return {
    emit: (name: string, agent: unknown) => (host as unknown as { emit(name: string, payload: unknown): void }).emit(name, { agent }),
    stop: () => host.fiber.dispose(),
  }
}

function agentFor(id: string, released: () => void, events: unknown[] = []) {
  return {
    id, status: 'idle', inbox: { nextTurn: [], nextStep: [] },
    session: { id, header: {}, snapshotEvents: () => events },
    ctx: {
      tools: { include: () => released },
      on: () => () => {},
      effect: (start: () => unknown) => start(),
    },
  }
}

it('releases the tools of a disposed agent once and keeps its replacement mounted', async () => {
  const host = await load()
  const first = vi.fn()
  const second = vi.fn()
  try {
    const original = agentFor('session-example', first)
    host.emit('agent/created', original)
    host.emit('agent/disposed', original)
    host.emit('agent/created', agentFor('session-example', second))
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).not.toHaveBeenCalled()
  } finally {
    await host.stop()
  }
  expect(first).toHaveBeenCalledTimes(1)
  expect(second).toHaveBeenCalledTimes(1)
})

it('cancels pending mounts when the agent leaves before its preset arrives', async () => {
  let preset: string | undefined
  const host = await load(() => preset)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const agent = agentFor('session-pending', () => {})
    const include = vi.spyOn(agent.ctx.tools, 'include')
    host.emit('agent/created', agent)
    host.emit('agent/disposed', agent)
    preset = CLAUDE_CODE_PRESET_ID
    await vi.advanceTimersByTimeAsync(500)
    expect(include).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
    await host.stop()
  }
})
