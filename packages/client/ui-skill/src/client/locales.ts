/** `skill` namespace dictionaries for the dedicated tool row. */

/** Dictionary namespace owned by this plugin. */
export const NS = 'skill'

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'row.title': '加载技能',
  'row.running': '正在加载 skill',
  'row.preparing': '准备加载技能',
  'row.failed': 'skill 加载失败',
  'row.stopped': 'skill 加载已中止',
  'row.instructions': '说明',
  'row.inspect': '查看',
  'menu.userOnly': '仅用户',
  'display.script-cut.name': '按文案挑动作',
  'display.script-cut.description': '按文案从长素材里挑动作剪成参考视频，也能做口播去停顿',
  'display.office.name': '办公文件',
  'display.office.description': '新建或修改 Word、Excel、PPT，查看 PDF',
  'display.office-docx.name': 'Word 文档',
  'display.office-docx.description': '新建、查看、修改 Word 文档',
  'display.office-xlsx.name': 'Excel 表格',
  'display.office-xlsx.description': '新建、查看、修改 Excel 表格和公式',
  'display.office-pptx.name': 'PPT 演示',
  'display.office-pptx.description': '新建、查看、修改 PPT',
  'display.dsh-doc.name': '使用说明',
  'display.dsh-doc.description': '查询本产品的功能和设置怎么用',
  'display.diagnose-windows-sandbox-acl.name': 'Windows 权限诊断',
  'display.diagnose-windows-sandbox-acl.description': '排查 Windows 上的文件权限问题',
} satisfies Record<string, string>

/** English display names for skills that ship an English catalog description. */
const skillDisplayEn = {
  'display.script-cut.name': 'Pick actions from the script',
  'display.script-cut.description': 'Pick actions from long footage to match a script, and cut pauses from speech',
  'display.office.name': 'Office files',
  'display.office.description': 'Create or edit Word, Excel, and PowerPoint, and view PDFs',
  'display.office-docx.name': 'Word document',
  'display.office-docx.description': 'Create, view, or edit a Word document',
  'display.office-xlsx.name': 'Excel spreadsheet',
  'display.office-xlsx.description': 'Create, view, or edit an Excel spreadsheet and its formulas',
  'display.office-pptx.name': 'PowerPoint deck',
  'display.office-pptx.description': 'Create, view, or edit a PowerPoint deck',
  'display.dsh-doc.name': 'Product guide',
  'display.dsh-doc.description': 'Look up how a feature or setting works',
  'display.diagnose-windows-sandbox-acl.name': 'Windows permission diagnosis',
  'display.diagnose-windows-sandbox-acl.description': 'Investigate file permission problems on Windows',
} as const satisfies Record<string, string>

/** The skill namespace key union. */
export type SkillKey = keyof typeof zh

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'row.title': 'Skill',
  'row.running': 'Loading skill',
  'row.preparing': 'Preparing to load a skill',
  'row.failed': 'Skill load failed',
  'row.stopped': 'Skill load stopped',
  'row.instructions': 'Instructions',
  'row.inspect': 'Inspect',
  'menu.userOnly': 'user-only',
  ...skillDisplayEn,
} satisfies Record<SkillKey, string>

/** Japanese copy, checked against the English keys. */
export const ja = {
  'row.title': 'スキル',
  'row.running': 'スキルを読み込み中',
  'row.preparing': 'スキルの読み込みを準備中',
  'row.failed': 'スキルの読み込みに失敗しました',
  'row.stopped': 'スキルの読み込みが停止しました',
  'row.instructions': '手順',
  'row.inspect': '詳細を確認',
  'menu.userOnly': 'ユーザー専用',
  ...skillDisplayEn,
} satisfies Record<keyof typeof en, string>

/** Spanish dictionary, checked against the English keys. */
export const es = {
  'row.title': 'Habilidad',
  'row.running': 'Habilidad de carga',
  'row.preparing': 'Preparándose para cargar una habilidad',
  'row.failed': 'La carga de habilidades falló',
  'row.stopped': 'Carga de habilidades detenida',
  'row.instructions': 'Instrucciones',
  'row.inspect': 'inspeccionar',
  'menu.userOnly': 'solo usuario',
  ...skillDisplayEn,
} satisfies Record<keyof typeof en, string>

/** French dictionary, checked against the English keys. */
export const fr = {
  'row.title': 'Compétence',
  'row.running': 'Compétence de chargement',
  'row.preparing': 'Préparation du chargement d’une compétence',
  'row.failed': 'Échec du chargement des compétences',
  'row.stopped': 'Chargement de compétences arrêté',
  'row.instructions': 'Instructions',
  'row.inspect': 'Inspecter',
  'menu.userOnly': 'utilisateur uniquement',
  ...skillDisplayEn,
} satisfies Record<keyof typeof en, string>

/** German dictionary, checked against the English keys. */
export const de = {
  'row.title': 'Geschicklichkeit',
  'row.running': 'Ladefähigkeit',
  'row.preparing': 'Das Laden eines Skills wird vorbereitet',
  'row.failed': 'Das Laden des Skills ist fehlgeschlagen',
  'row.stopped': 'Das Laden der Fertigkeiten wurde gestoppt',
  'row.instructions': 'Anweisungen',
  'row.inspect': 'Inspizieren',
  'menu.userOnly': 'Nur für Benutzer',
  ...skillDisplayEn,
} satisfies Record<keyof typeof en, string>

/** Russian dictionary, checked against the English keys. */
export const ru = {
  'row.title': 'Навык',
  'row.running': 'Навык загрузки',
  'row.preparing': 'Подготовка к загрузке навыка',
  'row.failed': 'Не удалось загрузить навык',
  'row.stopped': 'Загрузка навыков остановлена',
  'row.instructions': 'Инструкции',
  'row.inspect': 'Осмотреть',
  'menu.userOnly': 'только для пользователей',
  ...skillDisplayEn,
} satisfies Record<keyof typeof en, string>

/** Portuguese dictionary, checked against the English keys. */
export const pt = {
  'row.title': 'Habilidade',
  'row.running': 'Habilidade de carregamento',
  'row.preparing': 'Preparando-se para carregar uma habilidade',
  'row.failed': 'Falha no carregamento da habilidade',
  'row.stopped': 'Carga de habilidade interrompida',
  'row.instructions': 'Instruções',
  'row.inspect': 'Inspecionar',
  'menu.userOnly': 'somente usuário',
  ...skillDisplayEn,
} satisfies Record<keyof typeof en, string>
