import { useEffect } from 'react'
import { createMenuStateReporter, NOTHING_OPEN } from '../logic/menu-state-reporter'
import { openModals } from '../logic/modal-stack'
import { useSession } from '../state/RepoSessionProvider'
import { useRequestPage } from './useRequestPage'

const reporter = createMenuStateReporter((state) => window.gitManager.app.reportMenuState(state))

/** Tells the main process what is open, so the application menu disables what `canRunMenuCommand` would ignore. */
export function useMenuStateReport(): void {
  const { activeRepo, currentBranch } = useSession()
  const hasRepo = Boolean(activeRepo)
  const requestNoun = useRequestPage(currentBranch)?.noun ?? null
  useEffect(() => {
    const report = (): void => reporter.update({ hasRepo, modalOpen: !openModals.isEmpty(), requestNoun })
    report()
    const unsubscribe = openModals.subscribe(report)
    return () => {
      unsubscribe()
      reporter.update(NOTHING_OPEN)
    }
  }, [hasRepo, requestNoun])
}
