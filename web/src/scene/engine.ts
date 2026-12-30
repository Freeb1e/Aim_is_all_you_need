import * as T from 'three'
import { avatar } from './mannequin'
import { addSky, dir, freeTree, makeMap, xyz, type GeometryData } from './map'
import { clamp, nearest } from '../format'
import type { Clip, Frame, Match, Track } from '../types'

export type ViewSettings = {
  plan: boolean
  first: boolean
  wide: boolean
  axis: boolean
  guide: boolean
  fire: boolean
  trail: boolean
  frustum: boolean
  clean: boolean
  points: boolean
  impacts: boolean
  names: boolean
  smoke: boolean
  proxies: boolean
  orbit: 'actor' | 'target' | 'middle'
  xray: boolean
}

export const defaults: ViewSettings = {
  plan: false,
  first: false,
  wide: true,
  axis: true,
  guide: true,
  fire: true,
  trail: true,
  frustum: false,
  clean: false,
  points: false,
  impacts: true,
  names: true,
  smoke: true,
  proxies: true,
  orbit: 'actor',
  xray: false,
}

const UP = new T.Vector3(0, 0, 1)
const color = {
  view: '#00ddff',
  guide: '#efffbe',
  fire: '#ffb740',
  enemy: '#ff8455',
  self: '#8edcf5',
  trail: '#c6ff43',
}
const eye = (f: Frame) => xyz(f).addScaledVector(UP, 64 - f[5] * 18)
const rad = Math.PI / 180
const TAU = 2 * Math.PI
const fmt = (n: number) => n.toFixed(2) + '°'

