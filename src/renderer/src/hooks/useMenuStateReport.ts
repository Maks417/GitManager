import { useEffect } from 'react'
import { createMenuStateReporter, NOTHING_OPEN } from '../logic/menu-state-reporter'
import { openModals } from '../logic/modal-stack'
import { useSession } from '../state/RepoSessionProvider'

const reporter = createMenuStateReporter((state) => window.gitManager.app.reportMenuState(state))

/** Tells the main process what is open, so the application menu disables what `canRunMenuCommand` would ignore. */
export function useMenuStateReport(): void {
  const hasRepo = Boolean(useSession().activeRepo)
  useEffect(() => {
    const report = (): void => reporter.update({ hasRepo, modalOpen: !openModals.isEmpty() })
    report()
    const unsubscribe = openModals.subscribe(report)
    return () => {
      unsubscribe()
      reporter.update(NOTHING_OPEN)
    }
  }, [hasRepo])
}
