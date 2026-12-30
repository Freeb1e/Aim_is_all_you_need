import type { Match } from './types'

// File timestamps change on download. Use the parsed timeline and roster to distinguish
// actual copies from different matches with the same name or final score.
function demoKey(match: Match) {
  if (
    !match.size ||
    !match.rounds?.length ||
    !match.players.length ||
    match.rounds.some((round) => !Number.isFinite(round.start) || !Number.isFinite(round.end))
  ) {
    return match.id
  }
  return JSON.stringify([
    match.filename.toLowerCase(),
    match.size,
    match.map,
    match.score,
    match.players.map((player) => player.id).sort(),
    match.rounds.map((round) => [round.start, round.end, round.winner]),
    // New parsers add event counters (e.g. bomb defuses) to old imports.
    // Only use events already captured by the earliest supported schema.
    match.rawCounts?.weapon_fire,
    match.rawCounts?.player_death,
    match.rawCounts?.player_hurt,
  ])
}

export type DemoGroup = { main: Match; versions: Match[] }

export function groupDemos(matches: Match[]) {
  const byKey = new Map<string, Match[]>()
  for (const match of matches) {
    const key = demoKey(match)
    const versions = byKey.get(key)
    if (versions) versions.push(match)
    else byKey.set(key, [match])
  }

  const groups: DemoGroup[] = []
  const aliases = new Map<string, string>()
  for (const versions of byKey.values()) {
    // Re-parsing creates a separate report and annotations. Use one version consistently
    // for all players, even if its analysis is still incomplete.
    const available = versions.filter((match) => !match.archived)
    const candidates = available.length ? available : versions
    const main =
      candidates.find((m) => m.preferred) ?? candidates.reduce((a, b) => (a.created < b.created ? a : b))
    groups.push({ main, versions })
    for (const m of versions) if (m.id !== main.id) aliases.set(m.id, main.id)
  }
  const unique = groups.filter((group) => !group.main.archived).map((group) => group.main)
  function selection(ids?: ReadonlySet<string> | null) {
    if (!ids || !aliases.size) return ids ?? null
    return new Set(Array.from(ids, (id) => aliases.get(id) ?? id))
  }
  return { unique, groups, aliases, selection }
}
