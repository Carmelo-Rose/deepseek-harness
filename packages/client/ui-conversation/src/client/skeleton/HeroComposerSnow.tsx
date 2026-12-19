/**
 * Seasonal snowfall above the blank-home composer card and corner frost crystals inside it.
 * All layers are pointer-passive except the top-right hide action pill.
 */
import { useEffect, useRef } from 'react'
import css from './HeroComposerSnow.module.css'

/** Props for the top-edge snowfall canvas and hover hide button. */
export interface HeroComposerSnowOverlayProps {
  /** Render a single static frame without continuous animation when reduced motion is active. */
  readonly reducedMotion: boolean
  /** Accessible and visible label for the hide action pill. */
  readonly hideLabel: string
  /** Persist dismissal of the homepage snow effect. */
  readonly onHide: () => void
}

/** Props for the inner-card corner frost condensation overlay. */
export interface HeroComposerFrostOverlayProps {
  /** Smoothly hide the frost once the user enters text. */
  readonly melted: boolean
}

interface Snowflake {
  x: number
  y: number
  radius: number
  vy: number
  vx: number
  phase: number
  opacity: number
}

interface SnowPalette {
  flakeRgb: string
  pileTop: string
  pileMid: string
  pileEdge: string
}

interface NucleationCenter {
  readonly cx: number
  readonly cy: number
  readonly reach: number
  readonly freq: number
  readonly phase: number
  readonly weight: number
}

const STAGE_HEIGHT = 84
const CARD_CORNER_INSET = 24
const MAX_PILE_HEIGHT = 6.0
const BASE_PILE_HEIGHT = 2.2
const FLAKE_COUNT = 28

function readPalette(canvas: HTMLCanvasElement): SnowPalette {
  const styles = getComputedStyle(canvas)
  return {
    flakeRgb: styles.getPropertyValue('--dsh-snow-flake-rgb').trim() || '140, 186, 234',
    pileTop: styles.getPropertyValue('--dsh-snow-pile-top').trim() || 'rgba(206, 227, 246, 0.92)',
    pileMid: styles.getPropertyValue('--dsh-snow-pile-mid').trim() || 'rgba(176, 209, 241, 0.72)',
    pileEdge: styles.getPropertyValue('--dsh-snow-pile-edge').trim() || 'rgba(164, 198, 234, 0.50)',
  }
}

function cornerTaper(index: number, length: number): number {
  const fromEdge = Math.min(index, length - 1 - index)
  if (fromEdge < CARD_CORNER_INSET) return 0
  const ramp = (fromEdge - CARD_CORNER_INSET) / 14
  return ramp >= 1 ? 1 : ramp * ramp * (3 - 2 * ramp)
}

function seedPile(width: number): Float32Array {
  const count = Math.max(1, Math.ceil(width))
  const pile = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    const wave = 2.6 + 0.85 * Math.sin(i * 0.045) + 0.45 * Math.cos(i * 0.11 + 1.2)
    pile[i] = wave * cornerTaper(i, count)
  }
  return pile
}

function spawnFlake(width: number, randomY: boolean): Snowflake {
  return {
    x: Math.random() * Math.max(1, width),
    y: randomY ? Math.random() * (STAGE_HEIGHT - 12) : -4 - Math.random() * 24,
    radius: 0.85 + Math.random() * 1.25,
    vy: 14 + Math.random() * 20,
    vx: (Math.random() - 0.5) * 8,
    phase: Math.random() * Math.PI * 2,
    opacity: 0.45 + Math.random() * 0.45,
  }
}

function depositSnow(pile: Float32Array, cx: number, amount: number): void {
  const center = Math.round(cx)
  const spread = 6
  const start = Math.max(CARD_CORNER_INSET, center - spread)
  const end = Math.min(pile.length - 1 - CARD_CORNER_INSET, center + spread)
  for (let i = start; i <= end; i++) {
    const dist = (i - cx) / 3.2
    const bump = amount * Math.exp(-dist * dist) * cornerTaper(i, pile.length)
    const next = (pile[i] ?? 0) + bump
    pile[i] = next > MAX_PILE_HEIGHT ? MAX_PILE_HEIGHT : next
  }
}

