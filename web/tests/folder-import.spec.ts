import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const directory = 'PRODEMO'
const files = ['first.dem', 'backup/renamed.DEM', 'damaged.dem', 'last.dem'].map((relative, i) => ({
  relative,
  modified: 1770000000000 + i,
  size: i < 2 ? 8192 : 16384,
}))

async function openFolder(page: Page, cancel = false, parallelism?: 1 | 2) {
  const scans: unknown[] = []
  const uploads: string[] = []
  const requests: { relative: string; directory: string; source: string }[] = []
  const cancelled: string[] = []
  let reads = 0
  const matches = (cancel ? [files[0]] : [files[0], files[3]]).map((file, i) => ({
    id: 'match' + (i + 1),
    label: i ? '末场训练' : '首场训练',
    filename: file.relative,
    source: 'perfect',
    map: 'de_inferno',
    modified: file.modified,
    created: new Date(file.modified).toISOString(),
    size: file.size,
    teams: ['Alpha', 'Bravo'],
    players: [{ id: '123', name: 'Alpha' }],
    rounds: [],
    score: [13, 10],
    notes: '',
  }))
  await page.route('**/api/**', (route) => {
    const request = route.request()
    const { pathname: path, searchParams } = new URL(request.url())
    if (path === '/api/import' && request.method() === 'POST') {
      uploads.push(searchParams.get('filename')!)
      return route.fulfill({ json: { id: 'browser', kind: 'import', state: 'done', mid: 'match1', fraction: 1 } })
    }
    if (path === '/api/library') {
      reads++
      return route.fulfill({ json: { matches: reads === 1 ? [] : matches, samples: [], hasMap: true } })
    }
    if (path === '/api/import/folder/scan' && request.method() === 'POST') {
      scans.push(request.postDataJSON())
      return route.fulfill({ json: { files, skipped: 2, parallelism } })
    }
    if (path === '/api/import/folder' && request.method() === 'POST') {
      requests.push(request.postDataJSON())
      return route.fulfill({
        json: { id: 'item' + requests.length, kind: 'import', state: 'pending', fraction: 0, message: '排队' },
      })
    }
    if (path.startsWith('/api/jobs/')) {
      const id = path.split('/').at(-1)!
      const job = { id, kind: 'import', fraction: 1, message: '完成', state: 'done', mid: 'match1' }
      if (request.method() === 'DELETE') cancelled.push(id)
      if (cancel && (id === 'item2' || parallelism === 2)) {
        const state = cancelled.includes(id) ? 'cancelled' : 'working'
        return route.fulfill({
          json: { ...job, state, message: state === 'working' ? '正在解析副本' : '已取消' },
        })
      }
      if (id === 'item2') return route.fulfill({ json: { ...job, duplicate: true } })
      if (id === 'item3') {
        return route.fulfill({ json: { ...job, state: 'error', message: '录像损坏' } })
      }
      return route.fulfill({ json: { ...job, mid: id === 'item4' ? 'match2' : 'match1' } })
    }
    return route.fulfill({ status: 404, json: { detail: '未模拟的请求' } })
  })
  await page.goto('/?page=library')
  await expect(page.getByRole('heading', { name: 'Demo 库', level: 1 })).toBeVisible()
  await page.getByRole('button', { name: '导入 Demo', exact: true }).click()
  const dialog = page.getByRole('dialog')
  const button = (name: string) => dialog.getByRole('button', { name, exact: true })
  await button('目录批量导入').click()
  await dialog.getByRole('textbox', { name: '目录路径' }).fill(directory)
  await expect(dialog.getByRole('checkbox', { name: '包含子目录' })).toBeChecked()
  await button('扫描目录').click()
  await expect(dialog).toContainText('4 份 Demo')
  await expect(dialog).toContainText('已忽略 2 个文件')
  expect(scans).toEqual([{ directory, recursive: true }])
  expect(requests).toHaveLength(0)
  return { dialog, button, requests, uploads, cancelled, reads: () => reads }
}

test('folder import skips duplicate demos, continues past parser errors and refreshes the library', async ({
  page,
}) => {
  const { dialog, button, requests, reads } = await openFolder(page)
  const before = reads()
  await button('开始导入').click()
  await expect(dialog).toContainText('新增 2 · 重复 1 · 失败 1')
  await expect(dialog.getByRole('listitem').filter({ hasText: 'damaged.dem' })).toContainText('录像损坏')
  expect(requests).toEqual(files.map((file) => ({ ...file, directory, source: 'auto' })))
  await button('查看 Demo 库').click()
  await expect(page.getByRole('checkbox', { name: '选择 首场训练' })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: '选择 末场训练' })).toBeVisible()
  expect(reads()).toBeGreaterThan(before)
})

