import {exchange, requireThat as check, round, sum, today, units, validNum, weekday} from './base.mjs'
import {validate, verifyUnits} from './validation.mjs'

// Buy amount is the total debit, including fees. A sale is entered in units.
// The cash leg of an external trade is bundled with the trade, never booked twice.
export function settlement(e) {
  if(e.type==='buy') return -e.amount
  if(e.type==='sell') return round(round(e.qty*e.price) - (e.fee??0))
  if(['dividend','interest','deposit'].includes(e.type)) return e.amount
  if(e.type==='withdraw') return -e.amount
  return 0
}
export function external(e) {
  if(e.type==='transfer')return e.amount
  const cash=settlement(e)
  if(e.type==='withdraw'||e.type==='deposit') return cash
  return e.outside && ['buy','sell','dividend'].includes(e.type) ? -cash : 0
}
// Remaining cost is independent of net investment. A snapshot alone cannot
// separate prior sale proceeds into returned cost and realized gains.
function addCost(a,cost,net) {
  if(cost==null)a.estimatedCost=true
  const added=cost??(net>0?net:null)
  a.holdingCost=a.holdingCost==null||added==null?null:round(a.holdingCost+added,8)
}
function resetCost(a){
  a.holdingCost=0
  a.estimatedCost=false
}
function transact(state,e) {
  if(e.type==='skip') return
  const cash=settlement(e), flow=external(e)
  const a=state.byId.get(e.asset)
  if(e.type==='transfer') {
    check(!a.pending,'请先核对期初份额')
    check(!exchange(a) || Number.isInteger(e.qty),'场内份额应为整数')
    check(a.kind!=='money' || e.price===1,'货币基金面值应为 1')
    if(a.markDate<e.d || !a.price || (a.source==='期初'&&!a.qty)){a.price=e.price;a.markDate=e.d;a.source='转入单价'}
    a.qty=units(a.qty+e.qty)
    if(a.kind==='fund')addCost(a,e.holdingCost,e.amount)
    a.basis=round(a.basis+e.amount,8)
    state.capital=round(state.capital+e.amount,8)
    // Existing gains belong to the time before this holding joined the book.
    const transferred=round(e.qty*e.price)
    a.flow=round(a.flow+transferred)
    const i=state.indexes.get(a.group)
    state.transferGains??=[]
    state.transferGains[i]=round((state.transferGains[i]||0)+transferred-e.amount,8)
    state.transferred=round(state.transferred+transferred-e.amount)
    return
  }
  const buying=e.type==='buy'
  if (buying || e.type==='sell') {
    const fee=e.fee??0
    verifyUnits(a,e.qty,a.qty,!buying)
    check(a.kind!=='money' || e.price===1,'货币基金的成交价应为 1')
    if(buying) {
      check(e.amount>=a.min && e.amount>fee, a.name+' 未达到起购金额或手续费高于扣款')
      // Allow the small discrepancy caused by an off-exchange confirmation rounded to a share step.
      const tolerance=exchange(a) ? 0.0051 : Math.max(0.011, e.price*a.step+0.0051)
      check(Math.abs(round(e.qty*e.price)+fee-e.amount)<=tolerance,'金额、份额、价格与费用不匹配，请按成交回单核对')
    } else check(cash>0,'卖出后到账金额必须大于零')
    check(validNum(cash),'交易金额超出范围')
    if(a.markDate<e.d || !a.price || (a.source==='期初'&&!a.qty)) {
      a.price=e.price
      a.markDate=e.d
      a.source='成交价'
    }
    const before=a.qty
    a.qty=units(a.qty+(buying?1:-1)*e.qty)
    if(a.kind==='fund'){
      if(buying)addCost(a,e.amount)
      else if(!a.qty)resetCost(a)
      else if(a.holdingCost!=null)a.holdingCost=round(a.holdingCost*a.qty/before,8)
    }
    a.basis=round(a.basis-cash,8)
  } else if(e.type==='dividend') {
    a.basis=round(a.basis-cash,8)
  } else if(['adjust','reinvest'].includes(e.type)) {
    check(!a.pending,'请先核对期初份额')
    if(exchange(a)) check(Number.isInteger(e.qty),'场内份额应为整数')
    if(e.type==='reinvest') check(a.qty>0,'无持仓时不能记录红利再投')
    // A checked end-of-day balance includes that day's distributions and trades.
    // Only the difference from the replayed position is a correction.
    if(e.balanceCheck){
      a.income=round(a.income+e.qty-a.qty)
      a.checkedBalance={d:e.d,qty:e.qty,income:0}
    }
    a.qty=units(e.type==='adjust' ? e.qty : a.qty+e.qty)
    if(a.kind==='fund'&&!a.qty)resetCost(a)
    check(!a.qty||a.price>0,'请先补充该日或更早的有效价格')
  }
  state.cash=round(state.cash+cash+(e.outside && !['deposit','withdraw','interest'].includes(e.type)?flow:0))
  check(state.cash>=0, e.d+' 可用余额不足，还差 '+(-state.cash).toFixed(2)+' 元。请先存入或选择外部资金。')
  state.capital=round(state.capital+flow,8)
  if(a) a.flow=round(a.flow-cash)
}
function position(a,base) {
  const pos={...a, markDate:a.price?base:'', source:a.pending?'待核对':'期初',
    checkedBalance:null,
    flow:0, value:0, pnl:0, income:0, lastIncome:'', prevValue:0, prevPrice:null,
    reported:null, published:'', notifications:[]}
  if(a.kind==='fund'){
    resetCost(pos)
    if(a.qty)addCost(pos,a.holdingCost,a.basis)
  }
  return pos
}
function processMark(a,p,d,base) {
  if (a.pending) return
  if(a.kind==='money') {
    if(a.qty>0 && d>base) {
      const earned=round(a.qty*(p.i??0)/10000)
      a.qty=units(a.qty+earned)
      a.income=round(a.income+earned)
      if(a.checkedBalance)a.checkedBalance.income=round(a.checkedBalance.income+earned)
    }
    a.lastIncome=d
    a.rate=p.i??0
  }
  if(d<base && a.markDate>=base) return
  if(p.e && d>base && a.qty>0) a.notifications.push({d,text:p.e})
  if(a.published!==d) a.prevPrice=a.reported
  a.price=a.kind==='money'?1:p.p
  a.markDate=d
  a.source=p.manual?'手动报价':a.kind==='money'?'万份收益':exchange(a)?'收盘价':'单位净值'
  a.reported=a.price
  a.published=d
}
export function liveFor(a, quote, end) {
  return !a.pending && a.kind!=='money' && quote && quote.d===end &&
    validNum(quote.p,0.000001,1e8) && quote.d>a.published && quote.d>=a.markDate
}
function applyQuote(a,q,end) {
  if(!liveFor(a,q,end)) return
  a.quote=q
  a.source=exchange(a)?'市场报价':'盘中估算'
  a.prevPrice=q.prev||a.reported
  a.price=q.p
  a.markDate=q.d
}
function addRow(rows,r) {
  const prev=rows.at(-1)
  r.profit=round(r.total-r.capital)
  r.flow=prev?round(r.capital-prev.capital+(r.preGain||0)):r.capital
  r.pnl=prev?round(r.total-prev.total-r.flow):0
  r.change=prev?.total>0 ? r.pnl/prev.total : null
  r.nav=(prev?.nav??1)*(1+(r.change??0))
  r.peak=Math.max(prev?.peak??1,r.nav)
  r.dd=r.peak>0?r.nav/r.peak-1:0
  rows.push(r)
}
function buckets(book) {
  const positions=book.assets.map(a=>position(a,book.base))
  return {
    assets:positions, byId:new Map(positions.map(a=>[a.id,a])),
    indexes:new Map(book.groups.map((g,i)=>[g.id,i])),
    cash:book.cash, capital:round(book.cash+sum(positions.map(a=>a.basis)),8)
  }
}
function tick(state,book,d) {
  const v=book.groups.map(()=>0), b=book.groups.map(()=>0)
  for(const a of state.assets) {
    const i=state.indexes.get(a.group)
    const original=a.pending || (d===book.base && book.archive.length && a.opening!=null)
    a.value=round(original ? a.opening : a.qty*a.price)
    a.pnl=round(a.value-a.prevValue-a.flow)
    a.profit=round(a.value-a.basis)
    a.change=a.kind==='money' ? (a.rate==null?null:a.rate/10000) : a.prevPrice>0 ? a.price/a.prevPrice-1 : null
    v[i]=round(v[i]+a.value)
    b[i]+=a.basis
  }
  const ci=state.indexes.get(book.cashGroup)
  v[ci]=round(v[ci]+state.cash)
  b[ci]+=state.capital-sum(b)
  return {d,v,b,total:round(sum(v)),capital:state.capital}
}
function agenda(book, state, market, end) {
  const calendar=new Map()
  function day(d) {
    if(!calendar.has(d))calendar.set(d,{marks:new Map(),events:[]})
    return calendar.get(d)
  }
  day(book.base)
  day(end)
  for(const a of state.assets) {
    const series=market[a.key]
    if(!series || a.pending) continue
    check((a.kind==='money')===(series.kind==='money'), a.name+' 与行情类型不符，请核对货币基金或普通基金类型')
    let early=null, before=null
    for(const p of series.points) {
      if(p.d>end) break
      if(p.d<book.base){before=early;early=p;continue}
      day(p.d).marks.set(a.id,p)
    }
    if(early) {
      if(a.markDate===book.base) {
        // A typed opening price (often yesterday's NAV) is not evidence that
        // today's NAV has been published. Track the source date independently.
        a.reported=early.p
        a.published=early.d
        a.prevPrice=before?.p??null
        if(a.kind==='money'){a.lastIncome=early.d;a.rate=early.i??0}
      }
      else {
        if(before) processMark(a,before,before.d,book.base)
        processMark(a,early,early.d,book.base)
      }
    }
  }
  for(const p of book.prices) {
    const a=state.byId.get(p.asset)
    if(p.d<book.base) {
      if(!a.markDate || a.markDate<=p.d)processMark(a,{...p,manual:true},p.d,book.base)
    } else day(p.d).marks.set(p.asset,{...p,manual:true})
  }
  for(const e of book.events) if(e.type!=='skip') day(e.d).events.push(e)
  return [...calendar.keys()].sort().map(d=>[d,calendar.get(d)])
}

