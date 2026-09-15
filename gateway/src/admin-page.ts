/**
 * The admin console page, inlined the same way the login pages are: no
 * bundler, no assets, no build step, so the gateway stays startable straight
 * from source.
 *
 * Keeping this out of `apps/web` is deliberate rather than lazy. A page here
 * sits outside `verify-client-ui-i18n`, the per-file coverage gate on
 * `packages/*​/*​/src`, the `platform.ts` / `seed.ts` client registry, the two
 * `packages/bundle/web-app` mount points, the `packages/api/remotes`
 * registration and the zh/en dictionaries — none of which this operator-only
 * surface needs, and all of which it would otherwise have to satisfy. It also
 * keeps the console inside the one process that is outside every tenant's
 * trust domain; a console mounted in a tenant backend would be reachable by
 * that tenant's own agent.
 *
 * Everything the page does goes through `/__gw/admin/api/*`, which re-checks
 * admin rights on every request. The page is a renderer, never an authority.
 */

import { escapeHtml } from './login-page.ts'

const STYLE = `
  :root { color-scheme: light dark; --fg: #16181d; --muted: #6b7280; --bg: #f6f7f9; --card: #ffffff;
    --line: #e3e6ea; --accent: #3b6ef6; --danger: #b42318; --warn: #9a6700; --ok: #1a7f37; }
  @media (prefers-color-scheme: dark) {
    :root { --fg: #e8eaed; --muted: #9aa1ab; --bg: #14161a; --card: #1c1f25; --line: #2b2f37;
      --accent: #6c8dff; --danger: #ff8a80; --warn: #d4a72c; --ok: #4ac26b; }
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--fg); padding: 20px;
    font: 14px/1.55 ui-sans-serif, system-ui, "Segoe UI", "Microsoft YaHei", sans-serif; }
  header { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; }
  h1 { margin: 0; font-size: 17px; }
  .who { color: var(--muted); font-size: 12px; }
  .spacer { flex: 1 1 auto; }
  a { color: var(--accent); }
  section { background: var(--card); border: 1px solid var(--line); border-radius: 10px;
    padding: 16px; margin-bottom: 14px; }
  h2 { margin: 0 0 10px; font-size: 14px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--line); vertical-align: top; }
  th { color: var(--muted); font-weight: 600; font-size: 12px; }
  select, input { padding: 5px 7px; border: 1px solid var(--line); border-radius: 6px;
    background: transparent; color: inherit; font: inherit; }
  input[type=number] { width: 84px; }
  button { padding: 6px 11px; border: 0; border-radius: 6px; background: var(--accent); color: #fff;
    font: inherit; cursor: pointer; }
  button.ghost { background: transparent; color: var(--accent); border: 1px solid var(--line); }
  button.danger { background: var(--danger); }
  button:disabled { opacity: .45; cursor: not-allowed; }
  .tabs { display: flex; gap: 6px; margin-bottom: 14px; flex-wrap: wrap; }
  .tabs button { background: transparent; color: var(--muted); border: 1px solid var(--line); }
  .tabs button[aria-selected=true] { background: var(--accent); color: #fff; border-color: transparent; }
  .note { border-left: 3px solid var(--warn); padding: 8px 12px; margin: 0 0 12px;
    background: color-mix(in srgb, var(--warn) 8%, transparent); font-size: 12.5px; border-radius: 0 6px 6px 0; }
  .note strong { color: var(--warn); }
  .bad { border-left-color: var(--danger); background: color-mix(in srgb, var(--danger) 8%, transparent); }
  .bad strong { color: var(--danger); }
  .axis { border: 1px solid var(--line); border-radius: 8px; padding: 10px 12px; margin-bottom: 10px; }
  .axis h3 { margin: 0 0 2px; font-size: 13px; }
  .axis .key { font: 11.5px ui-monospace, SFMono-Regular, Consolas, monospace; color: var(--muted); }
  .values { display: flex; flex-wrap: wrap; gap: 10px; margin: 8px 0 0; }
  .values label { display: inline-flex; align-items: center; gap: 5px; font-size: 12.5px; }
  .src { display: inline-block; font-size: 11px; padding: 1px 6px; border-radius: 999px;
    border: 1px solid var(--line); color: var(--muted); margin-left: 6px; }
  .src.console { color: var(--accent); border-color: currentColor; }
  .src.role { color: var(--ok); border-color: currentColor; }
  .src.shared { color: var(--muted); }
  .limits { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 8px; }
  .limits label { display: inline-flex; align-items: center; gap: 5px; font-size: 12.5px; color: var(--muted); }
  .bar { display: flex; gap: 8px; align-items: center; margin-top: 12px; flex-wrap: wrap; }
  .msg { font-size: 12.5px; }
  .msg.err { color: var(--danger); white-space: pre-wrap; }
  .msg.ok { color: var(--ok); }
  pre.log { max-height: 340px; overflow: auto; background: var(--bg); border: 1px solid var(--line);
    border-radius: 8px; padding: 10px; font: 11.5px/1.5 ui-monospace, SFMono-Regular, Consolas, monospace; }
  .mono { font: 12px ui-monospace, SFMono-Regular, Consolas, monospace; }
  .dim { color: var(--muted); }
`

