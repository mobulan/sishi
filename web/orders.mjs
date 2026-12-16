import {S,setActions,openModal,confirmBox,save,nextDay,refreshWaiting} from './state.mjs'
import {today,round,requireThat as check} from './core/base.mjs'
import {changeOrder,orderList,orderStatus,confirmOrder,pricingRules} from './core/orders.mjs'
import {buyFromAmount} from './core/strategy.mjs'
import {act,btn,icon,esc,tag,note,fmt,money,qty,price,select,num,dateField,input,$,code} from './ui.mjs'

export const navSelect=rule=>select('navRule','计价方式（北京时间）',pricingRules,rule,'full')
export const statusOf=(order,asset)=>orderStatus(order,asset,S.market[asset.key])
export function datePricing(el,allowFuture=true){
  const exact=el.navRule?.value==='exact'
  const label=el.d.closest('.field').firstElementChild
  label.textContent=el.navRule?(exact?'净值日期':'买入日期'):'确认日期'
  el.d.max=exact&&allowFuture?'':today()
}
export function checkDebit(order,asset){
  check(order.amount>0&&round(order.amount)===order.amount,'请填写买入扣款，最多两位小数')
  check(order.amount>=asset.min,'最低申购金额为 '+fmt(asset.min)+' 元')
  check(order.fee>=0&&order.fee<order.amount&&round(order.fee)===order.fee,'请核对手续费，应小于扣款金额且最多两位小数')
}
export function priceHint(status,rule){
  if(status.ready)return `${status.navDate} 正式净值 ${price(status.price)}${status.rolled?' · 已顺延':''}`
  if(!status.earliest)return status.reason
  return rule==='exact'?`${status.earliest} · ${status.reason}`:`最早 ${status.earliest} 计价，休市顺延`
}
export function orderPreview(status,rule){
  return `<span>${priceHint(status,rule)}</span>${status.ready?`<strong>${qty(status.qty)} 份</strong>`:tag(rule==='exact'?'待更新':status.reason,'sun')}`
}
const groupOrders=scope=>orderList(S.book,S.market).filter(x=>scope==='plan'?x.order.plan:scope==='single'?!x.draft:true)
function counts(items){
  const n=items.filter(x=>x.status.ready).length
  return [n?n+' 笔可确认':'',n<items.length?items.length-n+' 笔等净值':''].filter(Boolean).join(' · ')
}
export function buyNotice(scope='all'){
  const items=groupOrders(scope)
  if(!items.length)return ''
  return `<button class="reminder draft-reminder${items.some(x=>x.status.ready)?' ready-buy':''}" type="button" ${act('buy-list',scope)}>
    ${icon('clock')}<span>买入待办 · ${counts(items)}</span>${icon('right',16)}</button>`
}
export function draftSummary(){
  const items=orderList(S.book,S.market).filter(x=>x.draft)
  if(!items.length)return S.book.draft.events.length+' 笔待核对'
  const other=S.book.draft.events.length-items.length
  return counts(items)+(other?' · '+other+' 笔待核对':'')
}

