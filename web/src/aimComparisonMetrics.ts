import { isPistolRound, matchesWeapon } from './weapons'
import { getMedian } from './format'
import type { Burst, Duel, Inspect, Report, ShakePhase } from './types'

export type AimFilters = {
  weapons: string[]
  pistolOnly: boolean
  distance: string
  situation: string
  side: string
}
type Direction = 'higher' | 'lower' | 'neutral'
type Sample = { value: number | null; n: number }
export type AimMetricValue = Sample & {
  key: string
  category: string
  label: string
  unit: string
  digits: number
  direction: Direction
  description: string
  shake?: ShakeSummary
}

export function metricResults(values: (number | null | undefined)[], digits: number, direction: Direction) {
  const displayed = values.map((value) =>
    value != null && Number.isFinite(value) ? Number(value.toFixed(digits)) : null,
  )
  const valid = displayed.filter((v): v is number => v !== null)
  const high = Math.max(...valid)
  const low = Math.min(...valid)
  return displayed.map((value) => {
    if (value === null || valid.length < 2) return 'missing'
    if (direction === 'neutral') return 'neutral'
    if (high === low) return 'tie'
    if (value === (direction === 'higher' ? high : low)) return 'win'
    if (value === (direction === 'higher' ? low : high)) return 'loss'
    return 'mid'
  })
}

function inRange(distance: number | null, range: string) {
  if (!range) return true
  if (distance == null || !Number.isFinite(distance)) return false
  if (range === 'near') return distance <= 500
  if (range === 'mid') return distance > 500 && distance <= 1200
  return distance > 1200
}

function quantile(values: (number | null | undefined)[], q = 0.5): Sample {
  const valid = values.filter((v): v is number => v != null && Number.isFinite(v))
  return { value: getMedian(valid, q), n: valid.length }
}

function percent(yes: number, n: number): Sample {
  return { value: n ? (yes / n) * 100 : null, n }
}

function rate(values: (boolean | null | undefined)[]): Sample {
  const valid = values.filter((v) => typeof v === 'boolean')
  return percent(valid.filter(Boolean).length, valid.length)
}

const angle = ['°', 2] as const
const time = [' ms', 0] as const
const percentage = ['%', 1] as const

type ShakeSummary = {
  abnormal: number
  excluded: number
  excludedChanges: number
  changes: number
  flaggedTurns: number
  turnClip?: Inspect
  reasons: [string, number][]
  example?: Inspect
}

function shakeMetrics(groups: Burst[], phase: 'first' | 'spray') {
  const first = phase === 'first'
  const name = first ? '首发' : '连射'
  const range = first ? '首发前最多 150 毫秒' : '同一目标首发至末发'
  const phases: ShakePhase[] = []
  const reasons = new Map<string, number>()
  let abnormal = 0
  let excluded = 0
  let excludedChanges = 0
  let changes = 0
  let flaggedTurns = 0
  let turnClip: Inspect | undefined
  let example: Inspect | undefined

  for (const group of groups) {
    const fragment = group.shake?.[phase]
    if (!fragment) continue
    if (fragment.changeOfDirection) changes++
    if (fragment.abnormal === null) {
      excluded++
      if (fragment.changeOfDirection) excludedChanges++
      const reason = fragment.reason || (fragment.changeOfDirection ? '急停变向' : '无法判定')
      reasons.set(reason, (reasons.get(reason) ?? 0) + 1)
      continue
    }
    phases.push(fragment)
    if (fragment.abnormal) abnormal++
    const clip: Inspect = {
      kind: 'free',
      round: group.round,
      start: fragment.start,
      end: fragment.end,
      focus: group.start,
      target: group.points?.[0]?.target ?? undefined,
      title: `${group.weapon} · ${name}${fragment.abnormal ? '待复核' : '未标记'}片段`,
    }
    if (!example || (fragment.abnormal && abnormal === 1)) example = clip
    if (fragment.changeOfDirection) {
      if (fragment.abnormal) flaggedTurns++
      if (!turnClip || (fragment.abnormal && flaggedTurns === 1)) turnClip = clip
    }
  }

  const shake: ShakeSummary = {
    abnormal,
    excluded,
    excludedChanges,
    changes,
    flaggedTurns,
    turnClip,
    reasons: [...reasons].sort((a, b) => b[1] - a[1]),
    example,
  }
  const metric = (
    key: string,
    label: string,
    [unit, digits]: readonly [string, number],
    sample: Sample,
    detail: string,
  ): AimMetricValue => ({
    key: phase + key,
    category: '手抖因子',
    label: name + label,
    direction: 'neutral',
    unit,
    digits,
    description: range + '。' + detail,
    shake,
    ...sample,
  })
  return [
    metric(
      'Shake',
      '手抖因子',
      percentage,
      percent(abnormal, phases.length),
      '异常片段数除以可判定片段数。每个开火组在该阶段最多贡献一个样本。',
    ),
    metric(
      'Amplitude',
      '摆幅中位数',
      ['°', 3],
      quantile(phases.map((p) => p.amplitude)),
      '扣除跟枪和缓慢移动趋势后，合并水平与垂直方向的视角残差均方根（RMS），再对有效片段取中位数。',
    ),
    metric(
      'Reversals',
      '反向次数/秒',
      [' 次/秒', 1],
      quantile(phases.map((p) => p.reversalsPerSecond)),
      '每个有效片段取水平和垂直两轴中较多的折返次数，除以片段时长，再取中位数。',
    ),
  ]
}