function smoothAndMelt(pile: Float32Array, dt: number): void {
  const len = pile.length
  if (len <= CARD_CORNER_INSET * 2 + 2) return
  const decay = Math.min(0.25, dt * 0.18)
  let prev = pile[CARD_CORNER_INSET] ?? 0
  for (let i = CARD_CORNER_INSET + 1; i < len - 1 - CARD_CORNER_INSET; i++) {
    const cur = pile[i] ?? 0
    const next = pile[i + 1] ?? 0
    const blurred = prev * 0.15 + cur * 0.7 + next * 0.15
    const baseline = BASE_PILE_HEIGHT * cornerTaper(i, len)
    prev = cur
    pile[i] = blurred + (baseline - blurred) * decay
  }
}

function drawFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  pile: Float32Array,
  flakes: readonly Snowflake[],
  palette: SnowPalette,
): void {
  ctx.clearRect(0, 0, width, height)

  const baseLineY = height - 2
  const startX = CARD_CORNER_INSET
  const endX = Math.max(startX + 1, pile.length - 1 - CARD_CORNER_INSET)

  if (endX > startX) {
    const gradient = ctx.createLinearGradient(0, baseLineY - MAX_PILE_HEIGHT, 0, baseLineY)
    gradient.addColorStop(0, palette.pileTop)
    gradient.addColorStop(1, palette.pileMid)

    ctx.beginPath()
    ctx.moveTo(startX, baseLineY)
    for (let x = startX; x <= endX; x++) {
      ctx.lineTo(x, baseLineY - (pile[x] ?? 0))
    }
    ctx.lineTo(endX, baseLineY)
    ctx.closePath()
    ctx.fillStyle = gradient
    ctx.fill()

    ctx.beginPath()
    ctx.moveTo(startX, baseLineY)
    for (let x = startX; x <= endX; x++) {
      ctx.lineTo(x, baseLineY - (pile[x] ?? 0))
    }
    ctx.strokeStyle = palette.pileEdge
    ctx.lineWidth = 0.9
    ctx.stroke()
  }

  for (const flake of flakes) {
    ctx.fillStyle = `rgba(${palette.flakeRgb}, ${flake.opacity.toFixed(2)})`
    ctx.beginPath()
    ctx.arc(flake.x, flake.y, flake.radius, 0, Math.PI * 2)
    ctx.fill()
  }
}

/**
 * Render ambient snowfall and top-edge snow accumulation above the blank-home composer card.
 * @param props - motion preference, hide button label, and hide callback.
 * @returns the top-edge snow stage element.
 */
