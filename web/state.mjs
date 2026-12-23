import {api,portable} from './api.mjs'
import {replay} from './core/ledger.mjs'
import {today, isCode, validNum} from './core/base.mjs'
import {needsFallback,mergeQuote,compatible} from './core/quotes.mjs'
import {pendingKeys} from './core/orders.mjs'
import {validateSeries} from './core/validation.mjs'
import {localTime, $, esc, btn, iconBtn, syncDates} from './ui.mjs'
import {mountCharts} from './charts.mjs'

let hidden=false
try {hidden=localStorage.getItem('sishi:hidden')==='true'} catch {/* Local preferences are optional. */}
export const S={
  portable,book:null, version:'', local:true, damaged:false, market:{}, quotes:{}, view:null,
  page:'home', range:'all', metric:'growth', chartGroup:'', hidden,
  updated:'', group:'', issues:{}, syncing:false, syncSeq:0, offline:false, writing:false,
  analysis:'actual', statsRange:'all', txFilter:'', txType:'', txQuery:'', txCount:30,
  holdSort:'', mobileCol:'daily', otherBooks:0, demo:false,
  render:()=>{}, actions:{}, dialog:null
}
export const modal=()=>$('#dialog')
export const copyBook=()=>structuredClone(S.book)
export const recalc=()=>{S.view=S.book?replay(S.book,S.market,S.quotes):null}
export const after=()=>{S.render();mountCharts();S.dialog?.onMarket?.()}
export const nextDay=book=>book.archive.length?new Date(Date.parse(book.base)+86400000).toISOString().slice(0,10):book.base

let toastTimer
export function toast(msg,isError=false) {
  const box=$('#toast')
  if(modal().open)modal().append(box)
  else document.body.append(box)
  box.className=isError?'error':''
  box.textContent=msg;box.hidden=false
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>box.hidden=true,isError?5000:2700)
}
export function showError(err) {
  const msg=err?.message||String(err)
  if(modal().open && $('#form-error')) {
    const field=$('#form-error')
    field.innerHTML=esc(msg)+(err.status===409?' '+btn('reload','重新载入','link'):'')
    field.hidden=false
  } else toast(msg,true)
}
// A modal can be replaced in place by the next step of a transaction.
let sheetTop=0
function lockPage(){
  sheetTop=window.scrollY
  document.body.style.top=-sheetTop+'px'
  document.documentElement.classList.add('sheet-open')
}
function unlockPage(){
  if(!document.documentElement.classList.contains('sheet-open'))return
  document.documentElement.classList.remove('sheet-open')
  document.body.style.removeProperty('top')
  window.scrollTo(0,sheetTop)
}
export function closeModal() {
  document.body.append($('#toast'))
  modal().close()
  unlockPage()
  modal().innerHTML=''
  S.dialog=null
  mountCharts()
}
export function openModal(title,body,opts={}) {
  document.body.append($('#toast'))
  const el=modal()
  S.dialog=opts
  el.className=opts.size||''
  el.innerHTML=`<form id="active-form" autocomplete="off">
    <div class="modal-bar"><div class="row-gap">${opts.back?iconBtn('back','返回','back'):''}<h2 id="dialog-title">${esc(title)}</h2></div>${iconBtn('close','关闭','close')}</div>
    <div class="modal-body">${body}</div>
    <div class="form-error" role="alert" id="form-error" hidden></div>
    ${opts.ok||opts.footer?`<div class="modal-actions">${opts.footer||''}${opts.ok?`${btn('close','取消','subtle')}<button type="submit" class="btn ${opts.danger?'danger':'primary'}" id="submit">${esc(opts.ok)}</button>`:''}</div>`:''}
  </form>`
  if(!el.open){lockPage();el.showModal()}
  const form=$('#active-form')
  form.onsubmit=async e=>{
    e.preventDefault()
    if(!opts.submit || S.writing || $('#submit',form)?.disabled)return
    const submit=$('#submit',form)
    if(submit)submit.disabled=true
    $('#form-error',form).hidden=true
    try{await opts.submit(new FormData(form),form)}
    catch(err){showError(err)}
    finally{if(submit)submit.disabled=false}
  }
  el.oncancel=e=>{e.preventDefault();if(!S.writing)closeModal()}
  el.onclick=opts.submit?null:e=>{
    if(e.target!==el||S.writing||(!e.clientX&&!e.clientY))return
    const r=el.getBoundingClientRect()
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeModal()
  }
  el.scrollTop=0
  opts.mount?.(form)
  if($('.date-control',form)){
    syncDates(form)
    form.addEventListener('input',()=>syncDates(form))
    form.addEventListener('change',()=>syncDates(form))
  }
  mountCharts()
}
export const confirmBox=(title,text,ok,fn,danger=false,back)=>openModal(title,`<div class="prose">${text}</div>`,
  {ok,submit:fn,danger,back,size:'small'})

