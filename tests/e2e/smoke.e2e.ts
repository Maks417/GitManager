import { existsSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { Locator, Page } from 'playwright-core'
import { describe, expect, it } from 'vitest'
import { MenuChannels } from '@shared/ipc'
import { git, initRepo, mergeWithConflicts } from '../helpers/git-fixture'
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
