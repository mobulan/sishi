import {S} from './state.mjs'
import {orderNotice,draftSummary} from './orders.mjs'
import {act,btn,iconBtn,segment,esc,fmt,pct,money,tradeColumns,columnDigits,trend,amountStat,icon,groupColor,portfolioSymbol,short,code,tag,empty,localTime,note,sensitive} from './ui.mjs'
import {categoryReturns} from './core/metrics.mjs'
import {lineChart,spark,ring} from './charts.mjs'
import {monthShift,today,days,exchange,unit,schedule,sum,clamp} from './core/base.mjs'

export const tabs=[['home','组合概览','home','概览'],['ledger','交易账本','book','账本'],['plans','定投计划','calendar','定投'],['research','分析回测','stats','分析']]
const periods=[['1','近1月'],['3','近3月'],['6','近半年'],['12','近1年'],['all','全部']]
export const ranges=(name,value)=>segment(name,periods,value,'ranges')
export const subset=(rows,value)=>value==='all'?rows:rows.filter(r=>r.d>=monthShift(today(),-Number(value)))
export function navigation(mobile=false) {
  return tabs.map(([id,label,key,small],i)=>`${i===2&&mobile?iconBtn('record','记一笔','plus','','add-dock'):''}<a href="#${id}" class="nav-item ${S.page===id?'active':''}" ${S.page===id?'aria-current="page"':''}>${icon(key,mobile?21:17)}${mobile?small:label}</a>`).join('')
}
export function header() {
  return `<div class="wrap headbar"><a class="brand" href="#home"><img alt="" src="./icon.svg" width="33" height="33">四时</a>
  ${S.book?`<nav class="nav" aria-label="主导航">${navigation()}</nav>`:''}
  <div class="tools">${iconBtn('theme','切换到深色模式','moon','','to-dark')}${iconBtn('theme','切换到浅色模式','sun','','to-light')}${!S.local?tag('手机端'):(S.book&&!S.portable?iconBtn('share','手机访问','phone'):'')}
  ${S.book?iconBtn('settings','组合设置与数据管理','settings'):''}</div></div>`
}
export function syncLabel() {
  const count=Object.keys(S.issues).length
  const status=S.offline?'离线缓存':count?'部分行情待更新':!S.updated?(S.syncing?'更新中':'本地账本'):S.updated+' 更新'
  return `<button type="button" class="sync ${S.offline||count?'stale':''}" ${act('refresh')} title="刷新行情"><i></i>${status}${icon('refresh',14)}</button>`
}
export function topbar(title,actions='',overview=false) {
  const name=esc(S.book?.name)
  const picker=S.book&&S.local?
    `<button type="button" class="book-title" ${act('books')} title="账本管理" aria-label="${name}，切换或管理账本"><span>${name}</span>${icon('down',overview?20:16)}</button>`:''
  return `<div class="page-heading"><div class="page-title"><h1>${overview&&picker?picker:esc(title)}</h1>${overview?syncLabel():picker}</div><div class="actions">${actions}</div></div>`
}