function resetMissingFilters(book){
  if(S.txFilter&&S.txFilter!=='cash'&&!book.assets.some(a=>a.id===S.txFilter))S.txFilter=''
  for(const key of ['group','chartGroup']){
    if(S[key]&&!book.groups.some(g=>g.id===S[key]))S[key]=''
  }
}
export async function save(next, message='已保存', opts={}) {
  if(S.writing)throw new Error('正在保存，请稍候')
  const view=replay(next,S.market,S.quotes)
  S.writing=true
  const wasEmpty=!S.book
  try{
    const r=await api('book',{book:next,version:S.version,repair:!!opts.repair})
    S.book=next;S.version=r.version;S.damaged=false;S.view=view
    if(opts.replace || wasEmpty) {
      S.group='';S.chartGroup='';S.page='home';S.txFilter='';S.txType='';S.txQuery='';S.range='all';S.analysis='actual';S.backtest=null
      if(location.hash)history.replaceState(null,'',location.pathname)
    }
    resetMissingFilters(next)
    if(modal().open)closeModal()
    after();toast(message)
    if(!opts.fromCloud)S.onBookSaved?.()
    if(opts.refresh || opts.replace)void refresh(false,true)
  } finally {S.writing=false}
}
export async function load(initial=false) {
  const oldVersion=S.version
  const response=await api(initial?'book':'book?version='+encodeURIComponent(oldVersion))
  S.disconnected=false
  if(!initial && oldVersion!==S.version)return
  if(!initial && (S.writing||response.version===S.version))return
  if(!initial && modal().open) {
    if(!S.conflict){S.conflict=true;toast('其他设备已更新账本，请关闭弹窗后刷新',true)}
    return
  }
  // Publish the new version, book and view together. A form opened while
  // loading prices must never save an old book with a newer version token.
  const {book}=response,latest={}
  let view=null,reason=''
  try{
    if(book){
      await pool(book.assets.filter(a=>isCode(a.key)),async a=>{
        let s
        try{s=await requestSeries(a.key,'cache')}catch{
          if(book.events.some(e=>e.asset===a.id))try{s=await requestSeries(a.key)}catch{}
        }
        if(s&&compatible(a,s))latest[a.key]=s
      })
      view=replay(book,latest,S.quotes)
    }
  }catch(e){reason=e.message}
  if(!initial&&(S.writing||oldVersion!==S.version||modal().open))return
  S.conflict=false
  S.local=response.local;S.app=response.app;S.version=response.version
  S.storeID=response.storeID;S.damaged=response.damaged||!!reason;S.reason=reason
  S.book=reason?null:book;S.view=view;S.market=latest
  if(S.book)resetMissingFilters(S.book)
  after()
  if(S.book)void refresh(false,false)
}

