import { expect, test, type Locator, type Page } from '@playwright/test'
import type { Duel, Player } from '../src/types'

const players = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'].map((name, i): Player => ({
  id: `7656119800000000${i}`,
  name,
  squad: 0,
  rounds: 20,
  kills: 12,
  deaths: 10,
  heads: 4,
  shots: 100,
  gunDamage: 1400,
  damage: 1200 + 100 * i,
}))

const matches = ['五人训练赛', '四人训练赛'].map((label, i) => ({
  id: `party${i}`,
  label,
  filename: `party-${i}.dem`,
  map: 'de_mirage',
  source: 'perfect',
  modified: Date.UTC(2025, 0, i + 1),
  size: 124000000,
  rawCounts: { weapon_fire: 500, player_death: 76 },
  players: players.slice(0, 5 - i),
  teams: ['Alpha 队', '对手'],
  score: [13, 7],
  rounds: [
    { number: 1, start: 1024, end: 7424, winner: 'CT', ctSquad: 0, reason: 'time', score: [1, 0], duration: 100 },
  ],
  mapMatch: true,
}))

async function openComparison(page: Page, { missingReport = false, library = matches } = {}) {
  await page.route('**/api/library', (route) =>
    route.fulfill({ json: { matches: library, samples: [], hasMap: true } }),
  )
  await page.route('**/api/report/**', (route) => {
    const url = new URL(route.request().url())
    const [mid, pid] = url.pathname.split('/').slice(3)
    const match = library.find((m) => m.id === mid)
    const index = players.findIndex((p) => p.id === pid)
    if (!match?.players.some((p) => p.id === pid)) return route.fulfill({ status: 404 })
    if (missingReport && mid === matches[1].id && pid === players[3].id) {
      return route.fulfill({ status: 202, json: { cached: false } })
    }
    const duel: Partial<Duel> = {
      id: 'opening',
      round: 1,
      weapon: 'AK-47',
      distance: 400,
      side: 'CT',
      front: 'exchange',
      timed: true,
      ignored: false,
      confidence: 'high',
      flags: [],
      shots: ['shot'],
      hitShots: index >= 2 ? 1 : 0,
      startError: mid === matches[1].id ? 11 : [1, 1, 3, 5, 5][index],
      firstHit: index >= 2,
      acquireMs: index === 2 ? null : 150,
    }
    return route.fulfill({
      json: {
        mid,
        pid,
        aspect: url.searchParams.get('aspect'),
        ignoreMap: false,
        summary: {},
        duels: [duel],
        groups: [],
        windows: [],
        rounds: [],
      },
    })
  })
  await page.goto('/?page=comparison')
}

function cells(table: Locator, name: string) {
  return table
    .getByRole('row')
    .filter({ has: table.page().getByRole('rowheader', { name, exact: true }) })
    .getByRole('cell')
}