export const percentTick=(v,step)=>pct(v,false,Math.min(3,columnDigits([step*100])))
function categoryChart(rows,groups){
  const data=categoryReturns(rows)
  const last=data.at(-1)
  const series=groups.map((g,i)=>({
    id:g.id,label:g.name,color:groupColor(i),get:r=>r.rates[i]
  }))
  const available=series.filter(s=>Number.isFinite(s.get(last)))
  const focus=available.find(s=>s.id===S.chartGroup)
  const inspect=(el,row)=>{
    const panel=el.closest('.category-chart')
    panel.querySelector('time').textContent=row.d+(row.estimated?' · 估算':'')
    panel.querySelectorAll('.category-legend strong').forEach((item,i)=>{
      const v=row.rates[i]
      item.textContent=pct(v,true)
      item.className=trend(v)
    })
  }
  const plot=available.length?lineChart(data,focus?[focus]:available,{
    zero:true,tick:percentTick,noFill:!focus,inspect
  }):'<div class="empty chart-empty">所选区间暂无持仓</div>'
  return `<div class="category-chart">${plot}
    <div class="category-info"><time>${last.d}${last.estimated?' · 估算':''}</time><span>${focus?'再点一次查看全部':'点选类别单独查看'}</span></div>
    <div class="category-legend">${series.map(s=>{
      const value=s.get(last)
      return `<button type="button" ${act('chart-group',s.id)} aria-pressed="${s===focus}" ${value==null?'disabled':''} style="--swatch:${s.color}">
        <span><i class="legend-dot"></i>${esc(s.label)}</span><strong class="${trend(value)}">${pct(value,true)}</strong></button>`
    }).join('')}</div></div>`
}
export function performanceChart() {
  const {view:v,metric,hidden}=S
  const rows=subset(v.rows,S.range)
  if(metric==='groups')return categoryChart(rows,v.groups)
  const start=rows[0].nav
  const main=metric==='value'
  const list=main?[{label:'总资产',get:r=>r.total},{label:'净投入',get:r=>r.capital,dash:true,color:'var(--baseline)',stair:true}]
    :[{label:'区间收益率',get:r=>start>0?r.nav/start-1:0,format:v=>pct(v,true)}]
  return lineChart(rows,list,{
    zero:!main,currency:main,hidden:hidden&&main,
    tick:main?v=>fmt(v,0):percentTick,
    extra:r=>`<span>当日盈亏 <strong>${money(r.pnl,true)}</strong></span>`
  })
}
function hero() {
  const v=S.view
  const flow=v.todayMarked?v.current.pnl:null
  const num=fmt(v.total).split('.')
  const estimated=v.current.estimated
  return `<section class="card hero">
  <div class="hero-top"><div class="total-label">总资产（元）${iconBtn('hide',S.hidden?'显示金额':'隐藏金额',S.hidden?'blind':'eye') }${estimated?tag('含估算','pale'):''}</div>
    ${segment('metric',[['growth','收益率'],['value','总资产'],['groups','分类收益率']],S.metric,'mode')}</div>
  <div class="big-value">${sensitive(`${num[0]}<small>.${num[1]}</small>`)}</div>
  <div class="hero-stats">
    ${amountStat(estimated?'今日预估盈亏':'今日盈亏',money(flow,true),trend(flow))}
    ${amountStat('累计盈亏',money(v.profit,true),trend(v.profit))}
    ${amountStat('累计收益率',pct(v.rate,true),trend(v.rate))}
    ${amountStat('净投入',money(v.capital))}
  </div>
  <div class="chart-main" id="primary-chart">${performanceChart()}</div>
  <div class="chart-strip">
    <button type="button" class="legend" ${act('method')}>${S.metric==='value'?'<i></i>总资产 <i class="dash"></i>净投入':S.metric==='groups'?'分类收益计算说明':'<i></i>时间加权收益率'}${icon('info',14)}</button>
    ${ranges('range',S.range)}
  </div></section>`
}
function donutLabel(group) {
  if(!group)return `<strong>${S.view.total?pct(S.view.theta):'—'}</strong><span>总偏离度 ${icon('info',12)}</span>`
  return `<span>${esc(group.name)}</span><strong>${pct(group.ratio)}</strong><small>${money(group.value)}</small>`
}
function allocation() {
  const {groups,theta,triggered,total}=S.view
  const text=triggered.length?triggered.length+' 类超限':'阈值内'
  const limit=S.book.threshold
  const scale=Math.max(.01,limit,...groups.map(g=>Math.abs(g.diff)))
  const threshold=fmt(limit*100,4,0)
  const chosen=groups.find(g=>g.id===S.group)
  return `<section class="card allocation">
    <div class="alloc-title"><h2>资产配置</h2><button type="button" class="status-pill ${triggered.length?'amber':''}" ${act('rebalance')}>${icon(triggered.length?'alert':'check',14)}${total?text:'未建仓'}</button>${iconBtn('targets','调整目标与阈值','adjust')}</div>
    <div class="alloc-body">
      <div class="ring-box">
        ${ring(groups,S.group)}
        <button type="button" class="donut-center" ${act('threshold')} aria-label="查看总偏离度 ${pct(theta)} 与阈值说明">${donutLabel(chosen)}</button>
      </div>
      <div class="ring-tip" aria-hidden="true" hidden></div>
      <div class="alloc-table" style="--band:${100*limit/scale}%">
        <div class="alloc-row alloc-header"><span>资产类别</span><span>当前</span><span>目标</span><span>偏差（百分点）</span></div>
        ${groups.map((g,i)=>{
          const deviation=total?pct(g.diff,true).slice(0,-1):'—'
          const label=total?`当前 ${pct(g.ratio)}，目标 ${pct(g.target)}，偏差 ${deviation} 个百分点${g.triggered?'，超限':''}`:'未建仓'
          return `<button type="button" class="alloc-row ${g.triggered?'flag':''} ${g===chosen?'is-active':''}" ${act('group',g.id)}
              style="--swatch:${groupColor(i)};--point:${50+50*g.diff/scale}%"
              aria-label="${esc(g.name)}，${label}，筛选持仓" aria-pressed="${g===chosen}" aria-controls="holdings">
            <span><i class="legend-dot"></i>${esc(g.name)}</span><b>${total?pct(g.ratio):'—'}</b><span>${pct(g.target)}</span>
            <span class="deviation"><span class="deviation-rail" aria-hidden="true">${total?'<i></i>':''}</span><b>${deviation}</b></span></button>`
        }).join('')}
        <button type="button" class="deviation-key" ${act('threshold')}><span>← 低配　·　超配 →</span><span>阈值 ±${threshold} 个百分点 ${icon('info',13)}</span></button>
      </div>
    </div>
  </section>`
}

