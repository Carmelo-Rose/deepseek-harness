/**
 * Persistent liquid composer island for `@deepseek-ai/dsh-client-ui-media-library`:
 * WebGL2 fluid-aurora glass pill (with CSS fallback), 3 randomized pop styles
 * at 0.9x motion tempo, and streamlined click + drag-to-input interactions.
 * @module @deepseek-ai/dsh-client-ui-media-library/src/client/LibraryComposerIsland
 */

import React, { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import {
  FileTypeIcon,
  IconCloseOutlineRegular,
  IconMicrophoneOutlineRegular,
  IconPlayOutlineRegular,
  IconSparkleRegular,
  useVideoPoster,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { MediaAssetId, MediaAssetRecord } from '@deepseek-ai/dsh-media-library/types'
import { MEDIA_ASSET_DRAG_TYPE } from '@deepseek-ai/dsh-util-file-drag'
import {
  getActiveDraggedMediaAsset,
  readDraggedMediaAsset,
  subscribeActiveMediaDrag,
} from './drag.ts'
import css from './LibraryComposerIsland.module.css'
import type { MediaLibraryMessageKey } from './locales.ts'
import { prefersReducedMotion, supportsWebAnimations } from './motion.ts'
import { mediaAssetContentUrl } from './upload.ts'

/** Payload submitted from the media library composer island. */
export interface LibraryComposerSubmitPayload {
  /** Trimmed prompt text entered by the user. */
  readonly text: string
  /** Ordered media assets staged in the composer tray. */
  readonly assets: readonly MediaAssetRecord[]
}

/** Imperative handle for staging media assets into {@link LibraryComposerIsland}. */
export interface LibraryComposerIslandHandle {
  /** Stage an asset into the composer tray, expanding with a fly-to-dock arc when `sourceEl` is given. */
  stageAsset(asset: MediaAssetRecord, sourceEl?: HTMLElement | null): void
}

/** Props for {@link LibraryComposerIsland}. */
export interface LibraryComposerIslandProps {
  /** Optional imperative handle ref for staging assets from card click actions. */
  readonly composerRef?: React.RefObject<LibraryComposerIslandHandle | null> | undefined
  /** Gallery root containing `[data-asset-key]` cards for WebGL backdrop capture. */
  readonly galleryRef: React.RefObject<HTMLDivElement | null>
  /** Scroll container holding the gallery so scrolling invalidates the backdrop cache. */
  readonly scrollContainerRef: React.RefObject<HTMLDivElement | null>
  /** Hide the island while the multi-select batch bar owns the bottom slot. */
  readonly hidden?: boolean | undefined
  /** Recede the island while an external OS file drag overlay is active. */
  readonly externalDraggingFiles?: boolean | undefined
  /** Key changing when gallery cards or layout change so the backdrop refreshes. */
  readonly backdropVersion?: string | undefined
  /** Localized message lookup. */
  readonly t: (key: MediaLibraryMessageKey) => string
  /** Called when the user submits prompt text and/or staged assets. */
  readonly onSubmit?: ((payload: LibraryComposerSubmitPayload) => void | Promise<void>) | undefined
  /** Whether the active theme is dark, driving the island's dark glass palette and aura color. */
  readonly darkTheme?: boolean | undefined
}

type ComposerFsmState = 'resting' | 'primed' | 'compact' | 'expanded' | 'launching' | 'receding'
type PopStyleName = 'levitate' | 'horizon' | 'silk'

interface SpringState {
  x: number
  v: number
  target: number
  k: number
  d: number
}

interface PopPhase {
  readonly kind: 'expand' | 'collapse'
  readonly t0: number
  readonly fromH: number
  readonly fromW: number
}

interface RippleEntry {
  readonly cx: number
  readonly cy: number
  readonly birthSec: number
  readonly strength: number
}

interface SparkEntry {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  readonly maxLife: number
  readonly size: number
}

interface PopStyleConfig {
  readonly sequence: 'together' | 'widthFirst'
  readonly springs: {
    readonly width: { readonly k: number; readonly d: number }
    readonly height: { readonly k: number; readonly d: number }
    readonly radius: { readonly k: number; readonly d: number }
    readonly liftY: { readonly k: number; readonly d: number }
    readonly scaleX: { readonly k: number; readonly d: number }
    readonly scaleY: { readonly k: number; readonly d: number }
  }
  readonly expand: { readonly liftX?: number; readonly liftV?: number }
  readonly collapse: { readonly liftV?: number }
}

const TIME_SCALE = 0.9
const STAGE_PAD_BOTTOM = 64
const STAGE_MAX_W = 820
const STAGE_MAX_H = 480
const CAPTURE_SCALE = 0.5
const TEXTAREA_MIN_H = 28
const TEXTAREA_MAX_H = 128

const RANDOM_POP_POOL: readonly PopStyleName[] = ['levitate', 'horizon', 'silk']

const POP_STYLES: Record<PopStyleName, PopStyleConfig> = {
  silk: {
    sequence: 'together',
    springs: {
      width: { k: 240, d: 29 },
      height: { k: 250, d: 29 },
      radius: { k: 240, d: 29 },
      liftY: { k: 240, d: 32 },
      scaleX: { k: 260, d: 32 },
      scaleY: { k: 260, d: 32 },
    },
    expand: { liftV: -55 },
    collapse: { liftV: 38 },
  },
  horizon: {
    sequence: 'widthFirst',
    springs: {
      width: { k: 320, d: 30 },
      height: { k: 270, d: 28 },
      radius: { k: 280, d: 29 },
      liftY: { k: 260, d: 32 },
      scaleX: { k: 280, d: 32 },
      scaleY: { k: 280, d: 32 },
    },
    expand: { liftV: -18 },
    collapse: { liftV: 16 },
  },
  levitate: {
    sequence: 'together',
    springs: {
      width: { k: 200, d: 28.3 },
      height: { k: 200, d: 28.3 },
      radius: { k: 200, d: 28.3 },
      liftY: { k: 180, d: 26.8 },
      scaleX: { k: 220, d: 29.7 },
      scaleY: { k: 220, d: 29.7 },
    },
    expand: { liftX: 22 },
    collapse: { liftV: 18 },
  },
}

const VERT_SRC = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`

const FRAG_SRC = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uBackdrop;
uniform vec2 uCanvasSize;
uniform vec2 uBoxCenter;
uniform vec2 uBoxHalf;
uniform float uRadius;
uniform vec2 uPointer;
uniform float uPointerActive;
uniform vec3 uAuraColor;
uniform float uTime;
uniform float uDark;
uniform float uRefractPower;
uniform float uCadence;
uniform float uPrismAlpha;
uniform float uLaunchPhase;
uniform vec4 uRipples[4];

float sdRoundedBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

float sceneSdf(vec2 p) {
  float r = min(uRadius, max(2.0, min(uBoxHalf.x, uBoxHalf.y) - 0.5));
  return sdRoundedBox(p, uBoxHalf, r);
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 3; i++) {
    v += a * vnoise(p);
    p = rot * p * 2.05;
    a *= 0.5;
  }
  return v;
}

vec3 sampleFrost(vec2 uv, float rPx) {
  vec2 px = rPx / uCanvasSize;
  vec3 sum = texture(uBackdrop, clamp(uv, 0.002, 0.998)).rgb * 0.24;
  vec2 offs[8] = vec2[8](
    vec2(1.0, 0.0), vec2(-1.0, 0.0), vec2(0.0, 1.0), vec2(0.0, -1.0),
    vec2(0.707, 0.707), vec2(-0.707, 0.707), vec2(0.707, -0.707), vec2(-0.707, -0.707)
  );
  for (int i = 0; i < 8; i++) {
    sum += texture(uBackdrop, clamp(uv + offs[i] * px, 0.002, 0.998)).rgb * 0.095;
  }
  return sum;
}

void main() {
  vec2 p = (vUv - 0.5) * uCanvasSize;
  vec2 q = p - uBoxCenter;
  float d = sceneSdf(q);
  if (d > 58.0) {
    fragColor = vec4(0.0);
    return;
  }

  float aa = smoothstep(1.0, -0.75, d);
  vec2 fragPx = vUv * uCanvasSize;
  float borderDist = min(min(fragPx.x, uCanvasSize.x - fragPx.x), min(fragPx.y, uCanvasSize.y - fragPx.y));
  float edgeFade = smoothstep(2.0, 28.0, borderDist);

  float dShadow = sceneSdf(q + vec2(0.0, 8.0));
  float contactShadow = exp(-pow(max(dShadow, 0.0) / 11.0, 1.35)) * mix(0.11, 0.36, uDark);
  float ambientShadow = exp(-pow(max(d, 0.0) / 22.0, 1.45)) * mix(0.05, 0.18, uDark);
  float shadowAlpha = (contactShadow + ambientShadow) * edgeFade;

  float causticDist = max(sceneSdf(q + vec2(0.0, 3.0)), 0.0);
  float causticBand = exp(-pow(causticDist / 16.0, 1.4)) * (0.08 + 0.10 * uPrismAlpha + 0.14 * uCadence) * edgeFade;
  vec4 extPremul = vec4(uAuraColor * causticBand, clamp(shadowAlpha + causticBand * 0.52, 0.0, 1.0));

  if (aa <= 0.001) {
    fragColor = extPremul;
    return;
  }

  vec2 grad = normalize(vec2(
    sceneSdf(q + vec2(1.0, 0.0)) - sceneSdf(q - vec2(1.0, 0.0)),
    sceneSdf(q + vec2(0.0, 1.0)) - sceneSdf(q - vec2(0.0, 1.0))
  ) + vec2(1e-5));

  vec2 rippleGrad = vec2(0.0);
  float rippleCaustic = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 rp = uRipples[i];
    if (rp.w > 0.001) {
      vec2 diff = q - rp.xy;
      float dist = length(diff);
      float waveR = rp.z * 265.0;
      float env = exp(-pow((dist - waveR) / 22.0, 2.0)) * exp(-rp.z * 2.0) * rp.w;
      float phase = (dist - waveR) * 0.24;
      rippleGrad += (diff / max(dist, 1.0)) * sin(phase) * env * 0.55;
      rippleCaustic += smoothstep(0.35, 1.0, cos(phase)) * env;
    }
  }

  float bevelW = min(22.0, max(4.0, min(uBoxHalf.x, uBoxHalf.y) * 0.86));
  float t = clamp(-d / bevelW, 0.0, 1.0);
  float edge = pow(1.0 - t, 1.65);

  vec2 ap = q * 0.0105 + vec2(uTime * 0.115, -uTime * 0.08);
  vec2 qb = vec2(fbm(ap), fbm(ap + vec2(5.2, 1.3)));
  vec2 auroraWarp = ap + 1.45 * qb - uPointer * 0.0012 * uPointerActive;
  float f1 = fbm(auroraWarp);
  float f2 = fbm(auroraWarp + vec2(0.06, 0.06));
  float auroraVal = f1;
  vec2 auroraN = vec2(f2 - f1, qb.y - qb.x) * 2.2;

  float sweep = 0.0;
  if (uLaunchPhase > 0.001) {
    float capY = clamp((q.y / max(uBoxHalf.y, 1.0)) * 0.5 + 0.5, 0.0, 1.0);
    float bandY = mix(-0.18, 1.18, uLaunchPhase);
    sweep = exp(-pow((capY - bandY) / 0.18, 2.0)) * sin(clamp(uLaunchPhase, 0.0, 1.0) * 3.14159);
  }

  vec3 N = normalize(vec3(grad * edge * 0.88 + rippleGrad + auroraN * 0.14, 0.60 + 0.40 * t));
  vec2 refractOff = -N.xy * (12.0 + 25.0 * edge + sweep * 14.0) * uRefractPower / uCanvasSize;
  float dispScale = 1.0 + 0.48 * rippleCaustic + 0.85 * sweep;
  vec2 uvR = clamp(vUv + refractOff * (1.0 + 0.22 * dispScale), 0.002, 0.998);
  vec2 uvG = clamp(vUv + refractOff, 0.002, 0.998);
  vec2 uvB = clamp(vUv + refractOff * (1.0 - 0.20 * dispScale), 0.002, 0.998);

  vec3 sharpBg = vec3(texture(uBackdrop, uvR).r, texture(uBackdrop, uvG).g, texture(uBackdrop, uvB).b);
  float frostR = mix(1.2, 6.2, smoothstep(0.05, 0.65, t));
  vec3 frostBg = sampleFrost(uvG, frostR);
  vec3 bgCol = mix(sharpBg, frostBg, smoothstep(0.05, 0.56, t) * 0.74);

  vec3 veilCol = mix(vec3(0.985, 0.99, 1.0), vec3(0.095, 0.10, 0.128), uDark);
  float veilAmt = mix(mix(0.16, 0.62, smoothstep(0.04, 0.62, t)), mix(0.20, 0.60, smoothstep(0.04, 0.62, t)), uDark);
  vec3 glass = mix(bgCol, veilCol, veilAmt);

  vec3 silkA = mix(uAuraColor, vec3(0.96, 0.92, 1.0), 0.35);
  vec3 silkB = mix(uAuraColor.bgr, vec3(0.42, 0.85, 0.98), 0.42);
  vec3 auroraCol = mix(silkA, silkB, smoothstep(0.25, 0.78, auroraVal));
  glass = mix(glass, auroraCol, (0.14 + 0.14 * uCadence + 0.10 * edge) * mix(0.85, 1.15, uDark));

  float pDist2 = dot(q - uPointer, q - uPointer);
  float pointerSheen = exp(-pDist2 / 26000.0) * uPointerActive * (0.20 + 0.16 * uDark);
  glass += mix(vec3(1.0), uAuraColor, 0.32) * pointerSheen;

  float fresnel = pow(1.0 - max(N.z, 0.0), 1.6);
  float topRim = smoothstep(-uBoxHalf.y * 0.15, uBoxHalf.y, q.y) * smoothstep(-3.0, 0.0, d);
  float rimHighlight = (fresnel * 0.42 + topRim * 0.55) * mix(1.0, 0.48, uDark);
  glass += vec3(1.0) * rimHighlight;

  float rimBand = smoothstep(-2.4, -0.35, d) * (0.28 + 0.72 * max(uPrismAlpha, uCadence));
  float ang = atan(q.y, q.x) / 6.28318 + uTime * 0.14;
  vec3 prismCol = 0.5 + 0.5 * cos(6.28318 * (ang + vec3(0.0, 0.33, 0.67)));
  glass += mix(uAuraColor, prismCol, 0.45) * rimBand * 0.58;
  glass += mix(vec3(1.0), uAuraColor, 0.4) * rippleCaustic * 0.42;
  glass += mix(uAuraColor, vec3(1.0), 0.52) * sweep * 0.65;

  float hairline = smoothstep(-2.0, -0.3, d) * mix(0.16, 0.24, uDark);
  glass = mix(glass, mix(vec3(1.0), uAuraColor, 0.25), hairline);

  float glassAlpha = clamp(0.86 + 0.14 * edge + 0.14 * uDark, 0.0, 1.0);
  vec4 glassPremul = vec4(glass * glassAlpha, glassAlpha);
  fragColor = mix(extPremul, glassPremul, aa);
}
`

const LIGHT_AURA_RGB: readonly [number, number, number] = [65 / 255, 118 / 255, 230 / 255]
const DARK_AURA_RGB: readonly [number, number, number] = [96 / 255, 146 / 255, 1]

function createSpring(initial: number, stiffness: number, damping: number): SpringState {
  return { x: initial, v: 0, target: initial, k: stiffness, d: damping }
}

function stepSpring(s: SpringState, dt: number): void {
  const subSteps = Math.max(1, Math.ceil(dt / (1 / 120)))
  const h = dt / subSteps
  for (let i = 0; i < subSteps; i += 1) {
    const f = -s.k * (s.x - s.target) - s.d * s.v
    s.v += f * h
    s.x += s.v * h
  }
  if (Math.abs(s.v) < 0.004 && Math.abs(s.x - s.target) < 0.004) {
    s.x = s.target
    s.v = 0
  }
}

function pickRandomPop(): PopStyleName {
  const idx = Math.floor(Math.random() * RANDOM_POP_POOL.length)
  return RANDOM_POP_POOL[idx] ?? 'levitate'
}

function computeTargetWidth(fsm: ComposerFsmState | 'magnet', viewportW: number, hasContent = false): number {
  if (fsm === 'resting') return Math.min(300, viewportW - 32)
  if (fsm === 'primed') return Math.min(hasContent ? 362 : 316, viewportW - 32)
  if (fsm === 'compact') return Math.min(348, viewportW - 32)
  if (fsm === 'magnet') return Math.min(596, viewportW - 32)
  return Math.min(676, viewportW - 32)
}

function computeTargetRadius(fsm: ComposerFsmState | 'magnet'): number {
  if (fsm === 'magnet') return 22
  if (fsm === 'expanded' || fsm === 'launching') return 26
  return 24
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

function drawImageCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  const iw = img.naturalWidth || img.width
  const ih = img.naturalHeight || img.height
  if (iw <= 0 || ih <= 0 || w <= 0 || h <= 0) return
  const imgRatio = iw / ih
  const boxRatio = w / h
  let sx = 0
  let sy = 0
  let sw = iw
  let sh = ih
  if (imgRatio > boxRatio) {
    sw = ih * boxRatio
    sx = (iw - sw) * 0.5
  } else {
    sh = iw / boxRatio
    sy = (ih - sh) * 0.5
  }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h)
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target instanceof HTMLInputElement
    || target instanceof HTMLTextAreaElement
    || target instanceof HTMLSelectElement
    || target.isContentEditable
}

function StagedAssetThumb({ asset }: { readonly asset: MediaAssetRecord }): React.ReactElement {
  const thumbUrl = mediaAssetContentUrl(asset, asset.kind === 'image' || asset.kind === 'video' ? 'thumb' : 'original')
  const videoPoster = useVideoPoster(
    asset.kind === 'video' && asset.storage.kind !== 'video-remake-gateway' ? thumbUrl : undefined,
  )
  if (asset.kind === 'image') {
    return <img src={thumbUrl} alt="" draggable={false} />
  }
  if (asset.kind === 'video') {
    let videoThumb
    if (asset.storage.kind === 'video-remake-gateway') {
      videoThumb = <video src={thumbUrl} preload="metadata" muted playsInline />
    } else if (videoPoster.src !== undefined) {
      videoThumb = <img src={videoPoster.src} alt="" draggable={false} />
    } else {
      videoThumb = <IconPlayOutlineRegular size={16} />
    }
    return (
      <div ref={videoPoster.ref} className={css.trayChipVideoBox}>
        {videoThumb}
        <span className={css.trayChipPlayBadge} aria-hidden="true">
          <IconPlayOutlineRegular size={9} />
        </span>
      </div>
    )
  }
  if (asset.kind === 'audio') {
    return <IconMicrophoneOutlineRegular size={16} />
  }
  return <FileTypeIcon path={asset.name} size={18} />
}

/**
 * Floating liquid composer island at the bottom of the Media Library page.
 * Supports only click expand/collapse/send and dragging library cards into the dock.
 * @param props - gallery refs, external drag/hidden flags, localization, and submit callback.
 * @returns the rendered composer island element.
 */
export function LibraryComposerIsland(props: LibraryComposerIslandProps): React.ReactElement {
  const {
    composerRef, galleryRef, scrollContainerRef, hidden = false, externalDraggingFiles = false, backdropVersion, t, onSubmit,
    darkTheme = false,
  } = props

  const anchorRef = useRef<HTMLDivElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const surfaceRef = useRef<HTMLDivElement | null>(null)
  const glCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const fxCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const islandRef = useRef<HTMLDivElement | null>(null)
  const vfxLayerRef = useRef<HTMLDivElement | null>(null)
  const viewMagnetRef = useRef<HTMLDivElement | null>(null)
  const viewExpandedRef = useRef<HTMLDivElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const sendBtnRef = useRef<HTMLButtonElement | null>(null)

  const [composerState, setComposerState] = useState<ComposerFsmState>('resting')
  const [recedeBaseState, setRecedeBaseState] = useState<'resting' | 'primed' | 'compact' | 'expanded'>('resting')
  const [stagedAssets, setStagedAssets] = useState<readonly MediaAssetRecord[]>([])
  const [draft, setDraft] = useState('')
  const [popStyle, setPopStyle] = useState<PopStyleName>('levitate')
  const [dragActive, setDragActive] = useState(false)
  const [pocketHovered, setPocketHovered] = useState(false)
  const [pulseId, setPulseId] = useState<MediaAssetId | null>(null)
  const [renderEngine, setRenderEngine] = useState<'webgl' | 'css'>(() => (prefersReducedMotion() ? 'css' : 'webgl'))

  const pulseTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const focusTextareaOnExpandRef = useRef(false)
  const onSubmitRef = useRef(onSubmit)
  onSubmitRef.current = onSubmit

  const initialSimState: {
    composerState: ComposerFsmState
    recedeBaseState: 'resting' | 'primed' | 'compact' | 'expanded'
    popStyle: PopStyleName
    renderEngine: 'webgl' | 'css'
  } = {
    composerState: 'resting',
    recedeBaseState: 'resting',
    popStyle: 'levitate',
    renderEngine: prefersReducedMotion() ? 'css' : 'webgl',
  }

  const simRef = useRef({
    ...initialSimState,
    dragActive: false,
    stagedCount: 0,
    draftLen: 0,
    hidden: false,
    popPhase: null as PopPhase | null,
    heightDesired: 46,
    cadenceEnergy: 0,
    ringAngle: 0,
    darkTheme,
    auraRgb: [...LIGHT_AURA_RGB] as [number, number, number],
    auraTargetRgb: [...LIGHT_AURA_RGB] as [number, number, number],
    launchPhase: 0,
    ripples: [] as RippleEntry[],
    sparks: [] as SparkEntry[],
    shaderTime: 0,
    pointerInCanvas: false,
    stageW: 820,
    stageH: STAGE_MAX_H,
    backdropDirty: true,
    springs: {
      width: createSpring(300, 200, 28.3),
      height: createSpring(46, 200, 28.3),
      radius: createSpring(24, 200, 28.3),
      liftY: createSpring(0, 180, 26.8),
      scaleX: createSpring(1, 220, 29.7),
      scaleY: createSpring(1, 220, 29.7),
      spotX: createSpring(150, 135, 22),
      spotY: createSpring(23, 135, 22),
      sheen: createSpring(0, 160, 26),
      pointerActive: createSpring(0, 140, 26),
      prism: createSpring(0, 175, 26),
      aura: createSpring(0.14, 140, 24),
      taHeight: createSpring(TEXTAREA_MIN_H, 280, 29),
      magX: createSpring(0, 280, 24),
      magY: createSpring(0, 280, 24),
    },
  })

  const applyPopPhysics = useCallback((name: PopStyleName): void => {
    const cfg = POP_STYLES[name]
    const sim = simRef.current
    sim.popStyle = name
    for (const key of Object.keys(cfg.springs) as (keyof PopStyleConfig['springs'])[]) {
      const targetSpring = sim.springs[key]
      const spec = cfg.springs[key]
      targetSpring.k = spec.k
      targetSpring.d = spec.d
    }
    setPopStyle(name)
  }, [])

  const spawnSparks = useCallback((relX: number, relY: number, count: number, mode: 'ripple' | 'launch'): void => {
    const sim = simRef.current
    if (prefersReducedMotion() || sim.renderEngine !== 'webgl') return
    const visW = sim.springs.width.x * sim.springs.scaleX.x
    const visH = sim.springs.height.x * sim.springs.scaleY.x
    const fxLeft = (sim.stageW - visW) * 0.5
    const fxTop = sim.stageH - (STAGE_PAD_BOTTOM - sim.springs.liftY.x + visH)
    const cx = fxLeft + relX
    const cy = fxTop + relY
    for (let i = 0; i < count; i += 1) {
      if (sim.sparks.length >= 84) sim.sparks.shift()
      const angle = mode === 'launch'
        ? (-Math.PI * 0.5 + (Math.random() - 0.5) * 1.45)
        : (Math.random() * Math.PI * 2)
      const speed = mode === 'launch'
        ? (95 + Math.random() * 190)
        : (42 + Math.random() * 135)
      sim.sparks.push({
        x: cx + (Math.random() - 0.5) * (mode === 'launch' ? 240 : 12),
        y: cy + (Math.random() - 0.5) * (mode === 'launch' ? 24 : 12),
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 0,
        maxLife: mode === 'launch' ? (0.42 + Math.random() * 0.28) : (0.36 + Math.random() * 0.26),
        size: mode === 'launch' ? (1.4 + Math.random() * 2.0) : (1.2 + Math.random() * 1.7),
      })
    }
  }, [])

  const spawnIslandRipple = useCallback((relX?: number, relY?: number): void => {
    if (prefersReducedMotion()) return
    const sim = simRef.current
    const boxW = sim.springs.width.x
    const boxH = sim.springs.height.x
    const x = relX ?? boxW * 0.5
    const y = relY ?? boxH * 0.5

    if (sim.renderEngine === 'webgl') {
      if (sim.ripples.length >= 4) sim.ripples.shift()
      sim.ripples.push({
        cx: x - boxW * 0.5,
        cy: boxH * 0.5 - y,
        birthSec: sim.shaderTime,
        strength: 1.0,
      })
      spawnSparks(x, y, 14, 'ripple')
      return
    }

    if (!supportsWebAnimations() || vfxLayerRef.current === null) return
    const ring = document.createElement('div')
    ring.className = css.islandRipple ?? ''
    ring.style.left = `${x}px`
    ring.style.top = `${y}px`
    vfxLayerRef.current.appendChild(ring)
    const maxScale = Math.max(10, Math.ceil(Math.max(boxW, boxH) / 14))
    const anim = ring.animate(
      [
        { transform: 'scale(0.6)', opacity: 0.72 },
        { transform: `scale(${maxScale})`, opacity: 0 },
      ],
      { duration: Math.round(520 / TIME_SCALE), easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    )
    anim.onfinish = () => { ring.remove() }
    anim.oncancel = () => { ring.remove() }
  }, [spawnSparks])

  const transitionComposer = useCallback((
    nextState: ComposerFsmState,
    opts: { readonly focus?: boolean; readonly impulseY?: number; readonly impulseScale?: number } = {},
  ): void => {
    const sim = simRef.current
    const prevState = sim.composerState
    if (prevState === 'launching' && nextState !== 'resting' && nextState !== 'expanded') return

    let nextRecedeBase = sim.recedeBaseState
    if (nextState === 'receding' && prevState !== 'receding' && prevState !== 'launching') {
      nextRecedeBase = prevState
      sim.recedeBaseState = nextRecedeBase
      setRecedeBaseState(nextRecedeBase)
    }

    const isPopExpand = (prevState === 'resting' || prevState === 'compact' || prevState === 'primed') && nextState === 'expanded'
    const isPopCollapse = prevState === 'expanded' && (nextState === 'resting' || nextState === 'compact' || nextState === 'primed')

    let activePop = sim.popStyle
    if (isPopExpand) {
      activePop = pickRandomPop()
      applyPopPhysics(activePop)
    }
    const popCfg = POP_STYLES[activePop]

    if (isPopExpand || isPopCollapse) {
      sim.popPhase = {
        kind: isPopExpand ? 'expand' : 'collapse',
        t0: typeof performance !== 'undefined' ? performance.now() : 0,
        fromH: sim.springs.height.x,
        fromW: sim.springs.width.x,
      }
      if (isPopExpand) {
        if (popCfg.expand.liftX !== undefined) sim.springs.liftY.x = popCfg.expand.liftX
        if (popCfg.expand.liftV !== undefined) sim.springs.liftY.v += popCfg.expand.liftV
      } else if (popCfg.collapse.liftV !== undefined) {
        sim.springs.liftY.v += popCfg.collapse.liftV
      }
    } else {
      sim.popPhase = null
    }

    if (opts.impulseY !== undefined) sim.springs.liftY.v += opts.impulseY
    if (opts.impulseScale !== undefined) {
      if (sim.popPhase !== null && activePop !== 'silk') {
        sim.springs.scaleX.x = opts.impulseScale
        sim.springs.scaleY.x = opts.impulseScale
      } else {
        sim.springs.scaleX.x = opts.impulseScale
        sim.springs.scaleY.x = 2 - opts.impulseScale
      }
    }

    sim.composerState = nextState
    focusTextareaOnExpandRef.current = opts.focus === true
    setComposerState(nextState)

    if (opts.focus === true && textareaRef.current !== null) {
      const ta = textareaRef.current
      ta.focus({ preventScroll: true })
      const len = ta.value.length
      ta.setSelectionRange(len, len)
    }
  }, [applyPopPhysics])

  const collapseIsland = useCallback((): void => {
    const sim = simRef.current
    if (sim.composerState !== 'expanded') return
    const hasContent = sim.stagedCount > 0 || sim.draftLen > 0
    transitionComposer(hasContent ? 'compact' : 'resting')
  }, [transitionComposer])

  // Sync external drag receding state.
  useEffect(() => {
    const sim = simRef.current
    if (externalDraggingFiles) {
      if (sim.composerState !== 'receding') transitionComposer('receding')
    } else if (sim.composerState === 'receding') {
      transitionComposer(sim.recedeBaseState)
    }
  }, [externalDraggingFiles, transitionComposer])

  // Sync hidden / staged counts / backdrop dirty flags into simRef.
  useEffect(() => {
    simRef.current.stagedCount = stagedAssets.length
    simRef.current.draftLen = draft.trim().length
    simRef.current.hidden = hidden
    simRef.current.backdropDirty = true
  }, [stagedAssets.length, draft, hidden])

  useEffect(() => {
    simRef.current.backdropDirty = true
  }, [backdropVersion])

  // Set CSS custom property `--i` on viewExpanded children without React inline style casts.
  useLayoutEffect(() => {
    const node = viewExpandedRef.current
    if (node === null) return
    const children = node.children
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i]
      if (child instanceof HTMLElement) {
        child.style.setProperty('--i', String(i))
      }
    }
  }, [])

  // Measure textarea height and expanded height target when content or state changes.
  useLayoutEffect(() => {
    const sim = simRef.current
    let effective
    if (sim.dragActive) effective = 'magnet'
    else if (composerState === 'receding') effective = recedeBaseState
    else effective = composerState
    const hasContent = stagedAssets.length > 0 || draft.trim().length > 0
    let activeKey: string
    if (effective === 'magnet') activeKey = 'magnet'
    else if (effective === 'compact' || (effective === 'primed' && hasContent)) activeKey = 'compact'
    else if (effective === 'expanded' || effective === 'launching') activeKey = 'expanded'
    else activeKey = 'resting'

    if (activeKey === 'expanded' && textareaRef.current !== null) {
      const ta = textareaRef.current
      const prevH = ta.style.height
      ta.style.height = 'auto'
      const nextTaH = Math.min(TEXTAREA_MAX_H, Math.max(TEXTAREA_MIN_H, ta.scrollHeight))
      ta.style.height = prevH
      sim.springs.taHeight.target = nextTaH
    }

    let targetH = 46
    if (activeKey === 'compact') {
      targetH = 48
    } else if (activeKey === 'magnet') {
      targetH = Math.max(76, viewMagnetRef.current?.offsetHeight || 82)
    } else if (activeKey === 'expanded') {
      const taDelta = sim.springs.taHeight.target - sim.springs.taHeight.x
      targetH = Math.max(96, (viewExpandedRef.current?.offsetHeight || 110) + taDelta)
    }
    sim.heightDesired = targetH
    sim.springs.height.target = targetH

    if (focusTextareaOnExpandRef.current && composerState === 'expanded' && textareaRef.current !== null) {
      focusTextareaOnExpandRef.current = false
      const ta = textareaRef.current
      ta.focus({ preventScroll: true })
      const len = ta.value.length
      ta.setSelectionRange(len, len)
    }
  }, [composerState, recedeBaseState, dragActive, stagedAssets, draft])

  // Subscribe to in-app card drags.
  useEffect(() => subscribeActiveMediaDrag((asset) => {
    const active = asset !== undefined
    simRef.current.dragActive = active
    setDragActive(active)
    if (!active) setPocketHovered(false)
  }), [])

  useEffect(() => {
    const sim = simRef.current
    sim.darkTheme = darkTheme
    const rgb = darkTheme ? DARK_AURA_RGB : LIGHT_AURA_RGB
    sim.auraTargetRgb = [rgb[0], rgb[1], rgb[2]]
    sim.backdropDirty = true
  }, [darkTheme])

  // Mark backdrop dirty on container scroll.
  useEffect(() => {
    const container = scrollContainerRef.current
    if (container === null) return
    const onScroll = (): void => { simRef.current.backdropDirty = true }
    container.addEventListener('scroll', onScroll, { passive: true })
    return () => { container.removeEventListener('scroll', onScroll) }
  }, [scrollContainerRef])

  // Sync stage canvas size and island width custom properties on mount and resize.
  useEffect(() => {
    const syncStageCanvasSize = (): void => {
      const sim = simRef.current
      const hostW = scrollContainerRef.current?.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1200)
      const stageW = Math.min(hostW, STAGE_MAX_W)
      const stageH = STAGE_MAX_H
      sim.stageW = stageW
      sim.stageH = stageH

      const glCanvas = glCanvasRef.current
      if (glCanvas !== null) {
        glCanvas.style.width = `${stageW}px`
        glCanvas.style.height = `${stageH}px`
        const glDpr = Math.min(typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1, 1.5)
        glCanvas.width = Math.max(2, Math.round(stageW * glDpr))
        glCanvas.height = Math.max(2, Math.round(stageH * glDpr))
      }

      const fxCanvas = fxCanvasRef.current
      if (fxCanvas !== null) {
        fxCanvas.style.width = `${stageW}px`
        fxCanvas.style.height = `${stageH}px`
        const fxDpr = Math.min(typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1, 2)
        fxCanvas.width = Math.max(2, Math.round(stageW * fxDpr))
        fxCanvas.height = Math.max(2, Math.round(stageH * fxDpr))
      }

      const island = islandRef.current
      if (island !== null) {
        island.style.setProperty('--resting-w', `${computeTargetWidth('resting', hostW)}px`)
        island.style.setProperty('--compact-w', `${computeTargetWidth('compact', hostW)}px`)
        island.style.setProperty('--magnet-w', `${Math.min(596, hostW - 32)}px`)
        island.style.setProperty('--expanded-w', `${computeTargetWidth('expanded', hostW)}px`)
      }
      sim.backdropDirty = true
    }

    syncStageCanvasSize()
    window.addEventListener('resize', syncStageCanvasSize)
    const ro = typeof ResizeObserver !== 'undefined' && scrollContainerRef.current !== null
      ? new ResizeObserver(syncStageCanvasSize)
      : undefined
    if (ro !== undefined && scrollContainerRef.current !== null) ro.observe(scrollContainerRef.current)

    return () => {
      window.removeEventListener('resize', syncStageCanvasSize)
      ro?.disconnect()
    }
  }, [scrollContainerRef])

  // Global outside-click collapse, Ctrl+K shortcut, and pointer proximity / sheen tracking.
  useEffect(() => {
    const onDocClick = (event: MouseEvent): void => {
      if (simRef.current.composerState !== 'expanded') return
      const target = event.target
      if (!(target instanceof Node) || !document.contains(target)) return
      if (islandRef.current?.contains(target) === true) return
      collapseIsland()
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        if (isEditableTarget(event.target) && event.target !== textareaRef.current) return
        event.preventDefault()
        if (simRef.current.composerState === 'expanded') collapseIsland()
        else transitionComposer('expanded', { focus: true })
      }
    }
    const onPointerMove = (event: PointerEvent): void => {
      if (event.pointerType !== 'mouse') return
      const sim = simRef.current
      if (sim.hidden) return
      const stageRect = stageRef.current?.getBoundingClientRect()
      if (stageRect === undefined || stageRect.width <= 0) return

      const fsm = sim.dragActive ? 'magnet' : sim.composerState
      const visW = sim.springs.width.x * sim.springs.scaleX.x
      const visH = sim.springs.height.x * sim.springs.scaleY.x
      const centerX = stageRect.left + stageRect.width * 0.5
      const baseBottomY = stageRect.bottom
      const visualBottomY = baseBottomY + sim.springs.liftY.x
      const rectLeft = centerX - visW * 0.5
      const rectRight = centerX + visW * 0.5
      const rectTop = visualBottomY - visH

      const dxOut = Math.max(rectLeft - event.clientX, 0, event.clientX - rectRight)
      const dyOut = Math.max(rectTop - event.clientY, 0, event.clientY - visualBottomY)
      const distOut = Math.hypot(dxOut, dyOut)
      const insideIsland = distOut === 0
      sim.pointerInCanvas = insideIsland || distOut < 84

      if (sim.pointerInCanvas) {
        sim.springs.spotX.target = Math.max(0, Math.min(visW, event.clientX - rectLeft))
        sim.springs.spotY.target = Math.max(0, Math.min(visH, event.clientY - rectTop))
        sim.springs.pointerActive.target = insideIsland ? 1.0 : Math.max(0, (1 - distOut / 84) * 0.45)
      } else {
        sim.springs.pointerActive.target = 0
      }

      if (!sim.dragActive && (fsm === 'resting' || fsm === 'compact' || fsm === 'primed')) {
        const hasContent = sim.stagedCount > 0 || sim.draftLen > 0
        const hostW = scrollContainerRef.current?.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1200)
        const baseHalfW = computeTargetWidth(hasContent ? 'compact' : 'resting', hostW, hasContent) * 0.5
        const baseH = hasContent ? 48 : 46
        const bDx = Math.max((centerX - baseHalfW) - event.clientX, 0, event.clientX - (centerX + baseHalfW))
        const bDy = Math.max((baseBottomY - baseH) - event.clientY, 0, event.clientY - baseBottomY)
        const bDist = Math.hypot(bDx, bDy)
        if (fsm !== 'primed' && bDist < 72) {
          transitionComposer('primed')
        } else if (fsm === 'primed' && bDist > 108) {
          transitionComposer(hasContent ? 'compact' : 'resting')
        }
      }
    }
    const onPointerLeave = (): void => {
      const sim = simRef.current
      sim.pointerInCanvas = false
      sim.springs.pointerActive.target = 0
      if (!sim.dragActive && sim.composerState === 'primed') {
        const hasContent = sim.stagedCount > 0 || sim.draftLen > 0
        transitionComposer(hasContent ? 'compact' : 'resting')
      }
    }
    document.addEventListener('click', onDocClick)
    window.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointermove', onPointerMove, { passive: true })
    document.addEventListener('mouseleave', onPointerLeave)
    return () => {
      document.removeEventListener('click', onDocClick)
      window.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointermove', onPointerMove)
      document.removeEventListener('mouseleave', onPointerLeave)
    }
  }, [collapseIsland, scrollContainerRef, transitionComposer])

  // Clean up pulse timer on unmount.
  useEffect(() => () => {
    if (pulseTimerRef.current !== undefined) clearTimeout(pulseTimerRef.current)
  }, [])

  // WebGL2 Fluid Aurora + 2D Particle FX + Coalesced RAF Spring Loop.
  useEffect(() => {
    const glCanvas = glCanvasRef.current
    const fxCanvas = fxCanvasRef.current
    const backdropCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null
    const bCtx = backdropCanvas?.getContext('2d') ?? null
    const fxCtx = fxCanvas?.getContext('2d') ?? null

    let gl: WebGL2RenderingContext | null = null
    let glProgram: WebGLProgram | null = null
    let glVao: WebGLVertexArrayObject | null = null
    let glTex: WebGLTexture | null = null
    const glUniforms: Record<string, WebGLUniformLocation | null> = {}

    const compileShader = (ctx: WebGL2RenderingContext, type: number, src: string): WebGLShader => {
      const sh = ctx.createShader(type)
      if (sh === null) throw /* plain-error: compileShader throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Failed to create shader')
      ctx.shaderSource(sh, src)
      ctx.compileShader(sh)
      if (!ctx.getShaderParameter(sh, ctx.COMPILE_STATUS)) {
        const info = ctx.getShaderInfoLog(sh) ?? 'unknown error'
        ctx.deleteShader(sh)
        throw /* plain-error: compileShader throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`Shader compile failed: ${info}`)
      }
      return sh
    }

    const initWebGL2 = (): boolean => {
      if (glCanvas === null || prefersReducedMotion()) return false
      try {
        const ctx = glCanvas.getContext('webgl2', {
          alpha: true,
          premultipliedAlpha: true,
          antialias: false,
          depth: false,
          stencil: false,
          preserveDrawingBuffer: false,
          powerPreference: 'high-performance',
        })
        if (ctx === null) return false
        const vs = compileShader(ctx, ctx.VERTEX_SHADER, VERT_SRC)
        const fs = compileShader(ctx, ctx.FRAGMENT_SHADER, FRAG_SRC)
        const createProgram = (): WebGLProgram | null => ctx.createProgram()
        const prog = createProgram()
        if (prog === null) {
          ctx.deleteShader(vs)
          ctx.deleteShader(fs)
          return false
        }
        ctx.attachShader(prog, vs)
        ctx.attachShader(prog, fs)
        ctx.linkProgram(prog)
        ctx.deleteShader(vs)
        ctx.deleteShader(fs)
        if (!ctx.getProgramParameter(prog, ctx.LINK_STATUS)) {
          ctx.deleteProgram(prog)
          return false
        }
        gl = ctx
        glProgram = prog
        glVao = ctx.createVertexArray()
        glTex = ctx.createTexture()
        ctx.bindTexture(ctx.TEXTURE_2D, glTex)
        ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_MIN_FILTER, ctx.LINEAR)
        ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_MAG_FILTER, ctx.LINEAR)
        ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_WRAP_S, ctx.CLAMP_TO_EDGE)
        ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_WRAP_T, ctx.CLAMP_TO_EDGE)

        const uniformNames = [
          'uBackdrop', 'uCanvasSize', 'uBoxCenter', 'uBoxHalf', 'uRadius',
          'uPointer', 'uPointerActive',
          'uAuraColor', 'uTime', 'uDark',
          'uRefractPower', 'uCadence', 'uPrismAlpha',
          'uLaunchPhase',
          'uRipples[0]', 'uRipples[1]', 'uRipples[2]', 'uRipples[3]',
        ]
        for (const name of uniformNames) {
          glUniforms[name] = ctx.getUniformLocation(prog, name)
        }
        return true
      } catch (error: unknown) {
        // Fall back to CSS glass when WebGL2 context or shader compilation is unavailable.
        void error
        gl = null
        return false
      }
    }

    const hasWebGL2 = initWebGL2()
    if (!hasWebGL2) {
      simRef.current.renderEngine = 'css'
      setRenderEngine('css')
    }

    const captureBackdrop = (canvasRect: DOMRect): boolean => {
      if (backdropCanvas === null || bCtx === null || canvasRect.width < 2 || canvasRect.height < 2) return false
      const sim = simRef.current
      const bw = Math.max(2, Math.round(canvasRect.width * CAPTURE_SCALE))
      const bh = Math.max(2, Math.round(canvasRect.height * CAPTURE_SCALE))
      if (backdropCanvas.width !== bw || backdropCanvas.height !== bh) {
        backdropCanvas.width = bw
        backdropCanvas.height = bh
      }

      const dark = sim.darkTheme
      bCtx.setTransform(1, 0, 0, 1, 0, 0)
      bCtx.fillStyle = dark ? 'rgb(17, 17, 19)' : '#fcfcfc'
      bCtx.fillRect(0, 0, bw, bh)

      const grad = bCtx.createLinearGradient(0, 0, bw, bh)
      grad.addColorStop(0, dark ? 'rgba(255,255,255,0.018)' : 'rgba(15,17,21,0.018)')
      grad.addColorStop(1, 'rgba(0,0,0,0)')
      bCtx.fillStyle = grad
      bCtx.fillRect(0, 0, bw, bh)

      const cards = galleryRef.current?.querySelectorAll<HTMLElement>('[data-asset-key]') ?? []
      for (const card of cards) {
        const r = card.getBoundingClientRect()
        if (r.right < canvasRect.left || r.left > canvasRect.right || r.bottom < canvasRect.top || r.top > canvasRect.bottom) {
          continue
        }
        const rx = (r.left - canvasRect.left) * CAPTURE_SCALE
        const ry = (r.top - canvasRect.top) * CAPTURE_SCALE
        const rw = r.width * CAPTURE_SCALE
        const rh = r.height * CAPTURE_SCALE
        const rad = 12 * CAPTURE_SCALE

        bCtx.save()
        roundRectPath(bCtx, rx, ry, rw, rh, rad)
        bCtx.clip()

        const img = card.querySelector('img')
        if (img !== null && img.complete && img.naturalWidth > 0) {
          drawImageCover(bCtx, img, rx, ry, rw, rh)
        } else {
          bCtx.fillStyle = dark ? 'rgb(32, 32, 35)' : 'rgb(244, 245, 247)'
          bCtx.fillRect(rx, ry, rw, rh)
        }
        bCtx.restore()
      }

      sim.backdropDirty = false
      return true
    }

    const renderSparksCanvas = (dt: number): void => {
      if (fxCtx === null) return
      const sim = simRef.current
      const dpr = Math.min(typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1, 2)
      fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0)
      fxCtx.clearRect(0, 0, sim.stageW, sim.stageH)
      if (sim.sparks.length === 0) return

      fxCtx.save()
      fxCtx.globalCompositeOperation = 'lighter'
      const r = Math.round(sim.auraRgb[0] * 255)
      const g = Math.round(sim.auraRgb[1] * 255)
      const b = Math.round(sim.auraRgb[2] * 255)

      for (let i = sim.sparks.length - 1; i >= 0; i -= 1) {
        const sp = sim.sparks[i]
        if (sp === undefined) continue
        sp.life += dt
        if (sp.life >= sp.maxLife) {
          sim.sparks.splice(i, 1)
          continue
        }
        sp.vx *= Math.pow(0.08, dt)
        sp.vy *= Math.pow(0.12, dt)
        sp.vy -= 28 * dt
        sp.x += sp.vx * dt
        sp.y += sp.vy * dt

        const alpha = Math.pow(1 - sp.life / sp.maxLife, 1.5)
        fxCtx.fillStyle = `rgba(${r},${g},${b},${(alpha * 0.72).toFixed(3)})`
        fxCtx.beginPath()
        fxCtx.arc(sp.x, sp.y, sp.size * 1.9, 0, Math.PI * 2)
        fxCtx.fill()

        fxCtx.fillStyle = `rgba(255,255,255,${(alpha * 0.92).toFixed(3)})`
        fxCtx.beginPath()
        fxCtx.arc(sp.x, sp.y, sp.size * 0.78, 0, Math.PI * 2)
        fxCtx.fill()
      }
      fxCtx.restore()
    }

    let rafId = 0
    let lastFrameTs = typeof performance !== 'undefined' ? performance.now() : 0

    const frameLoop = (now: number): void => {
      const sim = simRef.current
      const rawDt = Math.min(Math.max(0, (now - lastFrameTs) / 1000), 0.032)
      lastFrameTs = now
      const dt = rawDt * TIME_SCALE

      const fsm = sim.dragActive ? 'magnet' : sim.composerState
      const baseFsm = fsm === 'receding' ? sim.recedeBaseState : fsm
      const hasDraft = sim.stagedCount > 0 || sim.draftLen > 0
      const hostW = scrollContainerRef.current?.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1200)
      sim.springs.width.target = computeTargetWidth(baseFsm, hostW, hasDraft)
      sim.springs.radius.target = computeTargetRadius(baseFsm)

      if (fsm === 'receding') {
        sim.springs.liftY.target = 16
        sim.springs.scaleX.target = 0.94
        sim.springs.scaleY.target = 0.94
      } else if (fsm === 'launching') {
        sim.springs.liftY.target = -10
        sim.springs.scaleX.target = 0.985
        sim.springs.scaleY.target = 1.015
      } else if (fsm === 'primed') {
        sim.springs.liftY.target = -3
        sim.springs.scaleX.target = 1
        sim.springs.scaleY.target = 1
      } else if (fsm === 'magnet') {
        sim.springs.liftY.target = -6
        sim.springs.scaleX.target = 1.01
        sim.springs.scaleY.target = 1.01
      } else {
        sim.springs.liftY.target = 0
        sim.springs.scaleX.target = 1
        sim.springs.scaleY.target = 1
      }

      sim.springs.sheen.target = (fsm === 'primed' || fsm === 'magnet' || fsm === 'expanded') ? 1 : 0
      const taFocused = typeof document !== 'undefined' && document.activeElement === textareaRef.current
      let prismTarget: number
      if (fsm === 'magnet' || fsm === 'launching' || (fsm === 'expanded' && (taFocused || sim.cadenceEnergy > 0.08))) {
        prismTarget = 0.95
      } else if (fsm === 'primed') {
        prismTarget = 0.42
      } else {
        prismTarget = 0
      }
      sim.springs.prism.target = prismTarget
      let auraTarget: number
      if (fsm === 'magnet') auraTarget = 0.95
      else if (fsm === 'expanded') auraTarget = 0.72
      else if (hasDraft) auraTarget = 0.56
      else if (fsm === 'primed') auraTarget = 0.42
      else auraTarget = 0.14
      sim.springs.aura.target = auraTarget

      if (sim.popPhase !== null) {
        const cfg = POP_STYLES[sim.popStyle]
        const elapsed = now - sim.popPhase.t0
        if (elapsed >= 900 || cfg.sequence === 'together') {
          sim.popPhase = null
        } else {
          if (sim.popPhase.kind === 'expand') {
            const wTarget = Math.max(1, sim.springs.width.target)
            if (sim.springs.width.x < wTarget * 0.92) {
              sim.springs.height.target = sim.popPhase.fromH
            } else {
              sim.springs.height.target = sim.heightDesired
              sim.popPhase = null
            }
          } else if (sim.springs.height.x > sim.heightDesired + 8) {
            sim.springs.width.target = sim.popPhase.fromW
          } else {
            sim.popPhase = null
          }
        }
      }

      if (prefersReducedMotion()) {
        for (const spring of Object.values(sim.springs)) {
          spring.x = spring.target
          spring.v = 0
        }
        sim.cadenceEnergy = 0
      } else {
        for (const spring of Object.values(sim.springs)) {
          stepSpring(spring, dt)
        }
        sim.cadenceEnergy = Math.max(0, sim.cadenceEnergy - dt * 1.45)
        if (sim.springs.prism.x > 0.02) {
          const orbitDegPerSec = 52 + sim.cadenceEnergy * 165 + (sim.composerState === 'launching' ? 220 : 0)
          sim.ringAngle = (sim.ringAngle + orbitDegPerSec * dt) % 360
        }
      }

      const rgbMix = Math.min(1, dt * 8)
      sim.auraRgb[0] += (sim.auraTargetRgb[0] - sim.auraRgb[0]) * rgbMix
      sim.auraRgb[1] += (sim.auraTargetRgb[1] - sim.auraRgb[1]) * rgbMix
      sim.auraRgb[2] += (sim.auraTargetRgb[2] - sim.auraRgb[2]) * rgbMix

      if (sim.composerState === 'launching') {
        sim.launchPhase = Math.min(1.15, sim.launchPhase + dt * 2.15)
      } else if (sim.launchPhase > 0) {
        sim.launchPhase = 0
      }

      for (let ri = sim.ripples.length - 1; ri >= 0; ri -= 1) {
        const rp = sim.ripples[ri]
        if (rp !== undefined && sim.shaderTime - rp.birthSec > 1.75) {
          sim.ripples.splice(ri, 1)
        }
      }

      const islandEl = islandRef.current
      if (islandEl !== null) {
        islandEl.style.setProperty('--island-w', `${sim.springs.width.x.toFixed(2)}px`)
        islandEl.style.setProperty('--island-h', `${sim.springs.height.x.toFixed(2)}px`)
        islandEl.style.setProperty('--island-r', `${sim.springs.radius.x.toFixed(2)}px`)
        islandEl.style.setProperty('--sx', `${sim.springs.spotX.x.toFixed(1)}px`)
        islandEl.style.setProperty('--sy', `${sim.springs.spotY.x.toFixed(1)}px`)
        islandEl.style.setProperty('--sheen-alpha', sim.springs.sheen.x.toFixed(3))
        islandEl.style.setProperty('--prism-alpha', sim.springs.prism.x.toFixed(3))
        islandEl.style.setProperty('--ml-ring-angle', `${sim.ringAngle.toFixed(1)}deg`)
        islandEl.style.setProperty('--cadence-energy', sim.cadenceEnergy.toFixed(3))
      }

      const surfaceEl = surfaceRef.current
      if (surfaceEl !== null) {
        surfaceEl.style.setProperty('--lift-y', `${sim.springs.liftY.x.toFixed(2)}px`)
        surfaceEl.style.setProperty('--scale-x', sim.springs.scaleX.x.toFixed(4))
        surfaceEl.style.setProperty('--scale-y', sim.springs.scaleY.x.toFixed(4))
      }

      const anchorEl = anchorRef.current
      if (anchorEl !== null) {
        anchorEl.style.setProperty('--aura-opacity', sim.springs.aura.x.toFixed(3))
      }

      if ((sim.composerState === 'expanded' || sim.composerState === 'launching') && textareaRef.current !== null) {
        textareaRef.current.style.setProperty('--ta-h', `${sim.springs.taHeight.x.toFixed(1)}px`)
      }

      if (sendBtnRef.current !== null) {
        sendBtnRef.current.style.setProperty('--mag-x', `${sim.springs.magX.x.toFixed(2)}px`)
        sendBtnRef.current.style.setProperty('--mag-y', `${sim.springs.magY.x.toFixed(2)}px`)
      }

      sim.shaderTime += dt

      if (
        sim.renderEngine === 'webgl'
        && gl !== null
        && glProgram !== null
        && glCanvas !== null
        && !sim.hidden
        && !prefersReducedMotion()
        && !document.hidden
      ) {
        if (sim.backdropDirty && backdropCanvas !== null) {
          const cRect = glCanvas.getBoundingClientRect()
          if (captureBackdrop(cRect)) {
            try {
              gl.bindTexture(gl.TEXTURE_2D, glTex)
              gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
              gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, backdropCanvas)
            } catch (error: unknown) {
              // Fall back to CSS glass if an untrusted image taints the offscreen backdrop canvas.
              void error
              sim.renderEngine = 'css'
              setRenderEngine('css')
            }
          }
        }

        if (sim.renderEngine === 'webgl') {
          const visW = sim.springs.width.x * sim.springs.scaleX.x
          const visH = sim.springs.height.x * sim.springs.scaleY.x
          const boxCenterY = (STAGE_PAD_BOTTOM - sim.springs.liftY.x + visH * 0.5) - sim.stageH * 0.5

          gl.viewport(0, 0, glCanvas.width, glCanvas.height)
          gl.clearColor(0, 0, 0, 0)
          gl.clear(gl.COLOR_BUFFER_BIT)
          gl.useProgram(glProgram)
          gl.bindVertexArray(glVao)
          gl.activeTexture(gl.TEXTURE0)
          gl.bindTexture(gl.TEXTURE_2D, glTex)

          gl.uniform1i(glUniforms.uBackdrop ?? null, 0)
          gl.uniform2f(glUniforms.uCanvasSize ?? null, sim.stageW, sim.stageH)
          gl.uniform2f(glUniforms.uBoxCenter ?? null, 0.0, boxCenterY)
          gl.uniform2f(glUniforms.uBoxHalf ?? null, visW * 0.5, visH * 0.5)
          gl.uniform1f(glUniforms.uRadius ?? null, sim.springs.radius.x * Math.min(sim.springs.scaleX.x, sim.springs.scaleY.x))
          gl.uniform2f(glUniforms.uPointer ?? null, sim.springs.spotX.x - visW * 0.5, visH * 0.5 - sim.springs.spotY.x)
          gl.uniform1f(glUniforms.uPointerActive ?? null, sim.springs.pointerActive.x * sim.springs.sheen.x)
          gl.uniform3f(glUniforms.uAuraColor ?? null, sim.auraRgb[0], sim.auraRgb[1], sim.auraRgb[2])
          gl.uniform1f(glUniforms.uTime ?? null, sim.shaderTime)
          gl.uniform1f(glUniforms.uDark ?? null, sim.darkTheme ? 1.0 : 0.0)
          gl.uniform1f(glUniforms.uRefractPower ?? null, 1.0)
          gl.uniform1f(glUniforms.uCadence ?? null, sim.cadenceEnergy)
          gl.uniform1f(glUniforms.uPrismAlpha ?? null, sim.springs.prism.x)
          gl.uniform1f(glUniforms.uLaunchPhase ?? null, sim.launchPhase)

          for (let ui = 0; ui < 4; ui += 1) {
            const rp = sim.ripples[ui]
            const loc = glUniforms[`uRipples[${ui}]`] ?? null
            if (rp !== undefined) {
              gl.uniform4f(loc, rp.cx, rp.cy, sim.shaderTime - rp.birthSec, rp.strength)
            } else {
              gl.uniform4f(loc, 0, 0, 0, 0)
            }
          }
          gl.drawArrays(gl.TRIANGLES, 0, 3)
          renderSparksCanvas(dt)
        }
      }

      rafId = requestAnimationFrame(frameLoop)
    }

    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(frameLoop)
    }

    return () => {
      if (rafId !== 0 && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId)
      }
      if (gl !== null) {
        if (glTex !== null) gl.deleteTexture(glTex)
        if (glVao !== null) gl.deleteVertexArray(glVao)
        if (glProgram !== null) gl.deleteProgram(glProgram)
      }
    }
  }, [galleryRef, scrollContainerRef])

  const animateFlyToDock = useCallback((sourceEl: HTMLElement, asset: MediaAssetRecord): void => {
    const island = islandRef.current
    if (island === null || prefersReducedMotion() || !supportsWebAnimations()) return
    const src = sourceEl.getBoundingClientRect()
    const dst = island.getBoundingClientRect()
    if (src.width <= 0 || dst.width <= 0) return

    const ghost = document.createElement('div')
    Object.assign(ghost.style, {
      position: 'fixed',
      left: `${src.left + src.width * 0.5 - 22}px`,
      top: `${src.top + src.height * 0.5 - 22}px`,
      width: '44px',
      height: '44px',
      borderRadius: '10px',
      overflow: 'hidden',
      pointerEvents: 'none',
      zIndex: '90',
      background: 'var(--ml-card-fill, #f4f5f7)',
      boxShadow: '0 10px 26px rgba(15, 17, 21, 0.24)',
    })
    if (asset.kind === 'image') {
      const img = document.createElement('img')
      img.src = mediaAssetContentUrl(asset, 'thumb')
      img.alt = ''
      Object.assign(img.style, { width: '100%', height: '100%', objectFit: 'cover', display: 'block' })
      ghost.appendChild(img)
    } else {
      const srcImg = sourceEl.querySelector('img')
      if (srcImg !== null && srcImg.src.length > 0) {
        const img = document.createElement('img')
        img.src = srcImg.src
        img.alt = ''
        Object.assign(img.style, { width: '100%', height: '100%', objectFit: 'cover', display: 'block' })
        ghost.appendChild(img)
      }
    }
    document.body.appendChild(ghost)

    const targetChip = viewExpandedRef.current?.querySelector<HTMLElement>(`[data-staged-id="${CSS.escape(asset.id)}"]`)
    const targetRect = targetChip?.getBoundingClientRect() ?? dst
    const tx = targetRect.left + targetRect.width * 0.5
    const ty = targetRect.top + targetRect.height * 0.5
    const dx = tx - (src.left + src.width * 0.5)
    const dy = ty - (src.top + src.height * 0.5)
    const tiltDeg = Math.max(-14, Math.min(14, dx * 0.04))

    const anim = ghost.animate(
      [
        { transform: 'translate3d(0, 0, 0) scale(1) rotate(0deg)', opacity: 0.96 },
        { transform: `translate3d(${dx * 0.45}px, ${dy * 0.32 - 52}px, 0) scale(1.14) rotate(${tiltDeg}deg)`, opacity: 1, offset: 0.45 },
        { transform: `translate3d(${dx}px, ${dy}px, 0) scale(0.55) rotate(0deg)`, opacity: 0.15 },
      ],
      { duration: Math.round(350 / TIME_SCALE), easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' },
    )
    anim.onfinish = () => {
      ghost.remove()
      const sim = simRef.current
      sim.springs.liftY.v += 170
      sim.springs.scaleX.x = 1.028
      sim.springs.scaleY.x = 0.972
      spawnIslandRipple(tx - dst.left, ty - dst.top)
    }
    anim.oncancel = () => { ghost.remove() }
  }, [spawnIslandRipple])

  const stageDroppedAsset = useCallback((asset: MediaAssetRecord, ripplePos?: { readonly x: number; readonly y: number }): void => {
    setStagedAssets((current) => {
      if (current.some(item => item.id === asset.id)) {
        if (pulseTimerRef.current !== undefined) clearTimeout(pulseTimerRef.current)
        setPulseId(asset.id)
        pulseTimerRef.current = setTimeout(() => {
          pulseTimerRef.current = undefined
          setPulseId(null)
        }, 460)
        return current
      }
      simRef.current.stagedCount = current.length + 1
      return [...current, asset]
    })
    simRef.current.dragActive = false
    setDragActive(false)
    setPocketHovered(false)
    transitionComposer('expanded', { focus: true, impulseY: 4, impulseScale: 1.02 })
    if (ripplePos !== undefined) spawnIslandRipple(ripplePos.x, ripplePos.y)
  }, [spawnIslandRipple, transitionComposer])

  useImperativeHandle(composerRef, () => ({
    stageAsset(asset: MediaAssetRecord, sourceEl?: HTMLElement | null): void {
      stageDroppedAsset(asset)
      if (sourceEl !== undefined && sourceEl !== null) {
        requestAnimationFrame(() => { animateFlyToDock(sourceEl, asset) })
      }
    },
  }), [animateFlyToDock, stageDroppedAsset])

  const handleSubmit = async (): Promise<void> => {
    const sim = simRef.current
    if (sim.composerState === 'launching') return
    const trimmed = draft.trim()
    if (trimmed.length === 0 && stagedAssets.length === 0) return

    const payload: LibraryComposerSubmitPayload = {
      text: trimmed,
      assets: stagedAssets,
    }
    sim.launchPhase = 0.01
    spawnSparks(sim.springs.width.x * 0.5, sim.springs.height.x * 0.72, 34, 'launch')
    transitionComposer('launching', { impulseY: -12 })

    const launchDelay = new Promise<void>((resolve) => {
      setTimeout(resolve, Math.round(460 / TIME_SCALE))
    })

    try {
      await Promise.all([
        Promise.resolve(onSubmitRef.current?.(payload)),
        launchDelay,
      ])
      sim.stagedCount = 0
      sim.draftLen = 0
      setStagedAssets([])
      setDraft('')
      transitionComposer('resting', { impulseY: 14, impulseScale: 0.98 })
    } catch (error: unknown) {
      // Restore the expanded composer with the user's draft and staged assets intact on failure.
      void error
      transitionComposer('expanded', { focus: true })
    }
  }

  const handleDragOver = (event: React.DragEvent): void => {
    const active = getActiveDraggedMediaAsset()
    if (active === undefined && !event.dataTransfer.types.includes(MEDIA_ASSET_DRAG_TYPE)) return
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = 'copy'
    if (!pocketHovered) setPocketHovered(true)
    const rect = islandRef.current?.getBoundingClientRect()
    if (rect !== undefined) {
      simRef.current.springs.spotX.target = event.clientX - rect.left
      simRef.current.springs.spotY.target = event.clientY - rect.top
      simRef.current.pointerInCanvas = true
    }
  }

  const handleDragLeave = (event: React.DragEvent): void => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
    setPocketHovered(false)
  }

  const handleDrop = (event: React.DragEvent): void => {
    const dropped = readDraggedMediaAsset(event.dataTransfer) ?? getActiveDraggedMediaAsset()
    if (dropped === undefined) return
    event.preventDefault()
    event.stopPropagation()
    const rect = islandRef.current?.getBoundingClientRect()
    stageDroppedAsset(
      dropped,
      rect === undefined ? undefined : { x: event.clientX - rect.left, y: event.clientY - rect.top },
    )
  }

  const visualState = dragActive ? 'magnet' : composerState
  const effectiveView = visualState === 'receding' ? recedeBaseState : visualState
  const hasContent = stagedAssets.length > 0 || draft.trim().length > 0
  let activeKey: string
  if (effectiveView === 'magnet') activeKey = 'magnet'
  else if (effectiveView === 'compact' || (effectiveView === 'primed' && hasContent)) activeKey = 'compact'
  else if (effectiveView === 'expanded' || effectiveView === 'launching') activeKey = 'expanded'
  else activeKey = 'resting'

  const isLaunching = composerState === 'launching'
  const canSend = !isLaunching && (draft.trim().length > 0 || stagedAssets.length > 0)
  const trimmedDraft = draft.trim()
  const compactSummary = trimmedDraft.length > 0
    ? trimmedDraft
    : `${t('mediaLibrary.composer.stagedCountPrefix')}${stagedAssets.length}${t('mediaLibrary.composer.stagedCountSuffix')}`

  return (
    <div
      ref={anchorRef}
      className={clsx(css.bottomAnchor, hidden && css.hidden)}
      data-render-engine={renderEngine}
    >
      <div ref={stageRef} className={css.islandStage}>
        <canvas ref={glCanvasRef} className={css.islandGlCanvas} aria-hidden="true" />
        <div
          ref={surfaceRef}
          className={css.islandSurface}
          data-state={visualState}
          data-pop={popStyle}
        >
          <div className={css.islandAura} aria-hidden="true" />
          <div
            ref={islandRef}
            className={css.island}
            data-state={visualState}
            data-has-assets={String(stagedAssets.length > 0)}
            data-submitting={String(isLaunching)}
            role="region"
            aria-label={t('mediaLibrary.composer.regionLabel')}
            onClick={(event) => {
              event.stopPropagation()
              if (composerState === 'resting' || composerState === 'primed' || composerState === 'compact') {
                transitionComposer('expanded', { focus: true })
              }
            }}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
          >
            <div className={css.islandNoise} aria-hidden="true" />
            <div ref={vfxLayerRef} className={css.islandVfxLayer} aria-hidden="true">
              <div className={css.keyPulseBar} />
              <div className={css.launchSweep} />
            </div>

            {/* View A: Resting / Primed Living Pill */}
            <div
              className={clsx(css.islandView, css.viewResting, activeKey === 'resting' && css.isActive)}
              aria-hidden={activeKey !== 'resting'}
            >
              <span className={css.sparkMark} aria-hidden="true">
                <IconSparkleRegular size={15} />
              </span>
              <span className={css.pillHint}>{t('mediaLibrary.composer.pillHint')}</span>
              <span className={css.restingTrailing}>
                <span className={css.kbdHint}>{t('mediaLibrary.composer.shortcut')}</span>
                <span className={css.restingGo} aria-hidden="true">
                  <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                    <path d="M8 13V3M8 3L4 7M8 3l4 4" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
              </span>
            </div>

            {/* View B: Single Magnetic Drop Dock */}
            <div
              ref={viewMagnetRef}
              className={clsx(css.islandView, css.viewMagnet, activeKey === 'magnet' && css.isActive)}
              aria-hidden={activeKey !== 'magnet'}
            >
              <div
                className={css.pocket}
                data-hover={String(pocketHovered)}
                onDragOver={handleDragOver}
                onDrop={handleDrop}
              >
                <div className={css.pocketTitle}>{t('mediaLibrary.composer.dropTitle')}</div>
                <div className={css.pocketSub}>{t('mediaLibrary.composer.dropSub')}</div>
              </div>
            </div>

            {/* View C: Compact Fanned Card-Deck Pill */}
            <div
              className={clsx(css.islandView, css.viewCompact, activeKey === 'compact' && css.isActive)}
              aria-hidden={activeKey !== 'compact'}
            >
              {stagedAssets.length > 0 && (
                <div className={css.fannedDeck}>
                  {stagedAssets.slice(0, 3).map(asset => (
                    <span key={asset.id} className={css.fannedCard}>
                      <StagedAssetThumb asset={asset} />
                    </span>
                  ))}
                  {stagedAssets.length > 3 && (
                    <span className={css.fannedExtra}>{`+${stagedAssets.length - 3}`}</span>
                  )}
                </div>
              )}
              <span className={clsx(css.compactDraft, trimmedDraft.length === 0 && css.compactDraftMuted)}>
                {compactSummary}
              </span>
              <button
                type="button"
                className={css.sendBtn}
                disabled={!canSend}
                aria-label={t('mediaLibrary.composer.send')}
                onClick={(event) => {
                  event.stopPropagation()
                  void handleSubmit()
                }}
              >
                {isLaunching ? (
                  <span className={css.spinner} />
                ) : (
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path d="M8 13V3M8 3L4 7M8 3l4 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </button>
            </div>

            {/* View D: Expanded Studio Island */}
            <div
              ref={viewExpandedRef}
              className={clsx(css.islandView, css.viewExpanded, activeKey === 'expanded' && css.isActive)}
              aria-hidden={activeKey !== 'expanded'}
            >
              <div className={clsx(css.trayWrap, stagedAssets.length > 0 && css.trayOpen)}>
                <div className={css.trayInner}>
                  <div className={css.trayRow}>
                    <div className={css.trayItems}>
                      {stagedAssets.map(asset => (
                        <div
                          key={asset.id}
                          data-staged-id={asset.id}
                          className={clsx(css.trayChip, pulseId === asset.id && css.trayChipPulsing)}
                          title={asset.name}
                        >
                          <div className={css.trayChipMedia}>
                            <StagedAssetThumb asset={asset} />
                          </div>
                          <button
                            type="button"
                            className={css.trayChipRemove}
                            aria-label={`${t('mediaLibrary.composer.removeAsset')} ${asset.name}`}
                            onClick={(event) => {
                              event.stopPropagation()
                              setStagedAssets(current => current.filter(item => item.id !== asset.id))
                            }}
                          >
                            <IconCloseOutlineRegular size={9} />
                          </button>
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      className={css.trayClearBtn}
                      onClick={(event) => {
                        event.stopPropagation()
                        setStagedAssets([])
                      }}
                    >
                      {t('mediaLibrary.composer.clear')}
                    </button>
                  </div>
                </div>
              </div>

              <div className={css.textareaRow}>
                <textarea
                  ref={textareaRef}
                  className={css.composerTextarea}
                  rows={1}
                  placeholder={t('mediaLibrary.composer.placeholder')}
                  value={draft}
                  onChange={(event) => {
                    const nextVal = event.target.value
                    setDraft(nextVal)
                    simRef.current.cadenceEnergy = Math.min(1, simRef.current.cadenceEnergy + 0.28)
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault()
                      void handleSubmit()
                    } else if (event.key === 'Escape') {
                      event.preventDefault()
                      collapseIsland()
                    }
                  }}
                />
              </div>

              <div className={css.composerFooter}>
                <button
                  ref={sendBtnRef}
                  type="button"
                  className={css.sendBtn}
                  disabled={!canSend}
                  aria-label={t('mediaLibrary.composer.send')}
                  onClick={(event) => {
                    event.stopPropagation()
                    void handleSubmit()
                  }}
                >
                  {isLaunching ? (
                    <span className={css.spinner} />
                  ) : (
                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <path d="M8 13V3M8 3L4 7M8 3l4 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
        <canvas ref={fxCanvasRef} className={css.islandFxCanvas} aria-hidden="true" />
      </div>
    </div>
  )
}
