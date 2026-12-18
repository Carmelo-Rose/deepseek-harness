import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'

/**
 * Ask before edit-again replaces an occupied composer.
 * Cancel leaves the draft, rail, tool focus, and Image2 settings unchanged.
 * @param props - whether the dialog is open, and the replace or cancel commands.
 * @returns the confirmation dialog.
 */
export function Image2ReeditConfirm({
  open, onReplace, onCancel, t,
}: {
  open: boolean
  onReplace: () => void
  onCancel: () => void
} & PropsLocale<'image2'>) {
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={t('job.reedit')}
      description={t('reedit.confirm')}
      closeLabel={t('reedit.cancel')}
      footer={(
        <>
          <Button type="button" size="sm" variant="ghost" data-image2-reedit-cancel onClick={onCancel}>
            {t('reedit.cancel')}
          </Button>
          <Button type="button" size="sm" variant="primary" data-image2-reedit-replace onClick={onReplace}>
            {t('reedit.replace')}
          </Button>
        </>
      )}
    />
  )
}