// Keep the chart mounted while the selected category filters the rows below it.
export function bindAllocation(entering){
  const card=document.querySelector('.allocation')
  if(!card)return
  const controls=[...card.querySelectorAll('[data-act=group]')]
  const center=card.querySelector('.donut-center')
  const tip=card.querySelector('.ring-tip')
  const chart=card.querySelector('.ring-chart')
  if(entering&&chart.querySelector('.ring-arc')&&CSS.registerProperty)chart.classList.add('ring-enter')
  const groupFor=id=>S.view.groups.find(g=>g.id===id)
  let shown=S.group,label=S.group,leaveTimer
  function highlight(id,labelId=id) {
    clearTimeout(leaveTimer)
    if(label!==labelId){
      label=labelId
      center.innerHTML=donutLabel(groupFor(labelId))
    }
    if(shown!==id){
      shown=id
      for(const el of controls)el.classList.toggle('is-active',el.dataset.id===id)
    }
  }
  function reset(){
    tip.hidden=true
    highlight(S.group)
  }
  function follow(e){
    const {left,top,width}=card.getBoundingClientRect()
    const ring=chart.getBoundingClientRect()
    const x=e.clientX-left,w=tip.offsetWidth,h=tip.offsetHeight
    // Anchor to the outside of the ring, clear of the center and legend.
    const side=e.clientX<ring.left+ring.width/2&&ring.left-left>w/2?-w-14:14
    const tx=clamp(x+side,6,width-w-6)
    const ty=clamp(e.clientY-top+14,6,ring.bottom-top-h+8)
    tip.style.transform=`translate(${tx}px,${ty}px)`
  }
  function preview(e){
    const arc=e.currentTarget,id=arc.dataset.id
    const g=groupFor(id)
    highlight(id,S.group)
    tip.innerHTML=`<b><i class="legend-dot"></i>${esc(g.name)}</b><strong>${pct(g.ratio)}</strong> ${money(g.value)}`
    tip.style.setProperty('--swatch',arc.getAttribute('color'))
    tip.hidden=false
    follow(e)
  }
  for(const el of controls){
    const row=el.tagName==='BUTTON'
    el.onpointerenter=e=>{
      if(e.pointerType==='touch')return
      if(row){tip.hidden=true;highlight(el.dataset.id)}
      else preview(e)
    }
    el.onpointerleave=e=>{
      if(e.pointerType==='touch')return
      // Bridge the narrow gaps between slices without flashing the selection.
      if(row)reset()
      else leaveTimer=setTimeout(reset,70)
    }
    el.onpointercancel=reset
    // Focus listeners make SVG arcs focusable in Chromium. The matching
    // category buttons already provide keyboard access to the same filter.
    if(row){
      el.onfocus=()=>highlight(el.dataset.id)
      el.onblur=reset
    }else{
      // Mobile WebKit needs a direct click listener on the SVG target to
      // dispatch taps to the document-level filter handler.
      el.onclick=()=>{tip.hidden=true}
      el.onpointermove=e=>{if(e.pointerType!=='touch'&&!tip.hidden)follow(e)}
    }
  }
  card.onkeydown=e=>{
    if(e.key==='Escape'&&S.group)selectGroup(S.group)
  }
  card.addEventListener('filterchange',()=>{
    for(const el of controls)if(el.tagName==='BUTTON')el.setAttribute('aria-pressed',String(el.dataset.id===S.group))
    reset()
  })
}
export function refreshHoldings() {
  const el=document.getElementById('holdings')
  if(el)el.outerHTML=holdings()
}
export function selectGroup(id) {
  S.group=S.group===id?'':id
  document.querySelector('.allocation')?.dispatchEvent(new Event('filterchange'))
  refreshHoldings()
}
function trendData(a) {
  const history=new Map((S.market[a.key]?.points??[]).slice(-30).map(p=>[p.d,p]))
  for(const p of S.book.prices)if(p.asset===a.id)history.set(p.d,p)
  const rows=[...history.values()].sort((x,y)=>x.d.localeCompare(y.d)).slice(-30)
  const points=rows.map(p=>a.kind==='money'?(p.i??0):p.p)
  if(a.quote) points.push(a.price)
  return points
}
const dailyOf=a=>a.markDate===today() || a.pnl!==0?a.pnl:null
export function assetRow(a,columns=tradeColumns([a])) {
  const warning=S.issues[a.key]
  const stale=!a.markDate || a.pending || days(a.markDate,today())>5
  const group=S.book.groups.find(g=>g.id===a.group)
  const info=a.pending?'待补价':a.quote?a.source+' '+a.quote.t:a.kind==='money'?'万份 '+fmt(a.rate,4)+' · '+short(a.lastIncome):a.source+' '+short(a.markDate)
  const day=dailyOf(a)
  return `<div class="holding tr" role="button" tabindex="0" ${act('asset',a.id)} aria-label="查看 ${esc(a.name)}">
    <div class="asset-name">${portfolioSymbol(S.book,a.group)}<div><b>${esc(a.name)}</b><small>${esc(code(a))}<i></i>${esc(group.name)}${exchange(a)?'<i></i>场内':''}</small></div></div>
    <div class="quote-cell"><b>${columns.price(a.price)}</b><small class="${warning||stale?'warning':''}">${esc(info)}</small></div>
    <div class="spark-cell">${spark(trendData(a),a.kind==='money')}</div>
    <div class="quantity"><b>${a.pending?'—':columns.qty(a.qty)}</b><small>${unit(a)}</small></div>
    <div class="valuation"><b>${money(a.value)}</b><small>${pct(S.view.total?a.value/S.view.total:null)}</small></div>
    <div class="daily"><b class="${trend(day)}">${money(day,true)}</b><small class="${a.kind!=='money'&&a.markDate===today()?trend(a.change):''}">${a.kind==='money'?'万份计息':a.markDate===today()?pct(a.change,true):'暂无更新'}</small></div>
    <div class="profit"><b class="${trend(a.profit)}">${money(a.profit,true)}</b><small class="${trend(a.profit)}">${pct(a.basis>0?a.profit/a.basis:null,true)}</small></div>
    <div class="open-row">${icon('right',16)}</div></div>`
}
function isCleared(a) {
  return !a.pending && a.qty===0 && (a.basis!==0 || S.book.events.some(e=>e.asset===a.id && ['buy','sell','transfer','adjust','reinvest'].includes(e.type)))
}
function sortAssets(list) {
  if(!S.holdSort)return list
  const [col,dir]=S.holdSort.split('-')
  const mul=dir==='asc'?1:-1
  const order=new Map(S.book.groups.map((g,i)=>[g.id,i]))
  return list.slice().sort((a,b)=>{
    if(col==='group')return mul*((order.get(a.group)-order.get(b.group))||(b.value-a.value))
    if(col==='value')return mul*(a.value-b.value)
    if(col==='daily')return mul*((dailyOf(a)??-Infinity)-(dailyOf(b)??-Infinity))
    if(col==='profit')return mul*(a.profit-b.profit)
    return 0
  })
}
function sortHead(key,label,cls='') {
  const [col,dir]=S.holdSort?S.holdSort.split('-'):['','']
  const active=col===key
  return `<button type="button" class="sort-head ${cls} ${active?'is-sorted':''}" ${act('hold-sort',key)} aria-sort="${active?(dir==='asc'?'ascending':'descending'):'none'}">${label}${active?`<i>${dir==='asc'?'↑':'↓'}</i>`:''}</button>`
}
function holdings() {
  const {book,view:v,group}=S
  const items=v.assets.filter(a=>!group||a.group===group)
  const activeItems=sortAssets(items.filter(a=>!isCleared(a)))
  const clearedItems=sortAssets(items.filter(isCleared))
  const columns=tradeColumns(activeItems.length?activeItems:items)
  const clearedColumns=clearedItems.length?tradeColumns(clearedItems):columns
  const pending=book.assets.filter(a=>a.inferred||a.pending).length
  const notices=v.assets.filter(a=>a.notifications.length)
  const showCash=(!group||group===book.cashGroup) && v.cash>0
  const selected=book.groups.find(g=>g.id===group)
  const profitMode=S.mobileCol==='profit'
  return `<section class="card holdings ${profitMode?'show-profit':''}" id="holdings">
    <div class="section-heading"><h2>我的持仓<span class="count">${activeItems.length}</span></h2>
      ${selected?btn('group',esc(selected.name)+' '+icon('close',13),'chip','',group):''}
      <div class="actions">
        ${pending?btn('calibrate','核对份额','quiet amber-text','edit'):''}
        ${btn('find','添加标的','small-outline','plus')}
      </div>
    </div>
    ${notices.length?note(`${esc(notices.map(a=>a.name).join('、'))} 有未核对的分红或折算，点击持仓查看详情。`,'warn'):''}
    ${items.length?`<div class="tr table-header">${sortHead('group','标的名称')}<span>价格 / 净值</span><span class="spark-cell">近 30 期走势</span><span class="quantity">持有份额</span>${sortHead('value','持有市值')}${sortHead('daily','今日盈亏')}${sortHead('profit','累计盈亏','profit')}<span class="open-row"></span></div>
      <div class="mobile-header"><span>持仓标的</span><span>持有市值</span><button type="button" class="col-toggle" ${act('mobile-col')} aria-label="切换显示今日盈亏或累计盈亏">${profitMode?'累计盈亏':'今日盈亏'}${icon('swap',12)}</button></div>
      ${activeItems.map(a=>assetRow(a,columns)).join('')}
      ${clearedItems.length?`<details class="cleared-holdings" ${!activeItems.length?'open':''}><summary>已清仓（${clearedItems.length}）</summary>${clearedItems.map(a=>assetRow(a,clearedColumns)).join('')}</details>`:''}`:empty(selected?'这个类别还没有标的':'还没有持仓，添加基金、股票或其他资产',btn('find','搜索并添加','link','search'))}
    ${showCash?`<button type="button" class="available" ${act('record','withdraw')}>${icon('cash')} 可用余额 <b>${money(v.cash)} 元</b><span>已计入${esc(book.groups.find(g=>g.id===book.cashGroup).name)}占比</span>${icon('right',15)}</button>`:''}
    <div class="card-foot"><span>净值和估算可能有延迟，实际以交易平台为准</span>${btn('sources','行情详情','link')}</div>
  </section>`
}
export function dashboard() {
  const due=sum(S.book.plans.filter(p=>p.active).map(p=>schedule(S.book,p).due.length))
  const top=topbar(S.book.name,btn('rebalance','智能调仓','outline','swap')+
    btn('record','记一笔','primary desktop','plus'),true)
  return `${top}
    ${due?`<a class="reminder" href="#plans">${icon('calendar')} 有 ${due} 期定投待确认 ${icon('right',16)}</a>`:''}
    ${orderNotice('single')}
    ${S.book.draft?`<button class="reminder draft-reminder" type="button" ${act('resume-draft')}>${icon('swap')} <span>${short(S.book.draft.created)} 调仓清单 · ${draftSummary()}</span> ${icon('right',16)}</button>`:''}
    <div class="dashboard-grid">${hero()}${allocation()}</div>
    ${holdings()}`
}

