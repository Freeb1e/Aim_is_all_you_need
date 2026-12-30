import { expect, test, type Locator, type Page } from '@playwright/test'
import type { Library, Match, Player } from '../src/types'

async function pickPlayer(page: Page, picker: Locator, player: Player) {
  await picker.click()
  await picker.fill(player.id)
  await page.getByRole('option', { name: new RegExp(player.id) }).click()
  await expect(picker).toHaveValue(player.name)
}

test('keeps combat results usable if aim reports are unavailable without starting any analysis', async ({
  page,
  request,
}) => {
  const library = (await (await request.get('/api/library')).json()) as Library
  const original = library.matches.find((match) => match.filename === 'spirit-vs-mouz-m2-mirage.dem')
  const alpha = original?.players.find((player) => player.name === 'donk')
  test.skip(!original || !alpha, 'Import the local Spirit vs MOUZ sample before this check')
  if (!original || !alpha) return

  const bravo = original.players.find((player) => player.squad !== alpha.squad)!
  const teammate = original.players.find((player) => player.squad === alpha.squad && player.id !== alpha.id)!
  const match = (id: string, label: string, day: number, players: Player[]): Match => ({
    ...original,
    id,
    filename: `${id}.dem`,
    label,
    modified: Date.UTC(2025, 0, day),
    players,
  })
  const matches = [
    match('comparisonOnlyAlpha', 'A 单独对局', 3, [
      { ...alpha, rounds: 10, kills: 18, deaths: 9, assists: 5, damage: 1000, rwsTotal: 130 },
      teammate,
    ]),
    match('comparisonSharedOne', '共同训练赛 1', 1, [
      { ...alpha, rounds: 10, kills: 11, deaths: 6, assists: 3, damage: 800, rwsTotal: 90 },
      { ...bravo, rounds: 10, kills: 10, deaths: 7, assists: 4, damage: 900, rwsTotal: 50 },
    ]),
    match('comparisonSharedTwo', '共同训练赛 2', 2, [
      { ...alpha, rounds: 20, kills: 16, deaths: 11, assists: 8, damage: 1000, rwsTotal: 220 },
      { ...bravo, rounds: 20, kills: 25, deaths: 22, assists: 1, damage: 1200, rwsTotal: 280 },
    ]),
    match('comparisonOnlyBravo', 'B 单独对局', 4, [
      { ...bravo, rounds: 10, kills: 15, deaths: 11, assists: 7, damage: 1100, rwsTotal: 190 },
    ]),
  ]
  await page.route('**/api/library', (route) => route.fulfill({ json: { ...library, matches } }))
  let reportPosts = 0
  await page.route('**/api/report/**', (route) => {
    if (route.request().method() === 'POST') reportPosts++
    return route.fulfill({ status: 404, json: { detail: '测试录像没有瞄准报告' } })
  })
  await page.goto('/')
  await page
    .getByRole('navigation', { name: '页面' })
    .getByRole('button', { name: '选手对比', exact: true })
    .click()
  await expect(page.getByRole('heading', { name: '选手对比', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '切换选手', exact: true })).toHaveCount(0)

  const playerA = page.getByRole('combobox', { name: '选手 A', exact: true })
  const playerB = page.getByRole('combobox', { name: '选手 B', exact: true })
  await pickPlayer(page, playerA, alpha)
  await pickPlayer(page, playerB, bravo)
  const summary = page.getByRole('region', { name: '数据对比', exact: true })
  await expect(summary.getByRole('columnheader', { name: `A · ${alpha.name}`, exact: true })).toBeVisible()
  await expect(summary.getByRole('columnheader', { name: `B · ${bravo.name}`, exact: true })).toBeVisible()

  const common = page.getByRole('button', { name: '共同对局', exact: true })
  const separate = page.getByRole('button', { name: '各自对局', exact: true })
  const included = (label: string) => page.getByRole('checkbox', { name: `纳入 ${label}`, exact: true })
  const metric = (name: string) =>
    page
      .getByRole('row')
      .filter({ has: page.getByRole('rowheader', { name, exact: true }) })
      .getByRole('cell')
  await expect(common).toHaveAttribute('aria-pressed', 'true')
  await expect(included('共同训练赛 1')).toBeChecked()
  await expect(included('共同训练赛 2')).toBeChecked()
  await expect(included('A 单独对局')).toHaveCount(0)
  await expect(metric('ADR')).toContainText(['60.0', '70.0'])
  await expect(metric('RWS')).toContainText(['10.33', '11.00'])

  await included('共同训练赛 2').uncheck()
  await expect(metric('ADR')).toContainText(['80.0', '90.0'])
  await expect(metric('RWS')).toContainText(['9.00', '5.00'])
  await included('共同训练赛 2').check()

  await separate.click()
  await expect(separate).toHaveAttribute('aria-pressed', 'true')
  await expect(included('A 单独对局')).toBeChecked()
  await expect(included('B 单独对局')).toBeChecked()
  await expect(metric('ADR')).toContainText(['70.0', '80.0'])
  await expect(metric('RWS')).toContainText(['11.00', '13.00'])

  await page.getByRole('button', { name: '交换选手', exact: true }).click()
  await expect(playerA).toHaveValue(bravo.name)
  await expect(playerB).toHaveValue(alpha.name)
  await expect(metric('ADR')).toContainText(['80.0', '70.0'])
  await expect(metric('RWS')).toContainText(['13.00', '11.00'])

  await expect(page).toHaveURL(/[?&]page=comparison(?:&|$)/)
  await page.reload()
  await expect(playerA).toHaveValue(bravo.name)
  await expect(playerB).toHaveValue(alpha.name)
  await expect(page.getByRole('button', { name: '生成瞄准对比' })).toBeVisible()
  expect(reportPosts).toBe(0)
})
