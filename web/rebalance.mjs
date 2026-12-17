import {S,copyBook,setActions,openModal,save,nextDay,confirmBox,showError} from './state.mjs'
import {today,actions,unit,exchange,round,requireThat as check,units} from './core/base.mjs'
import {replay,settlement} from './core/ledger.mjs'
import {propose,buyFromAmount,stageDraft,confirmLegs} from './core/strategy.mjs'
import {esc,$,all,act,btn,icon,segment,num,select,dateField,amountStat,money,tradeColumns,qty,qtyText,pct,fmt,note,empty,tag,csvFile,groupColor} from './ui.mjs'
import {assetBy} from './transactions.mjs'
import {navFund,ruleAt,pricedOrder,checkSale} from './core/orders.mjs'
import {statusOf,orderDetail,orderPreview,navSelect,datePricing} from './orders.mjs'

const autoLeg=e=>['buy','sell'].includes(e.type)&&navFund(assetBy(e.asset))
const legStatus=e=>statusOf(e,assetBy(e.asset))

function plainSheet(p) {
  const rows=p.events.map(e=>{
    const a=e.asset?assetBy(e.asset):null
    const order=a?(e.type==='buy'&&!exchange(a)?fmt(e.amount)+' 元':qtyText(e.qty)+' '+unit(a)):fmt(e.amount)+' 元'
    const s=p.created&&autoLeg(e)?legStatus(e):null
    return [actions[e.type],a?.name||'可用余额',a?.key.slice(-6)||'',order,
      s?s.price||'':e.price||'',s&&e.type==='sell'?s.net??'':settlement(e),s?s.navDate||'':e.d,
      s&&e.type==='buy'?s.qty||'':e.qty||'',s?s.ready?'正式净值':s.reason:'参考值']
  })
  return [['操作','标的','代码','委托','单价','预计余额变动（元）','计价日期','股数或份额','价格状态'],...rows]
}
function draftRows(p) {
  const columns=tradeColumns(p.events)
  return p.events.map(e=>{
    const a=assetBy(e.asset)
    const buying=e.type==='buy'
    const primary=!a||buying&&!exchange(a)?money(e.amount)+' 元':columns.qty(e.qty)+' '+unit(a)
    const secondary=a?buying&&!exchange(a)?'约 '+columns.qty(e.qty)+' 份':'约 '+money(Math.abs(settlement(e)))+' 元':''
    return `<div class="line draft-row">
      ${tag(actions[e.type],buying||e.type==='deposit'?'pale':'sun')}
      <div><b>${a?esc(a.name):'可用余额'}</b><small>${a?esc(a.key.slice(-6))+'　参考价 '+columns.price(e.price):e.type==='deposit'?'先存入组合，再按清单执行':'核对到账后再取出'}</small></div>
      <div><b>${primary}</b><small>${secondary}</small></div>
    </div>`
  }).join('')
}
function explanation(p,state) {
  if(p.mode==='full')return '按当前资产和类内权重归位。先卖后买，未用资金留在可用余额。'
  if(state.method!=='smart')return '采用手选策略计算。'+(p.mode==='target'?'按每类目标占比分配。':'按操作后目标与当前市值的缺口分配。')
  return `本次${state.direction==='in'?'存入':'取出'} ${money(Math.abs(p.flow))} 元，${p.mode==='target'?'大于':'不超过'}分界金额 ${money(S.view.boundary)} 元。分界金额为总资产 × 总偏离度 ${pct(S.view.theta)}。`
}
function projection(p,v) {
  return `<div class="projection">
    <div class="project-row muted"><span>类别</span><span>当前占比</span><span>理论调整（元）</span><span>预计占比</span></div>
    ${S.view.groups.map((g,i)=>`<div class="project-row"><span><i class="legend-dot" style="background:${groupColor(i)}"></i>${esc(g.name)}</span><span>${pct(g.ratio)}</span><b>${money(p.changes[i],true)}</b><span>${v?pct(v.groups[i].ratio):'—'}</span></div>`).join('')}
  </div>`
}
function rebalance(state={direction:S.view.triggered.length?'full':'in',amount:'',method:'smart'}) {
  const full=state.direction==='full'
  let plan
  openModal('智能调仓',`${segment('direction',[['in','存入'],['out','取出'],['full','再平衡']],state.direction,'form-segment')}
    <div class="fields" id="adjust-inputs" ${full?'hidden':''}>
       ${num('flow',state.direction==='out'?'取出金额（元）':'存入金额（元）',state.amount,'min="0.01" placeholder="0.00" autofocus '+(full?'disabled':''))}
       ${select('method','分配方式',[['smart','智能判断'],['gap',state.direction==='in'?'优先填坑':'优先削峰'],['target','按目标比例']],state.method)}
    </div>
    <div id="proposal" class="stack"></div>`,
   {size:'medium',ok:'核对实际成交',footer:btn('draft-save','保存待办','link','clock'),
    mount(form){
      const el=form.elements
      const body=$('#proposal')
      const ready=ok=>{
        $('#submit',form).disabled=!ok
        $('[data-act=draft-save]',form).disabled=!ok
      }
      function update() {
        state.amount=el.flow.value
        state.method=el.method.value
        const flow=full?0:(state.direction==='in'?1:-1)*Number(state.amount)
        ready(false);plan=null
        if(!full && !state.amount) {
          body.innerHTML=`<div class="fields panel">${amountStat('当前总资产（元）',money(S.view.total))}${amountStat('智能分界（元）',money(S.view.boundary))}
          ${amountStat('总偏离度',pct(S.view.theta))}${amountStat('单类触发阈值',fmt(S.book.threshold*100,4,0)+' 个百分点')}</div>
          ${note('金额不超过智能分界时，存入优先填补低配类别，取出优先削减超配类别。超过分界按目标比例分配。')}
          <div class="hint">这里只做试算。确认每笔真实成交后才会更新账本。</div>`
          return
        }
        try {
          const p=propose(S.book,S.view,flow,full?'full':state.method)
          plan=p
          const duplicate=S.book.events.some(e=>e.batch && e.d===today() && e.note===p.label &&
            (full || (flow>0?e.type==='deposit':e.type==='withdraw') && e.amount===Math.abs(p.flow)))
          if(duplicate)p.warnings.push('今天已有相同类型的调仓，请检查是否重复记账')
          if(S.view.assets.some(a=>a.inferred))p.warnings.push('部分期初份额由市值推算，卖出前请核实可用份额')
          if(full&&!S.view.triggered.length)p.warnings.unshift('当前没有单类超出阈值，以下是主动归位试算')
          let result
          try {result=replay({...S.book,events:[...S.book.events,...p.events]},S.market,S.quotes)}catch(e){p.warnings.push(e.message)}
          body.innerHTML=`<div class="panel stack tight"><div class="split"><b>${p.label}</b>
             <span class="hint">预计可用余额　${money(p.balance)} 元</span></div>
            <span class="hint">${explanation(p,state)}</span></div>
            ${projection(p,result)}
            ${p.warnings.length?note(p.warnings.map(esc).join('<br>'),'warn'):''}
            <div class="split"><h3>操作清单</h3>${btn('draft-csv','导出清单','link','download')}</div><span class="hint">按当前报价，未扣手续费。可先保存待办，成交后再核对。</span>
            <div>${p.events.length?draftRows(p):empty('当前无可执行的调整')}</div>`
          ready(p.events.length>0)
        }catch(e){body.innerHTML=note(esc(e.message),'warn')}
      }
      el.flow.oninput=el.method.onchange=update
      form.addEventListener('click',e=>{
        const target=e.target.closest('[data-act]')
        if(target?.dataset.act==='direction')rebalance({...state,direction:target.dataset.id})
        if(target?.dataset.act==='draft-csv' && plan)csvFile('四时调仓清单',plainSheet(plan))
        if(target?.dataset.act==='draft-save' && plan) {
          const keep=()=>stage(plan,state)
          if(S.book.draft)confirmBox('替换待核对清单？','上一份清单尚有 '+S.book.draft.events.length+' 笔未确认。替换仅清除这些待办，不影响已入账的记录。','替换清单',keep,true,()=>rebalance(state))
          else keep().catch(showError)
        }
      })
      update()
    },submit:()=>{if(plan)review(plan,state)}})
}

