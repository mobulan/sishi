import {uid,requireThat as check} from '../web/core/base.mjs'
import {validate,validateSeries} from '../web/core/validation.mjs'
import {prices,search,minutes,quoteList} from './market.mjs'
import {restoreSeries} from '../web/core/quotes.mjs'

import {access,get,put} from '../web/storage.mjs'

function writeBook(data) {
  validate(data.book)
  return access('readwrite',(store,done,fail)=>{
    const req=store.get('book')
    req.onsuccess=()=>{
      const old=req.result
      if((old?.version??'empty')!==data.version){
        const err=new Error('其他窗口已保存新记录，请重新载入')
        err.status=409;return fail(err)
      }
      const versions=old?.versions||[]
      if(old) {
        const date=new Date(Date.now()+28800000).toISOString().replaceAll('-','').replace('T','-').replaceAll(':','').replace('.','-').slice(0,-1)+'-'+uid()
        store.put(old.book,'snapshot/'+date)
        versions.unshift(date)
        if(versions.length>30)store.delete('snapshot/'+versions.pop())
      }
      const version=uid()
      store.put({version,book:data.book,versions},'book')
      done({version})
    }
  })
}
async function series(key,mode) {
  const old=await get('quotes/'+key)
  if(mode==='cache'){
    check(old,'暂无缓存')
    return old
  }
  if(old && mode!=='refresh' && Date.now()-Date.parse(old.at)<1200000)return old
  try {
    const s=await prices(key,old)
    await put('quotes/'+key,s)
    return s
  }catch(e){
    if(old)return {...old,warning:'未获得更新，已保留缓存'}
    throw new Error('行情源暂时无法访问，稍后刷新或手动补价')
  }
}

export async function localAPI(path,body,signal) {
  const [route,query]=path.split('?'), q=new URLSearchParams(query)
  if(route==='book'){
    if(body)return writeBook(body)
    const value=await get('book')
    const version=value?.version||'empty'
    if(q.get('version')===version)return {version}
    return {book:value?.book||null,version,local:true,portable:true,app:SISHI_RELEASE}
  }
  if(route==='backups') {
    if(q.has('name'))return get('snapshot/'+q.get('name'))
    return (await get('book'))?.versions||[]
  }
  if(route==='series') {
    if(body) {
      const s=validateSeries(body,body.key)
      const old=await get('quotes/'+body.key)
      await put('quotes/'+s.key,validateSeries(restoreSeries(old,s),s.key))
      return true
    }
    return series(q.get('key'),q.get('mode'))
  }
  if(route==='search')return search(q.get('q'),signal)
  if(route==='minutes')return minutes(q.get('key'))
  if(route==='quotes')return quoteList(q.get('keys').split(','))
  throw new Error('此操作仅适用于电脑版')
}
