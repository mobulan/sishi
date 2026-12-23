import {S,setActions,after,openModal} from './state.mjs'
import {esc,act,btn,segment,tag,amountStat,money,fmt,pct,trend,note,code,empty} from './ui.mjs'
import {measure,moneyWeighted,monthly,correlations} from './core/metrics.mjs'
import {today,monthShift} from './core/base.mjs'
import {topbar,subset,ranges,percentTick} from './dashboard.mjs'
import {lineChart} from './charts.mjs'

import {backtest} from './lab.mjs'

let activeMatrix
export function research() {
  if(!S.book){
    S.analysis='test'
    return topbar('组合回测','<a class="btn outline" href="#home">返回首页</a>')+backtest(matrix)
  }
  const tab=S.analysis
  return `${topbar('分析回测',btn(tab==='test'?'lab-help':'method','计算口径','outline','info'))}
    <div class="research-nav">${segment('research-tab',[['actual','实盘表现'],['test','组合回测'],['corr','标的相关性']],tab,'research-tabs')}
    ${tab!=='test'?ranges('stats-range',S.statsRange):''}</div>
    ${tab==='actual'?actual():tab==='test'?backtest(matrix):matrix()}`
}
function risk(rf,stats,xirr) {
  return `<section class="card risk-panel"><div class="split"><h2>风险与收益</h2>${tag(stats.n+' 个观察期')}</div>
  <div class="risk-grid">
  ${amountStat('年化收益率',pct(stats.annual,true),trend(stats.annual))}
  ${amountStat('年化波动率',pct(stats.vol))}
  ${amountStat('最大回撤',pct(stats.maxDD),'dn')}
  ${amountStat('夏普比率',fmt(stats.sharpe))}
  </div>
  <div class="risk-foot">
    ${xirr!==undefined?`<div class="split"><span>资金加权年化收益</span><b>${pct(xirr,true)}</b></div>`:''}
    <div class="split"><span>无风险年利率</span><b>${pct(rf)}</b></div>
    <div class="split"><span>最大回撤区间</span><b>${stats.from?stats.from+' 至 '+stats.to:'—'}</b></div>
  </div>
  </section>`
}
const chartInfo=(first,last)=>`<span class="hint">${first.d} 至 ${last.d}</span>`
function actual() {
  const rows=subset(S.view.rows,S.statsRange),stats=measure(rows,S.book.rf)
  if(rows.length<2 || !rows.some(r=>r.total>0))return `<section class="card">${empty('至少需要两个有持仓的观察日期。导入历史后可在这里查看实盘表现。')}</section>`
  const first=rows[0],last=rows.at(-1)
  const drawdown=S.riskChart==='dd'
  let peak=first.nav
  const chartRows=rows.map(r=>{
    peak=Math.max(r.nav,peak)
    return {...r,dd:peak>0?r.nav/peak-1:0}
  })
  const list=monthly(rows).reverse()
  const maxMonth=Math.max(0.05,...list.map(r=>Math.abs(r.growth||0)))
  const get=drawdown?r=>r.dd:r=>first.nav>0?r.nav/first.nav-1:0
  const data=[{label:drawdown?'回撤':'区间收益率',get,color:drawdown?'var(--risk)':'var(--curve)',format:v=>pct(v,!drawdown)}]
  return `<div class="research-grid">
    <section class="card research-plot">
      <div class="split"><h2>${drawdown?'区间回撤':'时间加权收益率'}</h2>
      ${segment('risk-chart',[['nav','收益'],['dd','回撤']],drawdown?'dd':'nav')}</div>
      <div class="plot-value ${trend(drawdown?stats.maxDD:stats.growth)}">${drawdown?pct(stats.maxDD):pct(stats.growth,true)}</div>
      ${chartInfo(first,last)}
      ${lineChart(chartRows,data,{tick:percentTick,zero:true})}
    </section>
    ${risk(S.book.rf,stats,moneyWeighted(rows))}
    </div>
    <section class="card monthly">
      <div class="section-heading"><h2>月度表现</h2><span class="hint">首尾月份按区间统计</span></div>
      <div class="month-row row-label"><span>月份</span><span>收益率</span><span>投资盈亏（元）</span><span>净流入（元）</span><span>月末资产（元）</span></div>
      ${list.map(r=>`<div class="month-row">
        <b>${r.month}</b><span class="month-return ${trend(r.growth)}"><span>${pct(r.growth,true)}</span><span class="bar-rail">${Number.isFinite(r.growth)&&Math.abs(r.growth)>1e-6?`<i style="width:${Math.max(2,Math.min(50,Math.abs(r.growth)/maxMonth*50))}%;${r.growth>0?'left':'right'}:50%"></i>`:''}</span></span>
        <span class="${trend(r.pnl)}">${money(r.pnl,true)}</span><span>${money(r.flow,true)}</span><span>${money(r.total)}</span></div>`).join('')}
    </section>
    <div class="below-note">区间收益已扣除外部资金流的影响。${last.estimated?'当前曲线含当日估算，波动率与夏普只取已完成的观察期。':''}迁移前的净流入按原表本金变化近似。</div>`
}
function matrix(options) {
  const page=S.statsRange
  const {assets,book,market,begin,end}=options||{
    assets:S.view.assets,book:S.book,market:S.market,begin:page==='all'?'':monthShift(today(),-Number(page)),end:today()
  }
  if(assets.length<2)return `<section class="card">${empty('相关性分析需要至少两个有历史行情的标的。')}</section>`
  const matrix=correlations(book,market,begin,end,assets)
  activeMatrix={assets,matrix}
  const label=a=>{
    if(a.kind==='manual')return esc(a.name.slice(0,6))
    const id=code(a)
    return esc(id)+(assets.some(x=>x.id!==a.id && code(x)===id)?
      '<small>'+({f:'场外',sh:'沪市',sz:'深市'}[a.key.slice(0,-6)]||'')+'</small>':'')
  }
  return `<section class="card corr-card">
    <div class="section-heading"><h2>日收益相关系数</h2><div class="heat-legend"><span>−1</span><i></i><span>+1</span></div></div>
    ${assets.length>4?'<div class="scroll-tip">左右滑动可查看更多标的</div>':''}
    <div class="table-scroll" role="region" aria-label="相关性矩阵，可横向滚动" tabindex="0"><table class="matrix"><thead><tr><th>标的</th>${assets.map((a,i)=>`<th title="${esc(a.name)}">${label(a)}</th>`).join('')}</tr></thead>
    <tbody>${assets.map((a,i)=>`<tr><th><b>${esc(a.name)}</b><small>${esc(code(a))}</small></th>
      ${matrix[i].map(({r,n},j)=>{
        const strength=r==null?0:Math.abs(r)
        const hue=r<0?'#365897':'#0d6a54'
        const css=r==null?'background:var(--soft);color:var(--sub)':`background:color-mix(in srgb,${hue} ${8+strength*92}%,var(--card));color:${strength>.57?'white':'var(--text)'}`
        return `<td><button type="button" style="${css}" ${act('pair',i+'-'+j)} title="${n} 期共同样本"><b>${fmt(r)}</b><small>${n} 期</small></button></td>`
      }).join('')}</tr>`).join('')}</tbody>
    </table></div>
    <div class="below-note">每对标的在共同有价格的日期上计算收益率，再求皮尔逊相关系数。越接近 +1，方向越一致。少于 3 期、波动为零或缺少历史时显示「—」。点击格子查看样本信息。</div>
    </section>`
}
function pair(key) {
  const [i,j]=key.split('-').map(Number)
  const {assets,matrix}=activeMatrix
  const selected=[assets[i],assets[j]]
  const {r,n}=matrix[i][j]
  openModal('相关性明细',`<div class="stack">${selected.map(a=>`<div><b>${esc(a.name)}</b><small class="subtext">${esc(a.key)}</small></div>`).join('')}</div>
    <div class="panel fields">${amountStat('日收益相关系数',fmt(r,4))}${amountStat('共同观察期',n+' 期')}</div>
    ${note(r==null?'样本不足或其中一项为常数，无法计算。':'每一对标的单独对齐共同交易日。历史相关性可能随时间改变。')}`)
}

setActions({
  'research-tab':id=>{S.analysis=id;after()},'risk-chart':id=>{S.riskChart=id;after()},
  'stats-range':id=>{S.statsRange=id;after()},pair
})
