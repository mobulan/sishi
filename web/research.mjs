import {S,setActions,after,openModal,closeModal} from './state.mjs'
import {esc,$,all,act,btn,icon,segment,dateField,num,select,tag,amountStat,money,fmt,pct,trend,note,code,empty,csvFile,groupColor,sensitive} from './ui.mjs'
import {measure,moneyWeighted,monthly,correlations,simulate} from './core/metrics.mjs'
import {round,today,monthShift,clamp,days} from './core/base.mjs'
import {topbar,subset,ranges,percentTick} from './dashboard.mjs'
import {lineChart} from './charts.mjs'

const stat=(label,n)=>amountStat(label,pct(n,true),trend(n))
const rules=[['threshold','偏差超限'],['month','每月'],['quarter','每季度'],['year','每年'],['none','不再平衡']]
let currentRun=null
export function research() {
  const tab=S.analysis
  return `${topbar('分析回测',btn('method','计算口径','outline','info'))}
    <div class="research-nav">${segment('research-tab',[['actual','实盘表现'],['test','组合回测'],['corr','标的相关性']],tab,'research-tabs')}
    ${tab!=='test'?ranges('stats-range',S.statsRange):''}</div>
    ${tab==='actual'?actual():tab==='test'?backtest():matrix()}`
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
        <b>${r.month}</b><span class="month-return ${trend(r.growth)}"><span>${pct(r.growth,true)}</span><span class="bar-rail"><i style="width:${Math.max(.3,Math.min(50,Math.abs(r.growth)*420))}%;${r.growth>0?'left':'right'}:50%"></i></span></span>
        <span class="${trend(r.pnl)}">${money(r.pnl,true)}</span><span>${money(r.flow,true)}</span><span>${money(r.total)}</span></div>`).join('')}
    </section>
    <div class="below-note">区间收益已扣除外部资金流的影响。${last.estimated?'当前曲线含当日估算，波动率与夏普只取已完成的观察期。':''}迁移前的净流入按原表本金变化近似。</div>`
}
function matrix() {
  const page=S.statsRange
  const begin=page==='all'?'':monthShift(today(),-Number(page))
  const assets=S.view.assets
  if(assets.length<2)return `<section class="card">${empty('请先添加至少两个有历史行情的标的。')}</section>`
  const matrix=correlations(S.book,S.market,begin,today(),assets)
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
  const selected=[S.view.assets[i],S.view.assets[j]]
  const begin=S.statsRange==='all'?'':monthShift(today(),-Number(S.statsRange))
  const {r,n}=correlations(S.book,S.market,begin,today(),selected)[0][1]
  openModal('相关性明细',`<div class="stack">${selected.map(a=>`<div><b>${esc(a.name)}</b><small class="subtext">${esc(a.key)}</small></div>`).join('')}</div>
    <div class="panel fields">${amountStat('日收益相关系数',fmt(r,4))}${amountStat('共同观察期',n+' 期')}</div>
    ${note(r==null?'样本不足或其中一项为常数，无法计算。':'每一对标的单独对齐共同交易日。历史相关性可能随时间改变。')}`)
}

