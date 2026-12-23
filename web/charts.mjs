import {esc,fmt,columnDigits,money,sensitive,groupColor,act} from './ui.mjs'
import {clamp,days} from './core/base.mjs'

let sequence=0
const charts=new Map()
let dismissChart=null
if(typeof document!=='undefined'&&document.addEventListener){
  document.addEventListener('pointerdown',e=>{if(dismissChart&&!e.target.closest?.('.plot'))dismissChart()})
}
const resize=new ResizeObserver(entries=>{
  for(const {target} of entries) {
    const spec=charts.get(target.dataset.chart)
    if(spec && target.isConnected)draw(target,spec)
  }
})
export function mountCharts(){
  resize.disconnect()
  const keep=new Set()
  for(const el of document.querySelectorAll('[data-chart]')){
    keep.add(el.dataset.chart)
    resize.observe(el)
  }
  for (const k of charts.keys()) if(!keep.has(k)) charts.delete(k)
}
export function lineChart(rows,series,opts={}) {
  if(rows.length<2)return '<div class="empty chart-empty">再有一个有效日期，就能绘制走势</div>'
  const id=String(++sequence)
  charts.set(id,{rows,series,opts})
  return `<div class="plot ${opts.size||''}" role="img" aria-label="${esc(series.map(s=>s.label).join('、')+'走势图，左右方向键逐日查看')}" tabindex="0" data-chart="${id}"></div>`
}

function draw(el,{rows,series,opts}) {
  const w=el.clientWidth,h=el.clientHeight
  if(!w||!h)return
  const left=opts.hidden?6:(opts.currency ? (w<500?53:70) : (w<500?51:62)),right=w-11,top=15,bottom=h-28
  const width=right-left,height=bottom-top
  let hi=-Infinity,lo=Infinity
  for(const s of series)for(const row of rows){
    const value=s.get(row)
    if(Number.isFinite(value)){hi=Math.max(hi,value);lo=Math.min(lo,value)}
  }
  if(!Number.isFinite(hi))return
  if(opts.zero) {hi=Math.max(hi,0);lo=Math.min(lo,0)}
  const unit=hi===lo?Math.abs(hi)*0.015||0.02:(hi-lo)/4
  const scale=10**Math.floor(Math.log10(unit))
  const step=[1,1.25,1.5,2,2.5,3,4,5,6,7.5,8,10].find(f=>f*scale>=unit-1e-12)*scale
  lo=Math.floor(lo/step)*step
  hi=Math.ceil(hi/step)*step
  if(lo===hi){hi+=step;lo-=step}
  const xy=(i,v)=>[left+width*i/(rows.length-1),top+height*(hi-v)/(hi-lo)]
  const f=n=>Math.round(n*100)/100
  const xAt=i=>f(xy(i,0)[0]),yAt=v=>f(xy(0,v)[1])
  const grid=[]
  const digits=Math.min(4,columnDigits([step]))
  const wanDigits=Math.min(2,columnDigits([step/10000]))
  for(let i=0;i<=Math.round((hi-lo)/step);i++){
    const v=lo+i*step,y=yAt(v)
    let label=opts.tick?opts.tick(v,step):fmt(v,digits)
    if(opts.currency && Math.abs(v)>=10000)label=fmt(v/10000,wanDigits)+'万'
    grid.push(`<line x1="${left}" x2="${right}" y1="${y}" y2="${y}" stroke="${Math.abs(v)<1e-9?'var(--zero)':'var(--grid)'}" stroke-dasharray="3.5 4"/>${opts.hidden?'':`<text x="${left-9}" y="${y+4}" text-anchor="end">${esc(label)}</text>`}`)
  }
  const count=Math.min(w<305?3:w<400?4:w<620?5:6,rows.length)
  const crossYear=rows[0].d.length===10&&rows.at(-1).d.length===10&&
    rows[0].d.slice(0,4)!==rows.at(-1).d.slice(0,4)&&days(rows[0].d,rows.at(-1).d)>300
  for(let j=0;j<count;j++) {
    const i=Math.round(j*(rows.length-1)/(count-1))
    const d=rows[i].d
    const label=opts.label?opts.label(d):d.length===10?(crossYear?d.slice(2,7).replace('-','/'):d.slice(5).replace('-','/')):d
    grid.push(`<text x="${xAt(i)}" y="${h-4}" text-anchor="${!j?'start':j===count-1?'end':'middle'}">${esc(label)}</text>`)
  }
  let gid='gradient'+el.dataset.chart
  const paths=series.map((s,k)=>{
    const coords=[]
    rows.forEach((r,i)=>{
      const v=s.get(r)
      if(Number.isFinite(v))coords.push([xAt(i),yAt(v)])
    })
    if(!coords.length)return ''
    const first=coords[0],end=coords.at(-1)
    const path=coords.map(([x,y],i)=>i?(s.stair?`H${x}V${y}`:`L${x},${y}`):`M${x},${y}`).join('')
    const color=s.color||'var(--curve)'
    const area=k===0 && !opts.noFill?`<defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${color}" stop-opacity=".20"/><stop offset="1" stop-color="${color}" stop-opacity=".012"/></linearGradient></defs><path d="${path}V${bottom}H${first[0]}Z" fill="url(#${gid})"/>`:''
    const endDot=opts.inspect?coords.length===1||series.length===1:k===0
    return `${area}<path d="${path}" fill="none" stroke="${color}" stroke-linecap="round" stroke-linejoin="round" stroke-width="${opts.inspect?2:k?1.6:2.15}" ${s.dash?'stroke-dasharray="5 4"':''}/>${endDot?`<circle cx="${end[0]}" cy="${end[1]}" r="7" fill="${color}" opacity=".11"/><circle cx="${end[0]}" cy="${end[1]}" r="4.2" fill="${color}" stroke="var(--card)" stroke-width="1.8"/>`:''}`
  })
  el.innerHTML=`<svg width="${w}" height="${h}" aria-hidden="true">${grid.join('')}${paths.join('')}</svg><div class="tracker" hidden></div><div class="chart-tip" hidden></div>`
  const tip=el.querySelector('.chart-tip'),track=el.querySelector('.tracker')
  let index=rows.length-1
  const hide=()=>{
    tip.hidden=track.hidden=true
    if(dismissChart===hide)dismissChart=null
    opts.inspect?.(el,rows.at(-1))
  }
  function show(i) {
    index=clamp(i,0,rows.length-1)
    const x=xAt(index),row=rows[index]
    track.hidden=false
    track.style.cssText=`left:${x}px;top:${top}px;height:${height}px`
    track.innerHTML=series.filter(s=>Number.isFinite(s.get(row))).map(s=>`<i style="top:${yAt(s.get(row))-top}px;background:${s.color||'var(--curve)'}"></i>`).join('')
    if(dismissChart&&dismissChart!==hide)dismissChart()
    dismissChart=hide
    if(opts.inspect){opts.inspect(el,row);return}
    tip.innerHTML=`<b>${esc(row.d)}${row.estimated?'　估算':''}</b>`+series.map(s=>{
      const v=s.get(row)
      return `<span>${esc(s.label)} <strong>${s.format?s.format(v):opts.currency?money(v):esc(fmt(v,4))}</strong></span>`
    }).join('')+(opts.extra?.(row)||'')
    tip.hidden=false
    const tw=tip.offsetWidth
    tip.style.left=clamp(x+(x+tw+22>w?-tw-14:14),2,w-tw-2)+'px'
    tip.style.top='6px'
  }
  const move=e=>show(Math.round((e.clientX-el.getBoundingClientRect().left-left)/width*(rows.length-1)))
  el.onpointermove=move
  el.onpointerdown=move
  el.onblur=el.onpointercancel=hide
  opts.inspect?.(el,rows.at(-1))
  el.onpointerleave=e=>{if(e.pointerType!=='touch')hide()}
  el.onkeydown=e=>{
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();show(index+(e.key==='ArrowLeft'?-1:1))}
    if(e.key==='Escape')hide()
  }
}

