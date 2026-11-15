/**
 * Interactive Web tool-call card for `recruitment_match`, `recruitment_report`,
 * and `recruitment_job` with tier filters and expandable verbatim resume quotes.
 * @module @deepseek-ai/dsh-ui-recruitment/client/RecruitmentLeaderboardCard
 */

import { useState } from 'react'
import { StateDot } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { CandidateTier, RecruitmentCardCandidateRow } from '@deepseek-ai/dsh-recruitment/types'
import { recruitmentCardModel } from './card-model.ts'
import css from './RecruitmentCard.module.css'

/** Derived props for {@link RecruitmentLeaderboardCard}. */
export type RecruitmentCardProps = ToolCallViewProps & PropsLocale<'recruitment'>

type FilterSelection = 'all' | CandidateTier

function firstLine(text: string): string {
  const newline = text.indexOf('\n')
  return newline === -1 ? text : text.slice(0, newline)
}

function CandidateRowView({
  row,
  rank,
  expanded,
  onToggle,
  t,
}: {
  readonly row: RecruitmentCardCandidateRow
  readonly rank: number
  readonly expanded: boolean
  readonly onToggle: () => void
  readonly t: RecruitmentCardProps['t']
}) {
  const tierLabel = t(`tier.${row.tier}`)
  const scoreLabel = row.totalScore === null
    ? t('score.unchecked')
    : t('score.points', { score: String(row.totalScore) })

  return (
    <div className={css.candidateCard} data-candidate-id={row.candidateId}>
      <div className={css.rowMain}>
        <span className={css.rankNum}>#{String(rank)}</span>
        <div className={css.identity}>
          <div className={css.nameLine}>
            <span className={css.name}>{row.candidateName}</span>
            <span className={css.tierBadge} data-tier={row.tier}>{tierLabel}</span>
          </div>
          <span className={css.profile}>
            {[row.profileSummary, row.sourceFileName].filter(part => part.length > 0).join(' · ')}
          </span>
        </div>
        <span className={css.score}>{scoreLabel}</span>
        <button
          type="button"
          className={css.expandBtn}
          aria-expanded={expanded}
          aria-label={t('row.expand.aria', { name: row.candidateName })}
          onClick={onToggle}
        >
          {expanded ? t('row.collapse') : t('row.expand')}
        </button>
      </div>

      {(row.knockoutTriggered || row.strengths.length > 0) && (
        <div className={css.tagsRow}>
          {row.knockoutTriggered && <span className={css.knockoutTag}>{t('row.knockout')}</span>}
          {row.strengths.map(tag => (
            <span key={tag} className={css.tag}>{tag}</span>
          ))}
        </div>
      )}

      {expanded && (
        <div className={css.detailPane}>
          <div className={css.detailSection}>
            <span className={css.detailHeading}>{t('detail.summary')}</span>
            <span>{row.uncheckedDetail ?? row.summary}</span>
          </div>

          {row.topQuotes.length > 0 && (
            <div className={css.detailSection}>
              <span className={css.detailHeading}>{t('detail.quotes')}</span>
              {row.topQuotes.map((q, idx) => (
                <div key={`${q.label}-${String(idx)}`} className={css.quoteItem}>
                  <span>{`[${q.label} · ${q.points}${q.location ? ` @ ${q.location}` : ''}] `}</span>
                  <span>{`「${q.quote}」`}</span>
                </div>
              ))}
            </div>
          )}

          {row.concerns.length > 0 && (
            <div className={css.detailSection}>
              <span className={css.detailHeading}>{t('detail.concerns')}</span>
              <span>{row.concerns.join('；')}</span>
            </div>
          )}

          {row.followUpQuestions.length > 0 && (
            <div className={css.detailSection}>
              <span className={css.detailHeading}>{t('detail.questions')}</span>
              {row.followUpQuestions.map((question, qIdx) => (
                <span key={question}>{`${String(qIdx + 1)}. ${question}`}</span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * Render a recruitment tool call or settled leaderboard/job card from persisted `result.meta`.
 * @param props - tool call block and localized `t`.
 * @returns rendered recruitment tool view.
 */
export function RecruitmentLeaderboardCard({ block, t }: RecruitmentCardProps) {
  const model = recruitmentCardModel(block)
  const [filter, setFilter] = useState<FilterSelection>('all')
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() => new Set())

  const toggleCandidate = (candidateId: string): void => {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(candidateId)) next.delete(candidateId)
      else next.add(candidateId)
      return next
    })
  }

  if (model.state === 'running') {
    return (
      <div className={css.card}>
        <div className={css.header}>
          <StateDot state="ongoing" />
          <span className={css.title}>{t('card.running')}</span>
        </div>
      </div>
    )
  }

  if (model.state === 'error' || model.state === 'stopped') {
    const title = model.state === 'stopped' ? t('card.stopped') : t('card.failed')
    return (
      <div className={css.card}>
        <div className={css.header}>
          <StateDot state={model.state === 'stopped' ? 'warning' : 'error'} />
          <span className={css.title}>{title}</span>
          {model.fallbackText.length > 0 && (
            <>
              <span className={css.separator} />
              <span className={css.summary} data-error="">{firstLine(model.fallbackText)}</span>
            </>
          )}
        </div>
      </div>
    )
  }

  if (model.parsed === null) {
    return (
      <div className={css.card}>
        <div className={css.header}>
          <StateDot state="done" />
          <span className={css.title}>{t('card.title.leaderboard')}</span>
        </div>
        {model.fallbackText.length > 0 && <pre className={css.fallback}>{model.fallbackText}</pre>}
      </div>
    )
  }

  if (model.parsed.kind === 'background') {
    return (
      <div className={css.card}>
        <div className={css.header}>
          <StateDot state="ongoing" />
          <span className={css.title}>{t('card.title.background')}</span>
          <span className={css.separator} />
          <span className={css.summary}>
            {t('card.summary.background', {
              title: model.parsed.jobTitle,
              version: String(model.parsed.rubricVersion),
              total: String(model.parsed.total),
            })}
          </span>
        </div>
      </div>
    )
  }

  if (model.parsed.kind === 'job_list') {
    return (
      <div className={css.card}>
        <div className={css.header}>
          <StateDot state="done" />
          <span className={css.title}>{t('card.title.jobs')}</span>
          <span className={css.separator} />
          <span className={css.summary}>
            {t('card.summary.jobs', { count: String(model.parsed.jobs.length) })}
          </span>
        </div>
        {model.parsed.jobs.length > 0 && (
          <div className={css.list}>
            {model.parsed.jobs.map(job => (
              <div key={job.jobId} className={css.candidateCard}>
                <div className={css.rowMain}>
                  <div className={css.identity}>
                    <span className={css.name}>
                      {job.department.length > 0 ? `${job.title} · ${job.department}` : job.title}
                    </span>
                    <span className={css.profile}>{job.jobId}</span>
                  </div>
                  <span className={css.versionTag}>
                    {t('job.meta', {
                      version: String(job.rubricVersion),
                      mustCount: String(job.mustHaveCount),
                      koCount: String(job.knockoutCount),
                    })}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }

  const { counts, candidates, jobTitle, department, rubricVersion, exportedPath } = model.parsed
  const visibleCandidates = filter === 'all'
    ? candidates
    : candidates.filter(c => c.tier === filter)

  const filterButtons: readonly { readonly id: FilterSelection; readonly label: string }[] = [
    { id: 'all', label: t('filter.all', { count: String(candidates.length) }) },
    { id: 'strong_match', label: t('filter.strong_match', { count: String(counts.strongMatch) }) },
    { id: 'potential', label: t('filter.potential', { count: String(counts.potential) }) },
    { id: 'unchecked', label: t('filter.unchecked', { count: String(counts.unchecked) }) },
    { id: 'mismatch', label: t('filter.mismatch', { count: String(counts.mismatch) }) },
  ]

  return (
    <div className={css.card}>
      <div className={css.header}>
        <StateDot state="done" />
        <span className={css.title}>
          {department.length > 0 ? `${jobTitle} · ${department}` : jobTitle}
        </span>
        <span className={css.versionTag}>
          {t('card.rubric.version', { version: String(rubricVersion) })}
        </span>
        <span className={css.separator} />
        <span className={css.summary}>
          {t('card.summary.counts', {
            total: String(counts.total),
            strong: String(counts.strongMatch),
            potential: String(counts.potential),
            unchecked: String(counts.unchecked),
            mismatch: String(counts.mismatch),
          })}
        </span>
      </div>

      {exportedPath !== undefined && (
        <div className={css.exportNotice}>
          {t('card.exported', { path: exportedPath })}
        </div>
      )}

      {candidates.length > 0 && (
        <div className={css.filters}>
          {filterButtons.map(btn => (
            <button
              key={btn.id}
              type="button"
              className={css.filterBtn}
              data-active={String(filter === btn.id)}
              onClick={() => { setFilter(btn.id) }}
            >
              {btn.label}
            </button>
          ))}
        </div>
      )}

      <div className={css.list}>
        {visibleCandidates.length === 0 ? (
          <span className={css.emptyHint}>{t('detail.empty')}</span>
        ) : (
          visibleCandidates.map((row, idx) => (
            <CandidateRowView
              key={row.candidateId}
              row={row}
              rank={idx + 1}
              expanded={expandedIds.has(row.candidateId)}
              onToggle={() => { toggleCandidate(row.candidateId) }}
              t={t}
            />
          ))
        )}
      </div>
    </div>
  )
}