export function HeroComposerSnowOverlay({ reducedMotion, hideLabel, onHide }: HeroComposerSnowOverlayProps) {
  const stageRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const stage = stageRef.current
    const canvas = canvasRef.current
    if (stage === null || canvas === null) return
    const ctx = canvas.getContext('2d')
    if (ctx === null) return

    let width = Math.max(240, stage.clientWidth || 680)
    const height = STAGE_HEIGHT
    let dpr = Math.min(window.devicePixelRatio || 1, 2)
    let pile = seedPile(width)
    let flakes = Array.from({ length: FLAKE_COUNT }, () => spawnFlake(width, true))
    let palette = readPalette(canvas)
    let rafId: number | undefined
    let lastTime = performance.now()

    const resize = (): void => {
      const nextWidth = Math.max(240, stage.clientWidth || 680)
      const nextDpr = Math.min(window.devicePixelRatio || 1, 2)
      if (nextWidth === width && nextDpr === dpr && canvas.width > 0) return
      width = nextWidth
      dpr = nextDpr
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      pile = seedPile(width)
      flakes = Array.from({ length: FLAKE_COUNT }, () => spawnFlake(width, true))
      drawFrame(ctx, width, height, pile, flakes, palette)
    }

    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    drawFrame(ctx, width, height, pile, flakes, palette)

    const step = (now: number): void => {
      rafId = undefined
      if (document.hidden || reducedMotion) return
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000))
      lastTime = now

      for (const [i, flake] of flakes.entries()) {
        flake.phase += dt * 1.8
        flake.x += (flake.vx + Math.sin(flake.phase) * 9) * dt
        flake.y += flake.vy * dt
        if (flake.x < -4) flake.x = width + 4
        if (flake.x > width + 4) flake.x = -4

        const col = Math.max(0, Math.min(pile.length - 1, Math.round(flake.x)))
        const surfaceY = height - 2 - (pile[col] ?? 0)
        if (flake.y >= surfaceY) {
          depositSnow(pile, flake.x, 0.38 + flake.radius * 0.22)
          flakes[i] = spawnFlake(width, false)
        }
      }

      smoothAndMelt(pile, dt)
      drawFrame(ctx, width, height, pile, flakes, palette)
      rafId = window.requestAnimationFrame(step)
    }

    const startLoop = (): void => {
      if (reducedMotion || document.hidden || rafId !== undefined) return
      lastTime = performance.now()
      rafId = window.requestAnimationFrame(step)
    }

    const stopLoop = (): void => {
      if (rafId !== undefined) {
        window.cancelAnimationFrame(rafId)
        rafId = undefined
      }
    }

    const onVisibilityChange = (): void => {
      if (document.hidden) stopLoop()
      else startLoop()
    }

    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(resize)
    observer?.observe(stage)

    const themeObserver = typeof MutationObserver === 'undefined'
      ? undefined
      : new MutationObserver(() => {
        palette = readPalette(canvas)
        drawFrame(ctx, width, height, pile, flakes, palette)
      })
    const body = document.querySelector('body')
    if (body !== null) {
      themeObserver?.observe(body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })
    }

    document.addEventListener('visibilitychange', onVisibilityChange)
    startLoop()

    return () => {
      stopLoop()
      document.removeEventListener('visibilitychange', onVisibilityChange)
      observer?.disconnect()
      themeObserver?.disconnect()
    }
  }, [reducedMotion])

  return (
    <div ref={stageRef} className={css.snowStage} data-hero-snow-stage="">
      <canvas ref={canvasRef} className={css.snowCanvas} data-hero-snow-canvas="" aria-hidden="true" />
      <div className={css.hideZone} data-composer-overlay="">
        <button
          type="button"
          className={css.hideButton}
          data-hero-snow-hide=""
          onClick={onHide}
        >
          {hideLabel}
        </button>
      </div>
    </div>
  )
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const span = edge1 - edge0
  if (span === 0) return x < edge0 ? 0 : 1
  const t = Math.max(0, Math.min(1, (x - edge0) / span))
  return t * t * (3 - 2 * t)
}

function hash2(ix: number, iy: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)
  n = (n ^ (n >>> 13)) >>> 0
  n = Math.imul(n, 1274126177) >>> 0
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}

function valueNoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = x - ix
  const fy = y - iy
  const ux = fx * fx * (3 - 2 * fx)
  const uy = fy * fy * (3 - 2 * fy)

  const a = hash2(ix, iy, seed)
  const b = hash2(ix + 1, iy, seed)
  const c = hash2(ix, iy + 1, seed)
  const d = hash2(ix + 1, iy + 1, seed)

  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy
}

function fbm(x: number, y: number, seed: number): number {
  const o1 = valueNoise(x, y, seed)
  const o2 = valueNoise(x * 2.03 + 7.1, y * 2.03 + 3.7, seed + 17)
  const o3 = valueNoise(x * 4.07 + 19.3, y * 4.07 + 11.9, seed + 41)
  return o1 * 0.56 + o2 * 0.30 + o3 * 0.14
}

