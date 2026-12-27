import { describe, expect, it } from 'vitest'
import { directUserMessageId } from '../src/adapter.ts'
import { peerMessageOf } from '../src/peer-messages.ts'
import { isNoticeMessage, isPeerTurnMessage, isPromptMessage, peerTurnSource } from '../src/prompt-sources.ts'

const origin = { kind: 'peer', from: 'uds:/tmp/1.sock', name: 'session-2', body: 'Ready.' }
const at = '2026-12-27T15:00:00.000Z'

describe('peerMessageOf', () => {
  it('reads both forms of a message from another session', () => {
    expect(peerMessageOf({ type: 'user', timestamp: at, origin })).toEqual({ from: 'session-2', text: 'Ready.' })
    expect(peerMessageOf({ type: 'attachment', timestamp: at, attachment: { origin } })).toEqual({ from: 'session-2', text: 'Ready.' })
  })

  it('leaves out reports of subagents, other rows and history', () => {
    expect(peerMessageOf({ type: 'user', timestamp: at, origin: { ...origin, senderTaskId: 'a1' } })).toBeUndefined()
    expect(peerMessageOf({ type: 'user', timestamp: at, origin: { kind: 'task-notification', body: 'x' } })).toBeUndefined()
    expect(peerMessageOf({ type: 'assistant', timestamp: at, origin })).toBeUndefined()
    expect(peerMessageOf({ type: 'user', timestamp: at, origin }, Date.parse(at) + 1)).toBeUndefined()
    expect(peerMessageOf('text')).toBeUndefined()
  })
})

describe('the label of a turn that answers another session', () => {
  const label = { id: 'label', role: 'user' as const, source: peerTurnSource('session-2'), content: [{ type: 'text' as const, text: 'Ready.' }] }
  const notice = { ...label, id: 'notice', source: { kind: 'agent-message', form: 'relay', senderSessionId: 'session-2' } }

  it('is not the notice of the same kind that Claude must read', () => {
    expect([isPromptMessage(label), isPeerTurnMessage(label), isNoticeMessage(label)]).toEqual([true, true, false])
    expect([isPromptMessage(notice), isPeerTurnMessage(notice), isNoticeMessage(notice)]).toEqual([true, false, true])
  })

  it('names its turn, also with a notice after it', () => {
    expect(directUserMessageId([label, notice] as never)).toBe('label')
  })
})
