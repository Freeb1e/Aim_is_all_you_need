import type { Aspect, Match, Player } from './types'

export type Coverage = Record<
  string,
  { eventId: string | null; event: string | null; ready: Record<Aspect, string[]> }
>
export type ScopeKind = 'player' | 'team' | 'event' | 'all' | 'selected'

const teamAliases = new Map([
  ['natusvincere', 'navi'],
  ['ninjasinpyjamas', 'nip'],
  ['themongolz', 'mongolz'],
])

function teamId(name: string) {
  const key = name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
  // The parser assigns Team A/B when no clan name was recorded.
  if (/^team[ab]$/.test(key)) return ''
  const id = key.replace(/^team|(?:esports|gaming|clan|team)$/g, '') || key
  return teamAliases.get(id) ?? id
}

// Callers pass the active copy of each recording from groupDemos().unique.
export function scopeOptions(matches: Match[], coverage: Coverage, kind: ScopeKind) {
  if (kind === 'all' || kind === 'selected') return []
  const options = new Map<string, { label: string; aliases: Set<string>; count: number }>()
  for (const match of [...matches].sort((a, b) => b.modified - a.modified)) {
    const counted = new Set<string>()
    function add(id: string, label: string, ...extra: string[]) {
      if (!id) return
      const item = options.get(id) ?? { label, aliases: new Set<string>(), count: 0 }
      if (!counted.has(id)) item.count++
      counted.add(id)
      for (const alias of [label, ...extra]) {
        if (alias && alias !== item.label) item.aliases.add(alias)
      }
      options.set(id, item)
    }
    if (kind === 'event') {
      const entry = coverage[match.id]
      if (entry?.eventId) add(entry.eventId, entry.event || '未命名赛事', 'ID ' + entry.eventId)
      continue
    }
    for (const player of match.players) {
      const team = match.teams[player.squad]?.trim() ?? ''
      if (kind === 'team') add(teamId(team), team)
      else add(player.id, player.name.trim() || player.id, player.id, team)
    }
  }
  return [...options]
    .map(([id, { label, aliases, count }]) => ({ id, label, detail: [...aliases].join(' · '), count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
}

export function scopeRows(
  matches: Match[],
  coverage: Coverage,
  kind: ScopeKind,
  id: string,
  aspects: Aspect[],
  selected: ReadonlySet<string>,
) {
  return matches.flatMap((match) => {
    const info = coverage[match.id]
    if (kind === 'selected' && !selected.has(match.id)) return []
    if (kind === 'event' && (!id || info?.eventId !== id)) return []
    let players: Player[] = match.players
    if (kind === 'player') players = players.filter((player) => player.id === id)
    if (kind === 'team') {
      players = players.filter((player) => id && teamId(match.teams[player.squad] ?? '') === id)
    }
    if (!players.length) return []
    let ready = 0
    const missing: string[] = []
    for (const player of players) {
      const done = aspects.filter((aspect) => info?.ready[aspect]?.includes(player.id)).length
      ready += done
      if (done < aspects.length) missing.push(player.id)
    }
    return [{ match, players, total: players.length * aspects.length, ready, missing }]
  })
}
