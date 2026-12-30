import { expect, test } from '@playwright/test'
import type { Library, Match, Player } from '../src/types'

test('demo scoreboards sort both teams by ADR and selection controls round-weighted stats', async ({
  page,
  request,
}) => {
  const library = (await (await request.get('/api/library')).json()) as Library
  const original = library.matches.find((m) => m.filename === 'spirit-vs-mouz-m2-mirage.dem')
  const player = original?.players.find((p) => p.name === 'donk')
  test.skip(!original || !player, 'Import the local Spirit vs MOUZ sample before this check')
  if (!original || !player) return
  const opponent = original.players.find((p) => p.squad !== player.squad)!

  const scores = (line: Partial<Player>) =>
    original.players.map((p) => (p.id === player.id ? { ...p, ...line } : p))
  const first: Match = {
    ...original,
    label: '训练赛 A',
    modified: Date.UTC(2025, 0, 1),
    players: scores({ rounds: 10, kills: 11, deaths: 6, assists: 3, damage: 800, rwsTotal: 90 }),
  }
  const teamFixtures = original.teams.map((_, squad) => {
    const isSelectedTeam = squad === player.squad
    const focus = isSelectedTeam ? player : opponent
    const [missing, zero, firstTie, secondTie] = original.players.filter(
      (p) => p.squad === squad && p.id !== focus.id,
    )
    return {
      lines: [
        { ...missing, damage: null },
        { ...zero, rounds: 20, damage: 0 },
        { ...firstTie, rounds: 10, damage: 750 },
        { ...secondTie, rounds: 30, damage: 2250 },
      ],
      order: isSelectedTeam
        ? [firstTie, secondTie, focus, zero, missing]
        : [focus, firstTie, secondTie, zero, missing],
    }
  })
  const second: Match = {
    ...original,
    id: 'filterFixtureB',
    filename: 'scrim-fixture-B.dem',
    label: '训练赛 B',
    modified: Date.UTC(2025, 0, 2),
    source: 'perfect',
    players: scores({ rounds: 20, kills: 16, deaths: 11, assists: 8, damage: 1000, rwsTotal: 220 }).map((p) =>
      p.id === opponent.id
        ? { ...p, rounds: 20, kills: 23, deaths: 7, assists: 6, damage: 1800, rwsTotal: 280 }
        : (teamFixtures[p.squad].lines.find((line) => line.id === p.id) ?? p),
    ),
  }
  await page.route('**/api/library', (route) => route.fulfill({ json: { ...library, matches: [first, second] } }))
  await page.goto('/')
  const tab = page.getByRole('button', { name: '选手趋势', exact: true })
  await tab.click()

  const filters = page.getByRole('region', { name: '对局筛选' })
  const stats = page.getByRole('region', { name: /已选对局统计/ })
  const summary = stats.locator('.metric-strip')
  await expect(summary).toContainText('27 / 17 / 11')
  await expect(summary).toContainText('60.0')
  await expect(summary).toContainText('10.33')

  const currentBoard = filters.getByRole('region', { name: '训练赛 A 完整战绩' })
  const secondBoard = filters.getByRole('region', { name: '训练赛 B 完整战绩' })
  const secondRow = filters
    .getByRole('row')
    .filter({ has: page.getByRole('checkbox', { name: '选择 训练赛 B' }) })
  const expand = secondRow.getByRole('button', { name: '查看战绩' })
  await expect(currentBoard).toBeVisible()
  await expect(secondBoard).toBeHidden()
  await expect(expand).toHaveAttribute('aria-expanded', 'false')
  await expand.click()
  await expect(secondBoard).toBeVisible()
  const teamTables = secondBoard.getByRole('table')
  await expect(teamTables).toHaveCount(2)
  for (const [index, team] of second.teams.entries()) {
    const teamTable = teamTables.nth(index)
    await expect(teamTable.locator('tbody tr code')).toHaveText(teamFixtures[index].order.map((p) => p.id))
    await expect(secondBoard).toContainText(team)
    for (const participant of second.players.filter((p) => p.squad === index)) {
      const row = teamTable.getByRole('row').filter({ hasText: participant.id })
      await expect(row).toContainText(participant.name)
    }
  }
  const playerRow = secondBoard.getByRole('row').filter({ hasText: player.id })
  const opponentRow = secondBoard.getByRole('row').filter({ hasText: opponent.id })
  await expect(playerRow.getByRole('cell', { name: '16 / 11 / 8', exact: true })).toBeVisible()
  await expect(opponentRow.getByRole('cell', { name: '23 / 7 / 6', exact: true })).toBeVisible()
  await expect(opponentRow.getByRole('cell', { name: '90.0', exact: true })).toBeVisible()
  await expect(opponentRow.getByRole('cell', { name: '14.00', exact: true })).toBeVisible()
  const collapse = secondRow.getByRole('button', { name: '收起战绩' })
  await expect(collapse).toHaveAttribute('aria-expanded', 'true')
  await collapse.click()
  await expect(secondBoard).toBeHidden()

  await filters.getByRole('searchbox', { name: '比赛搜索' }).fill('scrim-fixture-B')
  await expect(filters.getByRole('checkbox', { name: '选择 训练赛 A' })).toHaveCount(0)
  await filters.getByRole('button', { name: '仅选筛选结果' }).click()
  await expect(summary).toContainText('50.0')
  await expect(summary).toContainText('11.00')
  await expect(page.locator('.history-table tbody tr')).toHaveCount(1)
  await filters.getByRole('button', { name: '重置筛选' }).click()

  await page.getByRole('button', { name: '整场报告', exact: true }).click()
  await expect(filters).toBeHidden()
  await tab.click()
  await expect(filters.getByRole('checkbox', { name: '选择 训练赛 B' })).toBeChecked()
  await expect(filters.getByRole('checkbox', { name: '选择 训练赛 A' })).not.toBeChecked()
  await filters.getByRole('button', { name: '清空选择' }).click()
  await expect(stats.getByText('请在上方选择要统计的对局')).toBeVisible()
})
