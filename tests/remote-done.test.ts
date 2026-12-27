import { describe, expect, it } from 'vitest'
import { remoteDoneText } from '../src/renderer/src/logic/remote-done'

const remotes = ['origin', 'origin/fork']
const main = { name: 'main', upstream: 'origin/main' }

describe('remoteDoneText', () => {
  it('names what a fetch reached', () => {
    expect(remoteDoneText({ kind: 'fetch', result: {}, remotes: ['origin'] })).toBe('Fetched from origin')
    expect(remoteDoneText({ kind: 'fetch', result: {}, remotes })).toBe('Fetched from all remotes')
    expect(remoteDoneText({ kind: 'fetch', result: { upToDate: true }, remotes })).toBe('Fetched, nothing new')
  })

  it('names the branch and remote of a pull and a push', () => {
    expect(remoteDoneText({ kind: 'pull', result: {}, remotes, branch: main })).toBe('Pulled main from origin')
    expect(remoteDoneText({ kind: 'push', result: {}, remotes, branch: main })).toBe('Pushed main to origin')
    expect(remoteDoneText({ kind: 'push', result: { upToDate: true }, remotes, branch: main })).toBe('main is already up to date')
  })

  it('names the other branch when it has another name', () => {
    const topic = { name: 'topic', upstream: 'origin/fork/main' }
    expect(remoteDoneText({ kind: 'pull', result: {}, remotes, branch: topic })).toBe('Pulled topic from origin/fork/main')
    const destination = { remote: 'backup', branch: 'topic' }
    expect(remoteDoneText({ kind: 'push', result: {}, remotes, branch: topic, destination })).toBe('Pushed topic to backup')
  })

  it('leaves out what it does not know', () => {
    expect(remoteDoneText({ kind: 'push', result: {}, remotes, branch: null })).toBe('Pushed')
    expect(remoteDoneText({ kind: 'pull', result: { upToDate: true }, remotes })).toBe('Already up to date')
    expect(remoteDoneText({ kind: 'pull', result: {}, remotes, branch: { name: 'a', upstream: 'b' } })).toBe('Pulled a')
  })
})
