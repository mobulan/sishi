import {today, round, exchange} from './core/base.mjs'

const paths={
  moon:'M21 13a9 9 0 1 1-10-10 7 7 0 0 0 10 10Z',
  sun:'M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  home:'M3 4h7v7H3z M14 4h7v4h-7z M3 15h7v5H3z M14 12h7v8h-7z',
  book:'M6 3h13a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z M8 3v18 M11 8h6 M11 12h4',
  calendar:'M6 5H4a1 1 0 0 0-1 1v13a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a1 1 0 0 0-1-1H6 M8 3v4 M16 3v4 M3 10h18 M9 15l2.2 2L15 13',
  stats:'M3 3v18h18 M7 17v-4m5 4V9m5 8V5 M6 9l5-5 3 1 5-3',
  phone:'M8 2h8q2 0 2 2v16q0 2-2 2H8q-2 0-2-2V4q0-2 2-2Z M11 18h2',
  settings:'M9.5 3 10 1.8h4l.5 1.2.7 1.7 2 .9 2.6-.4 2 3.5-1.7 2.1v2.4l1.7 2.1-2 3.5-2.6-.4-2 .9-1.2 2.9h-4l-1.2-2.9-2-.9-2.6.4-2-3.5 1.7-2.1v-2.4L2.2 8.7l2-3.5 2.6.4 2-.9z M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0Z',
  refresh:'M20 10A8.3 8.3 0 0 0 5.6 6.4L3 9m0 0V4m0 5h5 M4 14a8.3 8.3 0 0 0 14.4 3.6L21 15m0 0v5m0-5h-5',
  plus:'M12 4v16 M4 12h16',close:'m6 6 12 12M18 6 6 18',
  swap:'M3 8h17l-5-5 M21 16H4l5 5',
  eye:'M2 12q4-7 10-7t10 7q-4 7-10 7T2 12 M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  blind:'M3 3l18 18 M9 5.6a10 10 0 0 1 3-.6q6 0 10 7a20 20 0 0 1-3 4M6 7Q3.5 9 2 12q4 7 10 7a10 10 0 0 0 4.6-1 M9 9q-2 5 4 6',
  down:'m6 9 6 6 6-6',right:'m9 5 7 7-7 7',back:'m14 6-6 6 6 6',
  arrow:'M4 12h16m-6-6 6 6-6 6', out:'M6 18 18 6M7 6h11v11',
  check:'m4 12 5 5L20 6', edit:'m15 5 4 4 M4 20l5-1L21 7l-4-4L5 15z',
  adjust:'M3 7h4m4 0h10M3 17h10m4 0h4 M11 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM17 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  info:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 11v5m0-9v.4',
  search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0Z M16 16l5 5',
  equity:'M4 18V5 M4 18h16 M7 14l4-4 3 2 6-7 M16 5h4v4',
  bond:'M3 6h18v12H3z M6 10h3m-3 4h4m7-2a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  gold:'M9 5h6l2 6H7z M5 13h5l1.5 6h-9zm9 0h5l2.5 6h-9z',
  cash:'M20 9V8a1 1 0 0 0-1-1H5q-2 0-2-1t2-2l12-1v4 M3 6v12a2 2 0 0 0 2 2h14a1 1 0 0 0 1-1v-2m1-6h-5a2.5 2.5 0 0 0 0 5h5z',
  dot:'M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0Z M12 4v8l6 5',
  download:'M12 3v12m-5-5 5 5 5-5 M4 15v5h16v-5',
  upload:'M12 15V3m-5 5 5-5 5 5 M4 15v5h16v-5',
  trash:'M3 6h18m-12 0V3h6v3 M6 6l1 15h10l1-15 M10 10v7m4-7v7',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z M12 6v6l4 2',
  shield:'M12 2Q8 5 4 5v7q0 6 8 10 8-4 8-10V5q-4 0-8-3Z M8.5 12l2.3 2.3L16 9',
  copy:'M8 8h12v13H8Z M4 16V3h11',
  power:'M12 2v9M7 5a9 9 0 1 0 10 0',
  buy:'M6 18 18 6M7 6h11v11',sell:'M18 6 6 18m11 0H6V7',
  minus:'M5 12h14',more:'M5 12h.1m6.9 0h.1m6.9 0h.1',
  alert:'M12 4 2 20h20z M12 10v4m0 3v.1'
}
export const icon=(key,size=18)=>`<svg class="ico i-${key}" aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[key]||paths.dot}"/></svg>`
export const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
export const $=(s,root=document)=>root.querySelector(s)
export const all=(s,root=document)=>[...root.querySelectorAll(s)]
export const act=(key,id='')=>`data-act="${key}" data-id="${esc(id)}"`
export const btn=(key,text,cls='',ico='',id='',attrs='')=>`<button type="button" class="btn ${cls}" ${act(key,id)} ${attrs}>${ico?icon(ico):''}${text}</button>`
export const iconBtn=(key,title,ico,id='',extra='')=>`<button type="button" class="icon-btn ${extra}" aria-label="${esc(title)}" title="${esc(title)}" ${act(key,id)}>${icon(ico,20)}</button>`
export const segment=(key,items,active,cls='')=>`<div class="seg ${cls}">${items.map(([id,l])=>`<button type="button" ${act(key,id)} aria-pressed="${id===active}" class="${id===active?'on':''}">${l}</button>`).join('')}</div>`
export const option=(v,l,current)=>`<option value="${esc(v)}" ${v===current?'selected':''}>${esc(l)}</option>`
export const field=(name,label,body,cls='')=>`<label class="field ${cls}"><span>${label}</span>${body}</label>`
export const input=(name,label,value='',attrs='',cls='')=>field(name,label,`<input name="${name}" value="${esc(value)}" ${attrs}>`,cls)
export const num=(name,label,value='',attrs='',cls='')=>input(name,label,value,`type="number" inputmode="decimal" step="any" required ${attrs}`,cls)
export const holdingCostInput=(label,value,name='holdingCost')=>input(name,label+'持有成本（总额，元，选填）',value,
  'type="number" inputmode="decimal" step="0.01" min="0.01" placeholder="留空按净投入估算"','full')
