/** `promptLibrary` namespace dictionaries. */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'suggestions.aria': '灵感提示词',
  'category.writing': '写作',
  'category.commerce': '电商运营',
  'category.analysis': '数据分析',
  'category.general': '通用',
} satisfies Record<string, string>

/** The prompt-library namespace key union. */
export type PromptKey = keyof typeof zh

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'suggestions.aria': 'Prompt ideas',
  'category.writing': 'Writing',
  'category.commerce': 'Store operations',
  'category.analysis': 'Data analysis',
  'category.general': 'General',
} satisfies Record<PromptKey, string>

/** Japanese copy, checked against the English keys. */
export const ja = {
  'suggestions.aria': 'プロンプトのヒント',
  'category.writing': '文章',
  'category.commerce': '店舗運営',
  'category.analysis': 'データ分析',
  'category.general': '一般',
} satisfies Record<keyof typeof en, string>

/** Spanish dictionary, checked against the English keys. */
export const es = {
  'suggestions.aria': 'Ideas de indicaciones',
  'category.writing': 'Escritura',
  'category.commerce': 'Operación de tienda',
  'category.analysis': 'Análisis de datos',
  'category.general': 'Generales',
} satisfies Record<keyof typeof en, string>

/** French dictionary, checked against the English keys. */
export const fr = {
  'suggestions.aria': 'Idées d’invites',
  'category.writing': 'Rédaction',
  'category.commerce': 'Exploitation de boutique',
  'category.analysis': 'Analyse de données',
  'category.general': 'Général',
} satisfies Record<keyof typeof en, string>

/** German dictionary, checked against the English keys. */
export const de = {
  'suggestions.aria': 'Prompt-Ideen',
  'category.writing': 'Schreiben',
  'category.commerce': 'Shopbetrieb',
  'category.analysis': 'Datenanalyse',
  'category.general': 'Allgemein',
} satisfies Record<keyof typeof en, string>

/** Russian dictionary, checked against the English keys. */
export const ru = {
  'suggestions.aria': 'Идеи подсказок',
  'category.writing': 'Текст',
  'category.commerce': 'Магазин',
  'category.analysis': 'Анализ данных',
  'category.general': 'Общее',
} satisfies Record<keyof typeof en, string>

/** Portuguese dictionary, checked against the English keys. */
export const pt = {
  'suggestions.aria': 'Ideias de prompts',
  'category.writing': 'Escrita',
  'category.commerce': 'Operação da loja',
  'category.analysis': 'Análise de dados',
  'category.general': 'Geral',
} satisfies Record<keyof typeof en, string>
