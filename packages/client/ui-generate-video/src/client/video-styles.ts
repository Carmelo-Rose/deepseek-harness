/** Visual marketing video style catalog and portrait SVG cover illustrations. */

export const VIDEO_STYLE_CATEGORIES = ['talking', 'showcase', 'creative'] as const

/** Category filter key inside the video style-picker modal. */
export type VideoStyleCategory = typeof VIDEO_STYLE_CATEGORIES[number]

/** Asset slot combination displayed next to the style card in VideoWorkbench. */
export type VideoStyleSlotKind = 'product' | 'character' | 'video'

function svgUrl(markup: string): string {
  return `data:image/svg+xml,${encodeURIComponent(markup)}`
}

/** Rich 3:4 portrait cover illustrations modeled after Jimeng marketing studio styles. */
export const VIDEO_STYLE_COVERS = {
  'talking-review': svgUrl(
    '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="320" viewBox="0 0 240 320">'
    + '<defs>'
    + '<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">'
    + '<stop offset="0%" stop-color="#0b3a8d"/><stop offset="60%" stop-color="#1454b8"/><stop offset="100%" stop-color="#08245c"/>'
    + '</linearGradient>'
    + '<radialGradient id="glow" cx="50%" cy="38%" r="48%">'
    + '<stop offset="0%" stop-color="#60a5fa" stop-opacity="0.45"/><stop offset="100%" stop-color="#1e3a8a" stop-opacity="0"/>'
    + '</radialGradient>'
    + '</defs>'
    + '<rect width="240" height="320" fill="url(#bg)"/>'
    + '<circle cx="120" cy="120" r="105" fill="url(#glow)"/>'
    + '<path d="M40 320C46 238 78 206 120 206C162 206 194 238 200 320Z" fill="#111827"/>'
    + '<path d="M92 208L120 264L148 208Z" fill="#f8fafc"/>'
    + '<path d="M72 126C72 78 94 52 120 52C146 52 168 78 168 126C168 164 152 192 120 192C88 192 72 164 72 126Z" fill="#c58b68"/>'
    + '<ellipse cx="120" cy="128" rx="35" ry="44" fill="#f5d0b5"/>'
    + '<path d="M84 112C90 76 150 76 156 112C148 92 92 92 84 112Z" fill="#a16207"/>'
    + '<path d="M100 122Q106 118 112 122" stroke="#3f2d22" stroke-width="2.4" fill="none" stroke-linecap="round"/>'
    + '<circle cx="134" cy="122" r="3.2" fill="#3f2d22"/>'
    + '<rect x="109" y="150" width="22" height="52" rx="6" fill="#dc2626"/>'
    + '<rect x="111" y="176" width="18" height="26" rx="4" fill="#fca5a5" opacity="0.85"/>'
    + '</svg>',
  ),
  'image-to-motion': svgUrl(
    '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="320" viewBox="0 0 240 320">'
    + '<defs>'
    + '<linearGradient id="sky" x1="0" y1="0" x2="1" y2="1">'
    + '<stop offset="0%" stop-color="#1d4ed8"/><stop offset="52%" stop-color="#3b82f6"/><stop offset="100%" stop-color="#93c5fd"/>'
    + '</linearGradient>'
    + '</defs>'
    + '<rect width="240" height="320" fill="url(#sky)"/>'
    + '<circle cx="52" cy="76" r="24" fill="#fbbf24"/>'
    + '<circle cx="190" cy="84" r="18" fill="#fb7185"/>'
    + '<rect x="54" y="128" width="38" height="112" rx="14" transform="rotate(-10 73 184)" fill="#fda4af"/>'
    + '<rect x="96" y="114" width="48" height="126" rx="12" fill="#fef08a"/>'
    + '<rect x="148" y="132" width="40" height="106" rx="12" transform="rotate(11 168 185)" fill="#86efac"/>'
    + '<circle cx="120" cy="66" r="10" fill="#ffffff" opacity="0.8"/>'
    + '<path d="M36 254Q120 226 204 254" stroke="#ffffff" stroke-width="6" stroke-linecap="round" opacity="0.65" fill="none"/>'
    + '</svg>',
  ),
  'product-360': svgUrl(
    '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="320" viewBox="0 0 240 320">'
    + '<defs>'
    + '<linearGradient id="dark" x1="0" y1="0" x2="1" y2="1">'
    + '<stop offset="0%" stop-color="#090d16"/><stop offset="55%" stop-color="#1e293b"/><stop offset="100%" stop-color="#0f172a"/>'
    + '</linearGradient>'
    + '</defs>'
    + '<rect width="240" height="320" fill="url(#dark)"/>'
    + '<polygon points="240,0 130,145 195,185" fill="#93c5fd" opacity="0.18"/>'
    + '<ellipse cx="120" cy="186" rx="82" ry="22" stroke="#60a5fa" stroke-width="2" stroke-dasharray="6 4" fill="none"/>'
    + '<rect x="86" y="106" width="68" height="82" rx="18" fill="#334155" stroke="#94a3b8" stroke-width="3"/>'
    + '<rect x="94" y="114" width="52" height="66" rx="12" fill="#0f172a"/>'
    + '<path d="M104 156Q120 136 136 156" stroke="#38bdf8" stroke-width="3" fill="none"/>'
    + '<polygon points="64,236 92,210 152,212 178,238 156,258 82,258" fill="#1e293b"/>'
    + '<text x="34" y="158" fill="#e2e8f0" font-size="16" font-family="sans-serif" font-weight="600">360°</text>'
    + '</svg>',
  ),
  'product': svgUrl(
    '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="320" viewBox="0 0 240 320">'
    + '<defs>'
    + '<linearGradient id="amberBg" x1="0" y1="0" x2="0" y2="1">'
    + '<stop offset="0%" stop-color="#291d12"/><stop offset="50%" stop-color="#78350f"/><stop offset="100%" stop-color="#1c1917"/>'
    + '</linearGradient>'
    + '<linearGradient id="bottle" x1="0" y1="0" x2="1" y2="1">'
    + '<stop offset="0%" stop-color="#fbbf24"/><stop offset="55%" stop-color="#d97706"/><stop offset="100%" stop-color="#78350f"/>'
    + '</linearGradient>'
    + '</defs>'
    + '<rect width="240" height="320" fill="url(#amberBg)"/>'
    + '<circle cx="136" cy="118" r="78" fill="#fde68a" opacity="0.22"/>'
    + '<g transform="rotate(18 122 158)">'
    + '<rect x="102" y="76" width="40" height="26" rx="10" fill="#1c1917"/>'
    + '<rect x="82" y="102" width="80" height="106" rx="14" fill="url(#bottle)" stroke="#fef3c7" stroke-opacity="0.45" stroke-width="2"/>'
    + '<rect x="98" y="132" width="48" height="42" rx="4" fill="#fef3c7" opacity="0.24"/>'
    + '</g>'
    + '<path d="M0 226Q74 206 144 252T240 278L240 320L0 320Z" fill="#365314"/>'
    + '</svg>',
  ),
  'ingredient-orbit': svgUrl(
    '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="320" viewBox="0 0 240 320">'
    + '<defs>'
    + '<linearGradient id="warm" x1="0" y1="0" x2="1" y2="1">'
    + '<stop offset="0%" stop-color="#fef3c7"/><stop offset="60%" stop-color="#fde68a"/><stop offset="100%" stop-color="#d6d3d1"/>'
    + '</linearGradient>'
    + '</defs>'
    + '<rect width="240" height="320" fill="url(#warm)"/>'
    + '<rect x="74" y="34" width="92" height="252" rx="8" transform="rotate(-4 120 160)" fill="#b5a478"/>'
    + '<ellipse cx="60" cy="128" rx="22" ry="14" transform="rotate(-28 60 128)" fill="#facc15" opacity="0.85"/>'
    + '<ellipse cx="184" cy="196" rx="26" ry="15" transform="rotate(24 184 196)" fill="#fef08a" opacity="0.9"/>'
    + '<path d="M126 236Q176 196 216 244" stroke="#ffffff" stroke-width="18" stroke-linecap="round" opacity="0.55" fill="none"/>'
    + '</svg>',
  ),
  'unboxing-display': svgUrl(
    '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="320" viewBox="0 0 240 320">'
    + '<rect width="240" height="320" fill="#e5e7eb"/>'
    + '<polygon points="0,218 240,196 240,320 0,320" fill="#d1d5db"/>'
    + '<g transform="rotate(-16 132 88)">'
    + '<rect x="52" y="54" width="144" height="46" rx="6" fill="#94a3b8"/>'
    + '<rect x="114" y="54" width="16" height="46" fill="#f8fafc"/>'
    + '</g>'
    + '<polygon points="36,192 128,158 206,196 114,234" fill="#cbd5e1"/>'
    + '<polygon points="36,192 114,234 114,276 36,232" fill="#64748b"/>'
    + '<polygon points="114,234 206,196 206,238 114,276" fill="#94a3b8"/>'
    + '<ellipse cx="122" cy="194" rx="52" ry="18" fill="#f8fafc"/>'
    + '</svg>',
  ),
  'craft-commercial': svgUrl(
    '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="320" viewBox="0 0 240 320">'
    + '<rect width="240" height="320" fill="#ede6da"/>'
    + '<path d="M72 138Q120 26 168 138" stroke="#451a03" stroke-width="5" fill="none"/>'
    + '<path d="M52 138Q120 166 188 138L202 254Q120 274 38 254Z" fill="#6b5344"/>'
    + '<path d="M38 238Q62 234 72 258L38 254Z" fill="#3f2d22"/>'
    + '<path d="M202 238Q178 234 168 258L202 254Z" fill="#3f2d22"/>'
    + '</svg>',
  ),
  'scene-switch': svgUrl(
    '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="320" viewBox="0 0 240 320">'
    + '<defs>'
    + '<linearGradient id="court" x1="0" y1="0" x2="0" y2="1">'
    + '<stop offset="0%" stop-color="#475569"/><stop offset="55%" stop-color="#94a3b8"/><stop offset="100%" stop-color="#cbd5e1"/>'
    + '</linearGradient>'
    + '</defs>'
    + '<rect width="240" height="320" fill="url(#court)"/>'
    + '<circle cx="212" cy="184" r="34" fill="#c2410c" opacity="0.78"/>'
    + '<polygon points="18,266 222,226 240,278 18,314" fill="#64748b"/>'
    + '<rect x="92" y="138" width="52" height="106" rx="10" fill="#fde68a"/>'
    + '<rect x="90" y="130" width="56" height="14" rx="6" fill="#2563eb"/>'
    + '<rect x="116" y="108" width="6" height="24" rx="3" fill="#f97316"/>'
    + '<path d="M144 154H158C166 154 170 160 170 168V198C170 206 166 212 158 212H144" stroke="#2563eb" stroke-width="9" fill="none" stroke-linecap="round"/>'
    + '</svg>',
  ),
  'hat-reference-v1': svgUrl(
    '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="320" viewBox="0 0 240 320">'
    + '<defs>'
    + '<linearGradient id="hatBg" x1="0" y1="0" x2="1" y2="1">'
    + '<stop offset="0%" stop-color="#1e1b4b"/><stop offset="100%" stop-color="#312e81"/>'
    + '</linearGradient>'
    + '</defs>'
    + '<rect width="240" height="320" fill="url(#hatBg)"/>'
    + '<path d="M62 148C62 104 88 82 120 82C152 82 178 104 178 148Z" fill="#38bdf8"/>'
    + '<path d="M48 146Q120 164 196 146Q176 172 118 170Q66 168 48 146Z" fill="#0284c7"/>'
    + '<rect x="74" y="206" width="92" height="52" rx="12" fill="#ffffff" opacity="0.14"/>'
    + '<polygon points="112,220 112,244 134,232" fill="#e0f2fe"/>'
    + '</svg>',
  ),
  'lifestyle': svgUrl(
    '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="320" viewBox="0 0 240 320">'
    + '<defs>'
    + '<linearGradient id="life" x1="0" y1="0" x2="0" y2="1">'
    + '<stop offset="0%" stop-color="#fef3c7"/><stop offset="100%" stop-color="#fed7aa"/>'
    + '</linearGradient>'
    + '</defs>'
    + '<rect width="240" height="320" fill="url(#life)"/>'
    + '<circle cx="174" cy="74" r="32" fill="#fb923c" opacity="0.35"/>'
    + '<rect x="52" y="138" width="136" height="122" rx="22" fill="#ffffff" opacity="0.78"/>'
    + '<circle cx="120" cy="184" r="28" fill="#f97316" opacity="0.75"/>'
    + '</svg>',
  ),
  'cinematic': svgUrl(
    '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="320" viewBox="0 0 240 320">'
    + '<defs>'
    + '<linearGradient id="cine" x1="0" y1="0" x2="1" y2="1">'
    + '<stop offset="0%" stop-color="#0f172a"/><stop offset="50%" stop-color="#1e293b"/><stop offset="100%" stop-color="#334155"/>'
    + '</linearGradient>'
    + '</defs>'
    + '<rect width="240" height="320" fill="url(#cine)"/>'
    + '<rect x="24" y="68" width="192" height="52" rx="8" fill="#38bdf8" opacity="0.22"/>'
    + '<rect x="24" y="134" width="192" height="52" rx="8" fill="#60a5fa" opacity="0.34"/>'
    + '<rect x="24" y="200" width="192" height="52" rx="8" fill="#93c5fd" opacity="0.46"/>'
    + '</svg>',
  ),
  'standard': svgUrl(
    '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="320" viewBox="0 0 240 320">'
    + '<defs>'
    + '<linearGradient id="std" x1="0" y1="0" x2="1" y2="1">'
    + '<stop offset="0%" stop-color="#dbeafe"/><stop offset="50%" stop-color="#e0e7ff"/><stop offset="100%" stop-color="#fae8ff"/>'
    + '</linearGradient>'
    + '</defs>'
    + '<rect width="240" height="320" fill="url(#std)"/>'
    + '<circle cx="120" cy="152" r="48" fill="#3b82f6" opacity="0.18"/>'
    + '<polygon points="108,132 108,172 142,152" fill="#2563eb"/>'
    + '</svg>',
  ),
} as const