async function stage(plan,state){
  const orders=plan.events.filter(autoLeg)
  const sells=orders.filter(e=>e.type==='sell'),buys=orders.length-sells.length
  const store=updated=>{
    const next=stageDraft(S.book,updated,true)
    for(const e of next.draft.events)if(e.type==='sell'&&autoLeg(e))checkSale(next,S.market,e)
    return save(next,'已保存到概览，持仓和本金不变')
  }
  if(!orders.length)return store(plan)
  const label=sells.length?buys?'申请日期':'卖出日期':'买入日期'
  const summary=[buys&&buys+' 笔买入',sells.length&&sells.length+' 笔卖出'].filter(Boolean).join(' · ')
  openModal('保存调仓待办',`<div class="panel split"><b>场外基金</b><b>${summary}</b></div>
    ${dateField('d',label,today(),nextDay(S.book))}
    ${navSelect(ruleAt(Date.now()))}
    ${note('正式净值公布后自动计算买入份额和卖出净到账。清单中可逐笔修改日期和手续费，存取与其他交易仍按回单核对。')}`,{
    ok:'保存待办',back:()=>rebalance(state),
    mount(form){
      const el=form.elements
      let chosen=false
      form.onchange=e=>{
        if(e.target===el.navRule)chosen=true
        if(e.target===el.d&&!chosen)el.navRule.value=el.d.value===today()?ruleAt(Date.now()):'before'
        datePricing(el,label)
      }
      datePricing(el,label)
    },
    submit:fd=>store({...plan,created:today(),events:plan.events.map(e=>autoLeg(e)?
      {...e,d:fd.get('d'),navRule:fd.get('navRule')}:e)})
  })
}