test('cancelling the active demo keeps completed imports and stops submitting the remaining queue', async ({
  page,
}) => {
  const { dialog, button, requests, cancelled } = await openFolder(page, true)
  await button('开始导入').click()
  await expect(dialog).toContainText('正在解析副本')
  await button('取消').click()
  await expect(button('查看 Demo 库')).toBeEnabled()
  await expect(dialog.getByRole('status')).toContainText('已取消')
  await expect(dialog).toContainText('新增 1')
  expect(cancelled).toEqual(['item2'])
  expect(requests.map((r) => r.relative)).toEqual(files.slice(0, 2).map((f) => f.relative))
})

test('two import slots refill independently and keep results in selection order', async ({ page }) => {
  const { dialog, button, requests } = await openFolder(page, false, 2)
  const waiting = new Set(['item1', 'item2'])
  await page.route('**/api/jobs/*', (route) => {
    const id = route.request().url().split('/').at(-1)!
    if (!waiting.has(id)) return route.fallback()
    return route.fulfill({
      json: { id, kind: 'import', state: 'working', message: '处理中 ' + id, fraction: 0.5 },
    })
  })
  await button('开始导入').click()
  await expect(dialog).toContainText('处理中 item1')
  await expect(dialog).toContainText('处理中 item2')
  expect(requests).toHaveLength(2)
  waiting.delete('item2')
  await expect(dialog).toContainText('新增 1 · 重复 1 · 失败 1')
  expect(requests).toEqual(files.map((file) => ({ ...file, directory, source: 'auto' })))
  waiting.clear()
  await expect(button('查看 Demo 库')).toBeEnabled()
  await expect(dialog.getByRole('listitem')).toContainText(files.map((file) => file.relative))
})

test('cancelling two slots also stops a job whose ID arrives late', async ({ page }) => {
  const { dialog, button, requests, cancelled } = await openFolder(page, true, 2)
  let release!: () => void
  const delayed = new Promise<void>((resolve) => (release = resolve))
  await page.route('**/api/import/folder', async (route) => {
    if (route.request().postDataJSON().relative === files[1].relative) await delayed
    await route.fallback()
  })
  await button('开始导入').click()
  await expect(dialog).toContainText('正在解析副本')
  await expect(dialog).toContainText(files[1].relative)
  await button('取消').click()
  await expect.poll(() => cancelled).toEqual(['item1'])
  release()
  await expect(button('查看 Demo 库')).toBeEnabled()
  expect(cancelled).toEqual(['item1', 'item2'])
  expect(requests).toHaveLength(2)
  await expect(dialog).toContainText('已处理 0 / 4 份')
})

test('folder picker filters non-demos and respects the subdirectory toggle before uploading', async ({
  page,
}, info) => {
  const { dialog, button, uploads, requests } = await openFolder(page)
  const root = info.outputPath('picked')
  await mkdir(join(root, 'nested'), { recursive: true })
  for (const relative of ['main.DEM', 'nested/second.dem', 'ignore.rar']) {
    await writeFile(join(root, relative), Buffer.alloc(4096))
  }
  await dialog.locator('input[webkitdirectory]').setInputFiles(root)
  await expect(dialog).toContainText('2 份 Demo')
  await expect(dialog).toContainText('已忽略 1 个文件')
  await dialog.getByRole('checkbox', { name: '包含子目录' }).uncheck()
  await expect(dialog).toContainText('1 份 Demo')
  await expect(dialog).not.toContainText('second.dem')
  await button('开始导入').click()
  await expect(button('查看 Demo 库')).toBeEnabled()
  expect(uploads).toEqual(['main.DEM'])
  expect(requests).toHaveLength(0)
})

test('library exposes the folder importer directly and accepts a link to the dialog', async ({ page }) => {
  await page.route('**/api/library', (route) => route.fulfill({ json: { matches: [], samples: [], hasMap: true } }))
  await page.goto('/?page=library')
  await page.getByRole('main').getByRole('button', { name: '目录批量导入' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: '目录批量导入' })).toBeVisible()
  await expect(dialog.getByLabel('目录路径')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await page.goto('/?page=library&import=folder')
  await expect(dialog.getByLabel('目录路径')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Demo 库', level: 1 })).toBeVisible()
  await expect(dialog).toBeHidden()
})

test('the Start.cmd landing page has a visible folder shortcut', async ({ page }) => {
  await page.route('**/api/library', (route) => route.fulfill({ json: { matches: [], samples: [], hasMap: true } }))
  await page.goto('/?ui=123')
  const shortcut = page.locator('.top-actions').getByRole('button', { name: '目录批量导入', exact: true })
  for (const width of [1440, 1280, 1024, 860, 390]) {
    await page.setViewportSize({ width, height: 820 })
    await expect(shortcut).toBeInViewport({ ratio: 1 })
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  }
  await shortcut.click()
  await expect(page.getByRole('dialog').getByLabel('目录路径')).toBeVisible()
})
