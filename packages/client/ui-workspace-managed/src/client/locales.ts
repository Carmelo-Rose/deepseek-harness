/** Simplified Chinese managed-workspace dictionary. */
export const zh = {
  namePlaceholder: '例如：产品测试',
  emptyHint: '这里只显示此账号工作区中尚未加入的一级文件夹；“新建空白工作区”创建的文件夹会自动加入，不会在这里重复出现。',
  title: '添加工作区',
  create: '新建空白工作区',
  adopt: '添加已有目录',
  scratch: '不使用工作区',
  name: '工作区名称',
  candidates: '可添加目录',
  empty: '没有可添加的目录。',
  back: '返回',
  cancel: '取消',
  confirm: '确认',
  loading: '正在加载…',
  close: '关闭',
  'delete.desc': '工作区“{name}”及其会话将从界面移除。文件会移入管理员保留区；如需恢复或清理，请联系管理员。',
} satisfies Record<string, string>
/** Managed-workspace locale key union. */
export type ManagedWorkspaceKey = keyof typeof zh
/** English managed-workspace dictionary. */
export const en = {
  namePlaceholder: 'For example: Product testing',
  emptyHint: 'This list only shows existing first-level folders that have not been added yet. Blank workspaces created here are added automatically and do not appear again.',
  title: 'Add workspace',
  create: 'Create blank workspace',
  adopt: 'Add existing directory',
  scratch: 'Continue without a workspace',
  name: 'Workspace name',
  candidates: 'Available directories',
  empty: 'No directories are available to add.',
  back: 'Back',
  cancel: 'Cancel',
  confirm: 'Confirm',
  loading: 'Loading…',
  close: 'Close',
  'delete.desc': 'Workspace “{name}” and its sessions will be removed from the interface. Files move to administrator retention; contact an administrator to restore or remove them.',
} satisfies Record<ManagedWorkspaceKey, string>

/** English fallback for Japanese until a translation lands. */
export const ja = { ...en }

/** English fallback for Spanish until a translation lands. */
export const es = { ...en }

/** English fallback for French until a translation lands. */
export const fr = { ...en }

/** English fallback for German until a translation lands. */
export const de = { ...en }

/** English fallback for Russian until a translation lands. */
export const ru = { ...en }

/** English fallback for Portuguese until a translation lands. */
export const pt = { ...en }
