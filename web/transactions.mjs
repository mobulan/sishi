import {S,setActions,copyBook,openModal,closeModal,confirmBox,save,nextDay,after,enterPage} from './state.mjs'
import {actions,today,round,uid,exchange,unit,types,sum,units,requireThat as check} from './core/base.mjs'
import {external,settlement,replay,unitsBefore} from './core/ledger.mjs'
import {buyFromAmount} from './core/strategy.mjs'
import {navFund,stageOrder,pricedOrder,ruleAt,checkSale,sellable} from './core/orders.mjs'
import {orderNotice,checkDebit,navSelect,datePricing,orderPreview,statusOf} from './orders.mjs'
import {esc,$,all,act,btn,iconBtn,select,field,input,num,holdingCostInput,dateField,syncDates,segment,fmt,qty,qtyText,tradeColumns,price,pct,tag,trend,code,money,empty,amountStat,note,icon,csvFile} from './ui.mjs'
import {topbar} from './dashboard.mjs'
import {menuEntry} from './settings.mjs'

const mainTypes=['buy','sell','deposit','withdraw']
const extraTypes=['transfer','dividend','reinvest','adjust','interest']
const moneyTypes=['deposit','withdraw','interest']
const eventName=e=>e.balanceCheck?'余额核对':actions[e.type]
export const assetBy=id=>S.view.assets.find(a=>a.id===id)
export const assetOptions=()=>S.view.assets.map(a=>[a.id,code(a)+'　'+a.name])
const source=(e)=>e.type==='transfer'?'持仓转入':moneyTypes.includes(e.type)?'可用余额':
  ['buy','sell','dividend'].includes(e.type)?e.outside?'外部资金':'组合余额':''