/**
 * The three things an operator will otherwise get wrong. These are rendered as
 * page text rather than left to documentation because each one is a belief the
 * console actively invites: that saving is enough, that resetting a password
 * signs somebody out, and that any of this is an isolation boundary.
 */
const CAVEATS = `
  <p class="note"><strong>保存 ≠ 生效。</strong>
  角色和权益是租户后端<b>启动时</b>组装的，保存不会影响已经在跑的后端。
  改完请在下方「运行状态」里重启受影响的租户，或让他们自己退出后重新进入。</p>
  <p class="note"><strong>重置密码不会把该用户踢下线。</strong>
  网关没有服务端会话存储，也没有吊销机制：已签发的登录 cookie 在有效期内一直有效。
  要批量失效只能轮换 <span class="mono">gateway/.secret</span> 并重启网关。</p>
  <p class="note bad"><strong>这不是安全边界。</strong>
  所有租户后端跑在同一个 Windows 账号下，读取不受限，流量是明文 HTTP。
  这里管的是「产品给租户提供什么」，不是「操作系统允许他们的 agent 做什么」。</p>
`

const SCRIPT = String.raw`
const $ = (id) => document.getElementById(id)
const esc = (s) => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const LAYER_LABEL = { shared: '共享租户 overlay', role: '手写角色 overlay', console: '管理台生成 overlay' }

let state = null
let activeRole = null

async function api(path, options) {
  const res = await fetch(path, { credentials: 'same-origin', ...options })
  const text = await res.text()
  let body = null
  try { body = text ? JSON.parse(text) : null } catch { body = { error: text } }
  if (!res.ok) throw new Error((body && body.error) || ('HTTP ' + res.status))
  return body
}

function say(id, message, kind) {
  const el = $(id)
  el.className = 'msg ' + (kind || '')
  el.textContent = message
}

function tab(name) {
  for (const button of document.querySelectorAll('.tabs button')) {
    button.setAttribute('aria-selected', String(button.dataset.tab === name))
  }
  for (const panel of document.querySelectorAll('section[data-panel]')) {
    panel.hidden = panel.dataset.panel !== name
  }
  if (name === 'status') refreshStatus()
  if (name === 'audit') refreshAudit()
}

/* ---------- users ---------- */

function renderUsers() {
  const rows = state.users.map(user => {
    const options = state.roles.map(role =>
      '<option value="' + esc(role.name) + '"' + (role.name === user.role ? ' selected' : '') + '>' + esc(role.name) + '</option>'
    ).join('')
    return '<tr><td class="mono">' + esc(user.name) + '</td>'
      + '<td><select data-user="' + esc(user.name) + '">' + options + '</select>'
      + (user.explicit ? '' : ' <span class="dim">（未显式设置，取默认）</span>') + '</td>'
      + '<td>' + (user.running ? '<span class="mono">运行中 :' + user.port + '</span>' : '<span class="dim">未运行</span>') + '</td>'
      + '<td><button class="ghost" data-save-user="' + esc(user.name) + '">保存角色</button> '
      + '<button class="ghost" data-reset-user="' + esc(user.name) + '">重置密码</button></td></tr>'
  }).join('')
  $('users').innerHTML = rows || '<tr><td colspan="4" class="dim">users.yaml 里还没有人。</td></tr>'
}

async function saveUserRole(name) {
  const select = document.querySelector('select[data-user="' + CSS.escape(name) + '"]')
  try {
    await api('/__gw/admin/api/users/' + encodeURIComponent(name), {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ role: select.value }),
    })
    say('users-msg', name + ' 的角色已写入 users.yaml。重启该租户后端才会生效。', 'ok')
    await load()
  } catch (error) { say('users-msg', String(error.message), 'err') }
}

async function resetPassword(name) {
  const password = prompt('给 ' + name + ' 设置新密码（至少 8 位）。\n注意：这不会把该用户已有的登录态踢下线。')
  if (password === null) return
  try {
    await api('/__gw/admin/api/users/' + encodeURIComponent(name), {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password }),
    })
    say('users-msg', name + ' 的密码已重置。该用户现有的登录 cookie 仍然有效。', 'ok')
  } catch (error) { say('users-msg', String(error.message), 'err') }
}

/* ---------- roles ---------- */

function renderRoles() {
  const rows = state.roles.map(role => {
    const chain = (role.layers || []).map(layer =>
      '<span class="src ' + (layer.contributes ? layer.layer : '') + '" title="' + esc(layer.file) + '">'
      + LAYER_LABEL[layer.layer] + (layer.contributes ? '' : '（不配权益）') + '</span>'
    ).join(' ')
    return '<tr><td class="mono">' + esc(role.name) + (role.isProtected ? ' <span class="dim">内置</span>' : '') + '</td>'
      + '<td>' + (role.base ? esc(role.base) : '<span class="dim">—</span>') + '</td>'
      + '<td>' + (chain || '<span class="dim">无</span>') + '</td>'
      + '<td>' + role.holders + ' 人</td>'
      + '<td><button class="ghost" data-edit-role="' + esc(role.name) + '">编辑权益</button>'
      + (role.isProtected ? '' : ' <button class="danger" data-del-role="' + esc(role.name) + '">删除</button>')
      + '</td></tr>'
  }).join('')
  $('roles').innerHTML = rows
  const options = state.roles.map(role => '<option value="' + esc(role.name) + '">' + esc(role.name) + '</option>').join('')
  $('copy-from').innerHTML = options
}

async function createRole() {
  const name = $('new-role').value.trim()
  if (!name) { say('roles-msg', '先填一个角色名。', 'err'); return }
  try {
    await api('/__gw/admin/api/roles', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, copyFrom: $('copy-from').value }),
    })
    $('new-role').value = ''
    say('roles-msg', '角色 ' + name + ' 已创建（复制自 ' + $('copy-from').value + '）。', 'ok')
    await load()
  } catch (error) { say('roles-msg', String(error.message), 'err') }
}

async function deleteRole(name) {
  if (!confirm('删除角色 ' + name + '？仍有人在用、或仍被 admin.roles / defaultRole 引用时会被拒绝。')) return
  try {
    await api('/__gw/admin/api/roles/' + encodeURIComponent(name), { method: 'DELETE' })
    say('roles-msg', '角色 ' + name + ' 已删除。', 'ok')
    await load()
  } catch (error) { say('roles-msg', String(error.message), 'err') }
}

/* ---------- entitlements ---------- */

function editRole(name) {
  activeRole = name
  tab('entitlements')
  renderEditor()
}

function renderEditor() {
  if (!activeRole) { $('editor').innerHTML = '<p class="dim">先在「角色」里选一个角色。</p>'; return }
  const role = state.roles.find(item => item.name === activeRole)
  const entitlementSources = role.entitlementSources
  const groups = new Map()
  for (const entry of state.catalog.keys) {
    if (!groups.has(entry.module)) groups.set(entry.module, { label: entry.moduleNameZh, entries: [] })
    groups.get(entry.module).entries.push(entry)
  }
  let html = '<p class="dim">正在编辑 <b class="mono">' + esc(activeRole) + '</b>。'
    + '保存只写管理台自己那一层 overlay，<b>不会碰手写的 gateway/roles/*.cordis.patch.yml</b>。</p>'
  if (!state.writable) {
    html += '<p class="note bad"><strong>只读。</strong>'
      + (state.catalog.keys.length === 0
        ? ' 权益目录 docs/entitlement-catalog.json 缺失，请在仓库里跑 <span class="mono">pnpm run gen-entitlement-catalog</span>。'
        : ' gateway.config.yaml 没有配置 <span class="mono">admin.overlayDir</span>，管理台写权限是关闭的。')
      + '</p>'
  }
  for (const [, group] of groups) {
    html += '<h3>' + esc(group.label) + '</h3>'
    for (const entry of group.entries) {
      const allowSource = entitlementSources.allowSources[entry.key]
      const limitSource = entitlementSources.dailyLimitSources[entry.key]
      const allowed = entitlementSources.effective.allow[entry.key]
      const unrestricted = allowed === undefined
      const limits = entitlementSources.effective.dailyLimits[entry.key] || {}
      html += '<div class="axis" data-key="' + esc(entry.key) + '">'
        + '<h3>' + esc(entry.axisNameZh) + ' <span class="key">' + esc(entry.key) + '</span>'
        + (allowSource ? '<span class="src ' + allowSource.layer + '" title="' + esc(allowSource.file) + '">来源：'
          + LAYER_LABEL[allowSource.layer] + '</span>' : '<span class="src">未配置（不限制）</span>') + '</h3>'
        + '<label><input type="checkbox" data-unrestricted ' + (unrestricted ? 'checked' : '') + '> 不限制该项</label>'
        + '<div class="values">'
      for (const value of entry.values) {
        const on = unrestricted || allowed.map(String).includes(String(value))
        html += '<label><input type="checkbox" data-allow="' + esc(String(value)) + '"' + (on ? ' checked' : '')
          + (unrestricted ? ' disabled' : '') + '> ' + esc(String(value)) + '</label>'
      }
      html += '</div><div class="limits"><span>每日配额'
        + (limitSource ? '<span class="src ' + limitSource.layer + '" title="' + esc(limitSource.file) + '">来源：'
          + LAYER_LABEL[limitSource.layer] + '</span>' : '') + '：</span>'
      for (const value of entry.values) {
        const current = limits[String(value)]
        html += '<label>' + esc(String(value))
          + ' <input type="number" min="0" step="1" data-limit="' + esc(String(value)) + '" placeholder="不限"'
          + (current === undefined ? '' : ' value="' + current + '"') + '></label>'
      }
      html += '</div></div>'
    }
  }
  const zone = entitlementSources.effective.resetTimezone || ''
  html += '<div class="axis"><h3>配额重置时区'
    + (entitlementSources.resetTimezoneSource ? '<span class="src ' + entitlementSources.resetTimezoneSource.layer + '">来源：'
      + LAYER_LABEL[entitlementSources.resetTimezoneSource.layer] + '</span>' : '') + '</h3>'
    + '<input id="reset-tz" value="' + esc(zone) + '" placeholder="Asia/Shanghai" style="width:220px"></div>'
  html += '<div class="bar"><button id="save-ent"' + (state.writable ? '' : ' disabled') + '>保存到生成 overlay</button>'
    + '<span id="ent-msg" class="msg"></span></div>'
  $('editor').innerHTML = html

  for (const box of $('editor').querySelectorAll('input[data-unrestricted]')) {
    box.addEventListener('change', () => {
      for (const value of box.closest('.axis').querySelectorAll('input[data-allow]')) value.disabled = box.checked
    })
  }
  $('save-ent').addEventListener('click', saveEntitlements)
}

function collectDraft() {
  const allow = {}
  const dailyLimits = {}
  for (const axis of $('editor').querySelectorAll('.axis[data-key]')) {
    const key = axis.dataset.key
    if (!axis.querySelector('input[data-unrestricted]').checked) {
      allow[key] = [...axis.querySelectorAll('input[data-allow]:checked')].map(box => box.dataset.allow)
    }
    const limits = {}
    for (const field of axis.querySelectorAll('input[data-limit]')) {
      if (field.value.trim() === '') continue
      limits[field.dataset.limit] = Number(field.value)
    }
    if (Object.keys(limits).length > 0) dailyLimits[key] = limits
  }
  const draft = { allow, dailyLimits }
  const zone = $('reset-tz').value.trim()
  if (zone) draft.resetTimezone = zone
  return draft
}

async function saveEntitlements() {
  try {
    const result = await api('/__gw/admin/api/roles/' + encodeURIComponent(activeRole), {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(collectDraft()),
    })
    const affected = result.affected || []
    say('ent-msg', '已写入 ' + result.file + '。'
      + (affected.length ? '受影响的人：' + affected.join('、') + ' —— 去「运行状态」重启他们的后端才会生效。' : '当前没有人用这个角色。'), 'ok')
    await load()
    renderEditor()
  } catch (error) { say('ent-msg', String(error.message), 'err') }
}

/* ---------- status ---------- */

async function refreshStatus() {
  try {
    const status = await api('/__gw/admin/api/status')
    $('gw-info').innerHTML = '监听 <span class="mono">' + esc(status.gateway.listen) + '</span> · '
      + '已运行 ' + esc(status.gateway.uptime) + ' · 租户根目录 <span class="mono">' + esc(status.gateway.tenantRoot) + '</span>'
    $('tenants').innerHTML = status.tenants.map(tenant =>
      '<tr><td class="mono">' + esc(tenant.user) + '</td><td>' + esc(tenant.role) + '</td>'
      + '<td class="mono">' + tenant.port + '</td><td class="mono">' + (tenant.pid ?? '—') + '</td>'
      + '<td>' + (tenant.ready ? '就绪' : '启动中') + '</td><td>' + tenant.activeSockets + '</td>'
      + '<td>' + esc(tenant.idleFor) + '</td>'
      + '<td><button class="ghost" data-log="' + esc(tenant.user) + '">日志</button> '
      + '<button class="danger" data-restart="' + esc(tenant.user) + '">重启</button></td></tr>'
    ).join('') || '<tr><td colspan="8" class="dim">当前没有运行中的租户后端。</td></tr>'
  } catch (error) { say('status-msg', String(error.message), 'err') }
}

async function restartTenant(name) {
  if (!confirm('停止 ' + name + ' 的后端？他们正在进行的会话会被打断，下次请求时按最新配置自动重启。')) return
  try {
    await api('/__gw/admin/api/restart/' + encodeURIComponent(name), { method: 'POST' })
    say('status-msg', name + ' 的后端已停止，下次请求会用新配置重启。', 'ok')
    refreshStatus()
  } catch (error) { say('status-msg', String(error.message), 'err') }
}

let logSource = null
function streamLog(name) {
  if (logSource) logSource.close()
  $('log').textContent = ''
  $('log-title').textContent = name + ' 的后端日志'
  logSource = new EventSource('/__gw/admin/api/logs/' + encodeURIComponent(name))
  logSource.onmessage = (event) => {
    $('log').textContent += event.data + '\n'
    $('log').scrollTop = $('log').scrollHeight
  }
  logSource.onerror = () => { $('log').textContent += '\n[日志流中断]\n'; logSource.close() }
}

/* ---------- audit ---------- */

async function refreshAudit() {
  try {
    const entries = await api('/__gw/admin/api/audit')
    $('audit').innerHTML = entries.map(entry =>
      '<tr><td class="mono">' + esc(entry.ts) + '</td><td class="mono">' + esc(entry.actor) + '</td>'
      + '<td class="mono">' + esc(entry.action) + '</td><td class="mono">' + esc(entry.target) + '</td>'
      + '<td>' + esc(entry.summary) + '</td></tr>'
    ).join('') || '<tr><td colspan="5" class="dim">还没有记录。</td></tr>'
  } catch (error) { say('audit-msg', String(error.message), 'err') }
}

/* ---------- boot ---------- */

async function load() {
  state = await api('/__gw/admin/api/roles')
  renderUsers()
  renderRoles()
  if (activeRole) renderEditor()
}

document.addEventListener('click', (event) => {
  const target = event.target
  if (!(target instanceof HTMLElement)) return
  if (target.dataset.tab) tab(target.dataset.tab)
  if (target.dataset.saveUser) saveUserRole(target.dataset.saveUser)
  if (target.dataset.resetUser) resetPassword(target.dataset.resetUser)
  if (target.dataset.editRole) editRole(target.dataset.editRole)
  if (target.dataset.delRole) deleteRole(target.dataset.delRole)
  if (target.dataset.restart) restartTenant(target.dataset.restart)
  if (target.dataset.log) streamLog(target.dataset.log)
  if (target.id === 'create-role') createRole()
  if (target.id === 'refresh-status') refreshStatus()
})

load().catch(error => { document.body.insertAdjacentHTML('afterbegin',
  '<p class="note bad"><strong>加载失败。</strong> ' + esc(error.message) + '</p>') })
`

