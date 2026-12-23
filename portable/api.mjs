import {uid,requireThat as check} from '../web/core/base.mjs'
import {validate,validateSeries} from '../web/core/validation.mjs'
import {prices,search,minutes,quoteList} from './market.mjs'
import {restoreSeries} from '../web/core/quotes.mjs'

import {access,get,put} from '../web/storage.mjs'

// Keep the original IndexedDB keys intact. Book and snapshot keys are
// scoped together, while public market data remains reusable across books.
function listBooks(){
  return access('readonly',(store,done)=>{
    const list=[]
    const req=store.openCursor(IDBKeyRange.bound('book','book/\uffff'))
    req.onsuccess=()=>{
      const cursor=req.result
      if(!cursor)return done(list)
      if(cursor.key==='book'||cursor.key.startsWith('book/')){
        const {name,base}=cursor.value.book
        list.push({id:cursor.key.slice(5),name,base})
      }
      cursor.continue()
    }
  })
}
function writeBook(data,id,create=false) {
  const key=id?'book/'+id:'book'
  const prefix=id?'books/'+id+'/snapshot/':'snapshot/'

  validate(data.book)
  return access('readwrite',(store,done,fail)=>{
    const req=store.get(key)
    req.onsuccess=()=>{
      const old=req.result
      if(create?old:(!old&&id)||(old?.version??'empty')!==data.version){
        const err=new Error('其他窗口已保存新记录，请重新载入')
        err.status=409;return fail(err)
      }
      const versions=old?.versions||[]
      if(old) {
        const date=new Date(Date.now()+28800000).toISOString().replaceAll('-','').replace('T','-').replaceAll(':','').replace('.','-').slice(0,-1)+'-'+uid()
        store.put(old.book,prefix+date)
        versions.unshift(date)
        if(versions.length>30)store.delete(prefix+versions.pop())
      }
      const version=uid()
      store.put({version,book:data.book,versions},key)
      done({version,id})
    }
  })
}
function deleteBook(id) {
  check(!id||/^s[a-z0-9]+$/.test(id),'无效的账本编号')
  const key=id?'book/'+id:'book'
  const prefix=id?'books/'+id+'/snapshot/':'snapshot/'
  return access('readwrite',(store,done,fail)=>{
    const found=[]
    const scan=store.openCursor(IDBKeyRange.bound('book','book/\uffff'))
    scan.onsuccess=()=>{
      const cursor=scan.result
      if(cursor){
        if(cursor.key==='book'||cursor.key.startsWith('book/'))found.push(cursor.key)
        cursor.continue()
        return
      }
      if(!found.includes(key))return fail(Object.assign(new Error('找不到该账本'),{status:404}))
      if(found.length<=1)return fail(Object.assign(new Error('至少需保留一本账本'),{status:400}))
      store.delete(key)
      const snaps=store.openCursor(IDBKeyRange.bound(prefix,prefix+'\uffff'))
      snaps.onsuccess=()=>{
        const c=snaps.result
        if(!c)return done({deleted:id})
        c.delete()
        c.continue()
      }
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

export async function localAPI(path,body,signal,id='') {
  const [route,query]=path.split('?'), q=new URLSearchParams(query)
  check(!id||/^s[a-z0-9]+$/.test(id),'无效的账本编号')
  if(route==='books')return body?writeBook(body,uid(),true):listBooks()
  if(route==='books/delete')return deleteBook(body?.id??'')
  const key=id?'book/'+id:'book'
  if(route==='book'){
    if(body)return writeBook(body,id)
    const value=await get(key)
    if(id&&!value)throw Object.assign(Error('找不到该账本'),{status:404})
    const version=value?.version||'empty'
    if(q.get('version')===version)return {version}
    return {book:value?.book||null,version,local:true,portable:true,app:SISHI_RELEASE}
  }
  if(route==='backups') {
    const versions=(await get(key))?.versions||[]
    if(!q.has('name'))return versions
    const name=q.get('name')
    check(versions.includes(name),'无法读取该版备份')
    return get((id?'books/'+id+'/snapshot/':'snapshot/')+name)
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
