/**
 * Pull the video link out of what a user actually pastes.
 *
 * A platform share is rarely a bare URL: Douyin hands out a line like
 * `3.58 ... 【作品】 https://v.douyin.com/xxxx/ 复制此链接，打开Dou音搜索`, so the
 * chip accepts the whole thing and keeps only the address. A bare URL passes
 * through unchanged.
 * @module @deepseek-ai/dsh-ui-video-to-prompt/client
 */

/**
 * First http(s) URL inside `text`, with trailing punctuation dropped.
 *
 * Whitespace and CJK bracket/quote characters end the match, because share
 * text puts prose immediately after the address. The trailing trim then
 * removes sentence punctuation that is legal in a URL but never meant as part
 * of one.
 * @param text - pasted share text, or a bare URL.
 * @returns the extracted URL, or empty when the text carries none.
 */
export function extractShareUrl(text: string): string {
  const match = /https?:\/\/[^\s"'<>，。、；：！？（）【】「」]+/.exec(text)
  if (match === null) return ''
  return match[0].replace(/[.,;:!?)\]}]+$/, '')
}