/**
 * Render the admin console.
 * @param user - the signed-in admin, shown in the header.
 * @returns a complete HTML document.
 */
export function renderAdminPage(user: string): string {
  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer"><title>DSH 管理台</title><style>${STYLE}</style></head>
<body>
<header>
  <h1>DSH 管理台</h1>
  <span class="who">当前登录：${escapeHtml(user)}</span>
  <span class="spacer"></span>
  <a href="/">← 返回工作区</a>
</header>

<div class="tabs">
  <button data-tab="users" aria-selected="true">用户</button>
  <button data-tab="roles" aria-selected="false">角色</button>
  <button data-tab="entitlements" aria-selected="false">权益</button>
  <button data-tab="status" aria-selected="false">运行状态</button>
  <button data-tab="audit" aria-selected="false">变更记录</button>
</div>

${CAVEATS}

<section data-panel="users">
  <h2>用户</h2>
  <table><thead><tr><th>登录名</th><th>角色</th><th>后端</th><th></th></tr></thead>
  <tbody id="users"></tbody></table>
  <p id="users-msg" class="msg"></p>
</section>

<section data-panel="roles" hidden>
  <h2>角色</h2>
  <table><thead><tr><th>角色</th><th>复制自</th><th>overlay 链</th><th>使用人数</th><th></th></tr></thead>
  <tbody id="roles"></tbody></table>
  <div class="bar">
    <input id="new-role" placeholder="新角色名（a-z 0-9 . - _）">
    <span class="dim">复制自</span>
    <select id="copy-from"></select>
    <button id="create-role">新建</button>
  </div>
  <p class="dim" style="font-size:12px">新角色必须从现有角色复制：未知角色会让那个租户的后端<b>起不来</b>，
  而空白角色还会漏掉共享租户 overlay 的收紧。</p>
  <p id="roles-msg" class="msg"></p>
</section>

<section data-panel="entitlements" hidden>
  <h2>权益</h2>
  <div id="editor"></div>
</section>

<section data-panel="status" hidden>
  <h2>运行状态 <button class="ghost" id="refresh-status">刷新</button></h2>
  <p id="gw-info" class="dim"></p>
  <table><thead><tr><th>租户</th><th>角色</th><th>端口</th><th>PID</th><th>状态</th><th>连接</th><th>空闲</th><th></th></tr></thead>
  <tbody id="tenants"></tbody></table>
  <p id="status-msg" class="msg"></p>
  <h2 id="log-title" style="margin-top:16px">后端日志</h2>
  <pre class="log" id="log"></pre>
</section>

<section data-panel="audit" hidden>
  <h2>变更记录</h2>
  <table><thead><tr><th>时间</th><th>操作者</th><th>动作</th><th>对象</th><th>说明</th></tr></thead>
  <tbody id="audit"></tbody></table>
  <p id="audit-msg" class="msg"></p>
</section>

<script>${SCRIPT}</script>
</body>
</html>
`
}

/**
 * Render the 404 an unauthenticated or non-admin caller sees.
 *
 * Deliberately generic: a tenant who is not an admin must not be able to tell
 * the console apart from any other path this gateway does not serve.
 * @returns a complete HTML document.
 */
export function renderNotFoundPage(): string {
  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>404</title><style>${STYLE}</style></head>
<body><section><h2>404</h2><p class="dim">没有这个页面。</p>
<p><a href="/">← 返回工作区</a></p></section></body>
</html>
`
}
