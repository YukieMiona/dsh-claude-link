// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { installStopGuard, STOP_GUARD_MS } from '../src/client/stop-guard.ts'

const SEND = '<svg><path></path></svg>'
const STOP = '<svg><rect></rect></svg>'
let dispose = (): void => {}
afterEach(() => { dispose(); document.body.replaceChildren() })

function composer(owned = true) {
  document.body.innerHTML = `<div data-conversation-session="s1"><div data-composer-card><button class="x_primary">${SEND}</button><button class="x_mic">${SEND}</button></div></div>`
  const [button, mic] = document.querySelectorAll('button') as unknown as [HTMLButtonElement, HTMLButtonElement]
  let clock = 1_000
  const pressed: string[] = []
  for (const each of [button, mic]) each.addEventListener('click', () => { pressed.push(each.querySelector('rect') === null ? 'send' : 'stop') })
  dispose = installStopGuard({ root: document, owns: id => owned && id === 's1', now: () => clock })
  /** What the Host draws once the message is on its way. */
  const becomes = async (icon: string, element = button) => { element.innerHTML = icon; await Promise.resolve() }
  return { button, mic, pressed, becomes, wait: (ms: number) => { clock += ms } }
}

describe('the round button of the composer', () => {
  it('takes no Stop press in the moment after it became Stop, however long the send took', async () => {
    const { button, pressed, becomes, wait } = composer()
    button.click()
    wait(1_100)
    await becomes(STOP)
    wait(STOP_GUARD_MS - 1)
    button.click()
    expect(pressed).toEqual(['send'])
    wait(1)
    button.click()
    expect(pressed).toEqual(['send', 'stop'])
  })

  it('guards the Stop that the Host shows beside it during the send, each from its own start', async () => {
    const { button, pressed, becomes, wait } = composer()
    button.click()
    const beside = document.createElement('button')
    beside.className = 'x_primary'
    beside.innerHTML = STOP
    beside.addEventListener('click', () => { pressed.push('stop beside') })
    button.before(beside)
    await Promise.resolve()
    wait(100)
    beside.click()
    expect(pressed).toEqual(['send'])
    wait(900)
    await becomes(STOP)
    beside.click()
    button.click()
    expect(pressed).toEqual(['send', 'stop beside'])
    wait(STOP_GUARD_MS)
    button.click()
    expect(pressed).toEqual(['send', 'stop beside', 'stop'])
  })

  it('stops at once when no send came before', async () => {
    const { button, pressed, becomes } = composer()
    await becomes(STOP)
    button.click()
    expect(pressed).toEqual(['stop'])
  })

  it('leaves other buttons and the sessions of other agents alone', async () => {
    const first = composer()
    first.mic.click()
    await first.becomes(STOP, first.mic)
    first.mic.click()
    expect(first.pressed).toEqual(['send', 'stop'])
    dispose()
    const second = composer(false)
    second.button.click()
    await second.becomes(STOP)
    second.button.click()
    expect(second.pressed).toEqual(['send', 'stop'])
  })
})
