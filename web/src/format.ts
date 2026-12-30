import type { Duel, Inspect, Match, Burst, Jitter } from './types'

export function supportsReplay(match: Match) {
  return match.map === 'de_mirage'
}

export function mapTitle(match: Match) {
  const name = match.map?.replace(/^de_/, '') || '—'
  return name === 'dust2' ? 'Dust II' : name.charAt(0).toUpperCase() + name.slice(1)
}

export const modes: Record<string, string> = {
  hold: '架枪等人',
  adjust: '架后微调',
  holdFlick: '架后拉枪',
  flick: '直接拉枪',
  track: '跟枪',
  preaim: '预瞄到位',
  transfer: '转火',
  prefire: '提前枪',
  unknown: '未判定',
}
export const moves: Record<string, string> = {
  anchor: '守点',
  peek: '主动拉出',
  moving: '双方移动',
  opponent: '对手拉出',
  unknown: '未判定',
}
export const faces: Record<string, string> = {
  side: '侧身',
  facing: '正面朝向',
  exchange: '双方交火',
  back: '背身',
  attacked: '单向受击',
}
export const results: Record<string, string> = {
  kill: '击杀',
  death: '阵亡',
  hit: '命中',
  miss: '未命中',
  unconfirmed: '缺伤害',
  contact: '接触',
  received: '受击',
}
export const contextTags: Record<string, string> = {
  smoke: '烟雾干扰',
  flash: '闪光干扰',
  cover: '人物遮挡',
  body: '主动打身',
  wrong: '误判',
  pre: '提前开火',
  multi: '多目标',
  wall: '穿射',
  swap: '转火',
}
export const flags: Record<string, string> = {
  ...contextTags,
  unseen: '无稳定视线',
  map: '地图版本差异',
  scopeShot: '开火帧退镜估算',
  switch: '期间切枪',
  interrupted: '接触有中断或转向',
  zoom: '镜头过渡',
  gap: '采样缺口',
  unarmed: '未持枪',
  absent: '不在场',
  moving: '转动中接敌',
  multiHit: '一发多伤',
}
export const confidence: Record<string, string> = { high: '高', medium: '中', low: '低' }
export const sourceNames: Record<string, string> = {
  auto: '未指定',
  hltv: 'HLTV',
  perfect: '完美世界',
  '5e': '5E',
  other: '其他',
}
export const where: Record<string, string> = {
  CTSpawn: '警家',
  TSpawn: '匪家',
  BombsiteA: 'A 包点',
  BombsiteB: 'B 包点',
  PalaceInterior: 'A 二楼',
  TopofMid: '中路远点',
  Apartments: 'B 二楼',
  Middle: '中路',
  PalaceAlley: 'A 二楼外',
  Underpass: '下水道',
  Catwalk: 'B 小',
  SideAlley: '中路侧道',
  BackAlley: 'B 后巷',
  Connector: '拱门',
  Shop: '超市',
  TRamp: 'A 坡',
  Jungle: '丛林',
  House: '房间',
  SnipersNest: '窗口',
  Stairs: '跳台',
  Truck: '白车',
  Ladder: '梯子房',
  Scaffolding: '脚手架',
}
export const body: Record<string, string> = {
  head: '头部',
  chest: '胸部',
  stomach: '腹部',
  left_leg: '左腿',
  right_leg: '右腿',
  left_arm: '左臂',
  right_arm: '右臂',
  neck: '颈部',
  generic: '其他',
  gear: '装备',
}
export const eventNames: Record<string, string> = {
  show: '初露',
  visible: '稳定可见',
  clear: '可见起点',
  head: '露头',
  move: '启动',
  enter: '进区',
  enterHead: '头区',
  fire: '首发',
  hit: '首伤',
  received: '受击',
  death: '击杀 / 阵亡',
  overshoot: '过冲峰值',
  stay: '稳定进区',
  leave: '开火前移出',
  passive: '固定视角可进区',
  enemyVisible: '对方可能看到我',
  enemyFire: '对方首发',
}
export function place(value?: string) {
  return value ? where[value] || value : '未知位置'
}
export function show(x: number | null | undefined, d = 1, unit = '') {
  return x == null || !Number.isFinite(x) ? '—' : x.toFixed(d) + unit
}
export function ms(x: number | null | undefined) {
  return show(x, 0, ' ms')
}
export function deg(x: number | null | undefined) {
  return show(x, 2, '°')
}
export function pct(a: number, b = 1, d = 0) {
  return b > 0 ? show((a / b) * 100, d, '%') : '—'
}
export function clock(t: number) {
  return Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0')
}
export function rnum(n: number) {
  return 'R' + String(n).padStart(2, '0')
}
export function initials(name: string) {
  return name.slice(0, 2).toUpperCase()
}
export function nickname(match: Match, id: string | undefined | null) {
  return match.players.find((p) => p.id === id)?.name ?? '未知目标'
}
export function getMedian(items: (number | null | undefined)[], q = 0.5) {
  const arr = items.filter((x): x is number => x != null && Number.isFinite(x)).sort((a, b) => a - b)
  if (!arr.length) return null
  const p = (arr.length - 1) * q,
    l = Math.floor(p)
  return arr[l] + (arr[Math.ceil(p)] - arr[l]) * (p - l)
}
export function nearest(arr: number[], target: number) {
  let l = 0,
    h = arr.length - 1
  while (l < h) {
    const mid = (l + h) >> 1
    if (arr[mid] < target) l = mid + 1
    else h = mid
  }
  return l > 0 && target - arr[l - 1] < arr[l] - target ? l - 1 : l
}
export function inspect(d: Duel, focus?: number): Inspect {
  return {
    kind: 'duel',
    id: d.id,
    round: d.round,
    start: d.start,
    end: d.end,
    focus: focus ?? d.focus,
    target: d.target,
  }
}
export function fromBurst(b: Burst, focus?: number): Inspect {
  return {
    kind: 'spray',
    id: b.id,
    round: b.round,
    start: b.start,
    end: b.end,
    focus: focus ?? b.start,
    target:
      b.points.find((p) => p.hit && p.target)?.target ?? b.points.find((p) => p.target)?.target ?? undefined,
    title: b.weapon + ' · ' + b.count + ' 发连射',
  }
}
export function fromJitter(j: Jitter): Inspect {
  return {
    kind: 'jitter',
    target: j.target ?? undefined,
    round: j.round,
    start: j.start,
    end: j.end,
    focus: j.tick,
    title: place(j.place) + ' · 稳定性窗口',
  }
}
export function clamp(v: number, a: number, b: number) {
  return Math.max(a, Math.min(b, v))
}
export function safeGet<T>(key: string, value: T): T {
  try {
    const s = localStorage.getItem('aim.' + key)
    return s ? JSON.parse(s) : value
  } catch {
    return value
  }
}
export function save(key: string, v: unknown) {
  try {
    localStorage.setItem('aim.' + key, JSON.stringify(v))
  } catch {
    /* local preferences are optional */
  }
}