/** Exact signed distance from a pixel center inside `[0, width] x [0, height]` to the rounded-rectangle border. */
function roundedBorderDistance(x: number, y: number, width: number, height: number, radius: number): number {
  const px = x + 0.5
  const py = y + 0.5
  if (radius > 0) {
    if (px < radius && py < radius) return radius - Math.hypot(radius - px, radius - py)
    if (px > width - radius && py < radius) return radius - Math.hypot(px - (width - radius), radius - py)
    if (px < radius && py > height - radius) return radius - Math.hypot(radius - px, py - (height - radius))
    if (px > width - radius && py > height - radius) return radius - Math.hypot(px - (width - radius), py - (height - radius))
  }
  return Math.min(px, width - px, py, height - py)
}

function samplePlumes(
  x: number,
  y: number,
  centers: readonly NucleationCenter[],
  fineCloud: number,
): number {
  let total = 0
  for (const center of centers) {
    const vx = x - center.cx
    const vy = y - center.cy
    const dist = Math.hypot(vx, vy)
    if (dist >= center.reach) continue
    const radial = 1 - dist / center.reach
    const radialFalloff = Math.pow(radial, 1.7)
    const warpedAngle = Math.atan2(vy, vx) + (fineCloud - 0.5) * 0.38
    const fan = Math.pow(0.5 + 0.5 * Math.cos(warpedAngle * center.freq + center.phase), 2.4)
    total += fan * radialFalloff * (0.35 + 0.65 * fineCloud) * center.weight
  }
  return Math.min(1, total)
}

function writeFrostPixel(
  data: Uint8ClampedArray,
  width: number,
  x: number,
  y: number,
  strength: number,
  grain: number,
  sparkle: number,
  dark: boolean,
): void {
  const alphaFloat = dark ? Math.min(0.36, strength * 0.42) : Math.min(0.68, strength * 0.76)
  const alpha = Math.round(alphaFloat * 255)
  if (alpha <= 0) return
  const idx = (y * width + x) * 4
  if (alpha <= (data[idx + 3] ?? 0)) return

  const brightMix = Math.max(0, Math.min(1, grain * 0.62 + sparkle * 0.48))
  if (dark) {
    const r = Math.round(174 + (232 - 174) * brightMix)
    const g = Math.round(212 + (245 - 212) * brightMix)
    const b = Math.round(252 + (255 - 252) * brightMix)
    data[idx] = r
    data[idx + 1] = g
    data[idx + 2] = b
    data[idx + 3] = alpha
  } else {
    // Cool slate-ice blue base blended with bright frosty crystal powder on micro-specks.
    const lightTint = grain * 0.72
    const rBase = 112 + (162 - 112) * lightTint
    const gBase = 156 + (198 - 156) * lightTint
    const bBase = 206 + (234 - 206) * lightTint
    const r = Math.round(rBase + (246 - rBase) * sparkle * 0.65)
    const g = Math.round(gBase + (251 - gBase) * sparkle * 0.65)
    const b = Math.round(bBase + (255 - bBase) * sparkle * 0.65)
    data[idx] = r
    data[idx + 1] = g
    data[idx + 2] = b
    data[idx + 3] = alpha
  }
}

