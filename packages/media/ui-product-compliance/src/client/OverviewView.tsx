/** Wireframe-3 overview: KPI counts, stacked bars, and the priority list. */
import { complianceOverview, type ComplianceOverviewAction } from '@deepseek-ai/dsh-product-compliance/overview'
import type { ComplianceReport } from '@deepseek-ai/dsh-product-compliance/types'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './compliance.module.css'

type Copy = PropsLocale<'productCompliance'>

/**
 * Show the report overview and open one priority item's evidence.
 * @param props - saved report and the evidence callback.
 * @returns the overview region.
 */
export function OverviewView({ report, onOpen, t }: Copy & {
  readonly report: ComplianceReport
  readonly onOpen: (action: ComplianceOverviewAction) => void
}) {
  const overview = complianceOverview(report)
  const kindLabel = (kind: ComplianceOverviewAction['kind']): string => {
    if (kind === 'fix') return t('overview.fix')
    if (kind === 'confirm') return t('overview.confirm')
    return t('overview.unchecked')
  }
  const kpis = [
    { kind: 'fix' as const, label: t('overview.fix'), value: overview.fix },
    { kind: 'confirm' as const, label: t('overview.confirm'), value: overview.confirm },
    { kind: 'unchecked' as const, label: t('overview.unchecked'), value: overview.unchecked },
  ]
  return <section className={css.overview} aria-label={t('overview.products')}>
    <div className={css.kpis}>
      {kpis.map(item => <div key={item.kind} className={css.kpi} data-kind={item.kind}>
        <b>{item.value}</b><span>{item.label}</span>
      </div>)}
    </div>
    <div>
      <h3 className={css.overviewHeading}>{t('overview.products')}</h3>
      <ul className={css.bars}>
        {overview.products.map((product) => {
          const total = product.fix + product.confirm + product.unchecked
          const width = (count: number): string => total === 0 ? '0%' : `${count / total * 100}%`
          return <li key={product.productId} className={css.barRow}>
            <span>{product.name}</span>
            <span className={css.bar} aria-hidden="true">
              <i data-kind="fix" style={{ width: width(product.fix) }} />
              <i data-kind="confirm" style={{ width: width(product.confirm) }} />
              <i data-kind="unchecked" style={{ width: width(product.unchecked) }} />
            </span>
            <span>{total === 0 ? t('overview.empty') : `${product.fix}/${product.confirm}/${product.unchecked}`}</span>
          </li>
        })}
      </ul>
    </div>
    <div>
      <h3 className={css.overviewHeading}>{t('overview.priority')}</h3>
      {overview.priority.length === 0 ? <p className={css.hint}>{t('overview.empty')}</p>
        : <ol className={css.priority}>
          {overview.priority.map((action, index) => <li key={action.findingId}>
            <button type="button" onClick={() => { onOpen(action) }}
              aria-label={t('overview.priorityItem', { index: index + 1, name: action.productName })}>
              <span>{kindLabel(action.kind)}</span>
              {action.productName} · {action.summary}
            </button>
          </li>)}
        </ol>}
    </div>
  </section>
}
