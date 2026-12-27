// @vitest-environment jsdom
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { expect, it, vi } from 'vitest'
import { sessionFiles, useFileMentions, type FileMentionSource } from '../src/client/file-mentions.ts'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const TEXT = 'See `notes/a.md:7` and `missing.md`.'
const label = (name: string): string => `Open ${name}`

function Mentions({ source }: { source: FileMentionSource }) {
  const mentions = useFileMentions(TEXT, source, label)
  return <>{['notes/a.md:7', 'missing.md'].map(value => {
    const mention = mentions?.resolve(value)
    return mention === undefined ? null : <button key={value} type="button" title={mention.title} onClick={() => { mention.open() }}>{mention.label}</button>
  })}</>
}

it('opens the file that the lookup found, after the session moved to another directory', async () => {
  let directory = '/work/first'
  const files = new Set(['/work/first/notes/a.md', '/work/second/notes/a.md', '/work/second/missing.md'])
  const open = vi.fn()
  const source = sessionFiles(() => directory, async file => files.has(file), open)
  const container = document.createElement('div')
  const root = createRoot(container)
  try {
    await act(async () => { root.render(<Mentions source={source} />) })
    directory = '/work/second'
    const buttons = [...container.querySelectorAll('button')]
    expect(buttons.map(button => button.textContent)).toEqual(['Open notes/a.md'])
    act(() => { buttons[0]!.click() })
    expect(open.mock.calls).toEqual([['/work/first/notes/a.md', 7]])
  } finally {
    act(() => { root.unmount() })
  }
})
