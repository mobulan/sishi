import {days, sum, weekday, requireThat as check, validNum, round, monthShift, isIndex} from './base.mjs'

export function deviation(values) {
  if(values.length<2) return null
  const mean=sum(values)/values.length
  return Math.sqrt(sum(values.map(x=>(x-mean)**2))/(values.length-1))
}
export function pearson(xs,ys) {
  if(xs.length!==ys.length || xs.length<3) return null
  const xm=sum(xs)/xs.length, ym=sum(ys)/ys.length
  let xy=0, xx=0, yy=0
  for(let i=0;i<xs.length;i++) {
    const x=xs[i]-xm,y=ys[i]-ym
    xy+=x*y; xx+=x*x; yy+=y*y
  }
  return xx*yy>1e-40?Math.max(-1,Math.min(1,xy/Math.sqrt(xx*yy))):null
}
// Category basis changes include transfers between categories as well as
// external flows. A transferred holding enters at market value, not book cost.
export function categoryReturns(rows) {
  const factors=[]
  return rows.map((row,n)=>{
    const prev=rows[n-1]
    const rates=row.v.map((value,i)=>{
      const opening=prev?.v[i]??0
      if(!opening&&!value&&factors[i]==null)return null
      factors[i]??=1
      if(prev){
        const flow=round(row.b[i]-(prev.b[i]??0)+(row.transferGains?.[i]??0))
        const gain=round(value-opening-flow)
        // On first purchase there is no previous balance to charge fees to.
        const base=opening||flow
        if(base>0)factors[i]*=1+gain/base
      }
      return factors[i]-1
    })
    return {d:row.d,estimated:row.estimated,rates}
  })
}

export function measure(rows, rf=0) {
  if(!rows.length) return {n:0,growth:null,annual:null,vol:null,sharpe:null,maxDD:null}
  const first=rows[0], last=rows.at(-1), interval=days(first.d,last.d)
  const growth=first.nav>0 && interval>0?last.nav/first.nav-1:null
  let peak=first.nav, peakDate=first.d, maxDD=0, from=null, to=null
  let prev=first.nav
  const returns=[]
  for(const r of rows.slice(1)) {
    if(r.nav>=peak){peak=r.nav;peakDate=r.d}
    const dd=peak>0?r.nav/peak-1:0
    if(dd<maxDD){maxDD=dd;from=peakDate;to=r.d}
    if(r.observed===false || r.estimated)continue
    if(prev>0)returns.push(r.nav/prev-1)
    prev=r.nav
  }
  const n=returns.length
  const sd=deviation(returns)
  const vol=sd===null?null:sd*Math.sqrt(252)
  const dailyRf=(1+rf)**(1/252)-1
  const sharpe=sd>1e-12?(sum(returns)/n-dailyRf)/sd*Math.sqrt(252):null
  const annual=growth!=null && interval>=30?(1+growth)**(365/interval)-1:null
  const high=from?rows.find(r=>r.d===from).nav:null
  const recovered=to?rows.find(r=>r.d>to && r.nav>=high*(1-1e-12))?.d:null
  return {n,growth,annual:Number.isFinite(annual)?annual:null,vol,sharpe,maxDD:interval>0?maxDD:null,from,to,
    recovered:recovered||null,repairDays:recovered?days(to,recovered):null}
}

// Overlapping calendar holding periods. Use the first observation on or after
// maturity, but don't treat a long data gap as another holding period.
export function rollingReturns(rows, periods=[1,3,6,12,24,36]) {
  return periods.map(months=>{
    let n=0,wins=0,total=0,best=-Infinity,worst=Infinity,j=0
    for(const entry of rows){
      const due=monthShift(entry.d,months)
      while(j<rows.length && rows[j].d<due)j++
      if(j===rows.length)break
      if(!(entry.nav>0) || days(due,rows[j].d)>14)continue
      const change=rows[j].nav/entry.nav-1
      if(!Number.isFinite(change))continue
      n++;total+=change
      if(change>1e-12)wins++
      best=Math.max(best,change);worst=Math.min(worst,change)
    }
    return {months,n,wins,average:n?total/n:null,probability:n?wins/n:null,best:n?best:null,worst:n?worst:null}
  })
}

