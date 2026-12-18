// The `video_to_prompt` shot-breakdown table. Six columns do not fit a narrow
// chat column, so the table scrolls inside its own container rather than
// forcing the page to scroll horizontally.

import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { VideoPromptCardModel } from '../models/video-prompt-card-model.ts'
import css from './VideoShotTable.module.css'

/** Shot-table props: the parsed card plus the conversation locale seat. */
export interface VideoShotTableProps {
  card: VideoPromptCardModel
  t: TranslateNS<'conversation'>
}

/**
 * Render the parsed shot breakdown as a scrollable table.
 * @param props - the card model and the conversation translate function.
 * @returns the shot table.
 */
export function VideoShotTable({ card, t }: VideoShotTableProps) {
  return (
    <div className={css.scroll}>
      <table className={css.table}>
        <caption className={css.caption}>{t('videoPrompt.shots')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('videoPrompt.col.shot')}</th>
            <th scope="col">{t('videoPrompt.col.framing')}</th>
            <th scope="col">{t('videoPrompt.col.movement')}</th>
            <th scope="col">{t('videoPrompt.col.visual')}</th>
            <th scope="col">{t('videoPrompt.col.audio')}</th>
            <th scope="col">{t('videoPrompt.col.duration')}</th>
          </tr>
        </thead>
        <tbody>
          {card.shots.map((shot, index) => (
            // Shot numbers come from the vendor and may repeat or be blank, so
            // the stable key is the row's position in the parsed table.
            <tr key={index}>
              <td>{shot.shot}</td>
              <td>{shot.framing}</td>
              <td>{shot.movement}</td>
              <td className={css.wide}>{shot.visual}</td>
              <td className={css.wide}>{shot.audio}</td>
              <td>{shot.duration}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
