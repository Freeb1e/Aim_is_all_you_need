import { chromium } from '@playwright/test'

// Measure the actual scene (not just browser refresh). We count WebGL main
// framebuffer clears during continuous playback, excluding offscreen shadow maps.
const browser = await chromium.launch({
  channel: process.env.AIM_BROWSER ?? (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
  args: [
    '--no-first-run',
    '--disable-background-networking',
    ...(process.argv.includes('--software') ? ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] : []),
  ],
})
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const issues = []
  page.on('pageerror', (e) => issues.push(e.message))
  await page.addInitScript(() => {
    const proto = WebGL2RenderingContext.prototype
    const bind = proto.bindFramebuffer
    const clear = proto.clear
    const current = new WeakMap()
    window.renderTimes = []
    proto.bindFramebuffer = function (target, fb) {
      if (target !== this.READ_FRAMEBUFFER) current.set(this, fb)
      return bind.call(this, target, fb)
    }
    proto.clear = function (mask) {
      if (!current.get(this) && mask & this.COLOR_BUFFER_BIT) window.renderTimes.push(performance.now())
      return clear.call(this, mask)
    }
  })
  await page.goto(process.env.AIM_WEB_URL ?? 'http://127.0.0.1:8765/')
  await page.waitForSelector('.hud-right')
  const info = await page.evaluate(() => {
    const canvas = document.querySelector('canvas.world')
    const gl = canvas.getContext('webgl2')
    if (!gl) throw new Error('WebGL 2 unavailable')
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    return {
      renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unavailable',
      width: canvas.width,
      height: canvas.height,
      start: document.querySelector('.markers-row .mono')?.textContent,
    }
  })
  const button = (name) => page.getByRole('button', { name, exact: true }).click()
  await button('循环播放')
  await button('播放')
  const sample = () =>
    page.evaluate(async () => {
      await new Promise((r) => setTimeout(r, 700))
      window.renderTimes = []
      await new Promise((r) => setTimeout(r, 4000))
      const times = window.renderTimes
      const deltas = times
        .slice(1)
        .map((t, i) => t - times[i])
        .sort((a, b) => a - b)
      const fps = ((times.length - 1) * 1e3) / (times.at(-1) - times[0])
      return {
        frames: times.length,
        fps: Number(fps.toFixed(1)),
        p95ms: Math.round(deltas[Math.floor(deltas.length * 0.95)]),
      }
    })
  const third = await sample()
  await button('第一人称')
  const first = await sample()
  if (!first.fps || !third.fps || issues.length)
    throw new Error('No frames or renderer error ' + issues.join(', '))
  console.log(JSON.stringify({ ...info, third, first }, null, 2))
} finally {
  await browser.close()
}
