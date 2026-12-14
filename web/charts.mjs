import {esc,fmt,money,sensitive,groupColor,act} from './ui.mjs'
import {clamp} from './core/base.mjs'

let sequence=0
const charts=new Map()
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
  const left=opts.hidden?6:(opts.currency ? (w<500?47:64) : (w<500?45:55)),right=w-11,top=15,bottom=h-28
  const width=right-left,height=bottom-top
  const collect=series.flatMap(s=>rows.map(s.get)).filter(Number.isFinite)
  if(!collect.length)return
  let hi=Math.max(...collect),lo=Math.min(...collect)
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
  for(let i=0;i<=Math.round((hi-lo)/step);i++){
    const v=lo+i*step,y=yAt(v)
    let label=opts.tick?opts.tick(v,step):fmt(v,4,0)
    if(opts.currency && Math.abs(v)>=10000)label=fmt(v/10000,2,0)+'万'
    grid.push(`<line x1="${left}" x2="${right}" y1="${y}" y2="${y}" stroke="${Math.abs(v)<1e-9?'#bccac6':'#e1e8e5'}" stroke-dasharray="3.5 4"/>${opts.hidden?'':`<text x="${left-9}" y="${y+4}" text-anchor="end">${esc(label)}</text>`}`)
  }
  const count=Math.min(w<400?4:w<620?5:6,rows.length)
  for(let j=0;j<count;j++) {
    const i=Math.round(j*(rows.length-1)/(count-1))
    const d=rows[i].d
    const label=opts.label?opts.label(d):d.length===10?(rows[0].d.slice(0,4)!==rows.at(-1).d.slice(0,4) && rows.length>365?d.slice(2,7).replace('-','/'):d.slice(5).replace('-','/')):d
    grid.push(`<text x="${xAt(i)}" y="${h-4}" text-anchor="${!j?'start':j===count-1?'end':'middle'}">${esc(label)}</text>`)
  }
  let gid='gradient'+el.dataset.chart
  const paths=series.map((s,k)=>{
    const coords=rows.map((r,i)=>[xAt(i),yAt(s.get(r))])
    const first=coords[0],end=coords.at(-1)
    const path=coords.map(([x,y],i)=>i?(s.stair?`H${x}V${y}`:`L${x},${y}`):`M${x},${y}`).join('')
    const color=s.color||'#08796a'
    const area=k===0 && !opts.noFill?`<defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${color}" stop-opacity=".20"/><stop offset="1" stop-color="${color}" stop-opacity=".012"/></linearGradient></defs><path d="${path}V${bottom}H${first[0]}Z" fill="url(#${gid})"/>`:''
    return `${area}<path d="${path}" fill="none" stroke="${color}" stroke-linecap="round" stroke-linejoin="round" stroke-width="${k?1.6:2.15}" ${s.dash?'stroke-dasharray="5 4"':''}/>${!k?`<circle cx="${end[0]}" cy="${end[1]}" r="7" fill="${color}" opacity=".11"/><circle cx="${end[0]}" cy="${end[1]}" r="4.2" fill="${color}" stroke="white" stroke-width="1.8"/>`:''}`
  })
  el.innerHTML=`<svg width="${w}" height="${h}" aria-hidden="true">${grid.join('')}${paths.join('')}</svg><div class="tracker" hidden></div><div class="chart-tip" hidden></div>`
  const tip=el.querySelector('.chart-tip'),track=el.querySelector('.tracker')
  let index=rows.length-1
  function show(i) {
    index=clamp(i,0,rows.length-1)
    const x=xAt(index),row=rows[index]
    track.hidden=false
    track.style.cssText=`left:${x}px;top:${top}px;height:${height}px`
    track.innerHTML=series.map(s=>`<i style="top:${yAt(s.get(row))-top}px;background:${s.color||'#08796a'}"></i>`).join('')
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
  el.onblur=el.onpointerleave=()=>{tip.hidden=track.hidden=true}
  el.onkeydown=e=>{
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();show(index+(e.key==='ArrowLeft'?-1:1))}
    if(e.key==='Escape')el.onblur()
  }
}

export function spark(values) {
  if(values.length<2)return '<span class="muted">—</span>'
  const min=Math.min(...values),max=Math.max(...values)
  const y=v=>max===min?15:27-(v-min)/(max-min)*24
  const d=values.map((v,i)=>(i?'L':'M')+(i*90/(values.length-1)).toFixed(1)+','+y(v).toFixed(1)).join('')
  const color=values.at(-1)>values[0]?'#d65b49':values.at(-1)<values[0]?'#168572':'#91a09b'
  return `<svg width="92" height="31" class="spark" viewBox="-1 0 92 31" aria-hidden="true"><path d="${d}V31H0Z" fill="${color}" opacity=".065"/><path d="${d}" stroke="${color}" stroke-width="1.6" stroke-linejoin="round" fill="none"/></svg>`
}
export function ring(groups) {
  let offset=0
  const total=groups.reduce((s,g)=>s+g.ratio,0)
  const gap=groups.filter(g=>g.ratio>0).length>1?0.72:0
  const arcs=groups.map((g,i)=>{
    const n=g.ratio*100,trim=Math.min(gap,n*.22)
    const part=`<circle cx="92" cy="92" r="78" pathLength="100" stroke="${groupColor(i)}" stroke-width="22" stroke-dasharray="${n-trim} ${100-n+trim}" stroke-dashoffset="${-offset-trim/2}" ${act('group',g.id)}><title>${esc(g.name)} ${fmt(g.ratio*100)}%</title></circle>`
    offset+=n
    return n>0?part:''
  })
  return `<svg viewBox="0 0 184 184" fill="none" class="ring-chart" aria-hidden="true"><g transform="rotate(-90 92 92)">${total?arcs.join(''):'<circle cx="92" cy="92" r="78" stroke="#426760" stroke-width="22"/>'}</g></svg>`
}
