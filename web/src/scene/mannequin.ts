import * as T from 'three'
import type { Frame } from '../types'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'

type V = [number, number, number]
const Z = new T.Vector3(0, 0, 1)
const point = ([x, y, z]: V) => new T.Vector3(x, y, z)
type Material = T.MeshStandardMaterial

const Y = new T.Vector3(0, 1, 0)
const sidearms = new Set([
  'Glock-18',
  'USP-S',
  'P2000',
  'P250',
  'Five-SeveN',
  'R8 Revolver',
  'Desert Eagle',
  'CZ75-Auto',
  'Tec-9',
  'Dual Berettas',
])
const scoped = new Set(['G3SG1', 'SCAR-20', 'SG 553', 'SSG 08', 'AWP', 'AUG'])
const compact = new Set(['P90', 'MP9', 'MAC-10', 'MP7', 'MP5-SD', 'UMP-45', 'PP-Bizon'])
const longGuns = new Set([
  ...scoped,
  ...compact,
  'AK-47',
  'M4A1-S',
  'M4A4',
  'FAMAS',
  'Galil AR',
  'M249',
  'Negev',
  'Nova',
  'XM1014',
  'Sawed-Off',
  'MAG-7',
])

// Two equal-length links, bent toward the anatomical pole vector. Beyond reach
// the proxy extends to its anchor instead of disconnecting a hand or a foot.
function hinge(start: V, end: V, pole: V, length: number): V {
  const a = point(start),
    delta = point(end).sub(a)
  const bend = Math.sqrt(Math.max(0.5, length * length - 0.25 * delta.lengthSq()))
  const center = a.addScaledVector(delta, 0.5)
  const normal = point(pole).projectOnPlane(delta.normalize()).normalize()
  return center.addScaledVector(normal, bend).toArray() as V
}

