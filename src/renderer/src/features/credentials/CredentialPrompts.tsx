import { useEffect, useState } from 'react'
import type React from 'react'
import type { CredentialPrompt } from '@shared/ipc'
import { CredentialDialog } from './CredentialDialog'

/** The sign-in questions of running Git operations, one at a time in the order they came. */
export function CredentialPrompts(): React.JSX.Element | null {
  const [prompts, setPrompts] = useState<CredentialPrompt[]>([])

  useEffect(() => {
    const remove = (id: string): void => setPrompts((current) => current.filter((prompt) => prompt.id !== id))
    const offPrompt = window.gitManager.git.onCredentialPrompt((prompt) => setPrompts((current) => [...current, prompt]))
    const offDone = window.gitManager.git.onCredentialDone(remove)
    return () => {
      offPrompt()
      offDone()
    }
  }, [])

  const prompt = prompts[0]
  if (!prompt) return null
  return (
    <CredentialDialog
      // What was typed belongs to one question only.
      key={prompt.id}
      prompt={prompt}
      onAnswer={(answer) => {
        setPrompts((current) => current.filter((item) => item.id !== prompt.id))
        void window.gitManager.git.answerCredential({ id: prompt.id, answer })
      }}
    />
  )
}
