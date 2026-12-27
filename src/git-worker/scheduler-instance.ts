import { createRepoScheduler } from './repo-scheduler'
import { enableObjectReaders, resumeReaders, suspendReaders } from './object-reader'
import { getGitDirs } from './ops/shared'

enableObjectReaders()

/** Shared by the utility process and the main-process inline fallback. */
export const gitRepoScheduler = createRepoScheduler({
  resolveCommonDir: async (repoPath) => (await getGitDirs(repoPath)).commonDir,
  objectReaders: { suspend: suspendReaders, resume: resumeReaders }
})
