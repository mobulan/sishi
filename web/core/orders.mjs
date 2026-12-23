// Pending fund trades are intents only. Only explicit confirmation creates
// a journal entry. Intraday quotes and manually entered marks never price one.
import {days,isCode,isDate,shift,today,weekday,validNum,round,units,sum,requireThat as check} from './base.mjs'
import {settlement,unitsBefore} from './ledger.mjs'
import {verifyUnits} from './validation.mjs'
import {buyFromAmount,confirmLegs} from './strategy.mjs'

export const pricingRules=[['before','15:00 前提交'],['after','15:00 及以后'],['exact','指定净值日']]
export const navFund=a=>a?.kind==='fund'&&!a.pending&&isCode(a.key)&&a.key.startsWith('f')
export const ruleAt=ms=>new Date(ms+8*3600000).getUTCHours()>=15?'after':'before'
export function firstPossible(d,rule){
  if(rule==='exact')return d
  let next=rule==='after'?shift(d,1):d
  while(!weekday(next))next=shift(next,1)
  return next
}
export function orderStatus(order,asset,series,asOf=today()){
  const {d,navRule='exact',amount,fee=0}=order
  if(!isDate(d))return {ready:false,reason:'请填写日期'}
  const earliest=firstPossible(d,navRule)
  const wait=reason=>({ready:false,earliest,reason})
  if(!navFund(asset))return wait('请先核对持仓类型或份额')
  if(!validNum(fee,0)||round(fee)!==fee)return wait('请核对手续费')
  if(order.type==='sell'){
    if(!validNum(order.qty,.000001)||units(order.qty)!==order.qty)return wait('请核对卖出份额')
  }else if(!validNum(amount,.01)||amount<=fee)return wait('请核对扣款金额和费用')
  if(earliest>asOf)return wait('等待净值日')
  if(series?.kind!=='fund'||series.key!==asset.key)return wait('等待正式净值')
  const points=series.points
  if(!Array.isArray(points))return wait('等待正式净值')
  // Published histories are ordered. Never substitute a prior day's mark or
  // the latest price for a missing receipt, even when confirming days later.
  let lo=0,hi=points.length
  while(lo<hi){
    const mid=(lo+hi)>>>1
    if(points[mid].d<earliest)lo=mid+1
    else hi=mid
  }
  const point=points[lo]
  if(!point||!isDate(point.d)||point.d>asOf||!validNum(point.p,.000001,1e8)||point.estimated)return wait('等待正式净值')
  if(point.d!==earliest){
    if(navRule==='exact')return wait('未找到指定日净值，请核对日期')
    if(!lo||days(earliest,point.d)>14)return wait('净值记录有缺口，请按平台指定净值日')
  }
  if(order.type==='sell'){
    const net=settlement({...order,price:point.p})
    const details={earliest,navDate:point.d,price:point.p,qty:order.qty,rolled:point.d!==earliest}
    if(!validNum(net,.01))return {...details,ready:false,reason:'请核对份额和手续费'}
    return {...details,ready:true,net}
  }
  const qty=buyFromAmount(asset,amount,point.p,fee).qty
  const details={earliest,navDate:point.d,price:point.p,rolled:point.d!==earliest}
  if(!qty)return {...details,ready:false,reason:'不足最小份额，请核对回单'}
  return {...details,ready:true,qty}
}

export function orderList(book,market,asOf=today()){
  if(!book)return []
  const assets=new Map(book.assets.map(a=>[a.id,a]))
  const standalone=[...(book.pendingBuys??[]),...(book.pendingSells??[])]
  const staged=(book.draft?.events??[]).filter(e=>['buy','sell'].includes(e.type)&&navFund(assets.get(e.asset)))
  return [...standalone,...staged].map(order=>{
    const asset=assets.get(order.asset)
    const status=orderStatus(order,asset,market[asset.key],asOf)
    return {order,asset,status,draft:!!order.batch}
  })
}