const qInput=(a,val,allButton=false)=>field('qty',`数量（${unit(a)}）`,`<div class="inline-action"><input name="qty" type="number" step="any" inputmode="decimal" min="0" required value="${esc(val)}" placeholder="输入${unit(a)}数">${allButton?btn('sell-all','全部','small-outline'):''}</div>`)
const feeField=e=>num('fee','手续费（元）',e.fee??0,'min="0"')
const cashField=(label,v)=>num('amount',label,v,'min="0" placeholder="0.00"')
export function record(type='buy',assetId='',edit=null,plan=null,period='') {
  const locked=!!edit||!!plan
  const selling=type==='sell'
  if(!type)type=S.view.assets.length?'buy':'deposit'
  if(nextDay(S.book)>today())return openModal('记一笔',note('今天的期末市值已在迁移记录内。明天起可记新交易。如需修正今天的份额，请核对期初。'),{footer:btn('calibrate','核对份额','primary')})
  const asset=assetBy(assetId)||S.view.assets[0]
  const balanceCheck=a=>type==='adjust'&&a?.kind==='money'&&(!edit||edit.balanceCheck)
  const base=edit?.d||period||(balanceCheck(asset)?'':today())
  const cashOnly=moneyTypes.includes(type)
  let method='auto',rule=plan?'before':ruleAt(Date.now()),chosenRule=false
  const special=extraTypes.includes(type)
  const tabs=[...mainTypes.map(t=>[t,actions[t]]),['more','更多']]
  const formFields=`${!locked?segment('record-type',tabs,special?'more':type,'form-segment trade-type'):''}
   ${special&&!locked?select('more','记录类型',extraTypes.map(k=>[k,actions[k]]),type):''}
   ${plan?note(esc(period)+' 期定投。请核对平台扣款日期和金额。'):''}
   ${!asset&&!cashOnly?empty('请先添加要记录的标的',btn('find','添加标的','outline','plus')):`
    ${!cashOnly?select('asset','标的',assetOptions(),asset.id,'',plan?'disabled':''):''}
    <div id="buy-entry" hidden></div>
    <div class="fields">
      ${dateField('d',cashOnly?'发生日期':'确认日期',base,period||nextDay(S.book))}
      ${['buy','sell','dividend'].includes(type)?select('outside',type==='buy'?'付款方式':'资金去向',
        [['yes',type==='buy'?'银行卡直接买入':'转出到银行卡'],['no',type==='buy'?'使用组合余额':'留在组合余额']],
        (edit?.outside??plan?.outside??(type==='buy' && S.view.cash<=0))?'yes':'no'):''}
      ${cashOnly?cashField('金额（元）',edit?.amount):''}
    </div>
    <div id="trade-inputs" class="stack"></div>
    <div id="trade-preview" class="panel split"></div>
    <div id="trade-help" class="hint"></div>
    ${input('note','备注（选填）',edit?.note??(plan?'定投确认':''),'maxlength="300" placeholder="平台、订单号等"')}`}`
  openModal(edit?'编辑'+eventName(edit):plan?'确认定投':'记一笔',formFields,{
    ok:!asset&&!cashOnly?'':edit?'保存修改':'确认记账',
    footer:edit?btn('remove-event','删除','link danger-text','trash',edit.id):'',
    mount(form) {
      const el=form.elements,area=$('#trade-inputs',form),preview=$('#trade-preview',form),help=$('#trade-help',form)
      function current() {return assetBy(el.asset?.value)||asset}
      el.more?.addEventListener('change',()=>record(el.more.value,current()?.id))
      if(!area)return
      const val=k=>Number(el[k]?.value)||0
      let manualQty=false, manualBasis=false, available=0
      const d=()=>el.d.value
      function existingBalance(a) {
        if(!a)return 0
        if(!edit && d()===today())return a.qty
        try{return unitsBefore(S.book,S.market,a.id,d(),edit?.id)}
        catch{return 0}
      }
      function priceAt(a){
        if(a.kind==='money')return 1
        if(d()===today())return a.price||''
        const retrieved=S.market[a.key]?.points.findLast(p=>p.d<=d())
        const manual=S.book.prices.filter(p=>p.asset===a.id&&p.d<=d()).sort((x,y)=>y.d.localeCompare(x.d))[0]
        if(manual && (!retrieved||retrieved.d<=manual.d))return manual.p
        return retrieved?.p||(d()>=S.book.base?S.book.assets.find(item=>item.id===a.id)?.price:'')||''
      }
      function rebuild(initial=false,keep=false) {
        const a=current()
        const eligible=(type==='buy'||selling)&&!edit&&navFund(a)
        const auto=eligible&&method==='auto'
        const entry=$('#buy-entry',form)
        entry.hidden=!eligible
        entry.innerHTML=eligible?segment('buy-entry',[['auto','自动按净值'],['manual','按回单填写']],method,'form-segment'):''
        $('#submit',form).textContent=edit?'保存修改':'确认记账'
        preview.classList.toggle('order-preview',auto)
        if(!cashOnly) {
          available=existingBalance(a)
          const m=a.kind==='money',x=exchange(a)
          const q=keep&&selling?el.qty?.value:initial?edit?.qty??'':''
          const px=initial&&edit?.price?edit.price:priceAt(a)
          const p=num('price',x?'实际成交价（元）':type==='transfer'?'转入日单价（元）':'确认净值（元）',px,'min="0.000001" '+(m?'readonly':''))
          const amount=keep?el.amount?.value:initial?edit?.amount??plan?.amount:''
          const fee=keep?{fee:el.fee?.value}:edit||{}
          let fields=''
          if(auto)fields=(selling?qInput(a,q,true):cashField('买入扣款（含费，元）',amount))+feeField(fee)+navSelect(rule)
          else if(type==='buy')fields=(x?qInput(a,q):cashField('买入扣款（含费，元）',amount))+p+feeField(fee)+
            (x?'':num('qty','确认份额（可修正）',q,'min="0" placeholder="自动换算"'))
          else if(selling)fields=qInput(a,q,true)+p+feeField(fee)
          if(type==='dividend')fields=cashField('实际到账（元）',amount)
          if(type==='transfer')fields=qInput(a,q)+p+cashField('转入净投入（元）',amount)+
            (a.kind==='fund'?holdingCostInput('转入',initial?edit?.holdingCost:undefined):'')
          if(type==='adjust')fields=balanceCheck(a)?
            input('qty','平台日终余额（元）',q,'type="number" inputmode="decimal" min="0" step="0.01" required placeholder="0.00"','full'):
            num('qty','校准后总数量（'+unit(a)+'）',q,'min="0"')
          if(type==='reinvest')fields=num('qty','新增数量（'+unit(a)+'）',q,'min="0"')
          area.innerHTML=`<div class="fields">${fields}</div>`
          // Reprice old automatic purchases when correcting fees. Keep a
          // different receipt quantity until the user clears it.
          manualQty=initial && !!edit && !(type==='buy'&&a.kind==='fund'&&
            edit.qty===buyFromAmount(a,edit.amount,edit.price,edit.fee??0).qty)
          manualBasis=initial && !!edit
          datePricing(el,actions[type]+'日期')
          if(type==='adjust'){
            $('#dialog-title',form).textContent=balanceCheck(a)?'核对货币基金余额':edit?'编辑份额校准':'记一笔'
            if(balanceCheck(a)){
              el.d.closest('.field').firstElementChild.textContent='收益截至日期'
              $('#submit',form).textContent='确认核对'
            }
          }
          S.dialog.onMarket=auto?()=>update():undefined
        }
        update()
      }
      function update(evt) {
        const a=current(),fee=val('fee')
        if(el.navRule) {
          if(evt?.target===el.navRule){chosenRule=true;rule=el.navRule.value}
          if(evt?.target===el.d&&!chosenRule){
            rule=d()===today()&&!plan?ruleAt(Date.now()):'before'
            el.navRule.value=rule
          }
          datePricing(el,actions[type]+'日期')
          if(selling&&(!evt||evt.target===el.d||evt.target===el.navRule)){
            available=sellable(S.book,S.market,a.id,d())
          }
          const amount=val('amount'),count=val('qty')
          const entered=selling?count:amount
          const status=statusOf({type,d:d(),navRule:el.navRule.value,amount:amount||Math.max(1,a.min),qty:count||1,fee:entered?fee:0},a)
          const ready=!!entered&&status.ready
          const submit=$('#submit',form)
          submit.textContent=ready?'确认'+actions[type]:'保存待办'
          submit.dataset.nav=ready?[status.navDate,status.price,status.qty].join('/'):''
          preview.innerHTML=!entered&&status.ready?
            `<span>${status.navDate} 正式净值</span><strong>${price(status.price)}</strong>`:orderPreview(status,el.navRule.value)
          if(selling){
            help.textContent=(S.hidden?'':'可卖 '+qtyText(available)+' 份（已扣除其他待办）。')+
              (ready?'净到账已扣除手续费，确认后按净值日记账。':'正式净值公布后自动算到账金额，确认前不扣份额。')
            return
          }
          help.textContent=(ready?'确认后按净值日入账，新份额只参与之后的涨跌。':'正式净值公布后自动算份额，待你确认才记账。')+
            '手续费默认 0 元，有费用请按回单填写。'+(el.outside.value==='no'&&!S.hidden?' 可用余额 '+fmt(S.view.cash)+' 元。':'')
          return
        }
        if(evt?.target===el.d && !cashOnly) {
          available=existingBalance(a)
          if(el.price)el.price.value=priceAt(a)
        }
        // Read the price after resolving the selected date. An explicitly
        // corrected receipt quantity always takes precedence over the estimate.
        const px=val('price')
        if(evt?.target?.name==='qty')manualQty=!!el.qty.value
        if(type==='buy' && !manualQty && (!exchange(a)||plan)) {
          const n=buyFromAmount(a,exchange(a)?plan.amount:val('amount'),px,fee).qty
          el.qty.value=n||''
        }
        if(type==='transfer'){
          if(evt?.target===el.amount)manualBasis=!!el.amount.value
          if(!manualBasis&&['qty','price','d'].includes(evt?.target?.name))el.amount.value=round(val('qty')*px)
        }
        const count=val('qty')
        let desc='当前可用余额',value=money(S.view.cash)+' 元'
        let hint=type==='interest'?'现金利息计入收益，不改变净投入。':'存取款只改变可用余额和本金。需要同时分配买卖时，可在首页选择「智能调仓」。'
        if(!cashOnly) {
          const info=S.hidden?'':'现有 '+qtyText(available)+' '+unit(a)+'。'
          if(type==='buy'){
            desc='实际扣款'
            value=money(exchange(a)?round(round(count*px)+fee):val('amount'))+' 元'
            hint=(exchange(a)?'每手 '+a.step+' '+unit(a)+'。':'最低申购 '+fmt(a.min)+' 元。')+' 请按实际回单填写，盘中估算仅供参考。'
            if(a.kind==='fund')hint+=manualQty?' 已保留手填份额，清空可重新换算。':' 份额按扣款减手续费后换算。'
          }else if(type==='sell') {
            desc='预计净到账';value=money(round(round(count*px)-fee))+' 元'
            hint=info+(exchange(a)?'每手 '+a.step+' '+unit(a)+'，可一次卖出剩余零股。':'按确认份额赎回。')+' 请按实际成交价调整。'
          }else if(type==='transfer') {
            desc='转入市值';value=money(round(count*px))+' 元'
            hint='净投入填累计含费买入减卖出净到账和现金分红。转入前盈亏不计入当天收益。'+
              (el.holdingCost?'转入前卖过一部分时，可另填剩余份额的含费成本，无需再记这笔卖出。':'')
          }else if(type==='dividend') {
            desc='净分红';value=money(val('amount'))+' 元';hint='现金分红计入组合收益。选择转出时同步扣减净投入。'
          }else if(balanceCheck(a)){
            desc='与当日账面余额的差额'
            value=d()&&el.qty.value!==''?money(round(count-available),true)+' 元':'—'
            hint='请按平台收益明细选最后已到账的收益日，填写包含当日全部交易和收益的余额。差额计入当天盈亏，不改变本金。次日起按万份收益估算再投。'
            if(!S.hidden&&d())hint='当日账面余额 '+fmt(available)+' 元。'+hint
          }else{
            desc=type==='adjust'?'校准后数量':'再投后数量'
            value=qty(type==='adjust'?count:count+available)+' '+unit(a)
            hint=info+' 不改变净投入，数量变化会反映在当天盈亏中。'
          }
          if(el.outside?.value==='no'&&type==='buy'&&!S.hidden)hint+=' 当前可用 '+fmt(S.view.cash)+' 元。'
        }
        preview.innerHTML=`<span>${desc}</span><strong>${value}</strong>`
        help.textContent=hint
      }
      let wasBalance=balanceCheck(asset)
      el.asset?.addEventListener('change',()=>{
        method='auto'
        const nextBalance=balanceCheck(current())
        if(!edit&&!period&&nextBalance!==wasBalance){
          el.d.value=nextBalance?'':today()
          syncDates(form)
        }
        wasBalance=nextBalance
        rebuild()
      })
      form.addEventListener('input',e=>{if(!['asset','more'].includes(e.target.name))update(e)})
      form.addEventListener('change',e=>{if(['d','navRule','outside'].includes(e.target.name))update(e)})
      form.addEventListener('click',e=>{
        const mode=e.target.closest('[data-act="buy-entry"]')
        if(mode&&method!==mode.dataset.id){method=mode.dataset.id;rebuild(false,true)}
        if(e.target.closest('[data-act="sell-all"]')) {el.qty.value=available;update()}
      })
      rebuild(true)
    },
    submit:async(fd,form)=>{
      const b=copyBook()
      const event={id:edit?.id||uid(),type,d:fd.get('d'),note:fd.get('note').trim()}
      const a=assetBy(form.elements.asset?.value)
      if(a)event.asset=a.id
      if(balanceCheck(a))event.balanceCheck=true
      if(edit?.batch)event.batch=edit.batch
      if(plan||edit?.plan){event.plan=plan?.id||edit.plan;event.period=period||edit.period}
      if(fd.has('outside'))event.outside=fd.get('outside')==='yes'
      for(const prop of ['qty','price','amount','fee'])if(fd.has(prop))event[prop]=+fd.get(prop)
      if(fd.get('holdingCost'))event.holdingCost=+fd.get('holdingCost')
      if(fd.has('navRule')){
        event.navRule=fd.get('navRule')
        if(selling)checkSale(b,S.market,event)
        else checkDebit(event,a)
        const status=statusOf(event,a)
        if(status.navDate&&!status.ready)throw new Error(status.reason)
        const shown=$('#submit',form).dataset.nav
        const confirmed=status.ready&&shown===[status.navDate,status.price,status.qty].join('/')
        if(!confirmed)return save(stageOrder(b,event),'已保存'+actions[type]+'待办，等待确认')
        b.events.push(pricedOrder(event,status))
        return save(b,actions[type]+'已确认，按 '+status.navDate+' 的净值入账')
      }
      if(type==='buy'&&exchange(a))event.amount=round(round(event.qty*event.price)+event.fee)
      if(edit)b.events[b.events.findIndex(x=>x.id===edit.id)]=event
      else b.events.push(event)
      await save(b,edit?'已重算相关持仓':eventName(event)+'已记账')
    }
  })
}

