import {S,copyBook,openModal,setActions,save,nextDay,confirmBox} from './state.mjs'
import {uid,today,schedule,cycles,exchange,unit,round} from './core/base.mjs'
import {btn,iconBtn,icon,tag,code,esc,fmt,money,qty,note,empty,select,dateField,num,portfolioSymbol,amountStat,act} from './ui.mjs'
import {orderNotice} from './orders.mjs'
import {topbar} from './dashboard.mjs'
import {assetBy,assetOptions,record} from './transactions.mjs'
import {buyFromAmount} from './core/strategy.mjs'

function getPlan(id){return S.book.plans.find(p=>p.id===id)}
function form(id='',assetId='') {
  if(!S.book.assets.length)return openModal('新建定投',empty('先添加一只可定投的基金或证券',btn('find','添加标的','primary','plus')))
  const p=getPlan(id) || {id:uid(),asset:assetId||S.book.assets[0].id,
    start:nextDay(S.book)>today()?nextDay(S.book):today(),cycle:'monthly',outside:true,amount:'',active:true}
  openModal(id?'编辑定投计划':'新建定投计划',`<div class="fields">
    ${select('asset','定投标的',assetOptions(),p.asset,'full')}
    ${num('amount','每期预算（元）',p.amount,'min="0.01" placeholder="0.00"')}
    ${select('cycle','频率',Object.entries(cycles),p.cycle)}
    ${dateField('start','首期日期',p.start,nextDay(S.book),'')}
    ${select('outside','资金来源',[['yes','银行卡直接买入'],['no','组合余额']],p.outside?'yes':'no')}
  </div>
  ${note('到期后在这里确认实际成交或跳过。按日历排期，遇到节假日可修改确认日期。按月定投遇短月取月末，下月恢复原日期。')}
  ${id?note('已确认的流水保留不变。修改首期日期或周期后，将从新的首期重新计算待办。','warn'):''}`,
    {ok:'保存计划',footer:id?btn('delete-plan','删除计划','link danger-text','trash',id):'',
    submit:async fd=>{
      const b=copyBook(),a=assetBy(fd.get('asset'))
      const amount=+fd.get('amount')
      if(round(amount)!==amount||amount<a.min)throw new Error('请核对两位小数的定投金额，最低 '+fmt(a.min)+' 元')
      const item={...p,amount,asset:a.id,cycle:fd.get('cycle'),outside:fd.get('outside')==='yes',start:fd.get('start')}
      if(id)b.plans[b.plans.findIndex(x=>x.id===id)]=item
      else b.plans.push(item)
      await save(b,'定投计划已保存')
      if(S.page!=='plans')location.hash='plans'
    }})
}
function tile(p) {
  const a=assetBy(p.asset)
  const {due,next}=schedule(S.book,p)
  const staged=S.book.pendingBuys?.filter(o=>o.plan===p.id).length||0
  const count=S.book.events.filter(e=>e.plan===p.id && e.type==='buy').length
  const active=p.active,pending=active&&due.length>0
  const expected=buyFromAmount(a,p.amount)
  const info=exchange(a)?expected.qty?`按当前价格约 ${qty(expected.qty)} ${unit(a)}，剩余 ${money(round(p.amount-expected.amount))} 元`:'以当前价格不足一手，请核对实际成交':'按平台确认份额入账'
  return `<section class="card plan-tile">
     <div class="split">
       <div class="asset-name">${portfolioSymbol(S.book,a.group)}<div><b>${esc(a.name)}</b><small>${esc(code(a))}　${cycles[p.cycle]}定投</small></div></div>
       ${iconBtn('edit-plan','编辑计划','edit',p.id)}
     </div>
     <div class="plan-amount"><strong>${money(p.amount)}</strong> 元 / 期 ${tag(pending?due.length+' 期待确认':active?'进行中':'已暂停',pending?'sun':active?'pale':'')}</div>
     <div class="hint">${info}</div>
     <div class="panel stack tight">
       <div class="split"><span>${pending?'最早待办':'下一期'}</span><b>${active?due[0]||next:'—'}</b></div>
       <div class="split"><span>付款方式</span><b>${p.outside?'银行卡直接买入':'使用组合余额'}</b></div>
       ${staged?`<div class="split"><span>买入待办</span><b>${staged} 期</b></div>`:''}
       <div class="split"><span>已确认</span><b>${count} 期</b></div>
     </div>
     <div class="split plan-btns">${btn('pause-plan',active?'暂停':'恢复','quiet',active?'minus':'refresh',p.id)}
     <div class="actions">${pending?btn('skip-plan','跳过','outline','',p.id)+btn('run-plan','确认记录','primary','check',p.id):btn('edit-plan','编辑计划','outline','',p.id)}</div></div>
   </section>`
}
export function plans() {
  const items=S.book.plans.map(p=>({p,due:p.active?schedule(S.book,p).due.length:0})).sort((a,b)=>b.due-a.due)
  return `${topbar('定投计划',btn('new-plan','新建计划','primary','plus'))}
    ${orderNotice('plan')}
    <div class="plan-banner">${icon('calendar',22)}<div><b>${items.filter(x=>x.p.active).length} 个进行中　${items.reduce((s,x)=>s+x.due,0)} 期待确认</b>
    <small>四时只提醒和记账，不会自动下单或扣款。</small></div></div>
    ${items.length?`<div class="plans-grid">${items.map(x=>tile(x.p)).join('')}</div>`:
      `<section class="card no-plans"><div class="symbol">${icon('calendar',26)}</div><h2>安排第一笔定投</h2>
       <p>设定标的、周期和金额。实际成交后再确认，自动更新持有份额和本金。</p>
       ${btn('new-plan','新建定投计划','primary','plus')}</section>`}`
}
function skip(id) {
  const p=getPlan(id),{due}=schedule(S.book,p)
  const b=copyBook()
  const skipDates=async dates=>{
    for(const d of dates)b.events.push({id:uid(),type:'skip',d:today(),plan:id,period:d,asset:p.asset,note:'跳过定投 '+d})
    await save(b,'已跳过 '+dates.length+' 期')
  }
  openModal('跳过定投',`<p>跳过 ${esc(assetBy(p.asset).name)} 在 ${due[0]} 的定投？跳过不会改变持仓和本金。</p>`,{
    ok:'跳过本期',submit:()=>skipDates(due.slice(0,1)),footer:due.length>1?btn('skip-all','跳过全部 '+due.length+' 期','link danger-text'):'',
    mount:form=>form.querySelector('[data-act="skip-all"]')?.addEventListener('click',()=>confirmBox('跳过全部待办？',
      '跳过这条计划从 '+due[0]+' 到 '+due.at(-1)+' 的 '+due.length+' 期。','全部跳过',()=>skipDates(due),true))
  })
}
setActions({
  'new-plan':()=>form(),'asset-plan':id=>form('',id),'edit-plan':id=>form(id),
  'run-plan':id=>{const p=getPlan(id);record('buy',p.asset,null,p,schedule(S.book,p).due[0])},
  'skip-plan':skip,
  'pause-plan':async id=>{
    const b=copyBook(),p=b.plans.find(x=>x.id===id)
    if(!p.active){
      const due=schedule(b,p).due
      if(due.length)return confirmBox('恢复定投？','未处理的 '+due.length+' 期将一并恢复。可以按实际情况选择确认或跳过。','恢复计划',async()=>{
        p.active=true;await save(b,'计划已恢复')
      })
    }
    p.active=!p.active;await save(b,p.active?'计划已恢复':'计划已暂停')
  },
  'delete-plan':id=>confirmBox('删除计划？','已有的买入待办、流水和持有份额会完整保留。','删除计划',async()=>{
    const b=copyBook();b.plans=b.plans.filter(p=>p.id!==id);await save(b,'计划已删除')
  },true)
})
