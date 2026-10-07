/** Review tab title using the shared video icon. */
import { IconVideoPromptOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
/**
 * Render the review tab icon and localized title.
 * @param props - localized tab copy.
 * @returns the tab title.
 */
export function Title({ t }: PropsLocale<'scriptCut'>) { return <><IconVideoPromptOutlineRegular size={16} />{t('review')}</> }
