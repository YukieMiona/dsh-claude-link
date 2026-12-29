import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { listenTools, MAX_SOUND_BYTES, soundFormat } from '../src/listen.ts'

const WAV = Buffer.from('RIFF\x24\0\0\0WAVEfmt ', 'latin1')
const MODELS = { data: [
  { id: 'auto/hears', modalities: { input: ['text', 'audio'] }, reasoning_levels: ['low', 'high'] },
  { id: 'auto/deaf', modalities: { input: ['text', 'image'] } },
  { id: 'auto/silent-about-it' },
] }
const answer = (text: string) => ({ output: [{ type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text }] }] })

let folder: string
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'listen-'))
  await writeFile(join(folder, 'key'), 'gateway-key\n')
})
afterEach(async () => { await rm(folder, { recursive: true }) })

function setup(model: string | undefined, reply: () => Response = () => Response.json(answer('Five beeps.'))) {
  const requests: { url: string; init: RequestInit }[] = []
  const tools = listenTools({
    gateway: { url: 'http://127.0.0.1:9', keyFile: join(folder, 'key') },
    model: () => model,
    fetcher: (async (url: string, init: RequestInit) => {
      requests.push({ url, init })
      return url.endsWith('/v1/models') ? Response.json(MODELS) : reply()
    }) as typeof fetch,
  })
  const listen = async (file: string, extra: object = {}) => {
    const result = await tools('session-a')[0]!.handler({ file, question: 'How many beeps?' } as never, extra) as { isError?: boolean; content: { text: string }[] }
    return { failed: result.isError === true, text: result.content[0]!.text }
  }
  return { listen, requests, sent: () => requests.filter(request => request.init.method === 'POST') }
}

describe('the tool that hears a sound file', () => {
  it('asks the model of the session and gives back its answer', async () => {
    const file = join(folder, 'probe.wav')
    await writeFile(file, WAV)
    const { listen, sent } = setup('auto/hears[1m]')
    expect(await listen(file)).toEqual({ failed: false, text: 'Five beeps.' })
    expect(sent()).toHaveLength(1)
    const [{ url, init }] = sent() as [{ url: string; init: RequestInit }]
    expect(url).toBe('http://127.0.0.1:9/v1/responses')
    expect(init.redirect).toBe('error')
    expect(init.headers).toMatchObject({ authorization: 'Bearer gateway-key' })
    expect(JSON.parse(init.body as string)).toEqual({
      model: 'auto/hears',
      reasoning: { effort: 'high' },
      input: [{ role: 'user', content: [
        { type: 'input_text', text: 'How many beeps?' },
        { type: 'input_audio', input_audio: { data: WAV.toString('base64'), format: 'wav' } },
      ] }],
    })
  })

  it('names the models that hear when the model of the session does not', async () => {
    const file = join(folder, 'probe.wav')
    await writeFile(file, WAV)
    for (const model of ['auto/deaf', 'auto/silent-about-it', 'opus']) {
      const { listen, sent } = setup(model)
      const result = await listen(file)
      expect(result.failed).toBe(true)
      expect(result.text).toContain(`${model} takes no sound`)
      expect(result.text).toContain('auto/hears')
      expect(sent()).toEqual([])
    }
    expect((await setup(undefined).listen(file)).failed).toBe(true)
  })

  it('sends nothing but a wav or mp3 file of a bounded size', async () => {
    const { listen, sent } = setup('auto/hears')
    const secret = join(folder, 'secret.wav')
    await writeFile(secret, 'password: tulip')
    const large = join(folder, 'large.wav')
    await writeFile(large, WAV)
    await truncate(large, MAX_SOUND_BYTES + 1)
    for (const file of [secret, large, folder, join(folder, 'gone.wav'), 'probe.wav']) expect((await listen(file)).failed).toBe(true)
    expect(sent()).toEqual([])
  })

  it('knows the formats by their first bytes', () => {
    const format = (...bytes: number[]) => soundFormat(Uint8Array.from(bytes))
    expect(soundFormat(WAV)).toBe('wav')
    expect(soundFormat(Buffer.from('ID3\x04'))).toBe('mp3')
    expect(format(0xff, 0xfb, 0x90, 0)).toBe('mp3')
    expect(format(0xff, 0xf3, 0x64, 0)).toBe('mp3')
    // AAC, UTF-16 text, an empty file.
    for (const bytes of [[0xff, 0xf1, 0x50, 0x80], [0xff, 0xfe, 0x61, 0], []]) expect(format(...bytes)).toBeUndefined()
  })

  it('says why no answer came, without the key', async () => {
    const file = join(folder, 'probe.wav')
    await writeFile(file, WAV)
    const refused = await setup('auto/hears', () => new Response('quota used up', { status: 429 })).listen(file)
    expect(refused).toMatchObject({ failed: true })
    expect(refused.text).toContain('HTTP 429: quota used up')
    expect(refused.text).not.toContain('gateway-key')
    expect((await setup('auto/hears', () => Response.json({ output: [] })).listen(file)).failed).toBe(true)
  })

  it('stops with the call', async () => {
    const file = join(folder, 'probe.wav')
    await writeFile(file, WAV)
    const stop = new AbortController()
    const { listen, sent } = setup('auto/hears')
    await listen(file, { signal: stop.signal })
    const { signal } = sent()[0]!.init
    expect(signal?.aborted).toBe(false)
    stop.abort()
    expect(signal?.aborted).toBe(true)
  })
})