export function pendingKeys(book,market,asOf=today(),includeGaps=false){
  return new Set(orderList(book,market,asOf).filter(({asset,status})=>{
    if(status.navDate||!status.earliest||status.earliest>asOf)return false
    // A missing historical day surrounded by newer NAVs needs a receipt,
    // not a new background download of the same history every few minutes.
    const last=market[asset.key]?.points?.at(-1)
    return includeGaps||!last||last.estimated||last.d<status.earliest
  }).map(({asset})=>asset.key))
}

// Pending orders don't change the journal. Avoid offering the same units
// twice when preparing another redemption for this asset.
export function sellable(book,market,asset,d,exceptId){
  if(!isDate(d)||d<book.base)return 0
  const held=unitsBefore(book,market,asset,d>today()?today():d)
  const reserved=[...(book.pendingSells??[]),...(book.draft?.events??[])]
    .filter(e=>e.type==='sell'&&e.asset===asset&&e.id!==exceptId)
  return Math.max(0,units(held-sum(reserved.map(e=>e.qty))))
}
export function checkSale(book,market,order){
  const asset=book.assets.find(a=>a.id===order.asset)
  check(navFund(asset)&&validNum(order.qty,.000001)&&units(order.qty)===order.qty,'请输入有效卖出份额，最多六位小数')
  check(validNum(order.fee,0)&&round(order.fee)===order.fee,'手续费应为非负金额，最多两位小数')
  verifyUnits(asset,order.qty,sellable(book,market,order.asset,order.d,order.id),true)
}
export function stageOrder(book,order){
  const key=order.type==='sell'?'pendingSells':'pendingBuys'
  const orders=[...(book.pendingBuys??[]),...(book.pendingSells??[])]
  check(!orders.some(o=>o.id===order.id)&&!book.draft?.events.some(e=>e.id===order.id)&&!book.events.some(e=>e.id===order.id),'交易已保存，请勿重复操作')
  return {...book,[key]:[...(book[key]??[]),{...order}]}
}
export function changeOrder(book,id,changes){
  for(const key of ['pendingBuys','pendingSells']){
    const idx=book[key]?.findIndex(o=>o.id===id)??-1
    if(idx<0)continue
    const orders=book[key].slice()
    if(changes)orders[idx]={...orders[idx],...changes}
    else orders.splice(idx,1)
    return {...book,[key]:orders}
  }
  const original=book.draft?.events.find(e=>e.id===id&&['buy','sell'].includes(e.type))
  check(original,'这笔待办已处理或移除，请刷新')
  const events=changes?book.draft.events.map(e=>e.id===id?{...e,...changes}:e):book.draft.events.filter(e=>e.id!==id)
  const next={...book,draft:{...book.draft,events}}
  if(!events.length)delete next.draft
  return next
}
export function pricedOrder(order,status){
  check(status.ready,status.navDate?status.reason:'正式净值尚未公布')
  const {navRule,...event}=order
  return {...event,d:status.navDate,price:status.price,qty:status.qty,fee:order.fee||0}
}
export function confirmOrder(book,market,id,correction=null){
  const item=orderList(book,market).find(x=>x.order.id===id)
  check(item&&!book.events.some(e=>e.id===id),'这笔交易已处理，请刷新')
  const {order,status,draft}=item
  let event
  if(correction){
    const {d,price,qty,fee}=correction
    check(isDate(d)&&d<=today()&&validNum(price,.000001,1e8)&&validNum(qty,.000001)&&validNum(fee,0),'请填写有效回单')
    event=pricedOrder({...order,fee},{ready:true,navDate:d,price,qty})
  }else event=pricedOrder(order,status)
  if(event.type==='sell'){
    check(settlement(event)>0,'卖出后到账金额必须大于零')
    if(correction)checkSale(book,market,event)
  }
  if(draft)return confirmLegs(book,book.draft,[event])
  return {...changeOrder(book,id,null),events:[...book.events,event]}
}