/** Ordered style identifiers offered in the Video Studio style picker. */
export const VIDEO_STYLE_ORDER = [
  'talking-review',
  'image-to-motion',
  'product-360',
  'product',
  'ingredient-orbit',
  'unboxing-display',
  'craft-commercial',
  'scene-switch',
  'hat-reference-v1',
  'lifestyle',
  'cinematic',
  'standard',
] as const

/** Any supported video style/template identifier. */
export type VideoStyleId = typeof VIDEO_STYLE_ORDER[number]

/** Metadata describing one visual video style card. */
export interface VideoStyleSpec {
  readonly id: VideoStyleId
  readonly category: VideoStyleCategory
  readonly slots: readonly VideoStyleSlotKind[]
  readonly thumbnail: string
  readonly defaultAspectRatio?: 'landscape' | 'portrait'
  readonly defaultDuration: 5 | 10 | 15
  readonly hasPromptScaffold: boolean
}

/** Complete video style catalog in modal display order. */
export const VIDEO_STYLE_SPECS: readonly VideoStyleSpec[] = [
  {
    id: 'talking-review',
    category: 'talking',
    slots: ['product', 'character'],
    thumbnail: VIDEO_STYLE_COVERS['talking-review'],
    defaultAspectRatio: 'landscape',
    defaultDuration: 15,
    hasPromptScaffold: true,
  },
  {
    id: 'image-to-motion',
    category: 'creative',
    slots: ['product'],
    thumbnail: VIDEO_STYLE_COVERS['image-to-motion'],
    defaultDuration: 5,
    hasPromptScaffold: true,
  },
  {
    id: 'product-360',
    category: 'showcase',
    slots: ['product'],
    thumbnail: VIDEO_STYLE_COVERS['product-360'],
    defaultAspectRatio: 'landscape',
    defaultDuration: 10,
    hasPromptScaffold: true,
  },
  {
    id: 'product',
    category: 'showcase',
    slots: ['product'],
    thumbnail: VIDEO_STYLE_COVERS.product,
    defaultAspectRatio: 'landscape',
    defaultDuration: 10,
    hasPromptScaffold: true,
  },
  {
    id: 'ingredient-orbit',
    category: 'creative',
    slots: ['product'],
    thumbnail: VIDEO_STYLE_COVERS['ingredient-orbit'],
    defaultDuration: 10,
    hasPromptScaffold: true,
  },
  {
    id: 'unboxing-display',
    category: 'showcase',
    slots: ['product'],
    thumbnail: VIDEO_STYLE_COVERS['unboxing-display'],
    defaultDuration: 10,
    hasPromptScaffold: true,
  },
  {
    id: 'craft-commercial',
    category: 'creative',
    slots: ['product'],
    thumbnail: VIDEO_STYLE_COVERS['craft-commercial'],
    defaultDuration: 15,
    hasPromptScaffold: true,
  },
  {
    id: 'scene-switch',
    category: 'creative',
    slots: ['product'],
    thumbnail: VIDEO_STYLE_COVERS['scene-switch'],
    defaultDuration: 10,
    hasPromptScaffold: true,
  },
  {
    id: 'hat-reference-v1',
    category: 'talking',
    slots: ['product', 'video'],
    thumbnail: VIDEO_STYLE_COVERS['hat-reference-v1'],
    defaultDuration: 10,
    hasPromptScaffold: false,
  },
  {
    id: 'lifestyle',
    category: 'talking',
    slots: ['product', 'character'],
    thumbnail: VIDEO_STYLE_COVERS.lifestyle,
    defaultDuration: 10,
    hasPromptScaffold: true,
  },
  {
    id: 'cinematic',
    category: 'creative',
    slots: ['product'],
    thumbnail: VIDEO_STYLE_COVERS.cinematic,
    defaultDuration: 10,
    hasPromptScaffold: true,
  },
  {
    id: 'standard',
    category: 'showcase',
    slots: ['product'],
    thumbnail: VIDEO_STYLE_COVERS.standard,
    defaultDuration: 5,
    hasPromptScaffold: false,
  },
]

/**
 * Look up one video style specification by id, falling back to `'standard'`.
 * @param id - selected template/style id.
 * @returns matching style specification.
 */
export function videoStyleSpecOf(id: string): VideoStyleSpec {
  return VIDEO_STYLE_SPECS.find(spec => spec.id === id) ?? VIDEO_STYLE_SPECS[VIDEO_STYLE_SPECS.length - 1]!
}