function fundRow(e,i,title){
  const s=legStatus(e)
  return `<div class="panel stack tight order-leg" data-leg="${i}" data-order="${esc(e.id)}">
    <label class="checkline leg-title"><input type="checkbox" name="include" ${s.ready?'checked':'disabled'}>
      ${tag(actions[e.type],e.type==='sell'?'sun':'pale')}<b>${title}</b></label>
    <div class="order-preview" aria-live="polite">${orderPreview(s,e.navRule||'exact')}</div>
    <div class="split"><span class="hint">${e.type==='sell'?'卖出 '+qty(e.qty)+' 份':'扣款 '+money(e.amount)+' 元'} · 费用 ${money(e.fee||0)} 元</span>
      ${btn('review-order','查看详情','outline','right',e.id)}</div></div>`
}
// Preserve any partially reconciled exchange trades while inspecting a fund.
function remember(form,plan){
  const rows=new Map()
  for(const row of all('[data-leg]',form)){
    const controls=all('input',row)
    rows.set(plan.events[+row.dataset.leg].id,controls.map(el=>el.type==='checkbox'?el.checked:el.value))
  }
  return {rows,day:form.elements.day.value,separate:form.elements.separate.checked,top:$('.modal-body',form).scrollTop}
}

function review(plan,state,previous) {
  const stored=!!plan.created
  const hasOrders=stored&&plan.events.some(autoLeg)
  const onlyOrders=hasOrders&&plan.events.every(autoLeg)
  const hasSales=hasOrders&&plan.events.some(e=>e.type==='sell'&&autoLeg(e))
  const commonDate=stored&&!hasSales&&plan.created>=nextDay(S.book)?plan.created:today()
  const fields=plan.events.map((e,i)=>{
    const a=assetBy(e.asset), buy=e.type==='buy',fund=a&&buy&&!exchange(a)
    const title=a?esc(a.name):'可用余额'
    if(stored&&autoLeg(e))return fundRow(e,i,title)
    return `<div class="panel stack tight" data-leg="${i}">
      <label class="checkline leg-title"><input type="checkbox" name="include" checked>
        ${tag(actions[e.type],buy||e.type==='deposit'?'pale':'sun')}<b>${title}</b></label>
      <fieldset class="leg-fields">
        <div class="fields">
          <div class="leg-date" hidden>${dateField('confirmed','确认日期',today(),nextDay(S.book))}</div>
          ${!a?num('amount',actions[e.type]+'金额（元）',e.amount,'min="0.01"'):`
          ${fund?num('amount','实际扣款（元）',e.amount,'min="0.01"'):''}
          ${num('price','确认单价',e.price,'min="0.000001" '+(a.kind==='money'?'readonly':''))}
          ${num('qty','实际'+unit(a)+'数',e.qty,'min="0.000001"')}
          ${num('fee','手续费（元）',e.fee,'min="0"')}`}
        </div>
        <span class="hint leg-preview"></span>
      </fieldset>
    </div>`
  }).join('')
  openModal('核对实际成交',`${note((stored?'清单保存于 '+plan.created+'。':'')+(hasOrders?'场外交易自动匹配正式净值，点详情可改日期、费用或单笔确认。'+(onlyOrders?'':'其他价格仅供参考。'):'请按实际回单核对价格和份额。')+'只勾选已完成的操作，其余留在待办中。',hasOrders?'':'warn')}
    <div class="split"><label class="checkline" ${onlyOrders?'hidden':''}><input type="checkbox" name="separate">分别填写日期</label>
    ${stored?btn('draft-csv','导出清单','link','download'):''}</div>
    <div id="common-date">${dateField('day',hasOrders?'其他操作确认日期':'统一确认日期',commonDate,nextDay(S.book))}</div>
    ${hasOrders?`<div class="split"><span class="hint" id="order-progress"></span>${btn('order-refresh','刷新净值','link','refresh')}</div>`:''}
    ${fields}
    <div class="panel fields" id="final-balances"></div>
    <label class="checkline"><input type="checkbox" name="checked" required>所选存取与交易已在平台完成，我已核对成交信息</label>`,
    {ok:'整批记账',size:'medium',back:stored?null:()=>rebalance(state),
      footer:stored?btn('drop-draft','清除待办','link danger-text','trash'):'',
      mount(form){
        const legs=all('[data-leg]',form)
        if(previous){
          form.elements.day.value=previous.day
          form.elements.separate.checked=previous.separate
          for(const row of legs){
            const values=previous.rows.get(plan.events[+row.dataset.leg].id)
            if(!values)continue
            all('input',row).forEach((el,i)=>{
              if(el.type==='checkbox')el.checked=!el.disabled&&values[i]
              else el.value=values[i]
            })
          }
          $('.modal-body',form).scrollTop=previous.top
        }
        const update=e=>{
          if(hasOrders){
            const rows=legs.filter(row=>row.dataset.order)
            const ready=rows.filter(row=>!$('[name=include]',row).disabled).length
            $('#order-progress',form).textContent='场外交易 · '+ready+' / '+rows.length+' 笔已匹配净值'
          }
          const separate=form.elements.separate.checked
          $('#common-date',form).hidden=separate||onlyOrders
          form.elements.day.disabled=separate||onlyOrders
          for(const row of legs) {
            if(row.dataset.order)continue
            const include=$('[name=include]',row).checked
            const fields=$('fieldset',row)
            fields.hidden=fields.disabled=!include
            const date=$('[name=confirmed]',row)
            $('.leg-date',row).hidden=date.disabled=!separate
            if(e?.target.name==='separate' && separate)date.value=form.elements.day.value
          }
          const leg=e?.target.closest('[data-leg]')
          if(leg){
            const tx=plan.events[+leg.dataset.leg]
            const a=assetBy(tx.asset)
            if(a && ['amount','price','fee'].includes(e.target.name) && tx.type==='buy' && !exchange(a)) {
              $('[name=qty]',leg).value=buyFromAmount(a,+$('[name=amount]',leg).value,+$('[name=price]',leg).value,+$('[name=fee]',leg).value).qty
            }
          }
          const items=readLegs(form,plan)
          const output=$('#final-balances',form)
          const submit=$('#submit',form)
          if(!items.length){
            output.innerHTML='<span class="full hint">勾选已完成的操作后，可预览余额和本金。</span>'
            submit.textContent='确认记账';submit.disabled=true
            return
          }
          submit.textContent=items.length===legs.length?'整批记账':'确认 '+items.length+' 笔'
          try{
            const result=replay(confirmLegs(S.book,plan,items),S.market,S.quotes)
            output.innerHTML=amountStat('记账后余额（元）',money(result.cash))+amountStat('记账后本金（元）',money(result.capital))
            submit.disabled=false
          }catch(err){output.innerHTML=`<div class="full warning">${esc(err.message)}</div>`;submit.disabled=true}
        }
        if(hasOrders)S.dialog.onMarket=()=>{
          for(const row of legs.filter(r=>r.dataset.order)){
            const tx=plan.events[+row.dataset.leg]
            const status=legStatus(tx),box=$('[name=include]',row)
            box.disabled=!status.ready
            if(!status.ready)box.checked=false
            const output=$('.order-preview',row)
            const was=output.textContent
            output.innerHTML=orderPreview(status,tx.navRule||'exact')
            if(output.textContent!==was)form.elements.checked.checked=false
          }
          update()
        }
        form.addEventListener('input',update)
        form.addEventListener('click',e=>{
          const detail=e.target.closest('[data-act="review-order"]')
          if(detail){
            const saved=remember(form,plan)
            return orderDetail(detail.dataset.id,()=>review(S.book.draft,state,saved))
          }
          if(e.target.closest('[data-act="draft-csv"]'))csvFile('四时调仓清单',plainSheet(plan))
        })
        update()
      },
      submit:async(fd,form)=>{
        const b=confirmLegs(S.book,plan,readLegs(form,plan))
        await save(b,b.draft?'已记账，另有 '+b.draft.events.length+' 笔待核对':'调仓已记账，可在交易账本中撤回')
      }
    })
}
function readLegs(form,plan) {
  return all('[data-leg]',form).filter(row=>$('[name=include]',row).checked).map(row=>{
    if(row.dataset.order){
      const e=plan.events[+row.dataset.leg]
      return pricedOrder(e,legStatus(e))
    }
    const d=form.elements.separate.checked?$('[name=confirmed]',row).value:form.elements.day.value
    const tx={...plan.events[+row.dataset.leg],d}
    for(const input of all('input[type=number]',row))tx[input.name]=Number(input.value)
    const a=assetBy(tx.asset)
    if(a){
      if(tx.type==='buy' && exchange(a))tx.amount=round(round(tx.price*tx.qty)+tx.fee)
      $('.leg-preview',row).innerHTML=(tx.type==='buy'?'扣款 ':'净到账 ')+money(Math.abs(settlement(tx)))+' 元'
    }
    return tx
  })
}
setActions({
  rebalance:()=>rebalance(),
  'resume-draft':()=>review(S.book.draft),
  'drop-draft':()=>confirmBox('清除待核对清单？','已确认的记录、持仓和本金不会改变。','清除待办',async()=>{
    const b=copyBook();delete b.draft;await save(b,'已清除清单')
  },true,()=>review(S.book.draft))
})
