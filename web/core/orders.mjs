// Pending subscriptions are intents only. Only explicit confirmation creates
// a journal entry. Intraday quotes and manually entered marks never price one.
import {days,isCode,isDate,shift,today,weekday,validNum,requireThat as check} from './base.mjs'
import {buyFromAmount,confirmLegs} from './strategy.mjs'

export const pricingRules=[['before','15:00 前提交'],['after','15:00 及以后'],['exact','指定净值日']]
export const fundBuy=a=>a?.kind==='fund'&&!a.pending&&isCode(a.key)&&a.key.startsWith('f')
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
  if(!fundBuy(asset))return wait('请先核对持仓类型或份额')
  if(!validNum(amount,.01)||!validNum(fee,0)||amount<=fee)return wait('请核对扣款金额和费用')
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
  const qty=buyFromAmount(asset,amount,point.p,fee).qty
  if(!qty)return wait('不足最小份额，请核对回单')
  return {ready:true,earliest,navDate:point.d,price:point.p,qty,rolled:point.d!==earliest}
}

export function orderList(book,market,asOf=today()){
  if(!book)return []
  const assets=new Map(book.assets.map(a=>[a.id,a]))
  const standalone=book.pendingBuys??[]
  const staged=(book.draft?.events??[]).filter(e=>e.type==='buy'&&fundBuy(assets.get(e.asset)))
  return [...standalone,...staged].map(order=>{
    const asset=assets.get(order.asset)
    const status=orderStatus(order,asset,market[asset.key],asOf)
    return {order,asset,status,draft:!!order.batch}
  })
}

export function pendingKeys(book,market,asOf=today(),includeGaps=false){
  return new Set(orderList(book,market,asOf).filter(({asset,status})=>{
    if(status.ready||!status.earliest||status.earliest>asOf)return false
    // A missing historical day surrounded by newer NAVs needs a receipt,
    // not a new background download of the same history every few minutes.
    const last=market[asset.key]?.points?.at(-1)
    return includeGaps||!last||last.estimated||last.d<status.earliest
  }).map(({asset})=>asset.key))
}

export function stageOrder(book,order){
  const orders=book.pendingBuys??[]
  check(!orders.some(o=>o.id===order.id)&&!book.draft?.events.some(e=>e.id===order.id)&&!book.events.some(e=>e.id===order.id),'买入已保存，请勿重复操作')
  return {...book,pendingBuys:[...orders,{...order}]}
}
export function changeOrder(book,id,changes){
  const idx=book.pendingBuys?.findIndex(o=>o.id===id)??-1
  if(idx>=0){
    const orders=book.pendingBuys.slice()
    if(changes)orders[idx]={...orders[idx],...changes}
    else orders.splice(idx,1)
    return {...book,pendingBuys:orders}
  }
  const original=book.draft?.events.find(e=>e.id===id&&e.type==='buy')
  check(original,'这笔待办已处理或移除，请刷新')
  const events=changes?book.draft.events.map(e=>e.id===id?{...e,...changes}:e):book.draft.events.filter(e=>e.id!==id)
  const next={...book,draft:{...book.draft,events}}
  if(!events.length)delete next.draft
  return next
}
export function pricedBuy(order,status){
  check(status.ready,'正式净值尚未公布')
  const {navRule,...event}=order
  return {...event,type:'buy',d:status.navDate,price:status.price,qty:status.qty,fee:order.fee||0}
}
export function confirmOrder(book,market,id,correction=null){
  const item=orderList(book,market).find(x=>x.order.id===id)
  check(item&&!book.events.some(e=>e.id===id),'这笔买入已处理，请刷新')
  const {order,status,draft}=item
  let event
  if(correction){
    const {d,price,qty,fee}=correction
    check(isDate(d)&&d<=today()&&validNum(price,.000001,1e8)&&validNum(qty,.000001)&&validNum(fee,0),'请填写有效回单')
    event=pricedBuy({...order,fee},{ready:true,navDate:d,price,qty})
  }else event=pricedBuy(order,status)
  if(draft)return confirmLegs(book,book.draft,[event])
  return {...changeOrder(book,id,null),events:[...book.events,event]}
}
