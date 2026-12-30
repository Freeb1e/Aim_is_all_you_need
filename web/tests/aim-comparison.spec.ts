import { expect, test, type Page } from '@playwright/test'
import type { Duel, Player, ShakePhase } from '../src/types'

const players = ['Alpha', 'Bravo'].map((name, squad): Player => ({
  id: `7656119800000000${squad}`,
  name,
  squad,
  rounds: 20,
  kills: 12,
  deaths: 10,
  heads: 4,
  shots: 100,
  gunDamage: 1400,
}))
const matches = ['训练赛一', '训练赛二'].map((label, i) => ({
  id: `aimShared${i + 1}`,
  label,
  filename: `shared-${i}.dem`,
  map: 'de_mirage',
  source: 'perfect',
  modified: Date.UTC(2025, 0, i + 1),
  players,
  teams: ['Alpha 队', 'Bravo 队'],
  score: [13, 7],
  rounds: [],
  mapMatch: true,
}))

function duels(game: number, side: number) {
  // Uneven match sizes distinguish pooling four observations from averaging two match summaries.
  const rows = (game === 0 ? [0] : [1, 2, 3]).map((i): Partial<Duel> => {
    const hit = side === 0 ? i === 0 : i !== 0
    return {
      id: `duel-${i}`,
      round: i + 1,
      weapon: i < 2 ? 'AK-47' : 'M4A1-S',
      distance: [400, 900, 450, 1400][i],
      side: i % 2 === 0 ? 'CT' : 'T',
      front: 'exchange',
      held: i === 0,
      fast: i > 0,
      timed: true,
      ignored: false,
      confidence: 'high',
      flags: [],
      shots: [`shot-${i}`],
      firstHit: hit,
      hitShots: hit ? 1 : 0,
      startError: (side === 0 ? [1, 2, 4, 8] : [3, 5, 7, 11])[i],
      // The two medians differ by 0.2 ms, below the displayed precision.
      startMs: (side === 0 ? [104, 120, 120, 460] : [30, 115, 125.4, 177])[i],
      acquireMs: side === 0 ? null : 150,
      firstSpeed: side === 0 ? 10 : 50,
      triggerMs: side === 0 ? -100 : 100,
      fireMs: side === 0 ? 230 : 210,
    }
  })
  const excluded = { ...rows[0], startError: 900, firstHit: true, shots: ['excluded-shot'] }
  return [...rows, { ...excluded, id: 'ignored', ignored: true }, { ...excluded, id: 'untimed', timed: false }]
}

function phase(value: boolean | string, start: number, end: number, changeOfDirection = false): ShakePhase {
  return {
    abnormal: typeof value === 'boolean' ? value : null,
    reason: typeof value === 'string' ? value : null,
    amplitude: typeof value === 'string' ? null : value ? 0.12 : 0.03,
    reversalsPerSecond: typeof value === 'string' ? null : value ? 16 : 2,
    changeOfDirection,
    start,
    end,
  }
}

function shakeGroups(game: number, side: number) {
  // One tap, one first-only exclusion and one spray-only exclusion for Alpha.
  const first = side === 0 ? [true, false, '可见时间不足', false] : [false, true, true, false]
  const spray = side === 0 ? ['受击干扰', true, false, null] : [false, '转火', '目标丢失或遮挡', null]
  return (game === 0 ? [0] : [1, 2, 3]).map((i) => {
    const start = 1000 * (i + 1)
    const burst = spray[i]
    return {
      id: `group-${i}`,
      round: i + 1,
      weapon: i < 2 ? 'AK-47' : 'M4A1-S',
      side: i % 2 === 0 ? 'CT' : 'T',
      distance: 400,
      count: burst === null ? 1 : 3,
      transfer: burst === '转火',
      start,
      end: burst === null ? start : start + 13,
      points: [{ id: `shot-${i}` }],
      shake: {
        first: phase(first[i], start - 9, start, i === 2),
        spray: burst === null ? null : phase(burst, start, start + 13, i === 0),
      },
    }
  })
}