// A draft and later receipts cannot change the quantity available on a
// historical sale date. Same-day events keep their original ledger order.
export function unitsBefore(book,market,assetId,d,editingID){
  if(!d || d<book.base)return 0
  const index=editingID?book.events.findIndex(e=>e.id===editingID):Infinity
  const snapshot={...book,draft:undefined,pendingBuys:undefined,pendingSells:undefined,
    events:book.events.filter((e,i)=>e.id!==editingID&&(e.d<d||e.d===d&&i<index)),
    prices:book.prices.filter(p=>p.d<=d)}
  return replay(snapshot,market,{},d).assets.find(x=>x.id===assetId)?.qty??0
}

// Day-end accounting. Dates with only a money-fund distribution accrue income,
// while risk analytics fold non-trading days into the next observed trading day.
export function replay(book,market={},quotes={},end=today()) {
  validate(book,end)
  const state=buckets(book), rows=[]
  for(const r of book.archive) {
    if(r.d===book.base)break
    addRow(rows,{...r,archived:true,observed:weekday(r.d)})
  }
  let todayMarked=false
  for(const [d,slot] of agenda(book,state,market,end)) {
    state.transferred=0
    state.transferGains=null
    let observed=false, effective=false, estimated=false
    for(const a of state.assets) {
      const i=state.indexes.get(a.group)
      const openingSnap=d===book.base && book.archive.length && rows.length && a.opening!=null
      a.prevValue=(openingSnap ? rows.at(-1).v[i] : a.value) || 0
      a.flow=openingSnap ? a.basis-rows.at(-1).b[i] : 0
      a.quote=null
      const mark=slot.marks.get(a.id)
      if(mark){
        if(a.qty>0) { effective=true; if(a.kind!=='money')observed=true }
        processMark(a,mark,d,book.base)
      }
      if(d===end && !(d===book.base && book.archive.length)) {
        applyQuote(a,quotes[a.key],end)
        if(a.quote && a.qty>0){observed=true;effective=true}
      }
    }
    for(const e of slot.events) transact(state,e)
    if(d===end)estimated=state.assets.some(a=>a.qty>0 && a.quote)
    if(!effective && !slot.events.length && d!==end && d!==book.base) continue
    const row=tick(state,book,d)
    if(d===book.base && !book.archive.length)for(const a of state.assets)a.pnl=0
    row.preGain=state.transferred
    if(state.transferGains)row.transferGains=state.transferGains
    row.estimated=estimated
    row.observed=observed || (weekday(d) && (d===book.base || slot.events.length>0 ||
      effective && !state.assets.some(a=>a.qty>0 && a.kind!=='money')))
    row.archived=d===book.base && !!book.archive.length
    if(d===end)todayMarked=effective || slot.events.length>0 || row.archived
    addRow(rows,row)
  }
  const current=rows.at(-1), total=current.total
  const groups=book.groups.map((g,i)=>{
    const value=current.v[i],basis=current.b[i],ratio=total>0?value/total:0
    const diff=total>0?ratio-g.target:0
    return {...g,value,basis,ratio,diff,triggered:Math.abs(diff)-book.threshold>1e-10,
      gap:round(total*g.target-value),assets:state.assets.filter(a=>a.group===g.id)}
  })
  const theta=sum(groups.map(g=>Math.abs(g.diff)))
  for(const a of state.assets){
    if(a.kind==='fund'){
      const cost=a.holdingCost==null?null:round(a.holdingCost)
      a.holdingProfit=!a.pending&&a.qty&&cost!=null?round(a.value-cost):null
      a.holdingRate=a.holdingProfit!=null&&cost>0?a.holdingProfit/cost:null
    }
    a.notifications=a.notifications.filter(n=>!book.events.some(e=>e.asset===a.id && e.d===n.d &&
      ['dividend','reinvest','adjust'].includes(e.type)))
  }
  return {groups,assets:state.assets,rows,current,total,capital:current.capital,cash:state.cash,
    profit:current.profit,rate:current.capital>0?current.profit/current.capital:null,theta,
    boundary:round(total*theta,8),triggered:groups.filter(g=>g.triggered),todayMarked}
}