export function isAimSample(duel: Duel) {
  return !duel.ignored && duel.timed && duel.shots.length > 0
}

export function compareAim(reports: readonly Report[], filters: AimFilters) {
  const { weapons, pistolOnly, side, distance, situation } = filters
  const inScope = (item: { side: string; weapon: string; round: number }) =>
    matchesWeapon(item.weapon, weapons) &&
    (!pistolOnly || isPistolRound(item.round)) &&
    (!side || item.side === side)
  const inSituation = (duel: Duel) => {
    if (situation === 'hold') return duel.held
    if (situation === 'fast') return duel.fast
    if (situation === 'exchange') return duel.front === 'exchange'
    return true
  }
  const duels = reports.flatMap((report) =>
    report.duels.filter((d) => isAimSample(d) && inScope(d) && inRange(d.distance, distance) && inSituation(d)),
  )

  // Match shot IDs within one report only. A burst belongs to the situation of its opening shot.
  const groups = reports.flatMap((report) => {
    const ignored = new Set(report.duels.filter((d) => d.ignored).flatMap((d) => d.shots))
    const eligible = situation
      ? new Set(report.duels.filter((d) => d.timed && !d.ignored && inSituation(d)).flatMap((d) => d.shots))
      : null
    return report.groups.filter((group) => {
      if (!group.shake || !inScope(group) || !inRange(group.distance, distance)) return false
      const first = group.points?.[0]?.id
      return !ignored.has(first) && (!eligible || eligible.has(first))
    })
  })
  const outdated = reports.filter((report) => report.groups.some((group) => !group.shake)).length

  // Combine observations before taking the median. Each metric has its own eligible sample.
  const median = (read: (d: Duel) => number | null | undefined) => quantile(duels.map(read))
  const ratio = (read: (d: Duel) => boolean | null | undefined) => rate(duels.map(read))
  const metrics: AimMetricValue[] = []
  const section =
    (category: string) =>
    (
      key: string,
      label: string,
      direction: Direction,
      format: readonly [string, number],
      sample: Sample,
      description: string,
    ) => {
      const [unit, digits] = format
      metrics.push({ category, key, label, unit, digits, direction, description, ...sample })
    }

  const opening = section('预瞄与首发')
  opening(
    'firstHit',
    '首发命中率',
    'higher',
    percentage,
    ratio((d) => d.firstHit),
    '首发造成目标伤害的交火占比。只计首发命中结果明确的片段。',
  )
  opening(
    'startError',
    '预瞄偏差',
    'lower',
    angle,
    median((d) => d.startError),
    '首次稳定露头时，视角中心与估计头部中心的夹角。',
  )
  opening(
    'firstError',
    '首发视角误差',
    'lower',
    angle,
    median((d) => (d.firstHeadVisible === false ? null : d.firstError)),
    '首发时视角中心与估计头部中心的夹角。排除头部被遮挡的片段。',
  )
  opening(
    'firstCover',
    '首发准星覆盖率',
    'higher',
    percentage,
    ratio((d) => d.firstCover),
    '首发时准星覆盖可见目标区域的片段占比。',
  )
  opening(
    'already',
    '首见身体覆盖率',
    'higher',
    percentage,
    ratio((d) => d.already),
    '目标稳定可见时，准星已经覆盖目标身体的片段占比。',
  )
  opening(
    'alreadyHead',
    '露头时头区覆盖率',
    'higher',
    percentage,
    ratio((d) => d.alreadyHead),
    '首次稳定露头时，准星已经覆盖估计头区的片段占比。',
  )
  opening(
    'horizontalError',
    '预瞄水平误差',
    'lower',
    angle,
    median((d) => (d.startOffset ? Math.abs(d.startOffset[0]) : null)),
    '首次稳定露头时，准星相对估计头部的水平角差绝对值。',
  )
  opening(
    'verticalError',
    '预瞄垂直误差',
    'lower',
    angle,
    median((d) => (d.startOffset ? Math.abs(d.startOffset[1]) : null)),
    '首次稳定露头时，准星相对估计头部的垂直角差绝对值。',
  )
  opening(
    'firstEdge',
    '首发轮廓偏差',
    'lower',
    angle,
    median((d) => d.firstEdge),
    '首发时准星距可见目标区域的最小角差。已覆盖目标时为零。',
  )
  opening(
    'shotError',
    '首发开火误差',
    'lower',
    angle,
    median((d) => (d.firstHeadVisible === false ? null : d.shotError)),
    '首发记录的开火方向到可见头部中心的角差。只有开火方向和起点均可用时计入。',
  )
  const confirmed = duels.filter((d) => d.firstHit != null && Number.isFinite(d.hitShots))
  opening(
    'shotAccuracy',
    '交火逐发命中率',
    'higher',
    percentage,
    percent(
      confirmed.reduce((n, d) => n + d.hitShots, 0),
      confirmed.reduce((n, d) => n + d.shots.length, 0),
    ),
    '当前交火中有目标伤害的发数除以总发数。缺少伤害记录时排除，样本数为子弹数。',
  )

  const timing = section('定位与开火')
  timing(
    'startMs',
    '启动延迟',
    'lower',
    time,
    median((d) => d.startMs),
    '目标稳定可见至主动修正起点。已架准或接敌前已经启动时不计。',
  )
  timing(
    'acquireMs',
    '定位耗时',
    'lower',
    time,
    median((d) => d.acquireMs),
    '有效修正启动至准星首次进入目标区，只取进入时刻可确定的片段。',
  )
  timing(
    'entryMs',
    '首次进区用时',
    'lower',
    time,
    median((d) => d.entryMs),
    '目标稳定可见至准星首次进入目标区，已架准可为零。',
  )
  timing(
    'fireMs',
    '首发用时',
    'lower',
    time,
    median((d) => d.fireMs),
    '目标稳定可见至首次开火。请结合第一枪是否打中判断出枪时机。',
  )
  timing(
    'hitMs',
    '首伤用时',
    'lower',
    time,
    median((d) => d.hitMs),
    '稳定可见至首次对目标造成伤害。只计有首伤记录的片段。',
  )
  timing(
    'fireToHitMs',
    '首发到首伤',
    'lower',
    time,
    median((d) => d.fireToHitMs),
    '首发至首次造成目标伤害的用时。首发即命中时通常为零。',
  )
  timing(
    'triggerMs',
    '进区到首发',
    'neutral',
    time,
    median((d) => d.triggerMs),
    '首发时刻减去首次进区时刻。负值为提前开枪，正值为进区后开枪。',
  )
  timing(
    'efficiency',
    '定位路径效率',
    'higher',
    percentage,
    median((d) => (d.efficiency == null ? null : d.efficiency * 100)),
    '启动到进区的净角位移除以累计角路程。越接近 100%，路径越直接。',
  )
  timing(
    'turnSpeed',
    '定位转速',
    'neutral',
    [' °/s', 1],
    median((d) => d.turnSpeed),
    '启动到首次进区的平均角速度，受初始偏差和目标运动影响。',
  )

  metrics.push(...shakeMetrics(groups, 'first'), ...shakeMetrics(groups, 'spray'))

  const tracking = section('跟枪与纠偏')
  tracking(
    'overshootRate',
    '过冲率',
    'lower',
    percentage,
    ratio((d) => (d.overshoot == null ? null : d.overshoot > 0)),
    '在能判断过冲的片段中，准星越过头区远端并主动回拉的占比。',
  )
  tracking(
    'overshoot',
    '过冲幅度',
    'lower',
    angle,
    median((d) => (d.overshoot != null && d.overshoot > 0 ? d.overshoot : null)),
    '只统计已确认过冲的片段，测量准星越过头区远端的最大角度。',
  )
  tracking(
    'recoveryMs',
    '回拉用时',
    'lower',
    time,
    median((d) => d.recoveryMs),
    '从过冲峰值回到目标区的用时。',
  )
  tracking(
    'leftBeforeFire',
    '开火前移出率',
    'lower',
    percentage,
    ratio((d) => d.leftBeforeFire),
    '已在开火前进区的交火里，准星又离开目标区的比例。',
  )
  tracking(
    'coverRatio',
    '目标覆盖时长占比',
    'higher',
    percentage,
    median((d) => (d.coverRatio == null ? null : d.coverRatio * 100)),
    '先算每次交火中准星覆盖目标的时间占比，再取各片段中位数。',
  )
  tracking(
    'trackError',
    '跟枪偏差',
    'lower',
    angle,
    median((d) => d.trackError),
    '首次进区后，目标移动时的头部角差中位数。只计连续可见的有效跟枪片段。',
  )
  tracking(
    'trackError90',
    '跟枪偏差 P90',
    'lower',
    angle,
    median((d) => d.track?.error90),
    '每段移动跟枪中，90% 的有效采样点落在该角差以内。各段取中位数。',
  )
  tracking(
    'trackCoverage',
    '跟枪身体覆盖率',
    'higher',
    percentage,
    median((d) => (d.track ? d.track.coverage * 100 : null)),
    '跟枪段内准星覆盖移动目标身体的样本占比，按片段取中位数。',
  )
  tracking(
    'trackHeadCoverage',
    '跟枪头区覆盖率',
    'higher',
    percentage,
    median((d) => (d.track ? d.track.headCoverage * 100 : null)),
    '跟枪段内准星覆盖移动目标头区的样本占比，按片段取中位数。',
  )
  tracking(
    'trackSlip',
    '跟枪相对滑动',
    'lower',
    [' °/s', 1],
    median((d) => d.track?.slip),
    '跟枪时目标相对准星的滑动角速度。数值小表示相对位置更稳定。',
  )

  const movement = section('移动与稳定性')
  movement(
    'firstSpeed',
    '首发移动速度',
    'neutral',
    [' HU/s', 1],
    median((d) => d.firstSpeed),
    '首发时的水平移动速度，受枪械、距离和打法影响。',
  )
  movement(
    'stopMs',
    '减速过线到开火',
    'neutral',
    time,
    median((d) => d.stopMs),
    '开火时刻减去最近一次稳定降至 50 HU/s 以下的时刻。负值表示先开枪。',
  )
  const rifles = duels.filter((d) => d.firstAir === false && ['M4A4', 'M4A1-S', 'AK-47'].includes(d.weapon))
  movement(
    'movingFire',
    '步枪高速首发率',
    'lower',
    percentage,
    rate(rifles.map((d) => (d.firstSpeed == null ? null : d.firstSpeed > 90))),
    'AK-47、M4A4 和 M4A1-S 地面首发速度超过 90 HU/s 的比例。阈值仅作复盘参考。',
  )

  // Camera windows and bursts are independent samples with no duel-situation attribution.
  if (!situation && !distance) {
    const windows = reports.flatMap((report) =>
      report.windows.filter((w) => w.quality && w.kind === 'still' && inScope(w)),
    )
    movement(
      'jitter',
      '静稳波动',
      'lower',
      ['°', 4],
      quantile(windows.map((w) => w.rms)),
      '静稳持枪时，0.5 秒有效窗口内去趋势视角波动的 RMS 中位数。样本数按窗口计。',
    )
    movement(
      'jitter90',
      '静稳波动 P90',
      'lower',
      ['°', 4],
      quantile(
        windows.map((w) => w.rms),
        0.9,
      ),
      '静稳持枪时所有有效窗口 RMS 的第 90 百分位。只描述录像记录的视角波动。',
    )
  }
  if (!situation) {
    const bursts = reports.flatMap((report) =>
      report.groups.filter((g) => g.count >= 5 && !g.transfer && inScope(g) && inRange(g.distance, distance)),
    )
    const fire = section('连射表现')
    fire(
      'fireR50',
      '开火方向 R50',
      'lower',
      angle,
      quantile(bursts.map((g) => g.fireCircle.r50)),
      '至少 5 发、无转火的连射组，按每组覆盖一半开火方向的角半径取中位数。',
    )
    fire(
      'fireR90',
      '开火方向 R90',
      'lower',
      angle,
      quantile(bursts.map((g) => g.fireCircle.r90)),
      '至少 10 个有效开火方向的连射组，按每组覆盖 90% 方向的角半径取中位数。',
    )
    fire(
      'impactR50',
      '实际弹着 R50',
      'lower',
      angle,
      quantile(bursts.map((g) => g.impactCircle.r50)),
      '仅使用能归属的真实弹着，每组至少 5 个有效点。不同组的覆盖半径取中位数。',
    )
    const shots = bursts.flatMap((g) =>
      g.points.filter((s) => s.onTarget && !s.ambiguous && !s.postKill && s.seq > 1),
    )
    fire(
      'sprayError',
      '连射相对头部误差',
      'lower',
      angle,
      quantile(shots.map((s) => s.aimError)),
      '至少 5 发的非转火连射，取首发之后可可靠归属目标且未击杀后的射击。样本数为有效发数。',
    )
  }

  return { count: duels.length, duels, metrics, outdated }
}
