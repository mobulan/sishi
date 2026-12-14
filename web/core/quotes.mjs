import {weekday,validNum} from './base.mjs'

// Only this poll's primary replies suppress a fallback. Older values stay
// visible with their original timestamps and should never freeze subsequent polls.
export function needsFallback(a,nav,reply,clock,last=0) {
  const {d,t,ms,force}=clock
  return weekday(d) && t>='09:30' && a.kind==='fund' && !a.pending &&
    nav?.d<d && reply?.d!==d && (force || ms-last>=180000)
}
export function mergeQuote(old,quote) {
  if(!quote||!validNum(quote.p,0.000001,1e8)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(quote.t))return old
  if(old && (old.d>quote.d || old.d===quote.d && old.t>quote.t))return old
  return quote
}
export function compatible(a,s) {
  return a.pending || a.kind===s.kind
}

// Match the desktop restore rule. A newer cache wins on the same day, but a
// restored archive may contain older dates no longer provided by a website.
export function restoreSeries(current,incoming) {
  if(!current)return {...incoming,at:'',warning:''}
  if(current.kind!==incoming.kind || current.key!==incoming.key)
    throw new Error('备份与本地行情类型不一致，请核对市场和基金类型')
  const points=new Map(incoming.points.map(p=>[p.d,p]))
  for(const p of current.points)points.set(p.d,p)
  return {...current,points:[...points.values()].sort((a,b)=>a.d.localeCompare(b.d))}
}