export function welcome() {
  if(S.damaged)return `<section class="card welcome"><h1>账本暂时无法读取</h1>${note(esc(S.reason||'已保留原文件。可在电脑上恢复历史版本或导入备份。'),'warn')}
    ${S.local?btn('books','账本管理','outline','book')+btn('previous','从历史版本恢复','primary','clock')+btn('restore','导入备份','outline','upload'):''}</section>`
  return `<section class="card welcome">
    <div class="welcome-mark"><img width="52" height="52" src="./icon.svg" alt=""></div>
    <h1>开始记录你的组合</h1>
    <p>设定目标，添加持仓。每次打开时，四时会自动补齐净值与组合走势。</p>
    <div class="actions">${btn('new','创建组合','primary','plus') }${S.local&&!S.portable?btn('excel','从 Excel 迁移','outline','upload'):''}</div>
    <div class="hstack welcome-links">${btn('restore','已有四时备份？导入账本','link')}<a class="btn link" href="#research">${icon('stats',16)}先试组合回测</a>${S.local&&S.otherBooks?btn('books','切换已有账本','link','book'):''}</div>
    ${S.local?btn('cloud','连接 WebDAV 账本','link','refresh'):''}
    <div class="welcome-foot">${icon('shield',16)} ${S.portable?'默认保存在当前浏览器，清理前请导出备份':'账本保存在本机，无需注册'}</div>
  </section>`
}
