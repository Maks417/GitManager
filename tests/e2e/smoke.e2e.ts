import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { Locator, Page } from 'playwright-core'
import { describe, expect, it } from 'vitest'
import { MenuChannels } from '@shared/ipc'
import { findHttpBackend, gitHttpServer } from '../helpers/git-http-server'
import { git, importCommits, initRepo, lfsPointer, mergeWithConflicts, repoWithSubmodule } from '../helpers/git-fixture'
import { gatedRemote } from '../helpers/gated-remote'
import { idle, launchApp, tempFolder } from './helpers/launch'

/** A repository with three commits on `main`, the last one changing `menu.txt`. */
async function coffeeRepo(): Promise<string> {
  const dir = await initRepo(tempFolder('repo'))
  // Fixture files stay as written on every system, so they can be compared.
  await git(dir, 'config', 'core.autocrlf', 'false')
  writeFileSync(join(dir, 'menu.txt'), 'espresso\n')
  await git(dir, 'add', '-A')
  await git(dir, 'commit', '-m', 'Add the menu')
  writeFileSync(join(dir, 'menu.txt'), 'espresso\ncortado\n')
  await git(dir, 'commit', '-am', 'Serve cortado')
  return dir
}

const rows = (page: Page): Locator => page.locator('.history-row')
const rowOf = (page: Page, subject: string): Locator => rows(page).filter({ hasText: subject })
const subjects = (page: Page): Promise<string[]> => page.locator('.history-row .history-subject').allTextContents()
const changedFile = (page: Page, path: string): Locator =>
  page.getByRole('listbox', { name: 'Changed files' }).getByRole('option', { name: path })
const button = (scope: Page | Locator, name: string): Locator => scope.getByRole('button', { name, exact: true })
const branchRow = (page: Page, name: string): Locator =>
  page.getByRole('tree', { name: 'Branches', exact: true }).getByRole('treeitem').filter({ hasText: name })

async function checkOut(page: Page, name: string): Promise<void> {
  await idle(page)
  await branchRow(page, name).dblclick()
}

const headBranch = async (dir: string): Promise<string> => (await git(dir, 'branch', '--show-current')).trim()
const read = (dir: string, file: string): string => readFileSync(join(dir, file), 'utf8')