function drawFrostCanvas(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  rawRadius: number,
  dark: boolean,
): void {
  const ctx = canvas.getContext('2d')
  if (ctx === null) return

  const w = Math.max(1, Math.round(width))
  const h = Math.max(1, Math.round(height))
  if (canvas.width !== w) canvas.width = w
  if (canvas.height !== h) canvas.height = h

  const radius = Math.max(0, Math.min(rawRadius, w / 2, h / 2))
  const imageData = ctx.createImageData(w, h)
  const { data } = imageData

  // Top-right corner frosted glass condensation (primary corner cluster).
  const trW = Math.min(280, Math.round(w * 0.44))
  const trStartX = Math.max(0, w - trW)
  const trSpanW = Math.max(1, w - trStartX)
  const trCenters: readonly NucleationCenter[] = [
    { cx: w - radius + radius * Math.cos(0.26), cy: radius - radius * Math.sin(0.26), reach: 72, freq: 14, phase: 0.4, weight: 0.92 },
    { cx: w - radius + radius * Math.cos(0.78), cy: radius - radius * Math.sin(0.78), reach: 82, freq: 16, phase: 1.9, weight: 1.0 },
    { cx: w - radius + radius * Math.cos(1.31), cy: radius - radius * Math.sin(1.31), reach: 68, freq: 13, phase: 3.1, weight: 0.85 },
    { cx: w - 52, cy: 0, reach: 62, freq: 12, phase: 0.9, weight: 0.72 },
    { cx: w - 92, cy: 0, reach: 54, freq: 11, phase: 2.3, weight: 0.56 },
    { cx: w - 142, cy: 0, reach: 44, freq: 10, phase: 1.2, weight: 0.38 },
    { cx: w - 1, cy: Math.min(h * 0.45, 58), reach: 56, freq: 12, phase: 2.7, weight: 0.62 },
  ]

  for (let y = 0; y < h; y++) {
    const dy = y / Math.max(1, h)
    for (let x = trStartX; x < w; x++) {
      const edgeDist = roundedBorderDistance(x, y, w, h, radius)
      if (edgeDist < -1) continue

      const dx = (w - 1 - x) / trSpanW
      const cornerR = Math.hypot(dx * 1.05, dy * 0.62)
      const dome = smoothstep(1.0, 0.0, cornerR)
      const rightEdgeBand = smoothstep(0.58, 0.0, dx) * (0.42 + 0.58 * (1 - dy * 0.55))
      const env = Math.min(1, dome * 0.85 + rightEdgeBand * 0.35)
      if (env <= 0.004) continue

      const cloud = fbm(x * 0.042, y * 0.042, 13)
      const fineCloud = fbm(x * 0.14, y * 0.14, 29)
      const rim = Math.exp(-Math.max(0, edgeDist) / 5.5) * smoothstep(0.88, 0.08, dx) * (0.55 + 0.45 * fineCloud)
      const plume = samplePlumes(x, y, trCenters, fineCloud)

      const microHash = hash2(x, y, 71)
      const grainCell = valueNoise(x * 0.72, y * 0.72, 83)
      const grain = microHash * 0.58 + grainCell * 0.42
      const baseVeil = env * (0.14 + 0.34 * cloud + 0.28 * fineCloud)
      const crystal = env * (plume * 0.48 + rim * 0.54)
      const stippleMask = 0.26 + 0.96 * Math.pow(grain, 1.15)
      const strength = Math.max(0, Math.min(1, (baseVeil + crystal) * stippleMask))
      const sparkle = microHash > 0.82 && env > 0.22 ? (microHash - 0.82) * 5.2 * env : 0

      writeFrostPixel(data, w, x, y, strength, grain, sparkle, dark)
    }
  }

  // Bottom-left corner frosted glass condensation (compact secondary corner behind '+' control).
  const blW = Math.min(175, Math.round(w * 0.27))
  const blH = Math.min(98, Math.round(h * 0.86))
  const blStartY = Math.max(0, h - blH)
  const blSpanW = Math.max(1, blW)
  const blSpanH = Math.max(1, h - blStartY)
  const blCenters: readonly NucleationCenter[] = [
    { cx: radius - radius * Math.cos(0.28), cy: h - radius + radius * Math.sin(0.28), reach: 42, freq: 13, phase: 0.8, weight: 0.78 },
    { cx: radius - radius * Math.cos(0.78), cy: h - radius + radius * Math.sin(0.78), reach: 44, freq: 14, phase: 2.1, weight: 0.84 },
    { cx: radius - radius * Math.cos(1.28), cy: h - radius + radius * Math.sin(1.28), reach: 38, freq: 12, phase: 3.4, weight: 0.72 },
    { cx: 0, cy: h - Math.min(blH * 0.55, 48), reach: 32, freq: 11, phase: 1.5, weight: 0.55 },
    { cx: Math.min(blW * 0.35, 52), cy: h - 1, reach: 28, freq: 10, phase: 2.6, weight: 0.45 },
  ]

  for (let y = blStartY; y < h; y++) {
    const dy = (h - 1 - y) / blSpanH
    for (let x = 0; x < blW; x++) {
      const edgeDist = roundedBorderDistance(x, y, w, h, radius)
      if (edgeDist < -1) continue

      const dx = x / blSpanW
      const cornerR = Math.hypot(dx * 1.05, dy * 1.05)
      const dome = smoothstep(1.0, 0.0, cornerR)
      if (dome <= 0.004) continue

      const cloud = fbm(x * 0.048 + 41, y * 0.048 + 19, 53)
      const fineCloud = fbm(x * 0.15 + 11, y * 0.15 + 23, 67)
      const rim = Math.exp(-Math.max(0, edgeDist) / 4.8) * smoothstep(0.85, 0.08, dx) * (0.5 + 0.5 * fineCloud)
      const plume = samplePlumes(x, y, blCenters, fineCloud)

      const microHash = hash2(x, y, 109)
      const grainCell = valueNoise(x * 0.72, y * 0.72, 127)
      const grain = microHash * 0.58 + grainCell * 0.42
      const baseVeil = dome * (0.12 + 0.30 * cloud + 0.24 * fineCloud)
      const crystal = dome * (plume * 0.42 + rim * 0.48)
      const stippleMask = 0.26 + 0.94 * Math.pow(grain, 1.15)
      const strength = Math.max(0, Math.min(1, (baseVeil + crystal) * stippleMask * 0.78))
      const sparkle = microHash > 0.84 && dome > 0.25 ? (microHash - 0.84) * 5.0 * dome : 0

      writeFrostPixel(data, w, x, y, strength, grain, sparkle, dark)
    }
  }

  ctx.putImageData(imageData, 0, 0)
}