// Keep the native picker and form validation. A fixed-size face on touch screens
// prevents iOS's locale-dependent minimum date width from resizing a grid cell.
export const dateField=(name,label,value=today(),min='',max=today())=>field(name,label,
  `<span class="date-control"><input type="date" name="${esc(name)}" value="${esc(value)}" required ${min?'min="'+esc(min)+'"':''} ${max?'max="'+esc(max)+'"':''}><span class="date-caption" aria-hidden="true"><span>${esc(value)||'选择日期'}</span>${icon('calendar',16)}</span></span>`)
export function syncDates(form){
  for(const date of all('.date-control input',form)){
    const face=date.nextElementSibling.firstElementChild
    const text=date.value||'选择日期'
    if(face.textContent!==text)face.textContent=text
  }
}
export const select=(name,label,arr,value,cls='',attrs='')=>field(name,label,`<select name="${name}" ${attrs}>${arr.map(([k,l])=>option(k,l,value)).join('')}</select>`,cls)
export const note=(html,kind='')=>`<div class="notice ${kind}">${icon(kind==='warn'?'alert':'info',17)}<span>${html}</span></div>`
export const empty=(text,action='')=>`<div class="empty"><span>${esc(text)}</span>${action}</div>`
export const tag=(text,kind='')=>`<span class="tag ${kind}">${esc(text)}</span>`
const fmts=new Map()
export function fmt(v,places=2,min=places) {
  if(!Number.isFinite(v))return '—'
  const k=places+'/'+min
  if(!fmts.has(k))fmts.set(k,new Intl.NumberFormat('zh-CN',{maximumFractionDigits:places,minimumFractionDigits:min}))
  return fmts.get(k).format(round(v,places))
}
export const sign=v=>v>0?'+':''
export const pct=(v,signed=false,d=2)=>Number.isFinite(v)?(signed?sign(round(v*100,d)):'')+fmt(v*100,d)+'%':'—'
export const trend=v=>v==null?'':v>0?'up':v<0?'dn':''
export const sensitive=text=>`<span class="sensitive">${text}</span>`
export const money=(v,signed=false)=>sensitive((signed?sign(round(v)):'')+fmt(v))
export const qtyText=(v,min=2)=>fmt(v,6,min)
export const qty=(v,min=2)=>sensitive(qtyText(v,min))
export const price=(v,min=4)=>v>0?fmt(v,6,min):'—'
// Match the precision of the most detailed visible value, ignoring float noise.
export function columnDigits(values,min=0,max=6) {
  let digits=min
  for(const value of values) {
    if(!Number.isFinite(value))continue
    const n=round(value,max)
    while(digits<max && round(n,digits)!==n)digits++
    if(digits===max)break
  }
  return digits
}
export function tradeColumns(rows) {
  const shares=columnDigits(rows.map(r=>r.pending?null:r.qty),2)
  const prices=columnDigits(rows.map(r=>r.price),4)
  return {qty:v=>qty(v,shares),price:v=>price(v,prices)}
}
export const ratio=(v,signed=true)=>`<span class="${trend(v)}">${pct(v,signed)}</span>`
export const code=a=>a.kind==='manual'?'手动':a.key.slice(-6)
export const sourceLabel=a=>exchange(a)?(a.key.startsWith('sh')?'上海':'深圳'):'场外'
export const short=d=>d?.slice(5).replace('-','/')||'—'
export const colorList=['var(--equity)','var(--bond)','var(--gold)','var(--cash)','#fb918e','#66cde0','#cedc81','#dda784']
export const groupColor=i=>colorList[i]||`hsl(${i*137.5%360} 58% 72%)`
export const localTime=()=>new Date(Date.now()+28800000).toISOString().slice(11,16)
export const amountStat=(label,v,c='')=>`<div class="stat"><span>${label}</span><strong class="${c}">${v}</strong></div>`
export const portfolioSymbol=(book,id)=>{
  const i=book.groups.findIndex(g=>g.id===id)
  const custom=i>=4
  return `<span class="symbol ${custom?'custom':'s'+(i<0?0:i)}"${custom?` style="--swatch:${groupColor(i)}"`:''}>${icon(['gold','cash','equity','bond'].includes(id)?id:'dot',21)}</span>`
}
export function download(filename,contents,type='application/json') {
  const save=globalThis.webkit?.messageHandlers?.sishiSave
  if(save) {
    save.postMessage([filename,contents])
    return
  }
  const blob=new Blob([contents],{type})
  const fallback=()=>{
    const link=document.createElement('a')
    link.href=URL.createObjectURL(blob)
    link.download=filename
    document.body.append(link);link.click();link.remove()
    setTimeout(()=>URL.revokeObjectURL(link.href),5000)
  }
  const standalone=window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone===true
  if(standalone && typeof File==='function' && navigator.canShare) {
    try {
      const file=new File([blob],filename,{type})
      if(navigator.canShare({files:[file]})) {
        navigator.share({files:[file],title:filename}).catch(err=>{if(err?.name!=='AbortError')fallback()})
        return
      }
    }catch{/* Fallback to standard download link. */}
  }
  fallback()
}
export function csvFile(name,rows) {
  const csv=rows.map(row=>row.map(x=>{
    let s=String(x??'')
    if(typeof x==='string' && /^[\s]*[=+\-@]/.test(s))s="'"+s
    if(typeof x==='string' && /^\d{6}$/.test(s))s='\t'+s
    return '"'+s.replaceAll('"','""')+'"'
  }).join(',')).join('\r\n')
  download(name+'-'+today()+'.csv','\ufeff'+csv,'text/csv;charset=utf-8')
}