export class Engine {
  private scene = new T.Scene()
  private camera = new T.PerspectiveCamera(44, 16 / 9, 0.7, 10000)
  private renderer: T.WebGLRenderer
  private light: T.DirectionalLight
  private overlay: CanvasRenderingContext2D
  private avatars = new Map<string, ReturnType<typeof avatar>>()
  private world: ReturnType<typeof makeMap>
  private smoke: T.Mesh[] = []
  private width = 0
  private height = 0
  private ro: ResizeObserver
  private destroyed = false
  private index = 0
  private frac = 0
  private view: ViewSettings
  private lastFocus = ''
  private clip?: Clip
  private names: Record<string, string> = {}
  private cameraOrbit = { yaw: 0, pitch: 0, scale: 1, panX: 0, panY: 0 }
  private dragging?: { x: number; y: number; pan: boolean; id: number }
  private positions = new Map<string, Frame>()
  private lastFrame = new Map<string, number>()
  private shotIndex = -1
  private phase = new Map<string, number[]>()
  constructor(
    private canvas: HTMLCanvasElement,
    over: HTMLCanvasElement,
    world: GeometryData,
    view: ViewSettings,
  ) {
    this.view = view
    const context = canvas.getContext('webgl2', {
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    })
    if (!context) throw new Error('WebGL 2 unavailable')
    this.renderer = new T.WebGLRenderer({
      canvas,
      context,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    })
    this.renderer.setClearColor('#9ab2c0')
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = T.PCFShadowMap
    this.renderer.shadowMap.autoUpdate = false
    this.camera.up.copy(UP)
    this.world = makeMap(world)
    this.scene.add(this.world)
    this.light = addSky(this.scene)
    this.overlay = over.getContext('2d')!
    this.ro = new ResizeObserver(this.resize)
    this.ro.observe(canvas)
    canvas.addEventListener('pointerdown', this.down)
    canvas.addEventListener('pointermove', this.move)
    canvas.addEventListener('pointerup', this.up)
    canvas.addEventListener('pointercancel', this.up)
    canvas.addEventListener('wheel', this.zoom, { passive: false })
    canvas.addEventListener('contextmenu', this.menu)
    this.resize()
  }
  private menu = (e: Event) => e.preventDefault()
  private down = (e: PointerEvent) => {
    if (this.view.first) return
    this.canvas.setPointerCapture(e.pointerId)
    this.dragging = { x: e.clientX, y: e.clientY, pan: e.button === 2 || e.shiftKey, id: e.pointerId }
  }
  private up = (e: PointerEvent) => {
    if (this.dragging?.id === e.pointerId) this.dragging = undefined
  }
  private move = (e: PointerEvent) => {
    const d = this.dragging
    if (!d || d.id !== e.pointerId || this.view.first) return
    const x = e.clientX - d.x,
      y = e.clientY - d.y
    d.x = e.clientX
    d.y = e.clientY
    const orbit = this.cameraOrbit
    if (d.pan) {
      orbit.panX -= x * orbit.scale * 0.28
      orbit.panY += y * orbit.scale * 0.28
    } else {
      orbit.yaw -= x * 0.006
      orbit.pitch = clamp(orbit.pitch + y * 0.006, -0.64, 1.27)
    }
    this.paint()
  }
  private zoom = (e: WheelEvent) => {
    if (this.view.first) return
    e.preventDefault()
    const orbit = this.cameraOrbit
    orbit.scale = clamp(orbit.scale * Math.exp(e.deltaY * 0.0012), 0.18, 5)
    this.paint()
  }
  reset = () => {
    this.cameraOrbit = { yaw: 0, pitch: 0, scale: 1, panX: 0, panY: 0 }
    this.paint()
  }
  private resize = () => {
    if (this.destroyed) return
    const w = this.canvas.clientWidth,
      h = this.canvas.clientHeight
    if (w < 2 || h < 2) return
    this.width = w
    this.height = h
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    this.renderer.setPixelRatio(ratio)
    this.renderer.setSize(w, h, false)
    this.overlay.canvas.width = Math.round(w * ratio)
    this.overlay.canvas.height = Math.round(h * ratio)
    this.overlay.setTransform(ratio, 0, 0, ratio, 0, 0)
    this.paint()
  }
  setClip(c: Clip, m: Match, idx: number) {
    this.names = Object.fromEntries(m.players.map((p) => [p.id, p.name]))
    this.index = clamp(idx, 0, c.ticks.length - 1)
    this.clip = c
    const spare = [...this.avatars.values()]
    this.avatars.clear()
    this.lastFrame.clear()
    this.phase.clear()
    const team = c.players.find((p) => p.pid === c.pid)!.side
    for (const track of c.players) {
      this.lastFrame.set(
        track.pid,
        track.frames.findLastIndex((f) => !!f[9]),
      )
      const reuse = spare.findIndex((m) => m.friendly === (track.side === team))
      const man = reuse < 0 ? avatar(track.side === team) : spare.splice(reuse, 1)[0]
      this.avatars.set(track.pid, man)
      if (!man.root.parent) this.scene.add(man.root)
      let p = 0
      this.phase.set(
        track.pid,
        track.frames.map((f, i) => {
          if (i) p += Math.min(f[8], 260) * (c.times[i] - c.times[i - 1]) * 0.000068
          return p
        }),
      )
    }
    for (const av of spare) {
      this.scene.remove(av.root)
      freeTree(av.root)
    }
    for (const s of this.smoke) {
      this.scene.remove(s)
      freeTree(s)
    }
    this.smoke = c.smokes.map((s) => {
      const mesh = new T.Mesh(
        new T.SphereGeometry(144, 18, 14),
        new T.MeshStandardMaterial({
          color: 0x889094,
          roughness: 1,
          transparent: true,
          opacity: 0.68,
          depthWrite: false,
          flatShading: true,
        }),
      )
      mesh.position.copy(xyz(s.pos)).addScaledVector(UP, 58)
      mesh.scale.z = 0.88
      this.scene.add(mesh)
      return mesh
    })
    const focus = xyz(c.players.find((p) => p.pid === c.pid)!.frames[this.index])
    this.light.target.position.copy(focus)
    this.light.position.copy(focus).add(new T.Vector3(1260, 960, 2070))
    this.renderer.shadowMap.needsUpdate = true
    this.lastFocus = ''
    this.frac = 0
    this.reset()
  }
  draw(i: number, view: ViewSettings, frac = 0) {
    if (!this.clip || this.destroyed) return
    this.index = clamp(i, 0, this.clip.ticks.length - 1)
    this.frac = frac
    if (view.orbit !== this.view.orbit) this.cameraOrbit = { yaw: 0, pitch: 0, scale: 1, panX: 0, panY: 0 }
    this.view = view
    this.paint()
  }
  private current(track: Track) {
    const c = this.clip!,
      i = this.index,
      lo = track.frames[i],
      next = track.frames[i + 1]
    if (!this.frac || !next || !c.good[i + 1] || !lo[9] || !next[9]) return lo
    const value = [...lo] as Frame
    for (let j = 0; j < 6; j++) {
      let dx = next[j] - lo[j]
      if (j === 3) dx = ((dx + 540) % 360) - 180
      value[j] = lo[j] + dx * this.frac
    }
    return value
  }
  private paint() {
    if (!this.width || !this.height || !this.clip || this.destroyed) return
    const c = this.clip,
      i = this.index,
      tick = c.ticks[i],
      v = this.view
    if (v.plan) return
    this.positions.clear()
    for (const p of c.players) {
      const f = this.current(p),
        model = this.avatars.get(p.pid)!
      this.positions.set(p.pid, f)
      if (!v.proxies || !f[9] || (v.first && p.pid === c.pid)) {
        model.root.visible = false
        continue
      }
      const phases = this.phase.get(p.pid)!
      const phase = phases[i] + ((phases[i + 1] ?? phases[i]) - phases[i]) * this.frac
      model.update(f, phase, p.frames[Math.max(0, i - 1)], p.frames[i + 1] ?? f, p.guns[i])
    }
    const actor = this.positions.get(c.pid)!,
      target = c.target ? this.positions.get(c.target) : null
    const settled = (pid: string, frame: Frame) => {
      const last = this.lastFrame.get(pid) ?? -1
      return last < 0 || last >= i ? frame : c.players.find((p) => p.pid === pid)!.frames[last]
    }
    const origin = settled(c.pid, actor)
    const E = eye(origin),
      F = dir(origin[3], origin[4])
    const H = target ? eye(settled(c.target!, target)) : E.clone().addScaledVector(F, 400)
    const sample = c.targetData?.[i]
    const alt = v.wide !== (c.aspect === '16:9') ? c.altView?.[i] : undefined
    const showHead = alt?.[1] ?? sample?.[5],
      showBody = alt?.[0] ?? sample?.[4]
    const cut = this.world.cut
    cut.normal.value.set(0, 0, 0)
    cut.xray.value = !v.clean && !v.first && v.xray ? 1 : 0
    if (v.first) {
      this.camera.fov = (2 * Math.atan(Math.tan((rad * origin[7]) / 2) * 0.75)) / rad
      this.camera.aspect = v.wide ? 16 / 9 : 4 / 3
      this.camera.position.copy(E)
      this.camera.lookAt(E.clone().add(F))
    } else {
      const key = c.pid + '-' + c.target + '-' + v.orbit
      if (key !== this.lastFocus) {
        this.lastFocus = key
        this.renderer.shadowMap.needsUpdate = true
      }
      const orbit = this.cameraOrbit
      const hasTarget = !!target && (this.lastFrame.get(c.target!) ?? -1) >= 0
      const between = H.clone().sub(E),
        distance = between.length()
      const tangent = hasTarget ? between.clone().normalize() : F.clone()
      tangent.z = 0
      if (tangent.lengthSq() < 0.001) tangent.set(1, 0, 0)
      tangent.normalize()
      const pivot = E.clone()
      let dist = 146
      let [shoulder, lift] = c.camera?.[v.orbit === 'target' ? 1 : 0] ?? [102, 47]
      if (v.orbit === 'target' && hasTarget) {
        pivot.copy(H)
        tangent.multiplyScalar(-1)
      }
      if (v.orbit === 'middle' && hasTarget) {
        pivot.lerp(H, 0.5)
        tangent.applyAxisAngle(UP, -Math.PI * 0.42)
        dist = distance * 0.74 + 85
        shoulder = 0
        lift = dist * 0.54
      }
      const right = tangent.clone().cross(UP).normalize()
      const pan = right.clone().multiplyScalar(orbit.panX).addScaledVector(UP, orbit.panY)
      const base = pivot.clone().add(pan)
      const diff = tangent
        .clone()
        .multiplyScalar(-dist)
        .addScaledVector(right, shoulder)
        .addScaledVector(UP, lift)
      diff.applyAxisAngle(right, -orbit.pitch).applyAxisAngle(UP, orbit.yaw).multiplyScalar(orbit.scale)
      // Cut foreground geometry on the camera-facing side of the pivot.
      // This material-only section never changes POV or any analytic ray.
      cut.point.value.copy(base)
      const cutDirection = diff.clone()
      cutDirection.z = 0
      if (v.orbit !== 'middle' && Math.abs(orbit.yaw) < 0.5) cutDirection.copy(tangent).negate()
      cut.normal.value.copy(cutDirection.normalize())
      this.camera.position.copy(base).add(diff)
      const aim = base.clone().addScaledVector(UP, -19)
      const isChase = v.orbit !== 'middle' || !hasTarget
      if (isChase) {
        const other = (v.orbit === 'target' && hasTarget ? E : H).clone().add(pan).addScaledVector(UP, -14)
        const far = other.sub(this.camera.position).normalize()
        const amount = 0.45 * Math.max(0, 1 - Math.abs(orbit.yaw) * 1.22) * Math.min(1, orbit.scale)
        aim.sub(this.camera.position).normalize().lerp(far, amount).add(this.camera.position)
      }
      this.camera.fov = 48
      this.camera.aspect = 16 / 9
      this.camera.lookAt(aim)
    }
    this.camera.updateProjectionMatrix()
    this.camera.updateMatrixWorld()
    this.smoke.forEach((mesh, idx) => {
      const s = c.smokes[idx]
      mesh.visible = v.smoke && tick >= s.start && tick <= s.end
    })
    this.renderer.render(this.scene, this.camera)
    const ctx = this.overlay
    ctx.clearRect(0, 0, this.width, this.height)
    if (!v.clean) {
      const wall = c.wall[i] > 0 ? c.wall[i] : 2500
      const depth = sample?.[3] ?? 900
      const viewEnd = E.clone().addScaledVector(F, Math.min(wall, Math.max(260, depth + 60)))
      if (!v.first && v.frustum && actor[9]) {
        const right = F.clone().cross(UP).normalize(),
          up = right.clone().cross(F)
        const d = Math.min(280, depth * 0.6)
        const hw = Math.tan((rad * actor[7]) / 2) * d,
          hh = hw * 0.75
        const corners = [
          [-1, -1],
          [-1, 1],
          [1, 1],
          [1, -1],
        ].map(([x, y]) =>
          E.clone()
            .addScaledVector(F, d)
            .addScaledVector(right, x * hw * (v.wide ? 4 / 3 : 1))
            .addScaledVector(up, y * hh),
        )
        for (let k = 0; k < 4; k++) {
          this.line(E, corners[k], color.view, 0.43, 1, [4, 3])
          this.line(corners[k], corners[(k + 1) % 4], color.view, 0.48, 1.25)
        }
      }
      if (actor[9]) {
        if (!v.first && v.axis) {
          this.line(E.clone().addScaledVector(F, 11), viewEnd, color.view, 0.95, 2.25)
          if (wall <= depth + 60) this.ring(viewEnd, color.view, 3.7)
        }
        if (v.guide && target?.[9]) {
          const end = E.clone().lerp(H, Math.min(1, (sample?.[12] ?? depth) / Math.max(depth, 0.001)))
          if (!v.first) {
            this.line(E, end, color.guide, 0.89, 1.55, [5, 5])
            if (v.xray) this.line(end, H, color.guide, 0.42, 1, [2, 5])
          }
          if (showHead || (!v.first && v.xray)) this.ring(H, color.guide, 4.4)
        }
        if (v.trail) this.trail(depth)
      }
      this.shotIndex = c.shots.findLastIndex((s) => s.pid === c.pid && s.tick <= tick)
      const shot = c.shots[this.shotIndex]
      if (shot?.origin && shot.angles && v.fire) {
        const age = (tick - shot.tick) * c.interval
        if (age < 0.19) {
          const begin = xyz(shot.origin),
            d = dir(...shot.angles),
            end = begin.clone().addScaledVector(d, Math.min(shot.wall ?? 2500, depth))
          if (!v.first) this.line(begin.clone().addScaledVector(d, 13), end, color.fire, 1 - age * 3, 2.4)
          this.ring(end, color.fire, 4.9, true)
        }
      }
      if (v.impacts && shot?.impacts.length && (tick - shot.tick) * c.interval < 0.28) {
        // Draw observed coordinates only. Multiple impacts stay distinct, even
        // when excluded from the single-projectile concentration estimate.
        for (const impact of shot.impacts) this.ring(xyz(impact), '#ff94e1', 5.5)
      }
      if (v.points && actor[9] && target?.[9] && sample && c.probes) {
        const mask = alt?.[3] ?? sample[11]
        const y = target[3] * rad
        c.probes.forEach(([lateral, height, drop], k) => {
          const seen = !!(mask & (1 << k))
          if (!seen && v.first) return
          const pos = new T.Vector3(
            target[0] + Math.sin(y) * lateral,
            target[1] - Math.cos(y) * lateral,
            target[2] + height - drop * target[5],
          )
          const screen = this.project(pos)
          if (!screen) return
          ctx.save()
          ctx.fillStyle = seen ? '#75ff9f' : '#f28b7e'
          ctx.strokeStyle = '#101921'
          ctx.lineWidth = 1.2
          ctx.beginPath()
          ctx.arc(screen.x, screen.y, seen ? 2.6 : 2.2, 0, TAU)
          ctx.fill()
          ctx.stroke()
          ctx.restore()
        })
      }
      if (v.names) {
        if (!v.first && actor[9]) this.badge(E.clone().addScaledVector(UP, 12), c.pid, actor, true)
        if (target?.[9] && c.target && (!v.first || !!showBody))
          this.badge(H.clone().addScaledVector(UP, 12), c.target, target, false)
      }
    }
    if (v.first) {
      this.crosshair()
      if (actor[12] && actor[7] < 90) this.scope()
      if (actor[10] > 0 && v.smoke) {
        ctx.fillStyle = 'rgba(239,245,255,' + Math.min(0.68, actor[10] * 0.32) + ')'
        ctx.fillRect(0, 0, this.width, this.height)
      }
      if (!v.clean && v.guide && sample && showHead && target?.[9]) {
        const q = this.project(H)
        if (q && Math.abs(q.x - this.width * 0.5) > 42) {
          ctx.strokeStyle = 'rgba(255,249,198,.67)'
          ctx.setLineDash([3, 4])
          ctx.beginPath()
          ctx.moveTo(this.width / 2, this.height / 2)
          ctx.lineTo(q.x, q.y)
          ctx.stroke()
          ctx.setLineDash([])
          ctx.fillStyle = '#fff'
          ctx.font = '11px "IBM Plex Mono",monospace'
          ctx.fillText(fmt(sample[2]), (q.x + this.width / 2) / 2, (q.y + this.height / 2) / 2 + 15)
        }
      }
    }
  }
  private trail(depth: number) {
    const c = this.clip!,
      i = this.index
    const actor = c.players.find((t) => t.pid === c.pid)!
    const begin = nearest(c.times, c.times[i] - 420)
    let previous: T.Vector3 | undefined
    for (let j = begin; j <= i; j++) {
      const f = actor.frames[j]
      if (!f[9] || !c.good[j]) {
        previous = undefined
        continue
      }
      const d = clamp(depth, 140, 1600)
      const pos = eye(f).addScaledVector(dir(f[3], f[4]), d)
      if (previous) this.line(previous, pos, color.trail, 0.2 + (0.77 * (j - begin)) / (i - begin || 1), 2)
      previous = pos
    }
  }
  private project(q: T.Vector3) {
    const v = q.clone().project(this.camera)
    if (v.z > 1 || v.z < -1) return null
    return { x: ((1 + v.x) * this.width) / 2, y: ((1 - v.y) * this.height) / 2 }
  }
  private line(a: T.Vector3, b: T.Vector3, c: string, alpha = 1, width = 1, dash: number[] = []) {
    const p = this.project(a),
      q = this.project(b)
    if (!p || !q) return
    const g = this.overlay
    g.save()
    g.globalAlpha = alpha
    g.lineCap = 'round'
    g.setLineDash(dash)
    g.beginPath()
    g.moveTo(p.x, p.y)
    g.lineTo(q.x, q.y)
    g.lineWidth = width + 1.65
    g.strokeStyle = 'rgba(13,19,25,.5)'
    g.stroke()
    g.lineWidth = width
    g.strokeStyle = c
    g.stroke()
    g.restore()
  }
  private ring(pos: T.Vector3, c: string, size: number, diamond = false) {
    const p = this.project(pos)
    if (!p) return
    const g = this.overlay
    g.save()
    g.translate(p.x, p.y)
    g.beginPath()
    if (diamond) {
      g.rotate(Math.PI / 4)
      g.rect(-size / 1.5, -size / 1.5, size * 1.33, size * 1.33)
    } else g.arc(0, 0, size, 0, TAU)
    g.strokeStyle = '#11191b'
    g.lineWidth = 3.3
    g.stroke()
    g.strokeStyle = c
    g.lineWidth = 1.8
    g.stroke()
    g.restore()
  }
  private badge(pos: T.Vector3, pid: string, f: Frame, own: boolean) {
    const p = this.project(pos)
    if (!p || p.x < 0 || p.x > this.width || p.y < 0 || p.y > this.height) return
    const ctx = this.overlay
    ctx.save()
    const accent = own ? color.self : color.enemy
    ctx.font = '600 12px "IBM Plex Sans Variable",sans-serif'
    const name = (this.names[pid] || '?').slice(0, 20),
      w = Math.ceil(ctx.measureText(name).width + 52)
    const x = clamp(p.x, w / 2 + 3, this.width - w / 2 - 3)
    const y = Math.max(36, p.y - (this.view.first ? 15 : 12))
    ctx.fillStyle = 'rgba(14,20,23,.88)'
    ctx.beginPath()
    ctx.roundRect(x - w / 2, y - 25, w, 24, 4)
    ctx.fill()
    ctx.fillStyle = accent
    ctx.fillRect(x - w / 2 + 1, y - 3, (w - 2) * Math.min(1, f[6] / 100), 2)
    ctx.textAlign = 'left'
    ctx.fillText(name, x - w / 2 + 8, y - 10)
    ctx.fillStyle = '#fff'
    ctx.font = '500 11px "IBM Plex Mono",monospace'
    ctx.textAlign = 'right'
    ctx.fillText(String(f[6]), x + w / 2 - 7, y - 10)
    ctx.fillStyle = accent
    ctx.beginPath()
    ctx.moveTo(x - 4, y + 3)
    ctx.lineTo(x + 4, y + 3)
    ctx.lineTo(x, y + 7)
    ctx.fill()
    ctx.restore()
  }
  private crosshair() {
    const g = this.overlay
    g.save()
    g.translate(this.width / 2, this.height / 2)
    g.beginPath()
    for (let i = 0; i < 4; i++) {
      g.moveTo(3, 0)
      g.lineTo(10, 0)
      g.rotate(Math.PI / 2)
    }
    g.lineWidth = 3
    g.strokeStyle = 'rgba(5,10,6,.84)'
    g.stroke()
    g.lineWidth = 1.5
    g.strokeStyle = '#9aff53'
    g.stroke()
    g.restore()
  }
  private scope() {
    const g = this.overlay,
      w = this.width,
      h = this.height
    g.save()
    g.beginPath()
    g.rect(0, 0, w, h)
    g.ellipse(w / 2, h / 2, h * 0.51 * (this.view.wide ? 1 : 4 / 3), h * 0.51, 0, 0, TAU)
    g.fillStyle = 'rgba(4,6,7,.96)'
    g.fill('evenodd')
    g.strokeStyle = '#111'
    g.beginPath()
    g.moveTo(w / 2, 0)
    g.lineTo(w / 2, h)
    g.moveTo(0, h / 2)
    g.lineTo(w, h / 2)
    g.stroke()
    g.restore()
  }
  destroy() {
    this.destroyed = true
    this.ro.disconnect()
    this.canvas.removeEventListener('pointerdown', this.down)
    this.canvas.removeEventListener('pointermove', this.move)
    this.canvas.removeEventListener('pointerup', this.up)
    this.canvas.removeEventListener('pointercancel', this.up)
    this.canvas.removeEventListener('wheel', this.zoom)
    this.canvas.removeEventListener('contextmenu', this.menu)
    freeTree(this.scene)
    this.renderer.dispose()
  }
}