test('compares a full party, keeps shared samples aligned and remembers the lineup', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  await openComparison(page)
  const picker = (slot: string) => page.getByRole('combobox', { name: `选手 ${slot}`, exact: true })
  const add = page.getByRole('button', { name: '添加选手', exact: true })
  const four = page.getByRole('checkbox', { name: '纳入 四人训练赛' })
  const aim = page.getByRole('table', { name: '同条件瞄准指标' })
  const combat = page.getByRole('region', { name: '数据对比', exact: true })
  await expect(picker('A')).toHaveValue(players[0].name)
  await expect(picker('B')).toHaveValue(players[1].name)
  await expect(four).toBeChecked()
  for (const slot of ['C', 'D', 'E']) {
    await add.click()
    await expect(picker(slot)).toHaveValue(/.+/)
  }
  await expect(add).not.toBeEnabled()
  const names = await Promise.all([...'ABCDE'].map((slot) => picker(slot).inputValue()))
  expect([...names].sort()).toEqual(players.map((p) => p.name))
  await picker('C').click()
  await expect(page.getByRole('listbox')).toBeVisible()
  await expect(page.getByRole('option', { name: /Alpha|Bravo/ })).toHaveCount(0)
  await picker('C').press('Escape')

  await expect(four).toHaveCount(0)
  await expect(page.getByRole('checkbox', { name: '纳入 五人训练赛' })).toBeChecked()
  const error = cells(aim, '预瞄偏差')
  await expect(error).toHaveCount(5)
  await expect(cells(combat, 'ADR')).toHaveCount(5)
  for (const [i, name] of names.entries()) {
    const index = players.findIndex((p) => p.name === name)
    for (const table of [aim, combat]) {
      await expect(table.getByRole('columnheader', { name: new RegExp(name) })).toBeVisible()
    }
    await expect(error.nth(i)).toHaveAttribute('data-result', ['win', 'win', 'mid', 'loss', 'loss'][index])
    await expect(cells(aim, '首发命中率').nth(i)).toHaveAttribute('data-result', index < 2 ? 'loss' : 'win')
    await expect(cells(aim, '定位耗时').nth(i)).toHaveAttribute('data-result', index === 2 ? 'missing' : 'tie')
    await expect(cells(combat, 'ADR').nth(i)).toContainText((60 + index * 5).toFixed(1))
  }
  expect((await page.locator('main.player-comparison').boundingBox())!.width).toBeGreaterThan(1600)

  const results = page.getByRole('region', { name: '瞄准对比结果' })
  await expect(results.getByRole('table')).toHaveCount(2)
  const second = results.getByRole('table').last()
  await expect(second.getByRole('columnheader')).toHaveCount(6)
  expect((await second.boundingBox())!.x).toBeGreaterThan((await aim.boundingBox())!.x)
  await aim.getByRole('button', { name: '预瞄偏差', exact: true }).click()
  const detail = page.getByRole('dialog')
  await expect(detail.getByRole('columnheader')).toHaveCount(6)
  await expect(detail.getByRole('cell')).toHaveCount(5)
  await page.keyboard.press('Escape')
  await expect(detail).toHaveCount(0)
  await page.getByRole('button', { name: '各自对局', exact: true }).click()
  await expect(four).toBeChecked()
  await expect(error.first()).toContainText('6.00°')

  await page.reload()
  for (const [i, slot] of [...'ABCDE'].entries()) await expect(picker(slot)).toHaveValue(names[i])
  await page.setViewportSize({ width: 360, height: 800 })
  await expect(aim).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
  await page.getByRole('button', { name: '移除选手 C', exact: true }).click()
  await expect(picker('E')).toHaveCount(0)
  await expect(picker('C')).toHaveValue(names[3])
  await expect(cells(aim, '预瞄偏差')).toHaveCount(4)
  await expect(add).toBeEnabled()
})

test('requires every selected player’s report before pooling a shared match', async ({ page }) => {
  await page.addInitScript(
    (ids) => {
      localStorage.setItem('aim.comparison.players', JSON.stringify(ids))
    },
    players.slice(0, 4).map((p) => p.id),
  )
  await openComparison(page, { missingReport: true })
  await expect(page.getByRole('checkbox', { name: '纳入 四人训练赛' })).toBeChecked()
  await expect(page.getByRole('button', { name: '生成瞄准对比' })).toBeEnabled()
  const error = cells(page.getByRole('table', { name: '同条件瞄准指标' }), '预瞄偏差')
  await expect(error).toContainText(['1.00°', '1.00°', '3.00°', '5.00°'])
  await page.getByRole('button', { name: '各自对局', exact: true }).click()
  await expect(error).toContainText(['6.00°', '6.00°', '7.00°', '5.00°'])
})

test('counts duplicate imports once but keeps same-size demos with different round starts', async ({ page }) => {
  const original = matches[0]
  const copy = {
    ...original,
    id: 'copiedDemo',
    modified: original.modified + 60000,
    rawCounts: { ...original.rawCounts, bomb_defused: 3 },
  }
  const distinct = {
    ...original,
    id: matches[1].id,
    rounds: [{ ...original.rounds[0], start: 1200 }],
  }
  await openComparison(page, { library: [original, copy, distinct] })
  const included = page.getByRole('checkbox', { name: '纳入 五人训练赛' })
  await expect(included).toHaveCount(2)
  await expect(included.nth(0)).toBeChecked()
  await expect(included.nth(1)).toBeChecked()
  const combat = page.getByRole('region', { name: '数据对比', exact: true })
  await expect(cells(combat, '纳入对局')).toContainText(['2', '2'])
  const aim = page.getByRole('table', { name: '同条件瞄准指标' })
  await expect(cells(aim, '预瞄偏差')).toContainText([/6\.00°.*样本 2/, /6\.00°.*样本 2/])
  await included.first().uncheck()
  await expect(cells(combat, '纳入对局')).toContainText(['1', '1'])
  await expect(cells(aim, '预瞄偏差')).toContainText(['样本 1', '样本 1'])
})
