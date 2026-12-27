import { useState } from 'react'
import { useSessionActions } from '../state/RepoSessionProvider'

/** A missing Git answers at once; without a short wait a second check would look like nothing happened. */
const MIN_CHECK_MS = 400

/** "Check again" on the screens shown without Git. Once Git is found, the session continues and they go away. */
export function useGitCheck(): { checking: boolean; stillMissing: boolean; check: () => void } {
  const { checkGit } = useSessionActions()
  const [state, setState] = useState<'idle' | 'checking' | 'missing'>('idle')
  const check = (): void => {
    if (state === 'checking') return
    setState('checking')
    void Promise.all([checkGit(), new Promise((resolve) => setTimeout(resolve, MIN_CHECK_MS))]).then(([found]) =>
      setState(found ? 'idle' : 'missing')
    )
  }
  return { checking: state === 'checking', stillMissing: state === 'missing', check }
}