function removeEvent(id) {
  const e=S.book.events.find(e=>e.id===id)
  confirmBox('删除这条记录？',esc(e.d+'　'+eventName(e))+'。删除后会重新计算后续的持仓与本金。'+(e.plan?'本期定投将恢复待确认状态。':''),'删除并重算',async()=>{
    const b=copyBook();b.events=b.events.filter(v=>v.id!==id)
    await save(b,'记录已删除')
  },true)
}
function editEvent(id) {
  const e=S.book.events.find(e=>e.id===id)
  if(e.type==='skip')return removeEvent(id)
  if(e.batch) {
    const rows=S.book.events.filter(x=>x.batch===e.batch)
    if(rows.length>1)return openModal('调仓记录',`${note('同一调仓清单有 '+rows.length+' 笔关联流水。可修改单笔成交，或整批撤回。')}
      <div class="stack tight">${txRows(rows)}</div>`,{
      footer:btn('undo-batch','撤回整批','link danger-text','trash',e.batch)+btn('edit-one','编辑所选流水','primary','edit',id),
      mount(form){for(const row of all('[data-act="edit-event"]',form))row.dataset.act='edit-one'}
    })
  }
  record(e.type,e.asset,e)
}
function txRows(rows) {
  const columns=tradeColumns(rows)
  return rows.map(e=>txRow(e,columns)).join('')
}
function txRow(e,columns) {
  const a=assetBy(e.asset)
  const cash=settlement(e)
  const title=a?.name || (e.type==='skip'?'已跳过本期':'可用余额')
  const info=[e.note,e.period?'定投 '+e.period:source(e)].filter(Boolean).join(' · ')
  return `<button class="event-row" type="button" ${act('edit-event',e.id)}>
    <span class="day">${e.d}</span><span>${tag(eventName(e),['buy','deposit','transfer'].includes(e.type)?'pale':'')}</span>
    <span class="event-main"><b>${esc(title)}</b><small>${esc(info||'手动记录')}</small></span>
    <span class="tx-count">${e.qty!=null?columns.qty(e.qty)+' '+unit(a):'—'}<small>${e.price?'单价 '+columns.price(e.price):''}</small></span>
    <span class="tx-money"><b>${e.type==='transfer'?money(e.amount):cash?money(cash,true):'—'}</b><small>${e.fee?'费用 '+money(e.fee):e.type==='transfer'?'转入本金':''}</small></span>
    ${icon('right',16)}</button>`
}
function snapshotDay(d) {
  const r=S.view.rows.find(x=>x.d===d)
  openModal(d+' 资产快照',`<div class="panel fields">
    ${amountStat('总资产',money(r.total))}${amountStat('净投入',money(r.capital))}
    ${amountStat('累计盈亏',money(r.profit,true),trend(r.profit))}${amountStat('当日盈亏',money(r.pnl,true),trend(r.pnl))}</div>
    <div>${S.book.groups.map((g,i)=>`<div class="line"><b>${esc(g.name)}</b><div>${money(r.v[i]||0)} 元<small>本金 ${money(r.b[i]||0)} 元</small></div></div>`).join('')}</div>
    ${note(r.archived?'来自迁移的分类快照，不能由快照还原逐笔成交。':r.estimated?'含当日盘中估算，正式净值发布后自动更新。':'按历史行情、持有份额与交易流水自动重建。')}`)
}
function historyRows() {
  const rows=S.view.rows.slice().reverse()
  return `<div class="snapshot-label"><span>日期</span><span>总资产</span><span>净投入</span><span>当日盈亏</span><span>累计盈亏</span></div>
    ${rows.slice(0,S.txCount).map(r=>`<button type="button" ${act('snapshot',r.d)} class="snapshot-label snap">
      <span>${r.d}<small>${r.archived?'历史快照':r.estimated?'含估算':'重建'}</small></span>
      <span>${money(r.total)}</span><span>${money(r.capital)}</span>
      <span class="${trend(r.pnl)}">${money(r.pnl,true)}</span><span class="${trend(r.profit)}">${money(r.profit,true)}</span></button>`).join('')}
    ${more(rows.length)}`
}
const more=n=>n>S.txCount?`<div class="load-more">${btn('more-rows','加载更多（剩余 '+(n-S.txCount)+' 条）','link','down')}</div>`:''
function inferredFlows() {
  const first=S.book.archive[0]
  const rows=[]
  S.book.archive.forEach((r,i)=>{
    const delta=round(r.capital-(S.book.archive[i-1]?.capital||0))
    if(delta)rows.push({d:r.d,delta})
  })
  if(!first)return ''
  return `<details class="excel-flows" ${S.book.events.length?'':'open'}><summary>迁移前的本金变化（${rows.length} 条）</summary>
    <p class="hint">按快照中的本金差额推算，仅供对照。点击可查看当日各类资产。</p>
    ${rows.reverse().map(r=>`<button type="button" class="flow-row" ${act('snapshot',r.d)}><span>${r.d}</span><span>${r.d===first.d?'原表期初':r.delta>0?'净存入':'净取出'}</span><b>${money(r.delta,true)}</b>${icon('right',15)}</button>`).join('')}</details>`
}
const txTypeOptions=[['','全部类型'],['buy','买入'],['sell','卖出'],['deposit','存入'],['withdraw','取出'],
  ['transfer','转入持仓'],['dividend','现金分红'],['reinvest','红利再投'],['balanceCheck','余额核对'],['adjust','份额校准'],['interest','现金利息'],['skip','跳过定投']]
