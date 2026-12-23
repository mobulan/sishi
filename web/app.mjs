import {api,selectInitialBook,bookID,switchBook} from './api.mjs'
import {S,enterPage,setActions,after,load,refresh,refreshWaiting,closeModal,modal,showError} from './state.mjs'
import {$,esc,icon,btn,note} from './ui.mjs'
import {header,navigation,welcome,dashboard,bindAllocation,selectGroup,refreshHoldings} from './dashboard.mjs'
import './settings.mjs'
import {startCloud} from './cloud.mjs'
import './assets.mjs'
import './rebalance.mjs'
import {plans} from './plans.mjs'
import {research} from './research.mjs'
import {ledger} from './transactions.mjs'
import {today} from './core/base.mjs'

S.render=()=>{
  document.body.classList.toggle('masked',S.hidden)
  document.title=(S.book?.name||'永久投资组合')+' · 四时'
  $('#header').innerHTML=header()
  $('#dock').innerHTML=S.book?navigation(true):''
  const page=S.book?({home:dashboard,ledger,plans,research}[S.page]||dashboard)()
    :S.page==='research'&&!S.damaged?research():welcome()
  const entering=!$('.ring-arc')
  $('#app').innerHTML=`<div class="wrap">${page}<footer>${icon('shield',15)} ${S.portable?'随身版 · 浏览器本地存储':S.local?'数据保存在本机':'局域网连接'}<i></i>四时 v${esc(S.app)}</footer></div>`
  if(S.book&&S.page==='home')bindAllocation(entering)
}
setActions({
  close:()=>closeModal(),
  back:()=>S.dialog?.back?.(),
  reload:()=>location.reload(),
  refresh:()=>refresh(true),
  range:id=>{S.range=id;after()},
  metric:id=>{S.metric=id;S.chartGroup='';after()},
  'chart-group':id=>{
    S.chartGroup=S.chartGroup===id?'':id
    after()
    Array.from(document.querySelectorAll('[data-act="chart-group"]')).find(el=>el.dataset.id===id)?.focus({preventScroll:true})
  },
  group:selectGroup,
  'hold-sort':key=>{
    const first=key==='group'?'asc':'desc',second=key==='group'?'desc':'asc'
    S.holdSort=S.holdSort===key+'-'+first?key+'-'+second:S.holdSort===key+'-'+second?'':key+'-'+first
    refreshHoldings()
  },
  'mobile-col':()=>{
    S.mobileCol=S.mobileCol==='profit'?'daily':'profit'
    refreshHoldings()
  },
  hide:()=>{
    S.hidden=!S.hidden
    try{localStorage.setItem('sishi:hidden',S.hidden)}catch{/* Keep the in-memory setting. */}
    after()
  }
})
document.addEventListener('click',async e=>{
  const el=e.target.closest('[data-act]')
  if(!el || el.disabled || S.writing)return
  const fn=S.actions[el.dataset.act]
  if(fn)try{await fn(el.dataset.id,el)}catch(err){showError(err)}
})
document.addEventListener('keydown',e=>{
  if(e.target.matches('[role=button][data-act]') && ['Enter',' '].includes(e.key)){
    e.preventDefault();e.target.click()
  }
})
window.addEventListener('hashchange',()=>enterPage(location.hash.slice(1)))
window.addEventListener('unhandledrejection',e=>showError(e.reason))
async function start() {
  try {
    await selectInitialBook()
    await load(true)
    if(!S.book&&!S.damaged&&S.local){
      try{
        const existing=await api('books')
        if(existing.length){S.otherBooks=existing.length;after()}
      }catch{}
    }
    startCloud()
    if(location.hash)enterPage(location.hash.slice(1))
  } catch(e) {
    if(bookID&&e.status===404)return switchBook('')
    $('#app').innerHTML=`<div class="wrap"><section class="card welcome"><h2>暂时无法连接</h2>${note(esc(e.message),'warn')}${btn('reload','重试','primary','refresh')}</section></div>`
    return
  }
  let previous=today(),ticks=0
  async function check() {
    if(document.hidden||S.writing||!$('#app'))return
    try {
      await load()
      if(!S.book)return
      if(modal().open){if(S.dialog?.onMarket)await refreshWaiting();return}
      const next=today(),time=new Date(Date.now()+28800000)
      const open=time.getUTCDay()>0&&time.getUTCDay()<6&&time.getUTCHours()>=9&&time.getUTCHours()<=16
      ticks++
      if(previous!==next||ticks%40===0){previous=next;await refresh(false)}
      else {
        await refreshWaiting()
        if(open&&ticks%2===0)await refresh(false,false,true)
      }
    }catch(err){if(!S.disconnected){S.disconnected=true;showError(err)}}
  }
  setInterval(check,30000)
  document.addEventListener('visibilitychange',check)
  window.addEventListener('online',()=>refresh(true))
  if(S.portable)window.addEventListener('offline',()=>{S.offline=true;after()})
}
start()
