import {uid,requireThat as check} from '../web/core/base.mjs'
import {validate,validateSeries} from '../web/core/validation.mjs'
import {prices,search,minutes,quoteList} from './market.mjs'
import {restoreSeries} from '../web/core/quotes.mjs'

let database
function open() {
  return database??=new Promise((resolve,reject)=>{
    let request
    try{request=indexedDB.open('sishi.portfolio.v1',1)}
    catch{return reject(new Error('浏览器禁用了本地存储，请使用普通窗口或在电脑打开四时。请勿使用聊天应用的预览窗口。'))}
    request.onupgradeneeded=()=>request.result.createObjectStore('local')
    request.onsuccess=()=>resolve(request.result)
    request.onerror=()=>reject(new Error('当前浏览器不允许本地存储，请在普通浏览窗口或独立站点中打开'))
  })
}
async function access(mode,action) {
  const db=await open()
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('local',mode)
    let result
    tx.oncomplete=()=>resolve(result)
    tx.onabort=()=>reject(tx.error||new Error('浏览器存储写入失败，请导出备份并检查剩余空间'))
    const store=tx.objectStore('local')
    action(store,v=>{result=v},e=>{reject(e);tx.abort()})
  })
}
const get=k=>access('readonly',(store,done)=>{
  const req=store.get(k);req.onsuccess=()=>done(req.result)
})
const put=(k,v)=>access('readwrite',(store,done)=>{store.put(v,k);done(true)})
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
