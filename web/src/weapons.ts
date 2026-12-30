// The report stores the display names normalized by aim/weapons.py.
const categories = {
  步枪: ['AK-47', 'AUG', 'FAMAS', 'Galil AR', 'M4A1-S', 'M4A4', 'SG 553'],
  手枪: [
    'CZ75-Auto',
    'Desert Eagle',
    'Dual Berettas',
    'Five-SeveN',
    'Glock-18',
    'P2000',
    'P250',
    'R8 Revolver',
    'Tec-9',
    'USP-S',
  ],
  冲锋枪: ['MAC-10', 'MP5-SD', 'MP7', 'MP9', 'P90', 'PP-Bizon', 'UMP-45'],
  狙击枪: ['AWP', 'G3SG1', 'SCAR-20', 'SSG 08'],
  霰弹枪: ['MAG-7', 'Nova', 'Sawed-Off', 'XM1014'],
  机枪: ['M249', 'Negev'],
}

const byWeapon = new Map(
  Object.entries(categories).flatMap(([category, names]) => names.map((name) => [name, category] as const)),
)

export function isPistolRound(round: number) {
  return round === 1 || round === 13
}

export function matchesWeapon(weapon: string, selected: readonly string[]) {
  return !selected.length || selected.includes(weapon)
}

export function weaponPresets(weapons: readonly string[]) {
  const group = (name: string) => weapons.filter((weapon) => (byWeapon.get(weapon) ?? '其他') === name)
  const classes = [...Object.keys(categories), '其他'].map((label) => ({ label, weapons: group(label) }))
  const long = weapons.filter((weapon) => {
    const category = byWeapon.get(weapon)
    return category === '步枪' || category === '狙击枪'
  })
  return [{ label: '长枪', weapons: long }, ...classes]
}
