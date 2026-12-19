/** BC mounts the actual Web release overlay in an isolated, read-only frame. */
import React, { useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../../../../packages/client/ui-theme/src/styles/base.css'
import '../../../../packages/client/ui-theme/src/styles/design-platform.css'
import { ReleaseNotesOverlay } from '../../../../packages/client/ui-release-notes/src/client/ReleaseNotes.tsx'
import { zh } from '../../../../packages/client/ui-release-notes/src/client/locales.ts'
import { bundledReleaseNotes } from '../../../../packages/client/ui-release-notes/src/client/notes.ts'

const t = (key, args = {}) => zh[key].replace(/\{(\w+)\}/g, (_, k) => args[k])
const prepare = async () => undefined
function Preview({ edition, surface }) {
  const [state, set] = useState({ phase: {kind:'ready',scope:{kind:'browser'}}, prompt:surface !== 'history', history:surface === 'history' })
  const [hint, setHint] = useState('')
  const actions = useMemo(() => ({
    acknowledge: () => set(s => ({ ...s, prompt:false })),
    openHistory: () => set(s => ({ ...s, history:true, prompt:false })),
    closeHistory: () => set(s => ({ ...s, history:false })),
  }), [])
  const demos = useMemo(() => ({
    releases: new Map([[edition.date, { mode:surface === 'history' ? edition.layout : surface, pages:edition.pages }]]),
    available: async () => true,
    launch: async action => {
      if (action.kind === 'open') return setHint('打开商品套图')
      return setHint((action.kind === 'template' ? '选中模板 · ' : '新建独立示例会话 · ') + action.templateId)
    },
  }), [edition, surface])
  const latest = { id:edition.date,confirmed:true,features:edition.pages.map(page => page.title),improvements:[],fixes:[] }
  return <>
    <ReleaseNotesOverlay useStore={select => select(state)} actions={actions} notes={[latest,...bundledReleaseNotes.filter(n=>n.id<edition.date)]}
      prepare={prepare} remember={()=>{}} useLanguage={select=>select('zh')} t={t} demos={demos}/>
    {!state.prompt && !state.history && <div className="after">{hint && <p>体验入口预览<br/>{hint}</p>}
      <button onClick={()=>set(s=>({...s,history:surface==='history',prompt:surface!=='history'}))}>重新打开</button></div>}
  </>
}
const root=createRoot(document.getElementById('viewer'))
let sequence=0
window.addEventListener('message', event=>{
  if(event.origin!==location.origin || event.source!==parent || event.data?.type!=='bc-release')return
  document.body.toggleAttribute('data-ds-dark-theme',event.data.dark)
  root.render(<Preview key={++sequence} edition={event.data.edition} surface={event.data.surface}/>)
})
parent.postMessage({type:'dsh-release-ready'},location.origin)
