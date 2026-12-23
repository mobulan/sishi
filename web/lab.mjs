import {S,setActions,after,openModal} from './state.mjs'
import {esc,btn,icon,iconBtn,segment,amountStat,money,fmt,columnDigits,pct,note,code,empty,csvFile,groupColor,ratio} from './ui.mjs'
import {lineChart} from './charts.mjs'
import {percentTick} from './dashboard.mjs'
import {interval,rules,horizons} from './core/lab.mjs'
import {rollingReturns} from './core/metrics.mjs'
import {getOptions,calculate,referenceName} from './lab-editor.mjs'

const sections=[['profit','盈利概率'],['positions','持仓分析'],['matrix','相关性'],['trades','调仓记录']]
const repair=x=>!x.to?'无回撤':x.recovered?x.repairDays+' 天':'暂未修复'
let currentRun

function params(o,ok){
  const custom=o.mode==='custom'
  const groups=custom?o.members:S.book.groups
  const rule=rules.find(([id])=>o.rule===id)?.[1]
  const drift=o.rule==='threshold'?' ±'+fmt(o.threshold*100,4,0)+' 个百分点':''
  const digits=columnDigits(o.targets.map(t=>t*100),0,3)
  const weight=(g,i)=>`<span class="weight"><i class="legend-dot" style="background:${groupColor(i)}"></i><span>${esc(g.name)}</span><b>${pct(o.targets[i],false,digits)}</b></span>`
  return `<section class="card lab-header">
    <div class="lab-toolbar">
      ${S.book?segment('lab-source',[['current','当前组合'],['custom','自选组合']],o.mode):'<h2>自选组合</h2>'}
      <div class="actions">${btn('test-presets','我的方案','quiet','book')}${btn('test-settings',groups.length?'修改回测':'添加基金','primary',groups.length?'adjust':'plus')}</div>
    </div>
    ${groups.length?`<div class="lab-members">${groups.map(weight).join('')}</div>`:''}
    <div class="lab-summary"><span>${rule}${drift}</span><span>本金 ${money(o.capital)} 元</span><span>单边 ${fmt(o.bps,2,0)} bp</span>
      ${ok?'':`<span>${o.start==='1980-01-01'?'全部历史':o.start+' 起'} · ${referenceName(o.reference)}</span>`}
      ${groups.length?iconBtn(custom?'lab-refresh':'refresh','更新回测行情','refresh'):''}
    </div>
  </section>`
}
function comparison(result,o) {
  const {comparison:rows,compared:main,referenceStats:other}=result
  const dd=S.testChart==='dd'
  const ref=referenceName(o.reference)
  const range=horizons.find(([id])=>interval(id,o.end).start===o.start)?.[0]
  const series=[
    {label:'模拟组合',get:dd?r=>r.dd:r=>r.nav-1,format:v=>pct(v,!dd)},
    {label:ref,get:dd?r=>r.refDD:r=>r.ref-1,color:'var(--baseline)',format:v=>pct(v,!dd)}
  ]
  const last=rows.at(-1)
  const line=(label,a,b)=>`<tr><th scope="row">${label}</th><td>${a}</td><td>${b}</td></tr>`
  const table=dd?[
    line('最大回撤',pct(main.maxDD),pct(other.maxDD)),
    line('回撤修复时间',repair(main),repair(other)),
    line('年化波动率',pct(main.vol),pct(other.vol)),
    line('区间末回撤',pct(last.dd),pct(last.refDD))
  ]:[
    line('累计收益率',ratio(main.growth),ratio(other.growth)),
    line('超额收益率',ratio(main.growth-other.growth),'—'),
    line('年化收益率',ratio(main.annual),ratio(other.annual)),
    line('夏普比率',fmt(main.sharpe),fmt(other.sharpe))
  ]
  const summary=dd?(main.to?`最大回撤从 ${main.from} 到 ${main.to}。${main.recovered?'于 '+main.recovered+' 回到前高。':'截至期末仍未回到前高。'}`:'这段时间内组合没有发生回撤。'):
    `无风险年利率 ${pct(o.rf)}。年化收益要求至少 30 个自然日。`
  return `<div class="research-grid lab-result">
    <section class="card research-plot">
      <div class="split">
        ${segment('test-chart',[['growth','收益'],['dd','回撤']],dd?'dd':'growth')}
        ${btn('choose-reference','对照 · '+ref+icon('down',15),'ref-select small-outline')}
      </div>
      <div class="lab-legends">${series.map((a,i)=>`<div><small><i></i>${a.label}</small>
        <b>${a.format(a.get(last))}</b></div>`).join('')}</div>
      ${lineChart(rows,series,{tick:percentTick,zero:true})}
      <div class="plot-dates"><span>${rows[0].d} 至 ${last.d}</span><span>${rows.length} 个共同日期</span></div>
      ${segment('lab-period',horizons,range,'ranges lab-period')}
    </section>
    <section class="card lab-comparison">
      <div class="split"><h2>${dd?'回撤表现':'收益表现'}</h2>${iconBtn('lab-help','查看指标说明','info')}</div>
      <table class="lab-table"><thead><tr><th>指标</th><th>模拟组合</th><th>${ref}</th></tr></thead>
      <tbody>${table.join('')}</tbody></table>
      <p class="hint">${summary}</p>
    </section>
  </div>`
}
const periodLabel=m=>m%12?m+' 个月':m/12+' 年'
function probability(result){
  const periods=rollingReturns(result.rows)
  const featured=periods.find(p=>p.months===12&&p.n)||periods.findLast(p=>p.n)
  if(!featured)return empty('没有满一个月的持有样本，请扩大回测区间。')
  return `<div class="lab-detail">
    <p>持有满 <b>${periodLabel(featured.months)}</b> 的 ${fmt(featured.n,0)} 个历史样本中，<b>${pct(featured.probability,false,1)}</b> 盈利。</p>
    <table class="lab-table horizons">
      <thead><tr><th>持有时长</th><th>平均收益</th><th class="wide-cell">最低收益</th><th class="wide-cell">最高收益</th><th>盈利概率</th></tr></thead>
      <tbody>${periods.map(p=>`<tr>
        <th scope="row">${periodLabel(p.months)}<small>${p.n?fmt(p.n,0)+' 个样本':'样本不足'}</small></th>
        <td>${ratio(p.average)}</td>
        <td class="wide-cell">${ratio(p.worst)}</td><td class="wide-cell">${ratio(p.best)}</td>
        <td><div class="chance"><span>${p.n?`<i style="width:${p.probability*100}%"></i>`:''}</span><b>${pct(p.probability,false,1)}</b></div></td></tr>`).join('')}
      </tbody></table>
    <p class="hint">滚动样本可能重叠。持平不计盈利，样本不足时留空。历史比例不代表未来概率。</p>
  </div>`
}
function attribution(result,o){
  return `<div class="lab-detail">
    <table class="lab-table attribution">
    <thead><tr><th>标的</th><th>初始 → 期末</th><th class="wide-cell">标的涨跌</th><th>收益贡献</th></tr></thead>
    <tbody>${result.attribution.map(a=>`<tr><th scope="row">${esc(a.name)}<small>${a.key?esc(code(a)):'不计息'}</small></th>
      <td>${pct(a.start,false,1)} → ${pct(a.end,false,1)}</td><td class="wide-cell">${ratio(a.growth)}</td>
      <td>${ratio(a.contribution)}<small>${money(a.pnl,true)} 元</small></td></tr>`).join('')}
      ${result.fees?`<tr><th>交易费</th><td>—</td><td class="wide-cell">—</td><td>${ratio(-result.fees/o.capital)}</td></tr>`:''}
      <tr><th>组合合计</th><td>100%</td><td class="wide-cell">—</td><td>${ratio(result.stats.growth)}</td></tr></tbody>
    </table>
    <p class="hint">收益贡献为模拟期内各标的涨跌金额合计除以初始资金。扣除交易费后合计为组合收益，显示值有舍入差异。</p></div>`
}
function trades(result) {
  return `<div class="lab-detail">
    <div class="fields result-stats">
      ${amountStat('期末资产（元）',money(result.rows.at(-1).total))}
      ${amountStat('模拟调仓次数',result.trades.length+' 次')}
      ${amountStat('买卖合计（元）',money(result.turnover))}
      ${amountStat('交易费（元）',money(result.fees))}
    </div>
    ${result.trades.length?`<div class="scroll-list"><table class="lab-table"><thead><tr><th>交易日</th><th>最大偏差</th><th>成交额</th><th>费用</th></tr></thead>
      <tbody>${result.trades.map(t=>`<tr><th>${t.d}</th><td>${pct(t.drift)}</td><td>${money(t.turnover)}</td><td>${money(t.cost)}</td></tr>`).join('')}</tbody>
    </table></div>`:note('所选区间内没有触发调仓。')}
  </div>`
}