describe('Git Manager', () => {
  it('starts on its own profile and lists the commits, newest first', async () => {
    const repo = await coffeeRepo()
    const { app, page, profile } = await launchApp({ repos: [repo] })
    await rowOf(page, 'Serve cortado').waitFor()

    expect(await subjects(page)).toEqual(['Serve cortado', 'Add the menu', 'Initial commit'])
    expect(await page.locator('.error-queue').count()).toBe(0)
    expect(await app.evaluate((electron) => electron.app.getPath('userData'))).toBe(profile)
    expect(existsSync(join(profile, 'logs'))).toBe(true)
  })

  it('shows the files and the diff of a selected commit', async () => {
    const { page } = await launchApp({ repos: [await coffeeRepo()] })
    await rowOf(page, 'Initial commit').click()
    const inspector = page.locator('.detail-pane')
    await inspector.getByRole('option', { name: 'README.md' }).waitFor()

    await rowOf(page, 'Serve cortado').click()
    await inspector.getByRole('option', { name: 'menu.txt' }).waitFor()
    await inspector.locator('.monaco-diff-editor .view-line', { hasText: 'cortado' }).first().waitFor()
  })

  it('searches the history and goes back to all of it', async () => {
    const { page } = await launchApp({ repos: [await coffeeRepo()] })
    await rowOf(page, 'Serve cortado').waitFor()
    const search = page.getByLabel('Search commits')
    await search.fill('menu')
    await search.press('Enter')
    await expect.poll(() => subjects(page)).toEqual(['Add the menu'])
    await button(page, 'Clear search').click()
    await expect.poll(() => subjects(page)).toHaveLength(3)
  })

  it('stages a changed file and commits it', async () => {
    const repo = await coffeeRepo()
    writeFileSync(join(repo, 'menu.txt'), 'espresso\ncortado\nristretto\n')
    const { page } = await launchApp({ repos: [repo] })
    await button(page, 'Changes (1)').click()
    await changedFile(page, 'menu.txt').click()
    await page.locator('.changes-diff .view-line', { hasText: 'ristretto' }).first().waitFor()

    await page.locator('.changes-actions [data-file-action="stage"]').click()
    await page.getByRole('group', { name: 'Staged' }).getByRole('option', { name: 'menu.txt' }).waitFor()
    await page.getByRole('textbox', { name: 'Commit message' }).fill('Serve ristretto')
    await button(page, 'Commit').click()
    await page.getByRole('heading', { name: 'Working tree clean' }).waitFor()

    await button(page, 'History').click()
    await expect.poll(async () => (await subjects(page))[0]).toBe('Serve ristretto')
    expect(await git(repo, 'log', '-1', '--format=%s %an')).toBe('Serve ristretto Test User\n')
    expect(await git(repo, 'status', '--porcelain')).toBe('')
  })

  it('stages a folder of the file tree, and shows the tree again after a restart', async () => {
    const repo = await coffeeRepo()
    mkdirSync(join(repo, 'drinks/hot'), { recursive: true })
    for (const file of ['drinks/hot/mocha.txt', 'drinks/hot/latte.txt', 'prices.txt']) writeFileSync(join(repo, file), 'new\n')
    const { page, profile, close } = await launchApp({ repos: [repo] })
    await button(page, 'Changes (3)').click()
    await changedFile(page, 'drinks/hot/latte.txt').waitFor()
    await button(page.locator('.changes-sidebar-header'), 'Tree').click()

    const tree = page.getByRole('tree', { name: 'Changed files' })
    const folder = tree.getByRole('treeitem', { name: 'drinks/hot, 2 files' })
    const latte = tree.getByRole('treeitem', { name: 'latte.txt' })
    await latte.waitFor()
    await folder.click()
    await latte.waitFor({ state: 'detached' })
    await folder.click()
    await latte.waitFor()

    await folder.getByRole('checkbox').click()
    await button(page, 'Stage (2)').click()
    await page.getByRole('group', { name: 'Staged' }).getByRole('treeitem', { name: 'drinks/hot, 2 files' }).waitFor()
    expect(await git(repo, 'diff', '--cached', '--name-only')).toBe('drinks/hot/latte.txt\ndrinks/hot/mocha.txt\n')
    await close()

    const second = await launchApp({ repos: [repo], profile })
    await button(second.page, 'Changes (3)').click()
    await second.page.getByRole('tree', { name: 'Changed files' }).getByRole('treeitem', { name: 'mocha.txt' }).waitFor()
  })

  it('stages and commits while a fetch runs, then shows what was fetched', async () => {
    const repo = await coffeeRepo()
    const remote = await gatedRemote(repo, tempFolder)
    writeFileSync(join(repo, 'menu.txt'), 'espresso\ncortado\nristretto\n')
    const { page } = await launchApp({ repos: [repo] })
    await button(page, 'Changes (1)').click()
    await changedFile(page, 'menu.txt').waitFor()
    await page.locator('.toolbar-menu > button', { hasText: 'Sync' }).click()
    await page.getByRole('menuitem', { name: 'Fetch' }).click()
    await expect.poll(remote.waiting, { timeout: 15_000 }).toBe(true)
    await button(page, 'Cancel fetch').waitFor()

    await page.locator('.changes-actions [data-file-action="stage"]').click()
    await page.getByRole('group', { name: 'Staged' }).getByRole('option', { name: 'menu.txt' }).waitFor()
    await page.getByRole('textbox', { name: 'Commit message' }).fill('Serve ristretto')
    await button(page, 'Commit').click()
    await page.getByRole('heading', { name: 'Working tree clean' }).waitFor()
    expect(await git(repo, 'log', '-1', '--format=%s')).toBe('Serve ristretto\n')
    expect(await button(page, 'Cancel fetch').isVisible()).toBe(true)

    remote.open()
    await button(page, 'Cancel fetch').waitFor({ state: 'detached' })
    await button(page, 'History').click()
    await rowOf(page, 'Serve ristretto').waitFor()
    await rowOf(page, 'From a colleague').filter({ hasText: 'origin/main' }).waitFor()
    expect((await git(repo, 'rev-parse', 'origin/main')).trim()).toBe(remote.newSha)
    expect(await page.locator('.error-queue').count()).toBe(0)
  })

  it('fetches in the background when that is on, and leaves the place in the history alone', async () => {
    const repo = await coffeeRepo()
    const base = (await git(repo, 'rev-parse', 'HEAD')).trim()
    // Enough commits to scroll.
    const stream = Array.from({ length: 60 }, (_, i) =>
      [`commit refs/heads/main`, `committer Test <test@example.com> ${1_700_000_000 + i} +0000`, 'data <<END', `Order ${i}`, 'END', ...(i === 0 ? [`from ${base}`] : []), ''].join('\n')
    ).join('\n')
    const feed = join(tempFolder('feed'), 'stream')
    writeFileSync(feed, stream)
    await git(repo, '-c', `alias.feed=!git fast-import --quiet --force < "${feed.replaceAll('\\', '/')}"`, 'feed')
    await git(repo, 'reset', '--hard')
    const remote = await gatedRemote(repo, tempFolder)
    const { page } = await launchApp({
      repos: [repo], prefs: { backgroundFetch: true }, env: { GIT_MANAGER_TEST_BACKGROUND_FETCH_MS: '3000' }
    })
    const list = page.locator('.history-table')
    await list.evaluate((el) => (el.scrollTop = 34 * 20))
    const picked = rowOf(page, 'Order 35')
    await picked.click()
    const place = (): Promise<number> => picked.evaluate((el) => Math.round(el.getBoundingClientRect().top))
    const before = await place()

    const sync = page.locator('.toolbar-menu > button', { hasText: 'Sync' })
    await sync.locator('.spin').waitFor()
    await expect.poll(remote.waiting, { timeout: 15_000 }).toBe(true)
    // Nothing is in the way meanwhile.
    expect(await sync.isEnabled()).toBe(true)
    expect(await button(page, 'Cancel fetch').count()).toBe(0)
    await page.evaluate(() => {
      const seen: string[] = ((window as unknown as { seen: string[] }).seen = [])
      new MutationObserver(() => {
        if (document.body.innerText.includes('Loading…')) seen.push('Loading…')
      }).observe(document.body, { childList: true, subtree: true, characterData: true })
    })

    remote.open()
    await expect.poll(() => list.evaluate((el) => el.scrollTop), { timeout: 15_000 }).toBe(34 * 21)
    expect(await place()).toBe(before)
    expect(await picked.getAttribute('aria-selected')).toBe('true')
    expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([])
    expect(await page.locator('.error-queue').count()).toBe(0)
    await list.evaluate((el) => (el.scrollTop = 0))
    await rowOf(page, 'From a colleague').filter({ hasText: 'origin/main' }).waitFor()
  })

  it('checks out a branch at once while a background fetch waits for its remote', async () => {
    const repo = await coffeeRepo()
    await git(repo, 'branch', 'tea')
    const remote = await gatedRemote(repo, tempFolder)
    const { page } = await launchApp({
      repos: [repo], prefs: { backgroundFetch: true }, env: { GIT_MANAGER_TEST_BACKGROUND_FETCH_MS: '1000' }
    })
    await expect.poll(remote.waiting, { timeout: 15_000 }).toBe(true)
    await checkOut(page, 'tea')
    await expect.poll(() => headBranch(repo)).toBe('tea')
    expect(await page.locator('.error-queue').count()).toBe(0)
  })

  it('shows a changed submodule and an LFS file in words, and stages the submodule', async () => {
    const { dir, sub, commits } = await repoWithSubmodule(tempFolder)
    writeFileSync(join(dir, 'film.mp4'), lfsPointer(1, 12_900_000))
    await git(dir, 'add', 'film.mp4')
    await git(dir, 'commit', '-m', 'Add the film')
    writeFileSync(join(dir, 'film.mp4'), lfsPointer(2, 14_800_000))
    await git(sub, 'checkout', '-q', commits[1]!)
    const { page } = await launchApp({ repos: [dir] })
    await button(page, 'Changes (2)').click()

    await changedFile(page, 'film.mp4').click()
    const film = page.getByRole('region', { name: 'Summary of film.mp4' })
    await film.getByText('LFS file changed: 12.3 MB → 14.1 MB').waitFor()
    await film.getByText('Git LFS file', { exact: true }).waitFor()

    const row = changedFile(page, 'vendor/lib')
    await row.getByText('Submodule', { exact: true }).waitFor()
    await row.click()
    const summary = page.getByRole('region', { name: 'Summary of vendor/lib' })
    await summary.getByText('Submodule rewound by 1 commit').waitFor()
    expect(await summary.locator('.file-summary-commits li').allTextContents()).toEqual([`${commits[2]!.slice(0, 7)} lib 3`])

    await page.locator('.changes-actions [data-file-action="stage"]').click()
    await page.getByRole('group', { name: 'Staged' }).getByRole('option', { name: 'vendor/lib' }).waitFor()
    expect((await git(dir, 'rev-parse', ':vendor/lib')).trim()).toBe(commits[1])
  })

  it('creates a branch, checks it out, and goes back with a double click', async () => {
    const repo = await coffeeRepo()
    const { page } = await launchApp({ repos: [repo] })
    await rows(page).first().waitFor()
    await button(page, 'New branch').click()
    const dialog = page.getByRole('dialog', { name: 'New branch' })
    await dialog.getByLabel('Name').fill('decaf')
    await button(dialog, 'Create').click()
    await dialog.waitFor({ state: 'detached' })
    await page.locator('.branch-summary-name', { hasText: 'decaf' }).waitFor()
    expect(await headBranch(repo)).toBe('decaf')

    await checkOut(page, 'main')
    await page.locator('.branch-summary-name', { hasText: 'main' }).waitFor()
    expect(await headBranch(repo)).toBe('main')
  })

  it('renames a branch from the sidebar', async () => {
    const repo = await coffeeRepo()
    await git(repo, 'branch', 'decaf')
    const { page } = await launchApp({ repos: [repo] })
    await branchRow(page, 'decaf').focus()
    await page.keyboard.press('F2')
    const dialog = page.getByRole('dialog', { name: 'Rename branch' })
    // The old name is selected, so typing replaces it. A name that differs only in case is still free for it.
    await page.keyboard.type('Decaf')
    await page.keyboard.press('Enter')
    await dialog.waitFor({ state: 'detached' })
    await page.locator('[data-branch="Decaf"]:focus').waitFor()

    await branchRow(page, 'main').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Rename…' }).click()
    await dialog.getByLabel('Name').fill('drinks/hot')
    await button(dialog, 'Rename').click()
    await page.locator('.branch-summary-name', { hasText: 'drinks/hot' }).waitFor()
    await page.locator('[data-branch="drinks/hot"]').waitFor()
    expect(await git(repo, 'branch', '--format=%(refname:short)')).toBe('Decaf\ndrinks/hot\n')
    expect(await headBranch(repo)).toBe('drinks/hot')
  })

  it('shows a tag far down the history, and deletes it with its commit kept in Recovery', async () => {
    const repo = await coffeeRepo()
    // Tagged on a branch that is gone, so that only the tag keeps it, and older than a page of commits.
    const old = await importCommits(repo, { ref: 'refs/heads/trial', count: 1, startEpoch: 1_500_000_000, subject: () => 'Serve chicory' })
    await git(repo, 'tag', '-a', '-m', 'The trial menu', 'menu/trial', old)
    await git(repo, 'branch', '-D', 'trial')
    const tip = (await git(repo, 'rev-parse', 'main')).trim()
    await importCommits(repo, { ref: 'refs/heads/main', count: 600, startEpoch: 2_000_000_000, from: tip })
    await git(repo, 'reset', '--hard', 'main')

    const { page } = await launchApp({ repos: [repo] })
    expect(await rowOf(page, 'Serve chicory').count()).toBe(0)
    await page.getByRole('button', { name: /^Tags/ }).click()
    const tags = page.getByRole('tree', { name: 'Tags' })
    await tags.getByRole('treeitem', { name: 'menu' }).click()
    const tag = tags.locator('[data-branch="menu/trial"]')
    await tag.getByText('annotated').waitFor()
    await tag.dblclick()
    await rowOf(page, 'Serve chicory').and(page.locator('.selected')).waitFor()

    await idle(page)
    await tag.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Delete tag menu/trial' }).click()
    await button(page.getByRole('dialog', { name: 'Delete tag' }), 'Delete tag').click()
    await tags.waitFor({ state: 'detached' })
    expect(await git(repo, 'tag')).toBe('')
    expect(await git(repo, 'for-each-ref', '--format=%(objectname)', 'refs/git-manager/recovery')).toBe(`${old}\n`)
  })

  it('merges a remote branch from the sidebar', async () => {
    const repo = await coffeeRepo()
    const remote = tempFolder('remote')
    await git(remote, 'init', '--bare', '-b', 'main')
    await git(repo, 'remote', 'add', 'origin', remote)
    await git(repo, 'checkout', '-b', 'tea')
    writeFileSync(join(repo, 'tea.txt'), 'sencha\n')
    await git(repo, 'add', '-A')
    await git(repo, 'commit', '-m', 'Serve tea')
    await git(repo, 'push', 'origin', 'main', 'tea')
    await git(repo, 'checkout', 'main')
    await git(repo, 'branch', '-D', 'tea')

    const { page } = await launchApp({ repos: [repo] })
    await button(page, 'Remote branches').click()
    // In a low window the row is below the fold. A menu closes when something scrolls, and the scroll event of
    // Playwright's own scrolling arrives a frame after its click.
    const remoteTea = page.locator('[data-branch="origin/tea"]')
    await remoteTea.scrollIntoViewIfNeeded()
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await remoteTea.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Merge into current branch' }).click()
    const question = page.getByRole('dialog', { name: 'Merge' })
    await question.getByText('Merge origin/tea into the current branch?').waitFor()
    await button(question, 'Merge').click()
    await expect.poll(() => existsSync(join(repo, 'tea.txt'))).toBe(true)
    await idle(page)
    expect(await git(repo, 'rev-parse', 'main')).toBe(await git(repo, 'rev-parse', 'origin/tea'))
  })

  it("opens the host's page for a new pull request", async () => {
    const repo = await coffeeRepo()
    // Never contacted: the app only opens a page, and the browser is replaced below.
    await git(repo, 'remote', 'add', 'origin', 'https://someone:secret@github.com/example/coffee.git')
    await git(repo, 'checkout', '-b', 'feature/tea-#1')
    await git(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
    await git(repo, 'update-ref', 'refs/remotes/origin/feature/tea-#1', 'HEAD')
    await git(repo, 'branch', '--set-upstream-to', 'origin/feature/tea-#1')
    const { app, page, menu } = await launchApp({ repos: [repo] })
    await app.evaluate(({ shell }) => {
      const opened: string[] = []
      Object.assign(globalThis, { opened })
      shell.openExternal = async (url) => void opened.push(url)
    })
    const opened = (): Promise<string[]> => app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened)
    const url = 'https://github.com/example/coffee/pull/new/feature/tea-%231'

    await menu(MenuChannels.createRequest)
    await expect.poll(opened).toEqual([url])
    await page.locator('[data-branch="feature/tea-#1"]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Create pull request…' }).click()
    await expect.poll(opened).toEqual([url, url])
  })

  it('shows why a checkout failed, until it is dismissed', async () => {
    const repo = await coffeeRepo()
    await git(repo, 'branch', 'old', 'HEAD~1')
    writeFileSync(join(repo, 'menu.txt'), 'only tea\n')
    const { page } = await launchApp({ repos: [repo] })
    await checkOut(page, 'old')
    const error = page.locator('.error-queue .error-text')
    await error.waitFor()
    expect(await headBranch(repo)).toBe('main')
    expect(read(repo, 'menu.txt')).toBe('only tea\n')
    await button(page, 'Dismiss error').click()
    await error.waitFor({ state: 'detached' })
  })

  it('stashes the changes and brings them back', async () => {
    const repo = await coffeeRepo()
    writeFileSync(join(repo, 'menu.txt'), 'espresso\ncortado\nlungo\n')
    writeFileSync(join(repo, 'new.txt'), 'new\n')
    const { page } = await launchApp({ repos: [repo] })
    await button(page, 'Changes (2)').click()
    await button(page, 'Stash including untracked').click()
    await page.getByRole('heading', { name: 'Working tree clean' }).waitFor()
    expect(read(repo, 'menu.txt')).toBe('espresso\ncortado\n')
    expect(existsSync(join(repo, 'new.txt'))).toBe(false)

    await button(page, 'Stashes (1)').click()
    await button(page.getByRole('list', { name: 'Stashes' }), 'Pop').click()
    await changedFile(page, 'menu.txt').waitFor()
    await changedFile(page, 'new.txt').waitFor()
    expect(read(repo, 'menu.txt')).toBe('espresso\ncortado\nlungo\n')
    expect(await git(repo, 'stash', 'list')).toBe('')
  })

  it('switches the theme in Preferences and keeps it for the next start', async () => {
    const repos = [await coffeeRepo()]
    const { page, profile, menu, close } = await launchApp({ repos })
    expect(await page.locator('html').getAttribute('data-theme')).toBe('dark')
    await menu(MenuChannels.preferences)
    const dialog = page.locator('.preferences-dialog')
    await button(dialog.getByRole('group', { name: 'Theme' }), 'Light').click()
    await page.locator('html[data-theme="light"]').waitFor()
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    // Waits for the exit, so that the second start gets the profile to itself.
    await close()

    const second = await launchApp({ repos, profile })
    await second.page.locator('html[data-theme="light"]').waitFor()
  })

  it('filters the keyboard shortcuts', async () => {
    const { page, menu } = await launchApp({ repos: [await coffeeRepo()] })
    await rows(page).first().waitFor()
    await menu(MenuChannels.shortcuts)
    const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
    const items = dialog.getByRole('listitem')
    await items.first().waitFor()
    const all = await items.count()
    const filter = dialog.getByLabel('Filter shortcuts')
    await filter.fill('sidebar')
    await expect.poll(() => items.count()).toBeLessThan(all)
    await items.filter({ hasText: 'sidebar' }).first().waitFor()
    await filter.fill('no such shortcut')
    await dialog.getByText('No shortcut matches.').waitFor()
  })

  it('opens the merge editor on a conflict, and Take ours resolves it', async () => {
    const repo = await initRepo(tempFolder('repo'))
    await git(repo, 'config', 'core.autocrlf', 'false')
    await mergeWithConflicts(repo, {
      base: { 'menu.txt': 'espresso\n' },
      theirs: { 'menu.txt': 'matcha\n' },
      ours: { 'menu.txt': 'cortado\n' }
    })
    const { page } = await launchApp({ repos: [repo] })
    const editor = page.getByRole('dialog', { name: 'menu.txt' })
    await editor.locator('.view-line', { hasText: 'matcha' }).first().waitFor()
    await button(editor, 'Take ours (whole file)').click()
    await editor.waitFor({ state: 'detached' })

    expect(read(repo, 'menu.txt')).toBe('cortado\n')
    expect(await git(repo, 'ls-files', '--unmerged')).toBe('')
  })

  it('squashes two commits from History, with a new message', async () => {
    const repo = await coffeeRepo()
    const { page } = await launchApp({ repos: [repo] })
    await rowOf(page, 'Add the menu').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Edit commits from here…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Edit commits of main' })
    await dialog.locator('[data-edit-commit]:focus', { hasText: 'Add the menu' }).waitFor()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('s')
    const message = dialog.getByLabel('Message of the 2 commits combined')
    expect(await message.inputValue()).toBe('Add the menu\n\nServe cortado')
    await message.fill('# The "menu", with $(cortado)')
    await dialog.getByText('1 commit stays, 1 is combined into it. 1 gets a new message.').waitFor()
    await button(dialog, 'Start rebase').click()
    await dialog.waitFor({ state: 'detached' })

    await expect.poll(() => subjects(page)).toEqual(['# The "menu", with $(cortado)', 'Initial commit'])
    await page.locator('.history-row.selected', { hasText: 'The "menu"' }).waitFor()
    expect(await git(repo, 'log', '-1', '--format=%B')).toBe('# The "menu", with $(cortado)\n\n')
    expect(read(repo, 'menu.txt')).toBe('espresso\ncortado\n')
    expect(await git(repo, 'status', '--porcelain')).toBe('')
  })

  it('stops on the conflict of a reorder, and Abort brings the branch back', async () => {
    const repo = await coffeeRepo()
    const before = await git(repo, 'rev-parse', 'HEAD')
    const { page } = await launchApp({ repos: [repo] })
    await rowOf(page, 'Add the menu').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Edit commits from here…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Edit commits of main' })
    await dialog.locator('[data-edit-commit]:focus').waitFor()
    await page.keyboard.press('Alt+ArrowDown')
    await button(dialog, 'Start rebase').click()

    const editor = page.getByRole('dialog', { name: 'menu.txt' })
    await button(editor, 'Abort rebase').click()
    await button(page.getByRole('dialog', { name: 'Abort rebase' }), 'Abort rebase').click()
    await editor.waitFor({ state: 'detached' })
    await idle(page)
    expect(await git(repo, 'rev-parse', 'HEAD')).toBe(before)
    expect(await headBranch(repo)).toBe('main')
    expect(await git(repo, 'status', '--porcelain')).toBe('')
    await expect.poll(() => subjects(page)).toEqual(['Serve cortado', 'Add the menu', 'Initial commit'])
  })

  it('drops the edits of a conflicted file that is left, and messages that no longer apply', async () => {
    const repo = await initRepo(tempFolder('repo'))
    await git(repo, 'config', 'core.autocrlf', 'false')
    // The conflict of the first file is far enough down that the toolbar has room above it.
    const sizes = 'small\nmedium\nlarge\nhuge\n'
    await mergeWithConflicts(repo, {
      base: { 'a.txt': `${sizes}espresso\n`, 'b.txt': 'milk\n' },
      theirs: { 'a.txt': `${sizes}matcha\n`, 'b.txt': 'oat\n' },
      ours: { 'a.txt': `${sizes}cortado\n`, 'b.txt': 'soy\n' }
    })
    const { page } = await launchApp({ repos: [repo] })
    const editor = page.getByRole('dialog', { name: 'editor' })
    const marker = editor.locator('.merge-marker-line').first()
    const actions = editor.getByRole('toolbar', { name: 'Conflict actions' })
    await marker.waitFor()
    await actions.waitFor()
    // Right above the conflict from the start, not only once something moves it.
    const gap = async (): Promise<number> => {
      const [bar, line] = [await actions.boundingBox(), await marker.boundingBox()]
      return bar && line ? Math.round(line.y - bar.y - bar.height) : NaN
    }
    await expect.poll(gap).toBe(2)

    const refused = editor.getByText('Resolve all conflict markers before saving.')
    const left = editor.getByText('1 conflict left')
    const edited = editor.getByText('· edited')
    const save = button(editor, 'Save & stage')
    await save.click()
    await refused.waitFor()
    await button(actions, 'Accept theirs').click()
    await refused.waitFor({ state: 'detached' })
    await edited.waitFor()

    await editor.getByRole('button', { name: 'b.txt' }).click()
    await button(page.getByRole('dialog', { name: 'Unsaved resolution' }), 'Leave changes').click()
    await editor.locator('.view-line', { hasText: 'soy' }).first().waitFor()
    await save.click()
    await refused.waitFor()
    await editor.getByRole('button', { name: 'a.txt' }).click()
    await refused.waitFor({ state: 'detached' })
    await editor.locator('.view-line', { hasText: 'cortado' }).first().waitFor()
    await left.waitFor()
    expect(await edited.count()).toBe(0)
    expect(read(repo, 'a.txt')).toContain('<<<<<<<')

    // Start over brings the markers back, but nobody tried to save those.
    // A line inside the conflict: in a narrow pane its toolbar takes two rows and covers the lines above.
    await editor.locator('.merge-pane', { hasText: 'Result' }).locator('.view-line', { hasText: 'cortado' }).click()
    await page.keyboard.type('x')
    await edited.waitFor()
    await save.click()
    await refused.waitFor()
    await button(editor, 'Start over').click()
    await button(page.getByRole('dialog', { name: 'Start over' }), 'Start over').click()
    await edited.waitFor({ state: 'detached' })
    await refused.waitFor({ state: 'detached' })
  })

  // Some systems package http-backend apart from Git; without it there is no server to sign in to.
  it.skipIf(!findHttpBackend())('asks for the sign-in a remote wants, fetches with it, and takes Cancel for an answer', async () => {
    const root = tempFolder('served')
    const repo = await coffeeRepo()
    await git(root, 'clone', '-q', '--bare', repo, 'team.git')
    const server = await gitHttpServer({ root, accept: ['alice:s3cret'] })
    try {
      await git(repo, 'remote', 'add', 'origin', `${server.origin}/team.git`)
      const { app, page, profile, menu } = await launchApp({ repos: [repo] })

      await menu(MenuChannels.fetch)
      const name = page.getByRole('dialog', { name: `User name for ${server.host}` })
      await name.getByText('origin', { exact: true }).waitFor()
      // The window tells the menu after it has drawn the dialog.
      await expect
        .poll(() => app.evaluate(({ Menu }, id) => Menu.getApplicationMenu()?.getMenuItemById(id)?.enabled, MenuChannels.createBranch))
        .toBe(false)
      await page.keyboard.press('Escape')
      await page.locator('.error-queue').getByText('Sign-in was cancelled.').waitFor()
      await name.waitFor({ state: 'detached' })
      expect(server.received).toEqual([])

      await idle(page)
      await menu(MenuChannels.fetch)
      await name.getByLabel('User name').fill('alice')
      await page.keyboard.press('Enter')
      const password = page.getByRole('dialog', { name: `Password or token for ${server.host}` })
      await password.getByLabel('Password or token').fill('s3cret')
      await page.keyboard.press('Enter')
      await expect.poll(() => git(repo, 'branch', '-r'), { timeout: 15_000 }).toContain('origin/main')
      await idle(page)
      expect(await page.locator('.error-queue').count()).toBe(0)
      expect(server.received).toEqual(['alice:s3cret'])
      expect(readFileSync(join(profile, 'logs', 'git-manager.log'), 'utf8')).not.toMatch(/s3cret|alice|Password for/)
    } finally {
      await server.close()
    }
  })

  it('runs commands of the application menu, but none that needs the window behind a dialog', async () => {
    const { app, page, menu } = await launchApp({ repos: [await coffeeRepo()] })
    await rows(page).first().waitFor()
    await menu(MenuChannels.viewChanges)
    await page.getByRole('heading', { name: 'Working tree clean' }).waitFor()
    await menu(MenuChannels.viewHistory)
    await rows(page).first().waitFor()
    await menu(MenuChannels.toggleSidebar)
    await page.locator('.sidebar.collapsed').waitFor()

    await menu(MenuChannels.about)
    await page.getByRole('dialog').waitFor()
    const canCreateBranch = (): Promise<boolean | undefined> =>
      app.evaluate(({ Menu }, id) => Menu.getApplicationMenu()?.getMenuItemById(id)?.enabled, MenuChannels.createBranch)
    await expect.poll(canCreateBranch).toBe(false)
    await page.keyboard.press('Escape')
    await expect.poll(canCreateBranch).toBe(true)
  })
})
