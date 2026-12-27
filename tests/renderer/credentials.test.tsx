import { act, fireEvent, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { CredentialPrompt } from '@shared/ipc'
import { openModals } from '@renderer/src/logic/modal-stack'
import { renderApp } from './helpers/render-app'

const prompt = (id: string, partial: Partial<CredentialPrompt> = {}): CredentialPrompt => ({
  id, kind: 'password', operation: 'fetch', repoPath: '/repos/alpha', remotes: ['origin'], knownHost: true, host: 'example.com',
  username: 'alice', keyPath: null, text: "Password for 'https://alice@example.com': ", insecure: false, rejected: null, accounts: [],
  tokenWithheld: false, ...partial
})
const field = (): HTMLInputElement => screen.getByLabelText('Password or token')
const title = (): string | null => screen.queryByRole('dialog')?.getAttribute('aria-label') ?? null

describe('sign-in questions', () => {
  it('are shown one at a time, answered with Enter and cancelled with Escape', async () => {
    const app = await renderApp()
    await app.emit((events) => {
      events.credentialPrompt(prompt('one'))
      events.credentialPrompt(prompt('two', { host: 'other.example' }))
    })
    expect(title()).toBe('Password or token for example.com')
    expect(openModals.isEmpty()).toBe(false)
    expect(document.activeElement).toBe(field())
    expect(field().type).toBe('password')

    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Show' })))
    expect(field().type).toBe('text')
    act(() => void fireEvent.change(field(), { target: { value: 'secret' } }))
    await app.run(() => fireEvent.keyDown(field(), { key: 'Enter' }))
    expect(app.api.git.answerCredential.mock.calls).toEqual([[{ id: 'one', answer: 'secret' }]])

    // The next one starts empty and hidden again.
    expect(title()).toBe('Password or token for other.example')
    expect([field().value, field().type]).toEqual(['', 'password'])
    await app.run(() => fireEvent.keyDown(window, { key: 'Escape' }))
    expect(app.api.git.answerCredential).toHaveBeenLastCalledWith({ id: 'two', answer: null })
    expect(title()).toBeNull()
    expect(openModals.isEmpty()).toBe(true)
  })

  it('go away without an answer once their operation is over', async () => {
    const app = await renderApp()
    await app.emit((events) => events.credentialPrompt(prompt('one')))
    await app.emit((events) => events.credentialDone('one'))
    expect(title()).toBeNull()
    expect(app.api.git.answerCredential).not.toHaveBeenCalled()
  })

  it('trust an unknown SSH server only on its own button', async () => {
    const app = await renderApp()
    await app.emit((events) => events.credentialPrompt(prompt('key', { kind: 'host-key', username: null, text: 'Key is SHA256:abc' })))
    expect(screen.getByText('Key is SHA256:abc')).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }))
    await app.run(() => fireEvent.click(screen.getByRole('button', { name: 'Trust and connect' })))
    expect(app.api.git.answerCredential.mock.calls).toEqual([[{ id: 'key', answer: 'yes' }]])
  })
})
