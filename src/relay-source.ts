/** Shared by the chat renderer and the Host, without the Host's prompt-history functions. */
const SESSION_MESSAGE_ORIGIN = 'message-session'

interface SourcedMessage {
  readonly role: string
  readonly source?: { readonly kind?: unknown; readonly sentWith?: unknown; readonly form?: unknown } | undefined
}

/** A message that the agent of another session sent with this plugin's tool. */
export function sessionMessageSource(sender: string) {
  return { kind: 'agent-message', form: 'relay', senderSessionId: sender, sentWith: SESSION_MESSAGE_ORIGIN } as const
}

export function isSessionMessage(message: SourcedMessage): boolean {
  return message.role === 'user' && message.source?.kind === 'agent-message'
    && message.source.sentWith === SESSION_MESSAGE_ORIGIN
}

/** Plain text for the received row. The notice envelope belongs only to the model input. */
export function relayText(message: SourcedMessage & { readonly content: readonly { type: string; text?: unknown }[] }): string | undefined {
  if (!isSessionMessage(message) || message.source?.form !== 'relay') return undefined
  return message.content.flatMap(block => block.type === 'text' && typeof block.text === 'string' ? [block.text] : []).join('\n')
}
