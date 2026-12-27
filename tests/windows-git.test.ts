import { describe, expect, it } from 'vitest'
import { findWindowsGit } from '../src/git-worker/windows-git'

const env = {
  PATH: 'C:\\Windows;"D:\\Tools\\Git\\cmd";',
  ProgramFiles: 'C:\\Program Files',
  LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local'
}
const only = (...paths: string[]) => (path: string): boolean => paths.includes(path)

describe('findWindowsGit', () => {
  it('prefers the Git on PATH', () => {
    expect(findWindowsGit(env, () => true)).toBe('git.exe')
    expect(findWindowsGit(env, only('D:\\Tools\\Git\\cmd\\git.exe'))).toBe('git.exe')
  })

  it('finds a Git installed after the app started, which PATH does not list yet', () => {
    const machine = 'C:\\Program Files\\Git\\cmd\\git.exe'
    const user = 'C:\\Users\\me\\AppData\\Local\\Programs\\Git\\cmd\\git.exe'
    expect(findWindowsGit(env, only(machine))).toBe(machine)
    expect(findWindowsGit(env, only(user))).toBe(user)
  })

  it('returns null without any Git', () => {
    expect(findWindowsGit(env, () => false)).toBeNull()
    expect(findWindowsGit({}, () => true)).toBeNull()
  })
})
