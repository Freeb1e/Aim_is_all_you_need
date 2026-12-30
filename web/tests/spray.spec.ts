import { expect, test } from '@playwright/test'
import { reportUrl } from '../src/api'
import type { Burst, Library, Match, Report } from '../src/types'

test('spray averages pool only selected weapons and intersect the R01/R13 filter with the drill list', async ({
  page,
}) => {
  const player = { id: '76561198000000001', name: 'Alpha', squad: 0, kills: 3, deaths: 2 }
  const rounds = Array.from({ length: 14 }, (_, i) => ({
    number: i + 1,
    start: (i + 1) * 1000,
    end: (i + 1) * 1000 + 900,
    score: [i + 1, 0],
  }))
  const match = {
    id: 'sprayFixture',
    map: 'de_mirage',
    label: '武器筛选',
    filename: 'spray.dem',
    source: 'perfect',
    modified: 10000,
    interval: 1 / 64,
    teams: ['Alpha', 'Bravo'],
    players: [player],
    score: [14, 0],
    rounds,
    rawCounts: { player_hurt: 12, bullet_impact: 100 },
    mapMatch: true,
  }
  function burst(weapon: string, round: number, x: number, hit: boolean) {
    const start = round * 1000 + 200
    const circle = { count: 5, center: [0, 0], r50: x, r90: null }
    const points = Array.from({ length: 5 }, (_, i) => ({
      tick: start + i * 6,
      seq: i + 1,
      hit: !i && hit,
      damage: !i && hit ? 35 : 0,
      speed: 0,
      view: [i ? x : 0, 0],
      fire: [i ? x : 0, 0],
      aim: [0, 0],
      impact: [x, 0],
    }))
    return {
      id: String(round),
      weapon,
      round,
      start,
      end: start + 24,
      points,
      count: 5,
      hits: Number(hit),
      side: 'T',
      fireCircle: circle,
      impactCircle: circle,
    }
  }
  const groups = [
    burst('Glock-18', 1, 11, true),
    burst('AK-47', 2, 1, false),
    burst('M4A4', 3, 8, false),
    burst('AK-47', 13, 3, true),
    burst('USP-S', 14, 15, false),
  ]
  const report = {
    mid: match.id,
    pid: player.id,
    aspect: '16:9',
    groups,
    duels: [],
    windows: [],
    summary: { impactCount: 25 },
    rounds: rounds.map((r) => ({ round: r.number, side: 'T' })),
  }
  await page.route('**/api/library', (route) =>
    route.fulfill({ json: { matches: [match], samples: [], hasMap: true } }),
  )
  await page.route('**/api/report/**', (route) => route.fulfill({ json: report }))
  await page.route('**/api/clip/**', (route) => route.fulfill({ status: 404, json: { detail: '无回放' } }))
  await page.goto('/')
  await page.getByRole('button', { name: '枪械分析', exact: true }).click()
  const filter = page.getByRole('button', { name: '武器', exact: true })
  const menu = page.getByRole('dialog', { name: '武器', exact: true })
  const first = page.locator('.segment-bars button').first()
  const seq = page.locator('.spray-seq')
  const scope = page.locator('.spray-layout')
  await expect(scope).toContainText('AK-47 · 平均轨迹')
  await expect(seq).toContainText('X 2.00°')
  await filter.click()
  await menu.getByRole('checkbox', { name: 'M4A4', exact: true }).check()
  await menu.getByRole('button', { name: '关闭' }).click()
  await expect(scope).toContainText('2 种武器合并')
  await expect(scope).toContainText('1 局 · 3 组 · 15 发')
  await expect(seq).toContainText('N = 3')
  await expect(seq).toContainText('X 4.00°')
  await expect(scope.locator('.metric-strip')).toContainText('3.00°')
  await expect(first).toContainText('1/3')
  await first.click()
  const rows = page.locator('.drill-list button')
  await expect(rows).toHaveCount(3)
  await expect(rows.filter({ hasText: 'AK-47' })).toHaveCount(2)
  await expect(rows.filter({ hasText: 'M4A4' })).toHaveCount(1)
  await page.getByRole('dialog').getByRole('button', { name: '关闭' }).click()
  await page.getByRole('checkbox', { name: '仅手枪局' }).check()
  await expect(scope).toContainText('1 局 · 1 组 · 5 发')
  await expect(seq).toContainText('X 3.00°')
  await expect(first).toContainText('1/1')
  await expect(page.locator('.burst-item.on')).toContainText('R13')
  await filter.click()
  await menu.getByRole('button', { name: '手枪', exact: true }).click()
  await menu.getByRole('button', { name: '关闭' }).click()
  await expect(seq).toContainText('X 11.00°')
  await expect(page.locator('.burst-item')).toHaveCount(1)
  await page.getByRole('checkbox', { name: '仅手枪局' }).uncheck()
  await expect(seq).toContainText('X 13.00°')
  await page.locator('.gun-list').getByRole('button', { name: /M4A4/ }).click()
  await expect(scope).toContainText('M4A4 · 平均轨迹')
  await expect(seq).toContainText('N = 1')
  await expect(first).toContainText('0/1')
  await first.click()
  await expect(rows).toHaveCount(1)
  const clip = page.waitForRequest('**/api/clip/**')
  await rows.first().click()
  const url = new URL((await clip).url())
  expect(url.pathname).toBe('/api/clip/' + match.id + '/' + player.id)
  expect(url.searchParams.get('number')).toBe('3')
})