export function spark(values,neutral=false) {
  if(values.length<2)return '<span class="muted">—</span>'
  const min=Math.min(...values),max=Math.max(...values)
  const y=v=>max===min?15:27-(v-min)/(max-min)*24
  const d=values.map((v,i)=>(i?'L':'M')+(i*90/(values.length-1)).toFixed(1)+','+y(v).toFixed(1)).join('')
  const color=neutral?'var(--curve)':values.at(-1)>values[0]?'var(--gain)':values.at(-1)<values[0]?'var(--loss)':'var(--muted)'
  return `<svg width="92" height="31" class="spark" viewBox="-1 0 92 31" aria-hidden="true"><path d="${d}V31H0Z" fill="${color}" opacity=".065"/><path d="${d}" stroke="${color}" stroke-width="1.6" stroke-linejoin="round" fill="none"/></svg>`
}
const outer=86,inner=outer*48/73
const fullRing=`<circle cx="92" cy="92" r="${(outer+inner)/2}" fill="none" stroke-width="${outer-inner}"/>`

function sector(start,end) {
  // Inset both radial edges equally. A round stroke fills the inset except
  // for the 2px separator. Reduce both for slices too narrow for full corners.
  const inset=Math.min(4,inner*(end-start)*.4)
  const corner=inset*.75
  const arc=(radius,forward)=>{
    const trim=Math.asin(inset/radius)
    const a=start+trim,b=end-trim
    const at=t=>[92+radius*Math.sin(t),92-radius*Math.cos(t)].map(v=>v.toFixed(5)).join(' ')
    return `${at(forward?a:b)} A ${radius} ${radius} 0 ${b-a>Math.PI?1:0} ${forward?1:0} ${at(forward?b:a)}`
  }
  return `<path d="M ${arc(outer-corner,true)} L ${arc(inner+corner,false)} Z" stroke-width="${2*corner}" stroke-linejoin="round"/>`
}
export function ring(groups,selected='') {
  let offset=0
  const count=groups.filter(g=>g.ratio>0).length
  const arcs=groups.map((g,i)=>{
    if(g.ratio<=0)return ''
    const start=offset
    offset+=2*Math.PI*g.ratio
    const shape=count===1?fullRing:sector(start,offset)
    // The stationary copy keeps the inner edge and pointer target fixed.
    return `<g class="ring-arc ${selected===g.id?'is-active':''}" color="${groupColor(i)}" ${act('group',g.id)}>${shape}${shape}</g>`
  })
  return `<svg viewBox="0 0 184 184" fill="currentColor" stroke="currentColor" color="var(--line)" class="ring-chart" aria-hidden="true">${count?arcs.join(''):fullRing}</svg>`
}
