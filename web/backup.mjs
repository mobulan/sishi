import {S,requestSeries} from './state.mjs'
import {replay} from './core/ledger.mjs'
import {restoreSeries,compatible} from './core/quotes.mjs'
import {validate,validateSeries} from './core/validation.mjs'

export function fullBackup() {
  const keys=S.book.assets.map(a=>a.key)
  const data={format:'sishi-1',createdAt:new Date().toISOString(),book:S.book,
    market:Object.fromEntries(Object.entries(S.market).filter(([key])=>keys.includes(key)))}
  return data
}

export async function prepareBackup(data) {
  const b=validate(data.book), market={}
  for(const a of b.assets) {
    if(a.kind==='manual')continue
    let local=S.market[a.key]
    if(!local)try{local=await requestSeries(a.key,'cache')}catch{/* Quote refresh after import. */}
    if(data.market?.[a.key]) {
      const s=validateSeries(data.market[a.key],a.key)
      if(!compatible(a,s))throw new Error(a.name+' 与备份行情类型不一致')
      market[a.key]=validateSeries(restoreSeries(local,s),a.key)
    } else if(local && compatible(a,local))market[a.key]=local
  }
  const summary=replay(b,market,{})
  return {book:b,market,summary}
}