function filteredEvents() {
  const q=(S.txQuery||'').trim().toLowerCase()
  return S.book.events.slice().reverse().sort((a,b)=>b.d.localeCompare(a.d)).filter(e=>{
    if(S.txFilter && (S.txFilter==='cash'?external(e)===0:e.asset!==S.txFilter))return false
    if(S.txType && (S.txType==='balanceCheck'?!e.balanceCheck:e.type!==S.txType||e.balanceCheck))return false
    if(q){
      const a=assetBy(e.asset)
      const haystack=[e.d,e.note,e.period,eventName(e),a?.name,a?code(a):''].filter(Boolean).join(' ').toLowerCase()
      if(!haystack.includes(q))return false
    }
    return true
  })
}
function eventBody(rows) {
  const filtered=!!(S.txFilter||S.txType||(S.txQuery||'').trim())
  return `${rows.length?`<div class="event-row row-label"><span>日期</span><span>类型</span><span>标的 / 备注</span><span class="tx-count">份额 / 单价</span><span class="tx-money">金额（元）</span><span></span></div>
      ${txRows(rows.slice(0,S.txCount))}${more(rows.length)}`:
      empty(filtered?'当前筛选没有记录':S.book.archive.length?'迁移后还没有新交易':'还没有交易，先记一笔存入或买入',btn('record','记一笔','small-outline','plus'))}
    ${(!S.txFilter||S.txFilter==='cash')&&!S.txType&&!(S.txQuery||'').trim()?inferredFlows():''}`
}
function eventList(){
  const rows=filteredEvents()
  return `<div class="filter-line"><span id="ledger-count">共 ${rows.length} 条流水</span>
    <div class="filter-controls">
      ${select('filter','',[['','全部标的'],['cash','仅本金变动'],...assetOptions()],S.txFilter,'filter')}
      ${select('txType','',txTypeOptions,S.txType,'filter filter-type')}
      <label class="field filter filter-search"><span>搜索流水</span><input type="search" name="txQuery" value="${esc(S.txQuery)}" maxlength="40" placeholder="搜备注 / 标的…" aria-label="搜索备注或标的"></label>
    </div></div>
    <div id="ledger-rows">${eventBody(rows)}</div>`
}
export function ledger() {
  const v=S.view,tab=S.ledgerTab||'events'
  const flows=S.book.events.map(external)
  return `${topbar('交易账本',btn('csv','导出','outline','download')+btn('record','记一笔','primary desktop','plus'))}
    ${orderNotice()}
    <section class="card summary-grid">
      ${amountStat('净投入（元）',money(v.capital))}${amountStat('可用余额（元）',money(v.cash))}
      ${amountStat('期初后存入与转入',money(round(sum(flows.filter(f=>f>0)))))}
      ${amountStat('期初后取出',money(-round(sum(flows.filter(f=>f<0)))))}
    </section>
    <section class="card book-list">
      <div class="section-heading">${segment('ledger-tab',[['events','交易流水'],['history','资产快照']],tab)}
       <span class="hint">期初 ${S.book.base}</span></div>
      ${tab==='events'?eventList():historyRows()}
    </section>`
}
function csv() {
  openModal('导出 CSV',`<div class="menu">${menuEntry('csv-kind','book','逐笔交易','按日期列出交易、资金来源和费用','events')}
    ${menuEntry('csv-kind','stats','组合历史','含原表快照、分项市值及净投入','history')}
    ${menuEntry('csv-kind','cash','当前持仓','数量、单价、估值和行情日期','assets')}</div>
    ${note('CSV 便于在表格软件里查看。迁移到另一台设备时，请使用完整 JSON 备份。')}`)
}
function csvKind(kind) {
  const v=S.view
  if(kind==='history') {
    csvFile('四时组合历史',[
      ['日期','总资产','净投入','累计盈亏','当日盈亏','现金流调整后净值','来源',...v.groups.flatMap(g=>[g.name+'市值',g.name+'净投入'])],
      ...v.rows.map(r=>[r.d,r.total,r.capital,r.profit,r.pnl,r.nav,r.archived?'迁移':r.estimated?'估算':'自动重建',...v.groups.flatMap((_,i)=>[r.v[i]||0,r.b[i]||0])])
    ])
  } else if(kind==='events'){
    csvFile('四时交易流水',[
      ['日期','类型','名称','代码','份额','价格','金额','手续费','外部净投入','资金来源','备注','定投期次'],
      ...S.book.events.slice().sort((a,b)=>a.d.localeCompare(b.d)).map(e=>{
        const a=assetBy(e.asset)
        return [e.d,eventName(e),a?.name,a?code(a):'',e.qty,e.price,e.type==='transfer'?e.amount:settlement(e),e.fee,external(e),source(e),e.note,e.period]
      })])
  }else{
    csvFile('四时持仓',[
      ['名称','代码','类别','类型','数量','单价','市值','净投入','累计盈亏','价格来源','日期'],
      ...v.assets.map(a=>[a.name,code(a),v.groups.find(g=>g.id===a.group).name,types[a.kind],a.qty,a.price,a.value,a.basis,a.profit,a.source,a.markDate]),
      ['可用余额','',v.groups.find(g=>g.id===S.book.cashGroup).name,'现金',v.cash,1,v.cash,round(v.capital-sum(v.assets.map(a=>a.basis)))]
    ])
  }
  closeModal()
}

