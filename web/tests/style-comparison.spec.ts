import { expect, test, type Page } from '@playwright/test'
import type { Duel, Player } from '../src/types'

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

const matches = ['周一训练赛', '周二训练赛'].map((label, i) => ({
  id: `styleMatch${i}`,
  label,
  filename: `style-${i}.dem`,
  map: 'de_mirage',
  source: 'perfect',
  modified: Date.UTC(2025, 0, i + 1),
  players,
  teams: ['Alpha 队', 'Bravo 队'],
  score: [13, 7],
  rounds: [],
  mapMatch: true,
}))

function duel(round: number, weapon: string, mode: string, extra: Partial<Duel> = {}): Partial<Duel> {
  const id = `${round}-${mode}`
  return {
    id,
    round,
    weapon,
    mode,
    side: round <= 12 ? 'CT' : 'T',
    distance: 600,
    timed: true,
    ignored: false,
    shots: [id],
    firstHit: mode === 'hold' || mode === 'flick',
    flags: [],
    ...extra,
  }
}

const alpha = [
  [duel(1, 'Glock-18', 'hold'), duel(5, 'Glock-18', 'transfer')],
  [
    duel(13, 'USP-S', 'preaim'),
    duel(2, 'AK-47', 'holdFlick'),
    duel(3, 'M4A1-S', 'flick'),
    duel(12, 'AK-47', 'adjust'),
    duel(14, 'MP9', 'track'),
    duel(15, 'AK-47', 'prefire'),
    duel(16, 'AK-47', 'unknown'),
    duel(17, 'AK-47', 'hold', { ignored: true }),
    duel(18, 'AK-47', 'hold', { timed: false }),
    duel(19, 'AK-47', 'hold', { shots: [] }),
  ],
]
const bravo = [[duel(3, 'AK-47', 'adjust')], [duel(13, 'USP-S', 'transfer')]]

async function mockReports(page: Page, maps: string[] = []) {
  const games = matches.map((m, i) => ({
    ...m,
    map: maps[i] ?? m.map,
    rawCounts: { player_hurt: 100 },
    interval: 1 / 64,
    step: 2,
    rounds: [{ number: 1, start: 1, end: 1000, score: [1, 0] }],
  }))
  await page.route('**/api/library', (route) =>
    route.fulfill({ json: { matches: games, samples: [], hasMap: true } }),
  )
  await page.route('**/api/report/**', (route) => {
    const url = new URL(route.request().url())
    const [mid, pid] = url.pathname.split('/').slice(3)
    const game = matches.findIndex((m) => m.id === mid)
    const side = players.findIndex((p) => p.id === pid)
    if (game < 0 || side < 0) return route.fulfill({ status: 404 })
    return route.fulfill({
      json: {
        mid,
        pid,
        aspect: url.searchParams.get('aspect'),
        ignoreMap: false,
        summary: {},
        duels: [alpha, bravo][side][game].map((d) => ({
          eventTicks: {},
          target: players[1 - side].id,
          start: 100,
          end: 210,
          focus: 160,
          outcome: 'kill',
          ...d,
        })),
        groups: [],
        windows: [],
        rounds: [],
      },
    })
  })
}

test('pools fire styles per player and combines selected weapons with pistol rounds', async ({ page }) => {
  await mockReports(page)
  await page.goto('/?page=comparison')
  const chart = page.getByRole('region', { name: '交火风格占比' })
  const row = (i: number) => chart.locator(`[data-player="${players[i].id}"]`)
  const segment = (style: string, i = 0) => row(i).locator(`[data-style="${style}"]`)
  const weapon = page.getByRole('button', { name: '武器' })
  const pistol = page.getByRole('checkbox', { name: '仅手枪局', exact: true })
  const hit = page.getByRole('row').filter({ hasText: '首发命中率' }).getByRole('cell').first()
  await expect(pistol).not.toBeChecked()
  await expect(chart.locator('[data-player]')).toHaveCount(2)
  await expect(row(0)).toContainText(/已判定\D*8/)
  await expect(row(0)).toContainText(/未判定\D*1/)
  // Eight classified opening shots across two matches. Unknowns stay out of the denominator.
  await expect(segment('preaim')).toHaveAttribute('title', /25\.0%/)
  await expect(segment('flick')).toHaveAttribute('title', /25\.0%/)
  for (const style of ['adjust', 'track', 'transfer', 'prefire']) {
    await expect(segment(style)).toHaveAttribute('title', /12\.5%/)
  }
  await expect(segment('adjust', 1)).toHaveAttribute('title', /50\.0%/)

  await weapon.click()
  await page.getByRole('checkbox', { name: 'AK-47', exact: true }).check()
  await expect(segment('flick')).toHaveAttribute('title', /33\.3%/)
  await page.getByRole('checkbox', { name: 'M4A1-S', exact: true }).check()
  await expect(segment('flick')).toHaveAttribute('title', /50\.0%/)
  await expect(hit).toContainText('20.0%')
  await page.getByRole('button', { name: '全部武器', exact: true }).click()
  await expect(segment('preaim')).toHaveAttribute('title', /25\.0%/)
  await page.getByRole('button', { name: '手枪', exact: true }).click()
  await expect(segment('preaim')).toHaveAttribute('title', /66\.7%/)
  await page.keyboard.press('Escape')

  // Glock in round 5 counts as a pistol weapon, but only rounds 1 and 13 are pistol rounds.
  await pistol.check()
  await expect(segment('preaim')).toHaveAttribute('title', /100\.0%/)
  await expect(segment('transfer', 1)).toHaveAttribute('title', /100\.0%/)
  await expect(hit).toContainText('50.0%')
  await weapon.click()
  await page.getByRole('button', { name: '长枪', exact: true }).click()
  await expect(row(0)).toContainText('暂无可计时')
  await expect(row(1)).toContainText('暂无可计时')
  await page.keyboard.press('Escape')
  await pistol.uncheck()
  await expect(segment('flick')).toHaveAttribute('title', /50\.0%/)
  await page.getByRole('button', { name: '重置条件', exact: true }).click()
  await expect(pistol).not.toBeChecked()
  await expect(segment('preaim')).toHaveAttribute('title', /25\.0%/)
})

test('analysis-only maps open reports, locate samples by tick and pool styles without loading Mirage', async ({
  page,
}) => {
  const unexpected: string[] = []
  await page.route('**/api/**', (route) => {
    unexpected.push(route.request().url())
    return route.abort()
  })
  await mockReports(page, ['de_cache', 'de_nuke'])
  await page.goto('/')
  const chart = page.getByRole('region', { name: '交火风格占比' })
  const replay = page.getByRole('button', { name: '交火复盘', exact: true })
  await expect(chart).toBeVisible()
  await expect(page.locator('.map-title')).toContainText('Cache')
  await expect(replay).toBeDisabled()
  await page.locator('.wide-row').first().click()
  const sample = page.getByRole('dialog')
  await expect(sample).toContainText('Tick 160')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '切换比赛' }).click()
  await page.locator('.match-list').getByRole('button').filter({ hasText: 'Nuke' }).click()
  await expect(page.locator('.map-title')).toContainText('Nuke')
  await expect(replay).toBeDisabled()
  await expect(chart).toBeVisible()
  await page.getByRole('button', { name: '选手对比', exact: true }).click()
  await expect(chart.locator('[data-player]')).toHaveCount(2)
  await expect(chart.locator('[data-player]').first().locator('[data-style="preaim"]')).toHaveAttribute(
    'title',
    /25\.0%/,
  )
  expect(unexpected).toEqual([])
})
