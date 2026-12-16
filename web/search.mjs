import {api} from './api.mjs'
import {empty,esc,icon} from './ui.mjs'

export const searchBox=(value='')=>`<div class="search-box">${icon('search',20)}<input type="search" enterkeyhint="search" maxlength="40" value="${esc(value)}" placeholder="输入基金、ETF 或股票代码 / 名称" aria-label="搜索标的" autocapitalize="off" autocomplete="off"></div>`

// A superseded response must never populate the current editor. Local matches
// remain usable while offline, including tickers found in earlier simulations.
export function bindSearch(query,out,{blank='',known=()=>[],render}) {
  let timer,request
  const run=async()=>{
    const q=query.value.trim()
    request?.abort()
    if(!out.isConnected)return
    if(!q){out.innerHTML=blank;return}
    const controller=new AbortController()
    request=controller
    const local=known().filter(a=>[a.key,a.name].some(t=>t.toLowerCase().includes(q.toLowerCase())))
    out.innerHTML='<div class="lookup-status">正在查询…</div>'
    try {
      const items=await api('search?q='+encodeURIComponent(q),undefined,controller.signal)
      if(query.value.trim()!==q || !out.isConnected || controller.signal.aborted)return
      const merged=[...new Map([...local,...items].map(a=>[a.key,a])).values()]
      out.innerHTML=merged.length?render(merged,q):empty('未找到相关标的。可试试六位代码，或检查网络。')
    } catch(err){
      if(!controller.signal.aborted&&query.value.trim()===q&&out.isConnected)
        out.innerHTML=local.length?render(local,q):empty(err.message)
    }
  }
  query.oninput=()=>{
    clearTimeout(timer);request?.abort()
    out.innerHTML=''
    timer=setTimeout(run,query.value.trim()?300:0)
  }
  query.onkeydown=e=>{
    if(e.key==='Enter'&&!e.isComposing){e.preventDefault();clearTimeout(timer);run()}
  }
  run()
  return ()=>{clearTimeout(timer);request?.abort();out.innerHTML=blank;query.value=''}
}
