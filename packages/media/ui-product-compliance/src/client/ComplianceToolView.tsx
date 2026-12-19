/** One submission record; saved report cards own the inspection results. */
import type { ToolCallPhaseProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'

type Props = ToolCallPhaseProps & PropsLocale<'productCompliance'>

/**
 * Show submission progress or an error without repeating arguments and reports.
 * @param props - logged tool call and localized submission copy.
 * @returns one compact submission line.
 */
export function ComplianceToolView(props: Props) {
  const { t } = props
  if (props.phase === 'result' && props.block.isError) {
    const reason = props.block.content.flatMap(item => item.type === 'text' ? [item.text] : []).join('\n').trim()
    return <p data-tool="product_compliance_check" role="alert">{reason || t('operationFailed')}</p>
  }
  const urls = props.block.args.value('urls')
  const count = Array.isArray(urls) ? urls.filter(url => typeof url === 'string').length : 0
  let label: string
  if (props.phase !== 'result') label = t('toolSubmitting')
  else if (count === 0) label = t('toolSubmitted')
  else label = t('toolSubmittedLinks', { count })
  return <p data-tool="product_compliance_check" role="status">
    {label}
  </p>
}