// Procedural articulated proxies. Coordinates local to the soles, +X faces forward.
export function avatar(friendly: boolean) {
  const root = new T.Group()
  const rig = new T.Group()
  root.add(rig)
  const mat = (color: number, m = 0.08) =>
    new T.MeshStandardMaterial({ color, roughness: 0.78, metalness: m, flatShading: true })
  const armor = mat(friendly ? 0x194b62 : 0x9b3628)
  const cloth = mat(friendly ? 0x36778c : 0xc75032)
  const mark = mat(friendly ? 0x70e7ee : 0xff9664)
  const boot = mat(0x27303a)
  const trim = mat(friendly ? 0x112d41 : 0x532723)
  const barrel = mat(0x20292e, 0.32)
  const bag = mat(friendly ? 0x2e5661 : 0x814330)
  const glass = mat(0x182129, 0.52)
  const neon = mat(friendly ? 0x6feff7 : 0xff8655)
  neon.emissive.setHex(friendly ? 0x00b5c9 : 0xff471c)
  neon.emissiveIntensity = 0.55

  function mesh(parent: T.Object3D, geo: T.BufferGeometry, material: Material, pos: V = [0, 0, 0]) {
    const o = new T.Mesh(geo, material)
    o.position.set(...pos)
    o.receiveShadow = true
    parent.add(o)
    return o
  }
  const box = (par: T.Object3D, pos: V, size: V, m: Material, r = 0.6) =>
    mesh(par, r ? new RoundedBoxGeometry(...size, 1, r) : new T.BoxGeometry(...size), m, pos)
  function ball(par: T.Object3D, pos: V, size: V, m: Material) {
    const o = mesh(par, new T.SphereGeometry(1, 10, 7), m, pos)
    o.scale.set(...size)
    return o
  }
  const segment = (par: T.Object3D, rad1: number, rad2: number, material: Material) => {
    const g = new T.CylinderGeometry(rad2, rad1, 1, 8)
    g.rotateX(Math.PI / 2)
    const o = mesh(par, g, material)
    return (from: V, to: V) => {
      const a = point(from),
        b = point(to)
      o.position.lerpVectors(a, b, 0.5)
      o.scale.z = a.distanceTo(b)
      o.quaternion.setFromUnitVectors(Z, b.sub(a).normalize())
    }
  }
  // Contact shadow follows each player while the static sun map stays cached.
  const shadow = new T.Mesh(
    new T.PlaneGeometry(46, 30),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader:
        'varying vec2 v;void main(){v=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader:
        'varying vec2 v;void main(){gl_FragColor=vec4(.045,.045,.045,.38*pow(1.-min(length(v),1.),1.45));}',
    }),
  )
  shadow.position.z = 1.2
  rig.add(shadow)
  const torso = new T.Group()
  rig.add(torso)
  ball(torso, [0, 0, 0], [5.6, 7.3, 4.8], trim)
  box(torso, [0, 0, 3], [9.2, 15.5, 3.2], boot, 1)
  box(torso, [0.2, 0, 10], [9, 15.4, 15], cloth, 2.3)
  box(torso, [1.1, 0, 15], [10.5, 18.2, 13], armor, 1.9)
  box(torso, [1, 0, 20.1], [8, 14, 3], trim, 0.9)
  // Plate carrier and webbing, visible from both a follow camera and an orbit.
  box(torso, [-4.6, 0, 13.3], [4.6, 13.8, 14], bag, 1.55)
  box(torso, [-7, 0, 16], [1, 10.8, 3.1], trim, 0.35)
  box(torso, [-7.65, 0, 16.2], [0.32, 6, 1.55], neon, 0.08)
  box(torso, [-7.15, 0, 10.6], [1, 11.6, 5.6], armor)
  for (const y of [-5, 5]) {
    box(torso, [-4.8, y, 15.1], [1.8, 2.2, 12], trim)
    box(torso, [-1.3, y, 21.2], [7.5, 2.4, 1.8], trim)
    box(torso, [6.6, y, 12.2], [2.6, 3.8, 7.6], bag)
    box(torso, [6.7, y, 17.1], [2, 3.7, 2.6], trim)
    box(torso, [-1, y * 1.6, 2.5], [6, 2.2, 5], bag)
  }
  for (const z of [9, 10.8, 12.6]) box(torso, [-7.8, 0, z], [0.35, 8.5, 0.65], trim, 0)
  const upper = new T.Group()
  torso.add(upper)
  upper.position.set(1.4, 0, 20.1)
  ball(upper, [3, 0, 8.8], [4.7, 4.6, 5.8], trim)
  box(upper, [6.2, 0, 9], [3.6, 8.1, 3.2], glass, 1)
  ball(upper, [2.2, 0, 11], [5.2, 5.8, 4.65], armor)
  box(upper, [2, 0, 10.1], [10.2, 11.7, 1.1], boot, 0.45)
  box(upper, [-3, 0, 10.8], [1, 5.8, 2.4], mark, 0.28)
  for (const y of [-5.2, 5.2]) {
    box(upper, [2.4, y, 8], [4.6, 1.8, 5.2], boot)
    box(upper, [2.4, y * 1.07, 8], [2.8, 1.2, 3.25], armor)
  }

  // Original equipment silhouettes help distinguish a sidearm, rifle, scope
  // and utility in the orbit camera. They are never used as hit volumes.
  const rigGun = new T.Group()
  upper.add(rigGun)
  rigGun.position.set(3.8, -3.5, 5.6)
  const long = new T.Group(),
    short = new T.Group(),
    utility = new T.Group()
  rigGun.add(long, short, utility)
  const optic = new T.Group(),
    extension = new T.Group()
  long.add(optic, extension)
  box(long, [3.5, 0, 0], [9, 2.5, 3.5], barrel)
  box(long, [11.6, 0, 0], [10.4, 2.7, 3.2], barrel)
  box(long, [19.9, 0, 0.35], [8.7, 2, 2.65], boot)
  box(long, [12.6, 0, 2.3], [4.1, 1.8, 1.8], barrel)
  box(long, [13, 0, -3.4], [3.2, 1.7, 5.4], boot).rotation.y = -0.22
  box(long, [8, 0, -2.9], [2.2, 1.6, 4.5], barrel).rotation.y = 0.18
  segment(long, 0.61, 0.61, barrel)([23, 0, 0.7], [32, 0, 0.7])
  segment(long, 0.94, 0.94, barrel)([30, 0, 0.7], [35, 0, 0.7])
  segment(optic, 1.45, 1.45, barrel)([6, 0, 3.6], [18, 0, 3.6])
  segment(optic, 1.6, 2.2, barrel)([16, 0, 3.6], [19, 0, 3.6])
  segment(optic, 1.85, 1.85, glass)([19, 0, 3.6], [19.5, 0, 3.6])
  segment(extension, 1.05, 1.05, barrel)([32, 0, 0.7], [41, 0, 0.7])
  box(short, [19, 0, 0.35], [10.5, 2.15, 2.8], barrel, 0.45)
  box(short, [16.2, 0, -2.5], [2.7, 2, 5.5], boot, 0.45).rotation.y = -0.27
  box(short, [22.2, 0, 1.98], [0.75, 0.8, 0.74], glass, 0.15)
  const can = segment(short, 0.86, 0.86, barrel)
  can([24, 0, 0.4], [30, 0, 0.4])
  const suppressor = short.children[short.children.length - 1]
  const grenade = ball(utility, [14, 0, -1], [2.25, 2.2, 3.5], bag)
  const spoon = box(utility, [14, 0, 2.2], [2.8, 1.2, 1.9], barrel)
  const blade = box(utility, [19.7, 0, -1], [10, 0.7, 1.8], barrel, 0.34)
  const headset = box(upper, [3.4, -5, 6.9], [4.8, 0.8, 0.8], trim, 0.27)
  headset.rotation.y = 0.34
  const neck = segment(torso, 4.05, 3.7, boot)
  box(torso, [0.1, 0, 21.85], [10.2, 12.1, 3.5], trim, 1.5)
  box(torso, [0, 0, 22.95], [9.8, 11.8, 2], cloth, 0.9)
  const limbs = [-1, 1].map((s) => {
    const shoulder: V = [1, s * 8.9, 18]
    const sleeve = segment(torso, 3.7, 3.1, cloth)
    const forearm = segment(torso, 3.02, 2.1, armor)
    const elbow = ball(torso, [0, 0, 0], [3.24, 3.24, 3.24], trim)
    const hand = ball(torso, [0, 0, 0], [2.35, 2.12, 2.5], boot)
    ball(torso, shoulder, [3.7, 3.55, 4.22], cloth)
    box(torso, [1, s * 12.2, 18], [4.2, 1, 2.6], mark, 0.48)
    return {
      s,
      shoulder,
      sleeve,
      forearm,
      elbow,
      hand,
      thigh: segment(rig, 4.5, 3.5, armor),
      calf: segment(rig, 3.78, 2.9, cloth),
      knee: ball(rig, [0, 0, 0], [3.85, 3.48, 4.1], trim),
      shoe: box(rig, [0, 0, 0], [10.6, 6.1, 5.5], boot, 1.3),
    }
  })
  function update(f: Frame, phase: number, before: Frame, after: Frame, gun: string) {
    root.visible = !!f[9]
    if (!root.visible) return
    root.position.set(f[0], f[1], f[2])
    shadow.visible = !f[11]
    const yaw = (f[3] * Math.PI) / 180
    rig.rotation.z = yaw
    const duck = f[5],
      height = 34 - duck * 17.6,
      hipX = -2.7 - duck * 2.3,
      lean = 0.06 + duck * 0.085
    torso.position.set(hipX, 0, height)
    torso.rotation.y = lean
    const pitch = Math.max(-0.92, Math.min(0.98, (f[4] * Math.PI) / 180))
    upper.rotation.y = pitch - lean
    // Keep the probe at the centre of the head even while crouching or looking down.
    const centre = new T.Vector3(-hipX, 0, 64 - 18 * duck - height).applyAxisAngle(Y, -lean)
    upper.position.copy(centre).sub(new T.Vector3(3, 0, 9).applyQuaternion(upper.quaternion))
    neck([0.5, 0, 18], centre.toArray() as V)

    const pistol = sidearms.has(gun),
      rifle = longGuns.has(gun)
    const bomb = /grenade|flashbang|molotov|decoy/i.test(gun)
    const knife = /knife|bayonet|karambit|daggers|kukri/i.test(gun)
    rigGun.visible = !!gun
    long.visible = rifle
    short.visible = pistol
    utility.visible = bomb || knife
    optic.visible = scoped.has(gun)
    extension.visible = gun === 'M4A1-S' || gun === 'AWP'
    suppressor.visible = gun === 'USP-S'
    grenade.visible = bomb
    spoon.visible = bomb
    blade.visible = knife
    rigGun.rotation.y = rifle || pistol ? 0 : 0.34
    rigGun.position.y = rifle ? -3.5 : pistol ? -1.4 : -4
    long.scale.x = compact.has(gun) ? 0.8 : 1
    const dx = after[0] - before[0],
      dy = after[1] - before[1]
    const distance = Math.hypot(dx, dy)
    const step = distance > 0.001 && distance < 80 && before[9] && after[9] ? Math.min(1, f[8] / 182) : 0
    const forward = (step * (dx * Math.cos(yaw) + dy * Math.sin(yaw))) / (distance || 1)
    const lateral = (step * (-dx * Math.sin(yaw) + dy * Math.cos(yaw))) / (distance || 1)
    const amplitude = f[11] ? 0 : Math.sin(phase) * (1 - duck * 0.38)
    for (const { s, shoe, knee, calf, thigh, shoulder, sleeve, forearm, elbow, hand } of limbs) {
      const foot: V = [
        s * (4.2 + amplitude * forward * 10),
        s * (7 + duck * 1.1 + amplitude * lateral * 4.1),
        f[11] ? 10 + s * 3 : 3 + Math.max(0, s * Math.cos(phase) * step) * 4.2,
      ]
      const hip: V = [hipX, 5 * s, height]
      const joint = hinge(hip, foot, [1, 0.14 * s, 0.02], 16.4)
      thigh(hip, joint)
      calf(joint, foot)
      shoe.position.set(foot[0] + 1, foot[1], foot[2])
      shoe.rotation.z = s * 0.1 - 0.22 * lateral
      shoe.rotation.y = (foot[2] - 3) * 0.04
      knee.position.set(...joint)
      let anchor: V
      if (!rifle && !pistol && (s > 0 || !rigGun.visible))
        anchor = [8 + s * 1.5, s * 8, 5 + s * step * Math.sin(phase) * 4]
      else {
        const grip: V = rifle
          ? s > 0
            ? [19 * long.scale.x, 0, -1.9]
            : [8, 0, -2.7]
          : pistol
            ? [16 + s, s * 1.1, -2.6]
            : [13, 0, -1.8]
        anchor = point(grip)
          .applyQuaternion(rigGun.quaternion)
          .add(rigGun.position)
          .applyQuaternion(upper.quaternion)
          .add(upper.position)
          .toArray() as V
      }
      const bend = hinge(shoulder, anchor, [-0.22, 0.69 * s, -1], 12.4)
      sleeve(shoulder, bend)
      forearm(bend, anchor)
      elbow.position.set(...bend)
      hand.position.set(...anchor)
    }
  }
  return { root, update, friendly }
}
