import { expect, test } from '@playwright/test'
import type { Player } from '../src/types'

const players = ['Alpha', 'Bravo'].map((name, squad): Player => ({
  id: `7656119800000000${squad}`,
  name,
  squad,
  rounds: 20,
  kills: 15,
  deaths: 12,
  heads: 5,
  shots: 100,
  gunDamage: 1400,
}))

function demo(id: string, label: string, day: number, start: number) {
  return {
    id,
    label,
    filename: 'mirage.dem',
    map: 'de_mirage',
    source: 'perfect',
    size: 124000000,
    rawCounts: { weapon_fire: 500, player_death: 76 },
    created: new Date(Date.UTC(2025, 0, day)).toISOString(),
    modified: Date.UTC(2025, 0, day),
    teams: ['Alpha 队', 'Bravo 队'],
    players,
    rounds: [
      { number: 1, start, end: 7424, winner: 'CT', ctSquad: 0, reason: 'time', score: [1, 0], duration: 100 },
    ],
    score: [13, 7],
    mapMatch: true,
    archived: false,
    preferred: false,
  }
}

test('manages duplicate imports, persists the preferred copy and archives whole groups', async ({ page }) => {
  const original = { ...demo('original', '周一训练赛', 1, 1024), contentHash: 'c'.repeat(64) }
  const copy = demo('copy', '周一备份', 2, 1024)
  const rematch = demo('rematch', '周二训练赛', 3, 1200)
  const other = demo('other', '周三训练赛', 4, 1600)
  const matches = [original, copy, rematch, other]
  const changes: { ids: string[]; action: 'prefer' | 'archive' | 'restore' }[] = []
  let reads = 0
  await page.route('**/api/library', (route) => {
    reads++
    return route.fulfill({ json: { matches, samples: [], hasMap: true } })
  })
  await page.route('**/api/library/state', (route) => {
    const request = route.request()
    expect(request.method()).toBe('PUT')
    const change = request.postDataJSON() as (typeof changes)[number]
    changes.push(change)
    for (const match of matches) {
      if (!change.ids.includes(match.id)) continue
      if (change.action === 'prefer') match.preferred = match.id === change.ids[0]
      else match.archived = change.action === 'archive'
    }
    return route.fulfill({ json: { ok: true } })
  })
  await page.route('**/api/report/**', (route) => route.fulfill({ status: 202, json: { cached: false } }))
  await page.goto('/?page=library')
  const button = (name: string) => page.getByRole('button', { name: new RegExp('^' + name) })
  const selectGroup = (name: string) => page.getByRole('checkbox', { name: '选择 ' + name, exact: true })
  const groups = page.getByRole('checkbox', { name: /^选择 周/ })
  const compare = page.getByRole('checkbox', { name: /^纳入 周/ })
  const heading = page.getByRole('heading', { name: 'Demo 库', level: 1 })
  await expect(heading).toBeVisible()
  await expect(groups).toHaveCount(3)
  const search = page.getByLabel('搜索录像', { exact: true })
  await search.fill('周二')
  await expect(groups).toHaveCount(1)
  await expect(selectGroup(rematch.label)).toBeVisible()
  await search.clear()
  await button('重复导入').click()
  await expect(groups).toHaveCount(1)
  await expect(selectGroup(original.label)).toBeVisible()
  await button('展开副本').click()
  await expect(page.getByText(copy.label)).toBeVisible()
  const initialReads = reads
  await button('用于统计').click()
  await expect(selectGroup(copy.label)).toBeVisible()
  expect(changes).toEqual([{ action: 'prefer', ids: [copy.id, original.id] }])
  expect(reads).toBeGreaterThan(initialReads)

  await button('在库').click()
  await expect(groups).toHaveCount(3)
  await selectGroup(copy.label).check()
  await selectGroup(rematch.label).check()
  await button('批量归档').click()
  await expect(groups).toHaveCount(1)
  await expect(selectGroup(other.label)).toBeVisible()
  expect(changes[1].action).toBe('archive')
  expect(changes[1].ids.slice().sort()).toEqual([copy.id, original.id, rematch.id])
  await button('选手对比').click()
  await expect(compare).toHaveCount(1)
  await expect(page.getByRole('checkbox', { name: '纳入 ' + other.label })).toBeChecked()

  await button('比赛库').click()
  await expect(heading).toBeVisible()
  await button('已归档').click()
  await expect(groups).toHaveCount(2)
  await selectGroup(copy.label).check()
  await selectGroup(rematch.label).check()
  await button('批量恢复').click()
  await expect(selectGroup(copy.label)).toHaveCount(0)
  expect(changes[2].action).toBe('restore')
  expect(changes[2].ids.slice().sort()).toEqual([copy.id, original.id, rematch.id])

  await page.reload()
  await expect(heading).toBeVisible()
  await button('在库').click()
  await expect(groups).toHaveCount(3)
  await expect(selectGroup(copy.label)).toBeVisible()
  await button('选手对比').click()
  await expect(compare).toHaveCount(3)
  await expect(page.getByRole('checkbox', { name: '纳入 ' + copy.label })).toBeChecked()
  await expect(page.getByRole('checkbox', { name: '纳入 ' + original.label })).toHaveCount(0)
})
