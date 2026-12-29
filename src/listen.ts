import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { tool, type SdkMcpToolDefinition } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { readGatewayKey, type ClaudeGateway } from './magpie.ts'

export const LISTEN_TOOL = 'listen'

/** The sound goes into one request as base64, a third larger than the file. */
export const MAX_SOUND_BYTES = 20 * 1024 * 1024
const LIST_TIMEOUT_MS = 8_000
const ANSWER_TIMEOUT_MS = 9 * 60_000

type SoundFormat = 'wav' | 'mp3'

/** A header of an MPEG layer III frame: 11 sync bits, then a bit rate and a sample rate that exist. */
const mp3Frame = (bytes: Buffer, at: number): boolean => at + 3 < bytes.length
  && bytes[at] === 0xff && (bytes[at + 1]! & 0xe6) === 0xe2 && (bytes[at + 1]! & 0x18) !== 0x08
  && (bytes[at + 2]! & 0xf0) !== 0xf0 && (bytes[at + 2]! & 0xf0) !== 0 && (bytes[at + 2]! & 0x0c) !== 0x0c

/** The format by content: only a sound file may leave the machine, whatever its name says. */
export function soundFormat(bytes: Buffer): SoundFormat | undefined {
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WAVE') {
    // Chunks of a name, a length and the content, padded to an even length.
    for (let at = 12, described = false; at + 8 < bytes.length; at += 8 + bytes.readUInt32LE(at + 4) + bytes.readUInt32LE(at + 4) % 2) {
      const name = bytes.toString('latin1', at, at + 4)
      if (name === 'fmt ' && bytes.readUInt32LE(at + 4) >= 16) described = true
      if (name === 'data') return described ? 'wav' : undefined
    }
    return undefined
  }
  let start = 0
  if (bytes.toString('latin1', 0, 3) === 'ID3') {
    // The tag gives its length in four bytes of seven bits, and zeros can follow it.
    const size = [...bytes.subarray(6, 10)]
    if (size.length < 4 || size.some(byte => byte > 0x7f)) return undefined
    // A flag names a footer of ten more bytes.
    start = 10 + size.reduce((sum, byte) => sum * 128 + byte, 0) + (bytes[5]! & 0x10 ? 10 : 0)
    while (bytes[start] === 0) start += 1
  }
  return mp3Frame(bytes, start) ? 'mp3' : undefined
}

async function readSound(file: string): Promise<{ format: SoundFormat; data: string } | string> {
  if (!isAbsolute(file)) return 'Give the absolute path of the file.'
  try {
    // Without a writer, a pipe would hold a plain open for ever.
    const handle = await open(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0))
    try {
      const stat = await handle.stat()
      if (!stat.isFile()) return `${file} is not a file.`
      const tooLarge = (size: number) => `${file} has ${String(size)} bytes. The limit is ${String(MAX_SOUND_BYTES)}: cut the file, or make an mp3 of it.`
      if (stat.size > MAX_SOUND_BYTES) return tooLarge(stat.size)
      // A recording can grow while it is read: at most one byte over the limit.
      const parts: Buffer[] = []
      for await (const part of handle.createReadStream({ start: 0, end: MAX_SOUND_BYTES, autoClose: false })) parts.push(part as Buffer)
      const bytes = Buffer.concat(parts)
      if (bytes.length > MAX_SOUND_BYTES) return tooLarge(bytes.length)
      const format = soundFormat(bytes)
      return format === undefined ? `${file} is not a wav or mp3 file. Convert it first.` : { format, data: bytes.toString('base64') }
    } finally {
      await handle.close()
    }
  } catch (error) {
    return `${file} cannot be read: ${(error as NodeJS.ErrnoException).code ?? String(error)}`
  }
}

type Json = Readonly<Record<string, unknown>>
const rows = (value: unknown): Json[] => Array.isArray(value) ? value.filter((row): row is Json => typeof row === 'object' && row !== null) : []

/** The gateway's models that take sound, each with its reasoning levels. */
function hearingModels(answer: unknown): Map<string, readonly unknown[]> {
  return new Map(rows((answer as Json | null)?.data).flatMap(row => {
    const input = (row.modalities as Json | undefined)?.input
    if (typeof row.id !== 'string' || !Array.isArray(input) || !input.includes('audio')) return []
    return [[row.id, Array.isArray(row.reasoning_levels) ? row.reasoning_levels : []] as const]
  }))
}