const purpose=o=>o.batch?'调仓买入':o.plan?'定投买入':'单笔买入'
const payment=o=>o.outside?'银行卡直接买入':'使用组合余额'
function list(scope){
  const items=groupOrders(scope)
  if(items.length===1)return orderDetail(items[0].order.id)
  const draw=()=>groupOrders(scope).sort((a,b)=>Number(b.status.ready)-Number(a.status.ready)).map(({asset,order:o,status:s})=>`
    <button type="button" class="order-row" ${act('buy-detail',o.id)}><span><b>${esc(asset.name)}</b>
      <small>${o.d} · ${purpose(o)}</small></span><span><b>${money(o.amount)} 元</b>
      <small>${s.ready?qty(s.qty)+' 份 · 可确认':s.reason}</small></span>${icon('right',16)}</button>`).join('')
  openModal('买入待办',`<div id="waiting-list">${draw()}</div>${note('正式净值公布后自动换算份额。待办未入账，也不会在交易平台下单。')}`,
    {scope,footer:btn('order-refresh','刷新净值','outline','refresh'),onMarket:()=>{$('#waiting-list').innerHTML=draw()}})
}
function detailBody({asset:a,order:o,status:s}){
  const rule=o.navRule||'exact'
  const source=pricingRules.find(([k])=>k===rule)[1]
  const insufficient=!o.outside&&S.view.cash<o.amount
  return `<div class="buy-receipt">
    <div class="buy-hero"><span>${esc(a.name)} · ${code(a)}</span>
      <strong>${money(o.amount)}<small> 元</small></strong>
      ${tag(s.ready?'份额待确认':s.reason,s.ready?'pale':'sun')}
    </div>
    <div class="buy-track">
      <div class="complete"><b>${o.d}　${rule==='exact'?'指定净值日':source}</b>
        <small>${purpose(o)} · ${payment(o)}${o.period?' · '+o.period+' 期':''}</small></div>
      <div class="${s.ready?'complete':'current'}"><b>${s.ready?'正式净值 '+price(s.price):rule==='exact'?'等待该日正式净值':'最早 '+s.earliest+' 计价'}</b>
        <small>${s.ready?s.navDate+(s.rolled?' · 已按公布日顺延':'')+' · 手续费 '+money(o.fee||0)+' 元':rule==='exact'?'只使用指定日期的正式净值。':'休市顺延，按基金公布的首个符合条件的净值计算。'}</small></div>
      <div class="${s.ready?'current':''}"><b>${s.ready?'确认买入 '+qty(s.qty)+' 份':'自动换算份额'}</b>
        <small>${s.ready?'按净值日入账，新份额从下次净值变动起计收益。':'打开四时时自动检查。确认前，持仓和本金保持不变。'}</small></div>
    </div>
    ${o.note?`<div class="hint">备注　${esc(o.note)}</div>`:''}
    ${insufficient?note('当前组合余额不足，请先核对存入或卖出记录。'+(o.batch?'也可以在调仓清单中合并确认相关操作。':'如使用外部资金，请修改付款方式。'),'warn'):''}
    <div class="buy-tools">${btn('order-edit','修改待办','link','edit',o.id)}${btn('order-correct','按回单确认','link','book',o.id)}</div>
  </div>`
}
const find=id=>orderList(S.book,S.market).find(x=>x.order.id===id)
export function orderDetail(id,back){
  const item=find(id)
  check(item,'待办已处理，请刷新')
  const draw=()=>{
    const current=find(id)
    if(!current)return
    $('#buy-detail').innerHTML=detailBody(current)
    $('#submit').hidden=!current.status.ready
    $('[data-act="order-refresh"]').hidden=current.status.ready
  }
  openModal('买入详情','<div id="buy-detail" aria-live="polite"></div>',{
    back,mount:draw,onMarket:draw,
    footer:btn('order-drop','移除待办','link danger-text','trash',id)+btn('order-refresh','刷新净值','primary','refresh')+
      '<button class="btn primary" id="submit" type="submit">确认买入</button>',
    submit:async()=>{await save(confirmOrder(S.book,S.market,id),'买入已确认，已更新份额和收益')}
  })
}
function edit(id){
  const {order:o,asset:a,draft}=find(id)
  const back=S.dialog.back
  openModal('修改买入待办',`<b>${esc(a.name)}</b>
    <div class="fields">${dateField('d','买入日期',o.d,o.period||nextDay(S.book))}${navSelect(o.navRule||'exact')}
      ${num('amount','买入扣款（含费，元）',o.amount,'min="0.01"')}${num('fee','手续费（元）',o.fee||0,'min="0"')}
      ${draft?'':select('outside','付款方式',[['yes','银行卡直接买入'],['no','使用组合余额']],o.outside?'yes':'no','full')}</div>
    <div class="panel split order-preview" id="order-preview"></div>
    ${input('note','备注（选填）',o.note,'maxlength="300"')}`,{
    ok:'保存修改',back:()=>orderDetail(id,back),
    mount(form){
      const el=form.elements
      const update=()=>{
        datePricing(el,!draft)
        const s=statusOf({d:el.d.value,navRule:el.navRule.value,amount:+el.amount.value,fee:+el.fee.value},a)
        $('#order-preview').innerHTML=orderPreview(s,el.navRule.value)
      }
      S.dialog.onMarket=update
      form.oninput=form.onchange=update;update()
    },
    submit:async fd=>{
      const changes={amount:+fd.get('amount'),fee:+fd.get('fee'),d:fd.get('d'),navRule:fd.get('navRule'),note:fd.get('note').trim()}
      if(!draft)changes.outside=fd.get('outside')==='yes'
      checkDebit(changes,a)
      await save(changeOrder(S.book,id,changes),'待办已更新')
      orderDetail(id,back)
    }
  })
}
function correct(id){
  const {order:o,asset:a,status:s}=find(id)
  const back=S.dialog.back
  openModal('按回单确认',`<div class="panel split"><b>${esc(a.name)}</b><b>${money(o.amount)} 元</b></div>
    <div class="fields">${dateField('d','实际净值日',s.navDate||(s.earliest<=today()?s.earliest:''),o.period||nextDay(S.book))}
      ${num('price','确认净值',s.price,'min="0.000001"')}${num('fee','手续费（元）',o.fee||0,'min="0"')}
      ${num('qty','实际份额',s.qty,'min="0.000001" placeholder="自动换算"')}</div>
    ${note('以平台回单为准。修改净值或手续费会重新换算份额，可再按回单修正。')}`,{
    ok:'确认买入',back:()=>orderDetail(id,back),
    mount(form){
      const el=form.elements
      el.price.oninput=el.fee.oninput=()=>{el.qty.value=buyFromAmount(a,o.amount,+el.price.value,+el.fee.value).qty||''}
    },
    submit:fd=>save(confirmOrder(S.book,S.market,id,{d:fd.get('d'),price:+fd.get('price'),qty:+fd.get('qty'),fee:+fd.get('fee')}),'已按回单确认买入')
  })
}
function drop(id){
  const {order:o}=find(id),back=S.dialog.back
  confirmBox('移除这笔待办？','仅移除四时内的待办，不会撤销交易平台的申请。'+(o.plan?'对应的定投期次会恢复提醒。':''),'移除待办',
    ()=>save(changeOrder(S.book,id,null),'已移除买入待办'),true,()=>orderDetail(id,back))
}
setActions({
  'buy-list':list,'buy-detail':id=>{const scope=S.dialog.scope;orderDetail(id,()=>list(scope))},
  'order-refresh':()=>refreshWaiting(true),'order-edit':edit,'order-correct':correct,'order-drop':drop
})
