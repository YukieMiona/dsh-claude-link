import { describe, expect, it } from 'vitest'
import { absolutePath, cachedExists, fileExists, inlineCodeTokens, parseFileToken, sessionFileAddress } from '../src/client/file-mentions.ts'

describe('inline-code file mentions', () => {
  it('reads paths, with an optional line suffix, and leaves everything else as code', () => {
    expect(parseFileToken('/tmp/A_full.csv')).toEqual({ path: '/tmp/A_full.csv' })
    expect(parseFileToken('src/supervisor.ts:130')).toEqual({ path: 'src/supervisor.ts', line: 130 })
    expect(parseFileToken('README.md:24-30')).toEqual({ path: 'README.md', line: 24 })
    expect(parseFileToken('C:\\work\\out.xlsx')).toEqual({ path: 'C:\\work\\out.xlsx' })
    for (const value of ['pnpm check', 'master', 'https://x.io/a.md', 'src/**/*.ts', '--flag.x', '$HOME/a.txt', '~/a.txt', '']) {
      expect(parseFileToken(value)).toBeUndefined()
    }
  })

  it('collects each inline-code token once', () => {
    expect(inlineCodeTokens('see `a.ts` and `b/c` then `a.ts`')).toEqual(['a.ts', 'b/c'])
  })

  it('addresses a path through its Session the way the Host does', () => {
    expect(sessionFileAddress('s 1', './docs/a b.md')).toBe('dsh-resource://file/session/s%201/docs/a%20b.md')
    expect(sessionFileAddress('s', 'C:\\x\\y.txt')).toBe('dsh-resource://file/session/s/C:/x/y.txt')
  })

  it('makes a relative path absolute with the directory of the Session', () => {
    expect(absolutePath('./docs/a.md', '/work/repo/')).toBe('/work/repo/docs/a.md')
    expect(absolutePath('a.md', '/work')).toBe('/work/a.md')
    expect(absolutePath('/etc/hosts', '/work')).toBe('/etc/hosts')
    expect(absolutePath('C:\\x\\y.txt', '/work')).toBe('C:\\x\\y.txt')
    expect(absolutePath('a.md', undefined)).toBeUndefined()
  })

  it('asks a Host that takes a location and one that takes a path', async () => {
    const host = (known: 'object' | 'string') => {
      const asked: unknown[] = []
      return { asked, stat: async (_session: string, file: string | { path: string }) => {
        asked.push(file)
        // The gateway answers a wrong argument with a result; the call does not reject.
        if (typeof file !== known) return { ok: false, error: { code: 'gateway/input-invalid' } }
        return (typeof file === 'string' ? file : file.path) === '/work/yes' ? { ok: true } : { ok: false, error: { code: 'workspace-file/not-found' } }
      } }
    }
    const later = host('object')
    expect(await fileExists(later.stat, 's1', '/work/yes')).toBe(true)
    expect(await fileExists(later.stat, 's1', '/work/no')).toBe(false)
    expect(later.asked).toEqual([{ path: '/work/yes' }, { path: '/work/no' }])
    const earlier = host('string')
    expect(await fileExists(earlier.stat, 's1', '/work/yes')).toBe(true)
    expect(await fileExists(earlier.stat, 's1', '/work/no')).toBe(false)
  })

  it('asks the Host once per path and treats a failed stat as absent', async () => {
    const asked: string[] = []
    const exists = cachedExists(async path => {
      asked.push(path)
      if (path === 'boom') throw new Error('gateway')
      return path === 'yes'
    })
    expect(await exists('yes')).toBe(true)
    expect(await exists('yes')).toBe(true)
    expect(await exists('boom')).toBe(false)
    expect(asked).toEqual(['yes', 'boom'])
  })
})