const answerText = (answer: unknown): string => rows((answer as Json | null)?.output)
  .flatMap(item => rows(item.content))
  .flatMap(block => block.type === 'output_text' && typeof block.text === 'string' ? [block.text] : [])
  .join('\n').trim()

export interface ListenHost {
  readonly gateway: ClaudeGateway
  /** The model that the session's Claude Code runs with. */
  model(sessionId: string): string | undefined
  readonly fetcher?: typeof fetch
}

/** Makes the tool that lets a session's model hear a sound file.
 *
 *  Claude Code's Read refuses sound, and the gateway drops sound that comes in
 *  a tool result. So the plugin asks the session's own model in a request of
 *  its own, and the answer goes back into the session as text. */
export function listenTools(host: ListenHost): (sessionId: string) => SdkMcpToolDefinition[] {
  const request = async (path: string, signal: AbortSignal, body?: object): Promise<unknown> => {
    const key = await readGatewayKey(host.gateway)
    // An invalid header value would come back inside the error of fetch.
    if (!/^[\x21-\x7e]+$/u.test(key)) throw new Error('the gateway key file (config gatewayKeyFile) holds more than one key')
    const response = await (host.fetcher ?? fetch)(`${host.gateway.url}${path}`, {
      headers: { authorization: `Bearer ${key}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
      redirect: 'error',
      signal,
    })
    if (!response.ok) throw new Error(`the gateway answered HTTP ${String(response.status)}: ${(await response.text()).replaceAll(key, '[key]').slice(0, 400)}`)
    return response.json()
  }
  return sessionId => [tool(
    LISTEN_TOOL,
    'Hear a sound file (audio, music, voice; wav or mp3, at most 20 MB) that is on this machine. Read cannot open sound. The model of this session hears the file in a separate request and the answer comes back as text. That request sees only the file and your question, not this conversation: put the context that matters into the question, for example what the sound is for and what was said about it before. Ask for times in seconds when you need them. The file goes to the provider of that model, so send no private recording that the user did not ask about.',
    {
      file: z.string().describe('The absolute path of the wav or mp3 file.'),
      question: z.string().min(1).describe('What to listen for, with the context that the answer needs.'),
    },
    async ({ file, question }, extra) => {
      const failed = (text: string) => ({ isError: true, content: [{ type: 'text' as const, text }] })
      const model = host.model(sessionId)?.replace(/\[1m\]$/iu, '')
      if (model === undefined) return failed('Claude Code does not run for this session, so its model is not known.')
      const stopped = (extra as { signal?: AbortSignal } | undefined)?.signal
      const limit = (ms: number) => AbortSignal.any([AbortSignal.timeout(ms), ...(stopped === undefined ? [] : [stopped])])
      try {
        const hearing = hearingModels(await request('/v1/models', limit(LIST_TIMEOUT_MS)))
        const levels = hearing.get(model)
        if (levels === undefined) {
          return failed(`${model} takes no sound. ${hearing.size === 0 ? 'No model of the gateway does.' : `Models that do: ${[...hearing.keys()].join(', ')}. Start a DSH subagent (mcp__dsh__subagent) on one of them and let it use this tool: a subagent of Claude Code hears with the model of this session.`}`)
        }
        const sound = await readSound(file)
        if (typeof sound === 'string') return failed(sound)
        const text = answerText(await request('/v1/responses', limit(ANSWER_TIMEOUT_MS), {
          model,
          ...(levels.includes('high') ? { reasoning: { effort: 'high' } } : {}),
          input: [{ role: 'user', content: [
            { type: 'input_text', text: question },
            { type: 'input_audio', input_audio: { data: sound.data, format: sound.format } },
          ] }],
        }))
        return text === '' ? failed('The model gave no answer.') : { content: [{ type: 'text' as const, text }] }
      } catch (error) {
        return failed(`The sound was not heard: ${error instanceof Error ? error.message : String(error)}`)
      }
    },
  ) as unknown as SdkMcpToolDefinition]
}