test('gun analysis pools shots for one Steam ID and replays colliding burst IDs in their source demos', async ({
  page,
  request,
}) => {
  const library = (await (await request.get('/api/library')).json()) as Library
  const sample = library.matches.find((m) => m.filename === 'spirit-vs-mouz-m2-mirage.dem')
  const player = sample?.players.find((p) => p.name === 'donk')
  test.skip(!sample || !player, 'Import the local Spirit vs MOUZ sample before this check')
  if (!sample || !player) return
  const response = await request.get(reportUrl({ mid: sample.id, pid: player.id, aspect: '16:9' }))
  test.skip(response.status() === 202, 'Generate the 16:9 report for donk first')
  expect(response.ok()).toBeTruthy()
  const report = (await response.json()) as Report
  const [burst, extra] = report.groups.filter((g) => g.weapon === 'AK-47' && g.count >= 5)
  const first = { ...sample, label: '枪械训练 A' }
  const second: Match = {
    ...sample,
    id: 'sprayFixtureB',
    filename: 'spray-fixture-B.dem',
    label: '枪械训练 B',
    players: sample.players.map((p) => (p.id === player.id ? { ...p, name: '新昵称' } : p)),
  }
  const unrelated: Match = {
    ...sample,
    id: 'sprayUnrelated',
    label: '同名其他人',
    players: sample.players.map((p) => (p.id === player.id ? { ...p, id: '76561198000000001' } : p)),
  }
  const incomplete: Match = {
    ...sample,
    id: 'sprayFixtureNoDamage',
    label: '缺伤害录像',
    rawCounts: { ...sample.rawCounts, player_hurt: 0 },
  }
  const group = (g: Burst, firstHit: boolean): Burst => ({
    ...g,
    hits: firstHit ? 1 : 0,
    points: g.points.map((shot) => ({
      ...shot,
      hit: firstHit && shot.seq === 1,
      damage: firstHit && shot.seq === 1 ? 35 : 0,
      postKill: false,
    })),
  })
  // B repeats A's burst and shot IDs. Only a (demo, event) key identifies the source uniquely.
  const groups = new Map([
    [first.id, [group(burst, false)]],
    [second.id, [group(burst, true), group(extra, true)]],
    [incomplete.id, [group(burst, false)]],
  ])
  await page.route('**/api/library', (route) =>
    route.fulfill({ json: { ...library, matches: [first, second, unrelated, incomplete] } }),
  )
  let attempts = 0
  await page.route('**/api/report/**', (route) => {
    const [mid, pid] = new URL(route.request().url()).pathname.split('/').slice(3)
    if (mid === incomplete.id && attempts < 2) {
      if (route.request().method() === 'GET') return route.fulfill({ status: 202, json: { cached: false } })
      if (++attempts === 1) return route.fulfill({ status: 400, json: { detail: '分析未完成' } })
      return route.fulfill({ json: { state: 'done', id: 'fixture', fraction: 1 } })
    }
    if (route.request().method() !== 'GET' || !groups.has(mid) || pid !== player.id)
      return route.fulfill({ status: 404 })
    return route.fulfill({ json: { ...report, mid, groups: groups.get(mid) } })
  })
  await page.route(`**/api/clip/${second.id}/**`, async (route) => {
    const original = route.request().url().replace(second.id, first.id)
    const clip = await (await route.fetch({ url: original })).json()
    return route.fulfill({ json: { ...clip, mid: second.id } })
  })

  await page.goto('/')
  const spray = page.getByRole('button', { name: '枪械分析', exact: true })
  await spray.click()
  const firstShots = page.locator('.segment-bars .row').first()
  await expect(firstShots).toContainText('0/1')
  await page.getByRole('button', { name: '选择对局' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('checkbox', { name: `选择 ${first.label}` })).toBeChecked()
  await expect(dialog.getByRole('checkbox', { name: `选择 ${unrelated.label}` })).toHaveCount(0)
  await dialog.getByRole('checkbox', { name: `选择 ${second.label}` }).check()
  await dialog.getByRole('button', { name: '应用选择' }).click()

  await expect(page.getByText(/已统计 2 \/ 2 局/)).toBeVisible()
  await expect(page.locator('.gun-list')).toContainText(`AK-47 ${2 * burst.count + extra.count}`)
  await expect(page.locator('.spray-seq')).toContainText('N = 3')
  await expect(firstShots).toContainText('2/3')
  await expect(page.locator('.segment-bars .row').nth(1)).toContainText('0/12')
  await page.getByText('各局样本与命中率').click()
  const breakdown = page.getByRole('table', { name: '各局枪械样本' })
  await expect(breakdown.getByRole('row').filter({ hasText: first.label })).toContainText('0%')
  await expect(breakdown.getByRole('row').filter({ hasText: second.label })).toContainText(
    `2 / ${burst.count + extra.count}`,
  )
  await firstShots.click()
  const samples = page.locator('.drill-list button')
  await expect(samples.filter({ hasText: first.label })).toHaveCount(1)
  const hits = samples.filter({ hasText: second.label })
  await expect(hits).toHaveCount(2)
  await expect(hits.first()).toContainText('35 DMG')
  const sourceClip = (mid: string) =>
    page.waitForRequest((req) => new URL(req.url()).pathname === `/api/clip/${mid}/${player.id}`)
  // Whichever demo the user sorted first, step across a demo boundary in the playlist.
  const indexA = (await samples.allTextContents()).findIndex((text) => text.includes(first.label))
  const indexB = indexA === 0 ? 1 : indexA - 1
  await Promise.all([sourceClip(second.id), samples.nth(indexB).click()])
  await expect(page.locator('.nickname')).toHaveText('新昵称')
  await expect(page.locator('.hud-right')).toBeVisible()
  const step = page.getByRole('button', { name: indexA === 0 ? '上一段' : '下一段', exact: true })
  await Promise.all([sourceClip(first.id), step.click()])
  await expect(page.locator('.nickname')).toHaveText(player.name)
  await expect(page.locator('.hud-right')).toBeVisible()

  await spray.click()
  await expect(firstShots).toContainText('2/3')
  const secondGroup = page.locator('.burst-item').filter({ hasText: second.label }).first()
  await secondGroup.locator('button').first().click()
  await expect(page.locator('.burst-item.on')).toHaveCount(1)
  await Promise.all([sourceClip(second.id), page.getByRole('button', { name: '回放连射', exact: true }).click()])
  await expect(page.locator('.nickname')).toHaveText('新昵称')

  await spray.click()
  await expect(firstShots).toContainText('2/3')
  expect(attempts).toBe(0)
  await page.getByRole('button', { name: '选择对局' }).click()
  await dialog.getByRole('checkbox', { name: `选择 ${incomplete.label}` }).check()
  await dialog.getByRole('button', { name: '应用选择' }).click()
  await expect(page.getByText('已统计 2 / 3 局')).toBeVisible()
  await page.getByRole('button', { name: '重试未完成对局' }).click()
  await expect(page.getByText('已统计 3 / 3 局')).toBeVisible()
  await expect(page.locator('.spray-seq')).toContainText('N = 4')
  await expect(firstShots).toContainText('2/3')
  await expect(page.getByText(/缺少玩家伤害记录/)).toBeVisible()
  await page.getByRole('button', { name: '仅当前对局', exact: true }).click()
  await expect(page.getByText('已统计 1 / 1 局')).toBeVisible()
  await expect(firstShots).toContainText('2/2')
})