async function openComparison(page: Page, { missing = false, withShake = false } = {}) {
  const posts: string[] = []
  await page.route('**/api/library', (route) => route.fulfill({ json: { matches, samples: [], hasMap: true } }))
  await page.route('**/api/report/**', (route) => {
    const url = new URL(route.request().url())
    const [mid, pid] = url.pathname.split('/').slice(3)
    const game = matches.findIndex((m) => m.id === mid)
    const side = players.findIndex((p) => p.id === pid)
    if (game < 0 || side < 0) return route.fulfill({ status: 404 })
    if (route.request().method() === 'POST') {
      posts.push(`${mid}/${pid}`)
      return route.fulfill({ json: { state: 'done', fraction: 1, id: 'generated' } })
    }
    if (missing && !posts.length && game === 1 && side === 1)
      return route.fulfill({ status: 202, json: { cached: false } })
    return route.fulfill({
      json: {
        mid,
        pid,
        aspect: url.searchParams.get('aspect'),
        ignoreMap: false,
        summary: {},
        duels: duels(game, side),
        groups: withShake ? shakeGroups(game, side) : [],
        windows: [],
        rounds: [],
      },
    })
  })
  await page.goto('/?page=comparison')
  const table = page.getByRole('region', { name: '瞄准对比结果' })
  const cells = (metric: string) => table.getByRole('row').filter({ hasText: metric }).getByRole('cell')
  return { cells, posts }
}

test('pools aim samples and colors each side by metric direction after filtering', async ({ page }) => {
  const { cells, posts } = await openComparison(page)
  const error = cells('预瞄偏差')
  const accuracy = cells('首发命中率')
  await expect(error.nth(0)).toContainText('3.00°')
  await expect(error.nth(1)).toContainText('6.00°')
  await expect(accuracy.nth(0)).toContainText('25.0%')
  await expect(accuracy.nth(1)).toContainText('75.0%')
  await expect(error.nth(0)).toHaveAttribute('data-result', 'win')
  await expect(error.nth(1)).toHaveAttribute('data-result', 'loss')
  await expect(accuracy.nth(0)).toHaveAttribute('data-result', 'loss')
  await expect(accuracy.nth(1)).toHaveAttribute('data-result', 'win')
  const winColor = await error.nth(0).evaluate((el) => getComputedStyle(el).color)
  const lossColor = await error.nth(1).evaluate((el) => getComputedStyle(el).color)
  expect(winColor).not.toEqual(lossColor)
  await expect(accuracy.nth(0)).toHaveCSS('color', lossColor)
  await expect(accuracy.nth(1)).toHaveCSS('color', winColor)

  await expect(cells('启动延迟').nth(0)).toHaveAttribute('data-result', 'tie')
  await expect(cells('启动延迟').nth(1)).toHaveAttribute('data-result', 'tie')
  await expect(cells('定位耗时').nth(0)).toContainText('—')
  await expect(cells('定位耗时').nth(0)).toHaveAttribute('data-result', 'missing')
  await expect(cells('定位耗时').nth(1)).toHaveAttribute('data-result', 'missing')
  await expect(cells('首发移动速度').nth(0)).toHaveAttribute('data-result', 'neutral')

  const gun = page.getByRole('button', { name: '武器', exact: true })
  await gun.click()
  await page.getByRole('checkbox', { name: 'AK-47', exact: true }).check()
  await page.keyboard.press('Escape')
  await expect(error.nth(0)).toContainText('1.50°')
  await expect(accuracy.nth(0)).toHaveAttribute('data-result', 'tie')
  const distance = page.getByRole('combobox', { name: '距离', exact: true })
  await distance.selectOption('near')
  await expect(accuracy.nth(0)).toContainText('100.0%')
  await expect(accuracy.nth(1)).toContainText('0.0%')
  await expect(accuracy.nth(0)).toHaveAttribute('data-result', 'win')
  await gun.click()
  await page.getByRole('button', { name: '全部武器', exact: true }).click()
  await page.keyboard.press('Escape')
  await distance.selectOption('')
  await page.getByRole('combobox', { name: '阵营', exact: true }).selectOption('CT')
  await expect(error.nth(0)).toContainText('2.50°')
  await page.getByRole('combobox', { name: '交火情境', exact: true }).selectOption('hold')
  await expect(error.nth(0)).toContainText('1.00°')
  await page.getByRole('button', { name: '交换选手', exact: true }).click()
  await expect(error.nth(0)).toHaveAttribute('data-result', 'loss')
  await expect(error.nth(1)).toHaveAttribute('data-result', 'win')
  expect(posts).toEqual([])
})