export async function pool(items,task,limit=5) {
  let next=0
  await Promise.all(Array.from({length:Math.min(limit,items.length)},async()=>{
    while(next<items.length)await task(items[next++])
  }))
}
export async function requestSeries(key,mode='auto') {
  const s=await api('series?key='+key+'&mode='+mode)
  if(mode==='cache'&&s?.cached===false)throw new Error('暂无缓存')
  validateSeries(s,key)
  return s
}
const attempted=new Map()
async function quoteFallback(assets,force,current,batch) {
  const d=today()
  const clock={d,t:localTime(),ms:Date.now(),force}
  const missing=assets.filter(a=>needsFallback(a,S.market[a.key]?.points.at(-1),batch[a.key],clock,attempted.get(a.key)))
  await pool(missing,async a=>{
    attempted.set(a.key,Date.now())
    try {
      const src=await api('minutes?key='+a.key)
      const last=src.points?.at(-1)
      const nav=S.market[a.key]?.points.at(-1)
      if(current() && src.d===d && validNum(last?.p,.000001,1e8) && nav?.d<d) {
        S.quotes[a.key]=mergeQuote(S.quotes[a.key],{d,t:last.t,p:last.p,prev:nav.p,navDate:nav.d,source:src.source})
      }
    }catch{/* A missing estimate never blocks use of the published NAV. */}
  },3)
}
// A pending fund needs a published daily mark even after the exchange closes.
// Poll only due funds in the foreground. The journal is never written here.
const lastCheck=new Map()
export async function refreshWaiting(manual=false) {
  if(!S.book||S.writing||S.syncing){
    if(manual)toast('正在更新，请稍候')
    return
  }
  if(S.portable&&navigator.onLine===false){
    if(manual)toast('当前离线，联网后再检查正式净值')
    return
  }
  const keys=[...pendingKeys(S.book,S.market,today(),manual)].filter(k=>manual||Date.now()-(lastCheck.get(k)||0)>=180000)
  if(!keys.length){
    if(manual)toast('暂无需要刷新的到期净值')
    return
  }
  const generation=++S.syncSeq
  const version=S.version
  S.syncing=true
  document.body.classList.add('refreshing')
  try{
    const results={}
    await pool(keys,async key=>{
      lastCheck.set(key,Date.now())
      try{
        const series=await requestSeries(key,'refresh')
        if(series.kind==='fund')results[key]=series
      }catch{/* Retain the last verified series and leave the order pending. */}
    },3)
    if(generation!==S.syncSeq || version!==S.version || S.writing)return
    let stale=false
    for(const key of keys){
      const s=results[key]
      if(!s||s.warning){stale=true;continue}
      S.market[key]=s
      delete S.issues[key]
    }
    recalc();after()
    const due=pendingKeys(S.book,S.market,today(),true)
    if(keys.some(k=>!due.has(k)))toast('正式净值已更新，请核对交易待办')
    else if(manual)toast(stale?'暂时无法更新，已保留上次净值':'尚无对应的正式净值')
  }catch(err){showError(err)}
  finally{
    if(generation===S.syncSeq){S.syncing=false;document.body.classList.remove('refreshing')}
  }
}
export async function refresh(force=false,loadCache=false,onlyQuotes=false) {
  if(!S.book || S.syncing&&!loadCache)return
  const generation=++S.syncSeq
  const assets=S.book.assets.filter(a=>isCode(a.key))
  if(!assets.length){
    S.syncing=false;S.issues={};S.offline=false;S.updated=''
    document.body.classList.remove('refreshing')
    recalc();after();return
  }
  const current=()=>generation===S.syncSeq
  S.syncing=true
  document.body.classList.add('refreshing')
  const syncPrices=async mode=>{
    const errors={}
    const waiting=pendingKeys(S.book,S.market)
    await pool(assets,async a=>{
      try {
        const due=mode!=='cache'&&waiting.has(a.key)
        if(due)lastCheck.set(a.key,Date.now())
        const s=await requestSeries(a.key,due?'refresh':mode)
        if(!current())return
        if(!compatible(a,s))throw new Error('行情类型不一致，请核对')
        S.market[a.key]=s
        if(S.dialog?.onMarket){recalc();S.dialog.onMarket()}
        if(s.warning)errors[a.key]=s.warning
      } catch(e){errors[a.key]=e.message}
    })
    if(current() && mode!=='cache')S.issues=errors
  }
  const syncQuotes=async()=>{
    const keys=assets.filter(a=>a.kind!=='money').map(a=>a.key)
    const quotes={}
    let failed=false
    while(keys.length) {
      const chunk=keys.splice(0,50)
      try{
        const q=await api('quotes?keys='+chunk.join(','))
        Object.assign(quotes,q)
        if(!Object.keys(q).length)failed=true
      }catch{failed=true}
    }
    if(current()){
      for(const [k,q] of Object.entries(quotes))S.quotes[k]=mergeQuote(S.quotes[k],q)
      S.quoteFailed=failed
    }
    return quotes
  }
  try {
    if(loadCache) {
      await syncPrices('cache')
      if(!current())return
      recalc();after()
    }
    if(S.portable && navigator.onLine===false) {
      S.offline=true
      recalc()
      if(force)toast('当前离线，使用已缓存的行情')
      return
    }
    const [,batch]=await Promise.all([onlyQuotes?null:syncPrices(force?'refresh':'auto'),syncQuotes()])
    if(!current())return
    await quoteFallback(assets,force,current,batch)
    if(!current())return
    S.updated=localTime();S.offline=(S.portable && navigator.onLine===false) || Object.keys(S.issues).length===assets.length
    recalc()
    if(force)toast(S.offline?'当前使用上次缓存':Object.keys(S.issues).length?'部分行情未更新，已保留缓存':'行情已刷新')
  }catch(err){showError(err)}
  finally{if(current()){S.syncing=false;document.body.classList.remove('refreshing');after()}}
}
export function setActions(map){Object.assign(S.actions,map)}
export function enterPage(id) {
  if(!['home','ledger','plans','research'].includes(id))id='home'
  S.page=id
  if(modal().open)closeModal()
  after();window.scrollTo({top:0})
}
