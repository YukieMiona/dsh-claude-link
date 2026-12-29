import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { listenTools, MAX_SOUND_BYTES, soundFormat } from '../src/listen.ts'

const chunk = (name: string, content: string) => `${name}${String.fromCharCode(content.length)}\0\0\0${content}`
const wav = (...chunks: string[]) => Buffer.from(`RIFF\0\0\0\0WAVE${chunks.join('')}`, 'latin1')
const WAV = wav(chunk('fmt ', '\x01'.repeat(16)), chunk('LIST', 'info'), chunk('data', '\x05\x06'))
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
    expect(await setup('auto/hears[1M]').listen(file)).toEqual({ failed: false, text: 'Five beeps.' })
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
    const format = (...bytes: number[]) => soundFormat(Buffer.from(bytes))
    expect(soundFormat(WAV)).toBe('wav')
    expect(soundFormat(wav('data'))).toBeUndefined()
    expect(soundFormat(wav(chunk('note', 'only text here')))).toBeUndefined()
    // A tag of 130 bytes, padding, then the first frame.
    const tag = Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 1, 2]), Buffer.alloc(130, 7), Buffer.from([0, 0])])
    expect(soundFormat(Buffer.concat([tag, Buffer.from([0xff, 0xfb, 0x90, 0])]))).toBe('mp3')
    expect(soundFormat(tag)).toBeUndefined()
    const footed = Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 4, 0, 0x10, 0, 0, 0, 2]), Buffer.alloc(2, 7), Buffer.from('3DI\x04\0\x10\0\0\0\x02'), Buffer.from([0xff, 0xfb, 0x90, 0])])
    expect(soundFormat(footed)).toBe('mp3')
    expect(soundFormat(wav(chunk('fmt ', ''), chunk('data', 'only text')))).toBeUndefined()
    expect(soundFormat(Buffer.from('ID3 is the name of a tag, and this is a text.'))).toBeUndefined()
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

  it('gives no key back, from an answer that repeats it or from a broken key file', async () => {
    const file = join(folder, 'probe.wav')
    await writeFile(file, WAV)
    const echoed = await setup('auto/hears', () => new Response('bad header Bearer gateway-key', { status: 401 })).listen(file)
    expect(echoed.text).toContain('bad header Bearer [key]')
    await writeFile(join(folder, 'key'), 'first-key\nsecond-key\n')
    const { listen, requests } = setup('auto/hears')
    const broken = await listen(file)
    expect(broken).toMatchObject({ failed: true })
    expect(broken.text).not.toMatch(/first-key|second-key/u)
    expect(requests).toEqual([])
  })

  it.skipIf(process.platform === 'win32')('does not wait for a pipe', async () => {
    const pipe = join(folder, 'pipe.wav')
    execFileSync('mkfifo', [pipe])
    const { listen, sent } = setup('auto/hears')
    expect(await listen(pipe)).toMatchObject({ failed: true })
    expect(sent()).toEqual([])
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