test('only analyzes missing aim reports on explicit request', async ({ page }) => {
  const { cells, posts } = await openComparison(page, { missing: true })
  const build = page.getByRole('button', { name: '生成瞄准对比', exact: true })
  await expect(build).toBeEnabled()
  expect(posts).toEqual([])
  await build.click()
  await expect(cells('首发命中率').nth(1)).toContainText('75.0%')
  expect(posts).toEqual([matches[1].id + '/' + players[1].id])
  await page.getByRole('checkbox', { name: '纳入 训练赛二' }).uncheck()
  await expect(cells('首发命中率').nth(0)).toContainText('100.0%')
  await expect(cells('首发命中率').nth(1)).toContainText('0.0%')
  await expect(cells('首发命中率').nth(0)).toHaveAttribute('data-result', 'win')
})

test('pools first-shot and spray shake independently and exposes excluded samples per match', async ({
  page,
}) => {
  const { cells } = await openComparison(page, { withShake: true })
  await page.getByRole('button', { name: '只看手抖因子' }).click()
  const first = cells('首发手抖因子')
  const spray = cells('连射手抖因子')
  await expect(first).toContainText(['33.3%', '50.0%'])
  await expect(first.first()).toContainText('异常 1 / 3')
  await expect(first.first()).toContainText('排除 1')
  await expect(spray).toContainText(['50.0%', '0.0%'])
  await expect(spray.first()).toContainText('异常 1 / 2')
  await expect(spray.first()).toContainText('排除 1')
  await expect(spray.nth(1)).toContainText('排除 2')
  await expect(spray.first()).toHaveAttribute('data-result', 'neutral')

  await page.getByRole('button', { name: '首发手抖因子', exact: true }).click()
  const detail = page.getByRole('dialog')
  const alpha = (match: string) => detail.getByRole('row').filter({ hasText: match }).getByRole('cell').first()
  await expect(alpha('训练赛一')).toContainText('100.0%')
  await expect(alpha('训练赛二')).toContainText('可见时间不足 × 1')
  await expect(alpha('训练赛二')).toContainText('急停变向 1 · 其中排除 1')
  await expect(detail).not.toContainText('受击干扰 ×')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '连射手抖因子', exact: true }).click()
  await expect(alpha('训练赛一')).toContainText('受击干扰 × 1')
  await expect(alpha('训练赛二')).toContainText('50.0%')
  await expect(detail).not.toContainText('可见时间不足 ×')
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: '武器', exact: true }).click()
  await page.getByRole('checkbox', { name: 'M4A1-S', exact: true }).check()
  await page.keyboard.press('Escape')
  await expect(first).toContainText(['0.0%', '50.0%'])
  await expect(spray.first()).toContainText('0.0%')
  await expect(spray.nth(1)).toContainText('—')
  await expect(spray.nth(1)).toContainText('异常 0 / 0')
  await expect(spray.nth(1)).toContainText('排除 1')
  await expect(spray.nth(1)).toHaveAttribute('data-result', 'missing')
})