// Actual/365 annual money-weighted return. Ambiguous sign changes in the NPV
// search are reported as unavailable instead of presenting an arbitrary root.
export function moneyWeighted(rows) {
  if(rows.length<2 || days(rows[0].d,rows.at(-1).d)<30)return null
  const flows=[]
  rows.forEach((r,i)=>{
    const v=(i===0?-r.total:-r.flow)+(i===rows.length-1?r.total:0)
    if(v)flows.push([days(rows[0].d,r.d)/365,v])
  })
  if(!flows.some(f=>f[1]>0)||!flows.some(f=>f[1]<0))return null
  const f=x=>flows.reduce((s,[t,v])=>s+v*Math.exp(-x*t),0)
  const roots=[]
  let left=-12, low=f(left)
  for(let i=1;i<=240;i++) {
    let right=i/10-12, high=f(right)
    if(low===0) roots.push(left)
    if(low*high<0) {
      let a=left,b=right
      for(let k=0;k<65;k++) {
        const mid=(a+b)/2
        if(f(mid)*low>0) a=mid
        else b=mid
      }
      roots.push((a+b)/2)
    }
    left=right;low=high
  }
  return roots.length===1 ? Math.expm1(roots[0]) : null
}

export function monthly(rows) {
  const table=new Map()
  let prev=null
  for(const r of rows) {
    const month=r.d.slice(0,7)
    if(!table.has(month))table.set(month,{month,begin:prev?.nav??r.nav,pnl:0,flow:0})
    const row=table.get(month)
    if(prev){row.pnl=round(row.pnl+r.pnl);row.flow=round(row.flow+r.flow)}
    row.growth=row.begin>0?r.nav/row.begin-1:null
    row.total=r.total
    prev=r
  }
  return [...table.values()]
}

export function assetSeries(book, market, a) {
  const series=market[a.key]
  const merged=new Map((series?.points??[]).map(p=>[p.d,p]))
  for(const p of book.prices)if(p.asset===a.id)merged.set(p.d,p)
  const rows=[...merged.values()].sort((a,b)=>a.d.localeCompare(b.d))
  const prices=new Map()
  let prev, value=1, raw=false
  for(const row of rows) {
    if(prev) {
      if(a.kind==='money')value*=1+(row.i??0)/10000
      else if(row.r!=null && row.e)value*=1+row.r
      else if(row.a && prev.a)value*=row.a/prev.a
      else {
        if(a.kind==='etf' || a.kind==='stock')raw=true
        value*=row.p/prev.p
      }
    }
    if(a.kind!=='money'||weekday(row.d))prices.set(row.d,value)
    prev=row
  }
  return {a,prices,raw}
}
export function commonDates(sources,start='',end='9999-01-01') {
  if(!sources.length)return []
  const smallest=sources.reduce((a,b)=>a.prices.size<b.prices.size?a:b)
  return [...smallest.prices.keys()].filter(d=>d>=start&&d<=end&&sources.every(s=>s.prices.has(d)))
}

export function correlations(book,market,start,end,assets=book.assets) {
  const histories=assets.map(a=>assetSeries(book,market,a))
  const result=histories.map(()=>[])
  for(let i=0;i<histories.length;i++) {
    for(let j=0;j<=i;j++) {
      const h1=histories[i],h2=histories[j]
      const ds=commonDates([h1,h2],start,end)
      const returns=s=>ds.slice(1).map((d,k)=>s.prices.get(d)/s.prices.get(ds[k])-1)
      const r=pearson(returns(h1),returns(h2))
      result[i][j]=result[j][i]={r,n:Math.max(0,ds.length-1)}
    }
  }
  return result
}

