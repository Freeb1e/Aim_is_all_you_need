export type Aspect = '16:9' | '4:3'
export type Page = 'replay' | 'overview' | 'spray' | 'history' | 'comparison' | 'library'
export type XY = [number, number]
export type Vec = [number, number, number]
export type Maybe = number | null
export type Player = {
  id: string
  name: string
  squad: number
  rounds: number
  kills: number
  heads: number
  deaths: number
  assists?: number | null
  shots: number
  gunDamage: number
  damage?: number | null
  rwsTotal?: number | null
}
export type Round = {
  number: number
  start: number
  end: number
  winner: string
  ctSquad: number
  reason: string
  score: number[]
  duration: number
}
export type Match = {
  contentHash?: string | null
  archived?: boolean
  preferred?: boolean
  id: string
  filename: string
  source: string
  server: string
  label: string
  notes: string
  size: number
  modified: number
  created: string
  map: string
  patch: string
  mapMatch: boolean
  geometry: string
  parser: string
  interval: number
  step: number
  duration: number
  parseSeconds: number
  missing: string[]
  rawCounts: Record<string, number>
  rounds: Round[]
  teams: string[]
  players: Player[]
  score: number[]
}
export type Library = {
  matches: Match[]
  samples: { name: string; size: number; modified: number }[]
  hasMap: boolean
}
export type Job = {
  id: string
  duel?: string
  kind: string
  state: string
  mid?: string
  message: string
  fraction: number
  duplicate?: boolean
}
export type Edit = {
  manual?: boolean
  number?: number
  target?: string
  mode?: string
  movement?: string
  start?: number
  end?: number
  tags?: string[]
  note?: string
  ignored?: boolean
}
export type Duel = {
  position: Vec
  enemyPosition: Vec
  id: string
  round: number
  target: string
  side: string
  start: number
  end: number
  focus: number
  weapon: string
  place: string
  enemyPlace: string
  distance: number
  mode: string
  movement: string
  held: boolean
  fast: boolean
  front: string
  facing: number
  returned: boolean
  outcome: string
  flags: string[]
  confidence: string
  timed: boolean
  estimate: boolean
  ignored: boolean
  review: Edit | null
  original: { target: string; start: number; end: number } | null
  initialTurn: Maybe
  turnThreshold: Maybe
  closure: Maybe
  preTurn: Maybe
  preSpeed: Maybe
  borderline: boolean
  split: { rotation: number; translation: number; withoutTurn: number; withoutMove: number } | null
  edge: { angle: number; margin: number; open: 'left' | 'right'; depth: number; resolution: number } | null
  targetRate: Maybe
  track: {
    seconds: number
    error90: number
    slip: number
    gain: Maybe
    coverage: number
    headCoverage: number
  } | null
  enemyCensored: boolean
  sightLeadMs: Maybe
  shotLeadMs: Maybe
  damageLeadMs: Maybe
  leftBeforeFire: boolean | null
  firstVisibleOffset: XY | null
  bodyStartError: Maybe
  firstChest: Maybe
  firstEdge: Maybe
  firstHeadVisible: boolean | null
  firstCrouch: boolean | null
  opponents: number
  eventTicks: Record<string, Maybe>
  shots: string[]
  hitShots: number
  firstHit: boolean | null
  hitSeq: Maybe
  damage: number
  damageTaken: number
  headshot: boolean
  durationMs: number
  activeMs: number
  startOffset: XY | null
  startError: Maybe
  firstVisibleError: Maybe
  headWidth: Maybe
  already: boolean | null
  alreadyHead: boolean | null
  firstError: Maybe
  shotError: Maybe
  firstCover: boolean | null
  firstOffset: XY | null
  firstSpeed: Maybe
  firstAir: boolean | null
  stopMs: Maybe
  startMs: Maybe
  acquireMs: Maybe
  entryMs: Maybe
  triggerMs: Maybe
  fireMs: Maybe
  hitMs: Maybe
  fireToHitMs: Maybe
  travel: number
  turnSpeed: Maybe
  turnP95: Maybe
  peakTurn: number
  efficiency: Maybe
  overshoot: Maybe
  recoveryMs: Maybe
  coverRatio: Maybe
  trackError: Maybe
  baselineTurn: Maybe
  speed: number
  enemySpeed: number
}
export type Layer = 'view' | 'fire' | 'aim' | 'impact'
export type ShotPoint = {
  tick: number
  id: string
  seq: number
  target: string | null
  ambiguous: boolean
  hit: boolean
  parts: string[]
  postKill: boolean
  onTarget: boolean
  aimError: Maybe
  damage: number
  rawImpactCount: number
  recoil: Maybe
  inaccuracy: Maybe
  speed: number
} & Record<Layer, XY | null>
export type CircleData = { count: number; center: XY | null; r50: Maybe; r90: Maybe; spread?: XY }
export type ShakePhase = {
  abnormal: boolean | null
  amplitude: Maybe
  reversalsPerSecond: Maybe
  reason: string | null
  changeOfDirection: boolean
  start: number
  end: number
}
export type Burst = {
  id: string
  round: number
  start: number
  end: number
  weapon: string
  side: string
  place: string
  distance: Maybe
  followThrough: number
  crouch: boolean
  moving: boolean
  transfer: boolean
  count: number
  hits: number
  points: ShotPoint[]
  shake?: { first: ShakePhase; spray: ShakePhase | null }
  fireCircle: CircleData
  impactCircle: CircleData
}
export type Jitter = {
  round: number
  tick: number
  start: number
  end: number
  side: string
  place: string
  weapon: string
  kind: string
  target: string | null
  relative: Maybe
  quality: boolean
  rms: number
  x: number
  y: number
  p95: number
  reversals: number
  drift: number
  speed: number
  updates: number
}
export type Summary = {
  contacts: number
  timed: number
  engaged: number
  firstHits: number
  firstN: number
  gunShots: number
  hitShots: number
  groupCount: number
  impactCount: number
  directionCount: number
  jitter: Maybe
  jitter90: Maybe
  jitterN: number
  held: number
  usable: number
  startError: Maybe
  fireMs: Maybe
  entryMs: Maybe
  acquireMs: Maybe
  turnSpeed: Maybe
  startMs: Maybe
  firstSpeed: Maybe
  overshoot: Maybe
}
export type RoundInfo = {
  round: number
  held: number
  usable: number
  firing: number
  shots: number
  side: string
  contacts: number
  kills: number
  deaths: number
  won: boolean
}
export type Report = {
  ignoreMap?: boolean
  mid: string
  pid: string
  aspect: Aspect
  seconds: number
  revision: number
  algorithm: number
  summary: Summary
  duels: Duel[]
  groups: Burst[]
  windows: Jitter[]
  rounds: RoundInfo[]
}
export type Hit = {
  tick: number
  pid: string
  target: string
  part: string
  damage: number
  hp: number
  weapon: string
  shot?: string
}
export type Death = {
  tick: number
  pid: string
  target: string
  weapon: string
  head: boolean
  pen: number
  smoke: boolean
  blind: boolean
}
export type Shot = {
  tick: number
  pid: string
  id: string
  weapon: string
  origin: Vec | null
  angles: XY | null
  wall: Maybe
  spread: Maybe
  recoil: Maybe
  inaccuracy: Maybe
  ammo: Maybe
  index: Maybe
  weaponIndex: Maybe
  impacts: Vec[]
  hits: Hit[]
}
// Packed arrays are indexed by the same source tick. Keep these layouts paired with aim/replay.py.
export type Frame = [
  x: number,
  y: number,
  z: number,
  yaw: number,
  pitch: number,
  duck: number,
  hp: number,
  fov: number,
  speed: number,
  present: number,
  flash: number,
  air: number,
  scoped: number,
  rawFov: number,
  scopeShot: number,
]
export type Sample = [
  x: number,
  y: number,
  error: number,
  distance: number,
  visible: number,
  head: number,
  cover: number,
  coverHead: number,
  smoke: number,
  inView: number,
  blocked: number,
  mask: number,
  headDepth: number,
  reverse: number,
  clear: number,
]
export type Track = { pid: string; side: number; frames: Frame[]; guns: string[]; places: string[] }
export type Clip = {
  mid: string
  pid: string
  target: string | null
  round: number
  aspect: Aspect
  ticks: number[]
  times: number[]
  fan: number[][]
  camera: [XY, XY]
  altView: [count: number, head: number, inside: number, mask: number][] | null
  probes: Vec[]
  players: Track[]
  good: boolean[]
  wall: number[]
  targetData: Sample[] | null
  shots: Shot[]
  hits: Hit[]
  deaths: Death[]
  smokes: { start: number; end: number; pos: Vec }[]
  interval: number
}
export type Inspect = {
  kind: 'duel' | 'spray' | 'jitter' | 'free'
  mid?: string
  round: number
  start: number
  end: number
  focus: number
  target?: string
  id?: string
  title?: string
}
export type Playlist = { origin?: Page; title: string; items: Inspect[]; position: number }
export type OpenClip = (c: Inspect, playlist?: Playlist) => void
export type Scope = { ignoreMap?: boolean; mid: string; pid: string; aspect: Aspect }
export type DashboardProps = { match: Match; player: Player; report: Report; open: OpenClip }