document.addEventListener('change',e=>{
  if(e.target.matches('select[name=filter]')){S.txFilter=e.target.value;S.txCount=30;after()}
  if(e.target.matches('select[name=txType]')){S.txType=e.target.value;S.txCount=30;after()}
})
document.addEventListener('input',e=>{
  if(!e.target.matches('input[name=txQuery]'))return
  S.txQuery=e.target.value;S.txCount=30
  const rows=filteredEvents()
  const count=$('#ledger-count'),body=$('#ledger-rows')
  if(count)count.textContent='共 '+rows.length+' 条流水'
  if(body)body.innerHTML=eventBody(rows)
})
setActions({
  record:id=>record(id),'record-type':id=>record(id==='more'?'transfer':id,$('#dialog select[name=asset]')?.value),
  'asset-buy':id=>record('buy',id),'asset-sell':id=>record('sell',id),
  'check-balance':id=>record('adjust',id),
  'asset-record':id=>record('dividend',id),'asset-transfer':id=>record('transfer',id),
  'asset-ledger':id=>{S.txFilter=id;S.txType='';S.txQuery='';S.ledgerTab='events';S.txCount=30;location.hash='ledger';enterPage('ledger')},
  'remove-event':removeEvent,'edit-event':editEvent,'edit-one':id=>{const e=S.book.events.find(e=>e.id===id);record(e.type,e.asset,e)},
  'undo-batch':batch=>confirmBox('撤回整批调仓？','将撤回该清单对应的存取款与买卖记录，再重算所有后续持仓。','撤回整批',async()=>{
    const b=copyBook();b.events=b.events.filter(e=>e.batch!==batch);await save(b,'已整批撤回')
  },true),
  'ledger-tab':id=>{S.ledgerTab=id;S.txCount=30;after()},
  'more-rows':()=>{S.txCount+=50;after()},snapshot:snapshotDay,csv,'csv-kind':csvKind
})
