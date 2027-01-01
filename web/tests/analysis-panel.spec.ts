import { expect, test, type Page } from '@playwright/test'

const player = (id: string, name: string, squad: number) => ({ id, name, squad, rounds: 20 })
const matches = [
  {
    teams: ['Team Spirit', 'Natus Vincere'],
    players: [player('1', 'Alpha', 0), player('2', 'Bravo', 1), player('3', 'Charlie', 1)],
  },
  {
    teams: ['Spirit', 'NAVI'],
    players: [player('1', 'Ace', 1), player('2', 'Bravo', 1), player('4', 'Delta', 0)],
  },
].map((data, i) => ({
  ...data,
  id: 'map' + i,
  label: data.teams.join(' vs '),
  filename: 'match-' + i + '.dem',
  source: 'hltv',
  map: 'de_mirage',
  modified: Date.UTC(2026, 0, i + 1),
  created: new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
  size: 120000000,
  rounds: [],
  score: [13, 7],
}))

const coverage = {
  map0: { eventId: '101', event: 'Winter Cup', ready: { '16:9': ['1', '2'], '4:3': ['2'] } },
  map1: { eventId: '102', event: 'Summer Cup', ready: { '16:9': ['2'], '4:3': [] } },
}

async function panel(page: Page) {
  const starts: unknown[] = []
  const actions: unknown[] = []
  const queue = {
    id: '',
    name: '',
    mode: 'idle',
    state: 'empty',
    total: 0,
    done: 0,
    failed: 0,
    failures: [],
    current: null,
    message: '',
  }
  await page.route('**/api/**', (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (path === '/api/library') return route.fulfill({ json: { matches, samples: [], hasMap: true } })
    if (path === '/api/analysis/coverage') return route.fulfill({ json: coverage })
    if (path !== '/api/analysis/queue') return route.fulfill({ status: 404 })
    if (req.method() === 'POST') {
      const body = req.postDataJSON()
      starts.push(body)
      Object.assign(queue, {
        id: 'q1',
        name: body.name,
        mode: body.mode,
        state: 'running',
        total: body.targets.length,
      })
    }
    if (req.method() === 'PUT') {
      const body = req.postDataJSON()
      actions.push(body)
      queue.state = body.action === 'pause' ? 'paused' : body.action === 'resume' ? 'running' : 'cancelled'
    }
    return route.fulfill({ json: queue })
  })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const toggle = (group: string, name: string) =>
    page.getByRole('group', { name: group }).getByRole('button', { name, exact: true }).click()
  await page.goto('/?page=library')
  await button('分析控制板').click()
  await expect(page.getByRole('heading', { level: 1, name: '后台分析' })).toBeVisible()
  return { button, toggle, starts, actions, start: button('开始后台分析') }
}

test('player scope searches former names, skips ready reports and pauses or resumes the same queue', async ({
  page,
}) => {
  const { button, start, starts, actions } = await panel(page)
  await button('选择 Bravo').click()
  await expect(start).toBeDisabled()
  await page.getByLabel('搜索分析对象').fill('Alpha')
  await button('选择 Ace').click()
  await start.click()
  await expect
    .poll(() => starts)
    .toEqual([
      { name: expect.any(String), mode: 'idle', aspects: ['16:9'], targets: [{ mid: 'map1', pids: ['1'] }] },
    ])
  await button('暂停').click()
  await button('继续').click()
  await expect(button('暂停')).toBeVisible()
  expect(actions).toEqual([
    { action: 'pause', id: 'q1' },
    { action: 'resume', id: 'q1' },
  ])
})

test('team scope uses the roster from each match, including name variants and transfers', async ({ page }) => {
  const { button, toggle, start, starts } = await panel(page)
  await toggle('分析范围', '战队')
  await button('选择 NAVI').click()
  await start.click()
  await expect
    .poll(() => starts)
    .toEqual([
      expect.objectContaining({
        targets: expect.arrayContaining([
          { mid: 'map0', pids: ['3'] },
          { mid: 'map1', pids: ['1'] },
        ]),
      }),
    ])
})

test('event scope covers both aspects and fits a narrow viewport', async ({ page }) => {
  const { button, toggle, start, starts } = await panel(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await toggle('分析范围', '赛事')
  await button('选择 Winter Cup').click()
  await toggle('报告画幅', '双画幅')
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await start.click()
  await expect
    .poll(() => starts)
    .toEqual([
      expect.objectContaining({
        aspects: ['16:9', '4:3'],
        targets: [{ mid: 'map0', pids: ['1', '3'] }],
      }),
    ])
})

test('library filter and hand selection keep the report aspect and exclude completed players', async ({
  page,
}) => {
  const { button, start, starts } = await panel(page)
  await button('返回 Demo 库').click()
  await page.getByLabel('选手报告进度').selectOption({ label: '4:3 · 部分完成' })
  await expect(page.locator('.lib-item')).toHaveCount(1)
  await page.getByLabel('全选筛选结果').check()
  await button('分析已选').click()
  await expect(button('已选')).toHaveAttribute('aria-pressed', 'true')
  await expect(button('4:3')).toHaveAttribute('aria-pressed', 'true')
  await start.click()
  await expect
    .poll(() => starts)
    .toEqual([
      expect.objectContaining({
        aspects: ['4:3'],
        targets: [{ mid: 'map0', pids: ['1', '3'] }],
      }),
    ])
})