function exportRun(){
  if(!currentRun)return
  const {rows,comparison,trades}=currentRun
  const byDate=new Map(comparison.map(r=>[r.d,r]))
  const costs=new Map(trades.map(t=>[t.d,t.cost]))
  const ref=referenceName(getOptions().reference)
  csvFile('四时模拟回测',[['日期','模拟市值','模拟净值','持有不动净值','当期费用',ref+'对照净值','组合回撤（共同日期）',ref+'回撤'],
    ...rows.map(r=>{
      const pair=byDate.get(r.d)
      return [r.d,r.total,r.nav,r.benchmark,costs.get(r.d)??0,pair?.ref,pair?.dd,pair?.refDD]
    })])
}

export function backtest(matrix){
  const o=getOptions()
  currentRun=null
  if(o.mode==='custom'&&!o.members.length)return params(o,false)+`<section class="card">${empty('无需创建账本。选择基金、ETF 或股票，按目标权重模拟一段历史。',btn('test-settings','选择回测标的','outline','search','custom'))}</section>`
  let info
  try{info=calculate(o)}
  catch(err){return params(o,false)+`<section class="card">${empty(err.message,btn('test-settings','修改回测','outline','adjust')+btn('test-settings','自选基金','link','search','custom'))}</section>`}
  const {result,book,market,warnings}=info
  currentRun=result
  const first=result.rows[0].d,last=result.rows.at(-1).d
  const assets=book.assets.filter(a=>result.attribution.some(x=>x.asset===a.id))
  const active=S.testSection||'profit'
  const details=active==='positions'?attribution(result,o):active==='trades'?trades(result):
    active==='matrix'?matrix({book,market,assets,begin:first,end:last}):probability(result)
  const alerts=[]
  if(result.clipped||result.comparison.length<result.rows.length)
    alerts.push('对照基准历史覆盖不全。图表与对照指标使用双方共同日期，期间组合按自身交易日调仓。')
  if(warnings.length)alerts.push(esc(warnings.join('、'))+' 有行情提示，结果使用当前可用历史。')
  if(result.raw.length)alerts.push(esc(result.raw.join('、'))+' 缺少部分复权价格，对应收益按原价计算。')
  return `${params(o,true)}
    ${alerts.length?note(alerts.join(' '),'warn'):''}
    ${comparison(result,o)}
    <section class="card lab-more">${segment('lab-section',sections,active,'section-toggle')}${details}</section>
    <div class="lab-bottom">
      <div class="actions">${btn('test-save','保存方案','primary','book')}${btn('run-csv','导出 CSV','outline','download')}${btn('reset-test','重置','link')}</div>
      <span class="hint">按历史数据模拟，未考虑滑点、税费或申赎限制。${btn('lab-help','计算口径','link')}</span>
    </div>`
}
function help(){
  openModal('回测口径',`<div class="prose">
    <h3>样本与调仓</h3><p>取所有正权重标的有价格的共同日期，按目标建仓。当前组合按类别检查偏差，自选组合按单只标的检查。单项绝对偏差严格超过阈值时整体归位。日历调仓发生在新周期首个共同交易日。</p>
    <p>基金除息优先使用公布收益率，场内优先用前复权价格，货基按万份收益复投，闲置现金不计息。按收盘价格和可分割份额模拟，调仓买卖两侧均计费，首次建仓、期末不计费。</p>
    <h3>对照与超额收益</h3><p>持有不动按相同的初始配置建仓，之后不调仓。选择价格指数时取实际点位，以共同首日为起点，超额收益率为两者累计收益率之差。真实基金和指数的分红口径可能不同。</p>
    <h3>回撤与修复</h3><p>回撤为相对区间内历史峰值的跌幅。修复时间从最大回撤谷底算到首次回到此前峰值，按自然日计。区间末回撤和最大回撤可不同。</p>
    <h3>年化与夏普</h3><p>按实际日数和 365 天折算年化收益，少于 30 天留空。日收益样本标准差乘 √252 为年化波动率，日均超额收益除以日波动率再乘 √252 为夏普比率。零波动时不计算夏普。</p>
    <h3>盈利概率</h3><p>把每个可用观察日作为起点，按模拟净值计算持有期收益。取满期当天或之后首个可用日，超过 14 天仍无数据则跳过。仅统计完整窗口，滚动样本彼此重叠。</p>
  </div>`,{size:'medium'})
}
setActions({
  'test-chart':id=>{S.testChart=id;after()},
  'lab-section':id=>{S.testSection=id;after()},
  'lab-help':help,'run-csv':exportRun
})