function baseOptions() {
  return {start:monthShift(today(),-12),end:today(),capital:100000,bps:0,rule:'threshold',
    threshold:S.book.threshold,targets:S.book.groups.map(g=>g.target)}
}
function getOptions() {
  if(!S.backtest || S.backtest.targets.length!==S.book.groups.length)S.backtest=baseOptions()
  return S.backtest
}
function backtest() {
  const opts=getOptions()
  let result,err=''
  try{result=simulate(S.book,S.market,opts)}catch(e){err=e.message}
  currentRun=result
  const label=rules.find(([id])=>id===opts.rule)?.[1]
  const rebalance=label+(opts.rule==='threshold'?' '+fmt(opts.threshold*100,4,0)+'%':'')
  const bar=`<section class="card back-params">
   <div class="stack tight"><div class="hstack"><b>模拟条件</b>${tag(rebalance,'pale')}${tag('单边 '+fmt(opts.bps,2,0)+' bp')}</div>
    <div class="hint">${opts.start} 至 ${opts.end}　初始资金 ${money(opts.capital)} 元</div>
    <div class="hstack">${S.book.groups.map((g,i)=>`<span class="weight"><i class="legend-dot" style="background:${groupColor(i)}"></i>${esc(g.name)} ${fmt(opts.targets[i]*100,3,0)}%</span>`).join('')}</div>
   </div>
   <div class="actions">${btn('reset-test','重置','link') }${btn('test-settings','调整参数','primary','adjust')}</div>
  </section>`
  if(err)return bar+`<section class="card">${empty(err,btn('test-settings','修改回测参数','outline'))}</section>`
  const {rows,stats,hold,trades}=result
  return bar+`<div class="research-grid">
    <section class="card research-plot">
      <div class="split"><h2>组合与持有对照</h2>${btn('run-csv','导出','quiet','download')}</div>
      <div class="compare-line"><div class="plot-value ${trend(stats.growth)}">${pct(stats.growth,true)}</div>
        <div class="muted">相差 ${fmt((stats.growth-hold.growth)*100)} 个百分点</div></div>
      ${chartInfo(rows[0],rows.at(-1))}
      ${lineChart(rows,[{label:'模拟组合',get:r=>r.nav-1,format:v=>pct(v,true)},
        {label:'持有不动',get:r=>r.benchmark-1,color:'var(--baseline)',dash:true,format:v=>pct(v,true)}],{zero:true,tick:percentTick})}
      <div class="legend chart-key"><i></i>模拟组合 ${pct(stats.growth,true)}<i class="dash"></i>持有不动 ${pct(hold.growth,true)}</div>
    </section>
    ${risk(S.book.rf,stats)}
    </div>
    <section class="card simulation-summary">
    <div class="fields result-stats">
    ${amountStat('期末资产（元）',money(rows.at(-1).total))}${amountStat('模拟调仓次数',trades.length+' 次')}
    ${amountStat('买卖合计（元）',money(result.turnover))}${amountStat('累计交易费（元）',money(result.fees))}
    </div>
    ${trades.length?`<details><summary>查看调仓日期与费用</summary><div class="scroll-list">
      ${trades.map(t=>`<div class="line"><b>${t.d}</b><div>最大偏差 ${pct(t.drift)}<small>成交 ${money(t.turnover)} 元　费用 ${money(t.cost)} 元</small></div></div>`).join('')}
    </div></details>`:''}
    ${result.raw.length?note(esc(result.raw.join('、'))+' 缺少部分复权数据，对应区间按原价计算。','warn'):''}
    ${note('回测使用所有正权重标的的共同日期，按现有类内权重分配。基金除息日用公布收益率，场内尽量用前复权价，货基按万份收益复投。空现金类不计息。采用收盘价和可分割份额，按双边成交额计费，首次建仓和期末不计费。日历调仓选新周期首个共同交易日。未模拟申赎限制、滑点或税费。')}
    </section>`
}
function testSettings() {
  const opt=getOptions()
  openModal('回测参数',`<div class="fields">
    ${dateField('start','起始日期',opt.start)}${dateField('end','结束日期',opt.end)}
    ${num('capital','初始资金（元）',opt.capital,'min="1"')}
    ${num('bps','单边费用（bp）',opt.bps,'min="0" max="1000"')}
    ${select('rule','再平衡规则',rules,opt.rule)}
    ${num('threshold','触发阈值（百分点）',round(opt.threshold*100,6),'min="0" max="100"')}
    </div>
    <h3>目标占比</h3>
    <div class="fields">${S.book.groups.map((g,i)=>num('weight',esc(g.name)+'（%）',round(opt.targets[i]*100,6),'min="0" max="100"')).join('')}</div>
    ${note('模拟参数不会更改实盘。1 bp 为 0.01%。没有标的的非现金类别可设为 0，其余类别补至 100%。')}`,
  {ok:'运行回测',mount(form){
    const update=()=>form.elements.threshold.readOnly=form.elements.rule.value!=='threshold'
    form.elements.rule.onchange=update;update()
  },submit:fd=>{
    const opts={start:fd.get('start'),end:fd.get('end'),capital:+fd.get('capital'),bps:+fd.get('bps'),
      rule:fd.get('rule'),threshold:+fd.get('threshold')/100,targets:fd.getAll('weight').map(n=>+n/100)}
    if(opts.start>=opts.end)throw new Error('结束日期须晚于起始日期')
    simulate(S.book,S.market,opts)
    S.backtest=opts;closeModal();after()
  }})
}
setActions({
  'research-tab':id=>{S.analysis=id;after()},'risk-chart':id=>{S.riskChart=id;after()},
  'stats-range':id=>{S.statsRange=id;after()},pair,
  'test-settings':testSettings,'reset-test':()=>{S.backtest=baseOptions();after()},
  'run-csv':()=>csvFile('四时模拟回测',[['日期','模拟市值','模拟净值','持有不动净值','当期费用'],
    ...currentRun.rows.map(r=>[r.d,r.total,r.nav,r.benchmark,currentRun.trades.find(t=>t.d===r.d)?.cost??0])])
})
