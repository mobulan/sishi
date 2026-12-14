import {S,copyBook,setActions,openModal,save,nextDay,confirmBox,showError} from './state.mjs'
import {today,actions,unit,exchange,round,requireThat as check,units} from './core/base.mjs'
import {replay,settlement} from './core/ledger.mjs'
import {propose,buyFromAmount,stageDraft,confirmLegs} from './core/strategy.mjs'
import {esc,$,all,act,btn,icon,segment,num,select,dateField,amountStat,money,price,qty,pct,fmt,note,empty,tag,csvFile,groupColor} from './ui.mjs'
import {assetBy} from './transactions.mjs'

function plainSheet(p) {
  const rows=p.events.map(e=>{
    const a=e.asset?assetBy(e.asset):null
    const order=a?(e.type==='buy'&&!exchange(a)?fmt(e.amount)+' 元':fmt(e.qty,6,0)+' '+unit(a)):fmt(e.amount)+' 元'
    return [actions[e.type],a?.name||'可用余额',a?.key.slice(-6)||'',order,e.price||'',settlement(e)]
  })
  return [['操作','标的','代码','委托','参考价','预计余额变动（元）'],...rows]
}
function draftRows(p) {
  return p.events.map(e=>{
    const a=assetBy(e.asset)
    const buying=e.type==='buy'
    const primary=!a||buying&&!exchange(a)?money(e.amount)+' 元':qty(e.qty)+' '+unit(a)
    const secondary=a?buying&&!exchange(a)?'约 '+qty(e.qty)+' 份':'约 '+money(Math.abs(settlement(e)))+' 元':''
    return `<div class="line draft-row">
      ${tag(actions[e.type],buying||e.type==='deposit'?'pale':'sun')}
      <div><b>${a?esc(a.name):'可用余额'}</b><small>${a?esc(a.key.slice(-6))+'　参考价 '+price(e.price):e.type==='deposit'?'先存入组合，再按清单执行':'核对到账后再取出'}</small></div>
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
          const keep=()=>save(stageDraft(S.book,plan,true),'已保存到概览，持仓和本金不变')
          if(S.book.draft)confirmBox('替换待核对清单？','上一份清单尚有 '+S.book.draft.events.length+' 笔未确认。替换仅清除这些待办，不影响已入账的记录。','替换清单',keep,true,()=>rebalance(state))
          else keep().catch(showError)
        }
      })
      update()
    },submit:()=>{if(plan)review(plan,state)}})
}

function review(plan,state) {
  const stored=!!plan.created
  const fields=plan.events.map((e,i)=>{
    const a=assetBy(e.asset), buy=e.type==='buy',fund=a&&buy&&!exchange(a)
    const title=a?esc(a.name):'可用余额'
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
  openModal('核对实际成交',`${note((stored?'清单保存于 '+plan.created+'，价格仍为当时的参考值。':'')+'只勾选已完成的操作，未勾选的将保留在概览待办中。请按实际回单核对，四时不会下单。','warn')}
    <div class="split"><label class="checkline"><input type="checkbox" name="separate">分别填写日期</label>
    ${stored?btn('draft-csv','导出清单','link','download'):''}</div>
    <div id="common-date">${dateField('day','统一确认日期',today(),nextDay(S.book))}</div>
    ${fields}
    <div class="panel fields" id="final-balances"></div>
    <label class="checkline"><input type="checkbox" name="checked" required>所选存取与交易已在平台完成，我已核对成交信息</label>`,
    {ok:'整批记账',size:'medium',back:stored?null:()=>rebalance(state),
      footer:stored?btn('drop-draft','清除待办','link danger-text','trash'):'',
      mount(form){
        const legs=all('[data-leg]',form)
        const update=e=>{
          const separate=form.elements.separate.checked
          $('#common-date',form).hidden=separate
          form.elements.day.disabled=separate
          for(const row of legs) {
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
          submit.textContent=items.length===legs.length?'整批记账':'确认 '+items.length+' 笔'
          try{
            const result=replay(confirmLegs(S.book,plan,items),S.market,S.quotes)
            output.innerHTML=amountStat('记账后余额（元）',money(result.cash))+amountStat('记账后本金（元）',money(result.capital))
            submit.disabled=false
          }catch(err){output.innerHTML=`<div class="full warning">${esc(err.message)}</div>`;submit.disabled=true}
        }
        form.addEventListener('input',update)
        form.addEventListener('click',e=>{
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