function boundary(date,rule) {
  if(rule==='year')return date.slice(0,4)
  if(rule==='quarter')return date.slice(0,4)+'Q'+Math.ceil(+date.slice(5,7)/3)
  return date.slice(0,7)
}
function resetWeights(positions,parts,fee) {
  const total=sum(positions)
  let cost=0, turnover=0
  // Fees apply on both traded legs. A synthetic idle-cash leg has no commission.
  for(let i=0;i<12;i++) {
    turnover=sum(parts.map((x,k)=>x.idle?0:Math.abs((total-cost)*x.w-positions[k])))
    const next=fee*turnover
    if(Math.abs(cost-next)<1e-10)break
    cost=next
  }
  return {cost,turnover,positions:parts.map(x=>(total-cost)*x.w)}
}
export function simulate(book,market,options={}) {
  const {start,end,rule='threshold',threshold=book.threshold,capital=100000,
    bps=0,targets=book.groups.map(g=>g.target),rf=book.rf,reference='hold'}=options
  check(validNum(rf,-.5,1),'无风险利率无效')
  check(['threshold','month','quarter','year','none'].includes(rule),'回测规则无效')
  check(validNum(capital,1,1e10) && validNum(bps,0,1000) && validNum(threshold,0,1),'初始资金、交易费率或阈值无效')
  check(targets.length===book.groups.length && targets.every(t=>validNum(t,0,1)) &&
    Math.abs(sum(targets)-1)<1e-8,'回测权重合计须为 100%')
  const parts=[]
  book.groups.forEach((g,i)=>{
    if(!targets[i]) return
    const assets=book.assets.filter(a=>a.group===g.id && a.weight>0)
    if(!assets.length && g.id===book.cashGroup) {
      parts.push({index:i,w:targets[i],idle:true})
      return
    }
    check(assets.length,g.name+' 缺少回测标的，可添加标的或调低该类别权重至 0')
    const denom=sum(assets.map(a=>a.weight))
    for(const a of assets) {
      const hist=assetSeries(book,market,a)
      check(hist.prices.size>=2,a.name+' 历史数据不足，请刷新行情或调整权重')
      parts.push({...hist,index:i,w:targets[i]*a.weight/denom})
    }
  })
  const sessions=commonDates(parts.filter(p=>!p.idle),start,end)
  check(sessions.length>=3,'共同交易日期不足 3 天，请扩大区间或补齐历史价格')
  let ds=sessions,levels=null
  if(reference!=='hold'){
    const index=market[reference]
    check(isIndex(reference)&&index?.key===reference&&index.kind==='index','未取得所选指数行情，请刷新或改用持有不动')
    levels=new Map(index.points.map(p=>[p.d,p.p]))
    const joint=sessions.filter(d=>levels.has(d))
    check(joint.length>=3,'组合与指数的共同交易日期不足 3 天，请扩大区间或更换对照')
    // Clip endpoints only. An index gap must never suppress a portfolio rebalance.
    ds=sessions.slice(sessions.indexOf(joint[0]),sessions.indexOf(joint.at(-1))+1)
  }
  const base=parts.map(p=>capital*p.w)
  let positions=base.slice(), fees=0, turnover=0
  const rows=[],trades=[],pnl=parts.map(()=>0)
  for(const [i,d] of ds.entries()) {
    const ratio=(p,ref)=>p.idle?1:p.prices.get(d)/p.prices.get(ref)
    const benchmark=sum(parts.map((p,k)=>base[k]*ratio(p,ds[0])))/capital
    if(i>0) {
      positions=positions.map((v,k)=>{
        const next=v*ratio(parts[k],ds[i-1])
        check(Number.isFinite(next)&&next>=0,'历史价格异常，无法继续回测')
        pnl[k]+=next-v
        return next
      })
      const values=targets.map(()=>0),total=sum(positions)
      parts.forEach((p,k)=>values[p.index]+=positions[k])
      check(total>0,'组合模拟净值已归零，无法继续回测')
      const drift=Math.max(...values.map((v,k)=>Math.abs(v/total-targets[k])))
      const trigger=rule==='threshold'?drift-threshold>1e-10 : rule!=='none' && boundary(d,rule)!==boundary(ds[i-1],rule)
      if(trigger) {
        const reset=resetWeights(positions,parts,bps/10000)
        if(reset.turnover>1e-8) {
          turnover+=reset.turnover
          fees+=reset.cost
          trades.push({d,cost:reset.cost,turnover:reset.turnover,drift})
          positions=reset.positions
        }
      }
    }
    const total=sum(positions)
    rows.push({d,total,nav:total/capital,benchmark})
  }
  const final=rows.at(-1).total
  const attribution=parts.map((p,k)=>({
    asset:p.a?.id??null,name:p.a?.name||'闲置现金',key:p.a?.key??'',kind:p.a?.kind??'cash',
    start:p.w,end:positions[k]/final,growth:p.idle?0:p.prices.get(ds.at(-1))/p.prices.get(ds[0])-1,
    contribution:pnl[k]/capital,pnl:pnl[k]
  }))
  let high=0,highRef=0
  const comparison=[]
  for(const row of rows) {
    if(levels&&!levels.has(row.d))continue
    const ref=levels?levels.get(row.d)/levels.get(ds[0]):row.benchmark
    high=Math.max(high,row.nav);highRef=Math.max(highRef,ref)
    comparison.push({d:row.d,nav:row.nav,ref,dd:row.nav/high-1,refDD:ref/highRef-1})
  }
  const stats=measure(rows,rf)
  const compared=levels?measure(comparison,rf):stats
  const referenceStats=measure(comparison.map(r=>({d:r.d,nav:r.ref})),rf)
  return {rows,fees,turnover,trades,stats,attribution,comparison,compared,referenceStats,
    clipped:ds.length!==sessions.length,
    hold:measure(rows.map(r=>({d:r.d,nav:r.benchmark})),rf),
    raw:parts.filter(p=>p.raw).map(p=>p.a.name)}
}
