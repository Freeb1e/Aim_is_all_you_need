export const slots = ['A', 'B', 'C', 'D', 'E'] as const

export function slotClass(index: number) {
  return 'comparison-' + slots[index].toLowerCase()
}