/**
 * Render powdery corner frosted-glass condensation inside the blank-home composer card.
 * Painted deterministically on mount, resize, and theme changes with zero animation loop.
 * @param props - whether typed or composing input has melted the inner frost.
 * @returns the inner frost layer clipped to the card corners.
 */
export function HeroComposerFrostOverlay({ melted }: HeroComposerFrostOverlayProps) {
  const layerRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const layer = layerRef.current
    const canvas = canvasRef.current
    if (layer === null || canvas === null) return

    let drawnWidth = 0
    let drawnHeight = 0

    const draw = (force: boolean): void => {
      const width = layer.clientWidth
      const height = layer.clientHeight
      if (width <= 0 || height <= 0) return
      if (!force && width === drawnWidth && height === drawnHeight) return
      drawnWidth = width
      drawnHeight = height
      const radius = Number.parseFloat(getComputedStyle(layer).borderTopRightRadius) || 28
      const dark = document.querySelector('body')?.hasAttribute('data-ds-dark-theme') ?? false
      drawFrostCanvas(canvas, width, height, radius, dark)
    }

    draw(true)

    const resizeObserver = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => { draw(false) })
    resizeObserver?.observe(layer)

    const themeObserver = typeof MutationObserver === 'undefined'
      ? undefined
      : new MutationObserver(() => { draw(true) })
    const body = document.querySelector('body')
    if (body !== null) {
      themeObserver?.observe(body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })
    }

    return () => {
      resizeObserver?.disconnect()
      themeObserver?.disconnect()
    }
  }, [])

  return (
    <div
      ref={layerRef}
      className={css.frostLayer}
      data-hero-frost-layer=""
      data-melted={melted ? '' : undefined}
      aria-hidden="true"
    >
      <canvas ref={canvasRef} className={css.frostCanvas} />
    </div>
  )
}
