import {api} from './api.mjs'
import {replay} from './core/ledger.mjs'
import {today, isCode, blankBook} from './core/base.mjs'
import {validateSeries} from './core/validation.mjs'
import {localTime, $, esc, btn, iconBtn} from './ui.mjs'
import {mountCharts} from './charts.mjs'

export const S={
  book:null, version:'', local:true, damaged:false, market:{}, quotes:{}, view:null,
  page:'home', range:'all', metric:'growth', hidden:localStorage.getItem('sishi:hidden')==='true',
  updated:'', group:'', issues:{}, syncing:false, syncSeq:0, offline:false, writing:false,
  analysis:'actual', statsRange:'all', txFilter:'', txCount:30, demo:false,
  render:()=>{}, actions:{}, dialog:null
}
export const modal=()=>$('#dialog')
export const copyBook=()=>structuredClone(S.book)
export const recalc=()=>{S.view=S.book?replay(S.book,S.market,S.quotes):null}
export const after=()=>{S.render();mountCharts()}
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
export function closeModal() {
  document.body.append($('#toast'))
  modal().close()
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
  if(!el.open)el.showModal()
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
  el.scrollTop=0
  opts.mount?.(form)
  mountCharts()
}
export const confirmBox=(title,text,ok,fn,danger=false,back)=>openModal(title,`<div class="prose">${text}</div>`,
  {ok,submit:fn,danger,back,size:'small'})

export async function save(next, message='已保存', opts={}) {
  if(S.writing)throw new Error('正在保存，请稍候')
  const view=replay(next,S.market,S.quotes)
  S.writing=true
  const wasEmpty=!S.book
  try{
    const r=await api('book',{book:next,version:S.version,repair:!!opts.repair})
    S.book=next;S.version=r.version;S.damaged=false;S.view=view
    if(opts.replace || wasEmpty) {
      S.group='';S.page='home';S.txFilter='';S.range='all';S.analysis='actual'
      if(location.hash)history.replaceState(null,'',location.pathname)
    }
    if(S.group&&!next.groups.some(g=>g.id===S.group))S.group=''
    if(modal().open)closeModal()
    after();toast(message)
    if(opts.refresh || opts.replace)void refresh(false,true)
  } finally {S.writing=false}
}
export async function load(initial=false) {
  const response=await api('book')
  if(!initial && (S.writing||response.version===S.version))return
  if(!initial && modal().open) {
    if(!S.conflict){S.conflict=true;toast('其他设备已更新账本，请关闭弹窗后刷新',true)}
    return
  }
  S.conflict=false
  S.local=response.local;S.app=response.app;S.version=response.version;S.damaged=response.damaged
  S.book=response.book
  try{recalc()}catch(e){S.damaged=true;S.book=null;S.reason=e.message}
  after()
  if(S.book)await refresh(false,true)
}

async function pool(items,task,limit=5) {
  let next=0
  await Promise.all(Array.from({length:Math.min(limit,items.length)},async()=>{
    while(next<items.length)await task(items[next++])
  }))
}
export async function requestSeries(key,mode='auto') {
  const s=await api('series?key='+key+'&mode='+mode)
  validateSeries(s,key)
  return s
}
export async function refresh(force=false,loadCache=false,onlyQuotes=false) {
  if(!S.book || S.syncing&&!loadCache)return
  const generation=++S.syncSeq
  const assets=S.book.assets.filter(a=>isCode(a.key))
  if(!assets.length){S.syncing=false;S.issues={};recalc();after();return}
  const current=()=>generation===S.syncSeq
  S.syncing=true
  document.body.classList.add('refreshing')
  const syncPrices=async mode=>{
    const errors={}
    await pool(assets,async a=>{
      try {
        const s=await requestSeries(a.key,mode)
        if(!current())return
        if((s.kind==='money')!==(a.kind==='money') && !a.pending)throw new Error('行情类型不一致，请核对')
        S.market[a.key]=s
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
      S.quotes={...S.quotes,...quotes}
      S.quoteFailed=failed
    }
  }
  try {
    if(loadCache) {
      await syncPrices('cache')
      if(!current())return
      recalc();after()
    }
    await Promise.all([onlyQuotes?null:syncPrices(force?'refresh':'auto'),syncQuotes()])
    if(!current())return
    S.updated=localTime();S.offline=Object.keys(S.issues).length===assets.length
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
