import {S,copyBook,setActions,openModal,save,nextDay,toast} from './state.mjs'
import {today,actions,unit,exchange,round,requireThat as check,units} from './core/base.mjs'
import {replay,settlement} from './core/ledger.mjs'
import {propose,buyFromAmount} from './core/strategy.mjs'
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
   {size:'medium',ok:'核对实际成交',footer:btn('draft-csv','导出清单','link','download'),
    mount(form){
      const el=form.elements
      const body=$('#proposal')
      const ready=ok=>{
        $('#submit',form).disabled=!ok
        $('[data-act=draft-csv]',form).disabled=!ok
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
            <div class="split"><h3>操作清单</h3><span class="hint">按当前报价，未扣手续费</span></div>
            <div>${p.events.length?draftRows(p):empty('当前无可执行的调整')}</div>`
          ready(p.events.length>0)
        }catch(e){body.innerHTML=note(esc(e.message),'warn')}
      }
      el.flow.oninput=el.method.onchange=update
      form.addEventListener('click',e=>{
        const target=e.target.closest('[data-act]')
        if(target?.dataset.act==='direction')rebalance({...state,direction:target.dataset.id})
        if(target?.dataset.act==='draft-csv' && plan)csvFile('四时调仓清单',plainSheet(plan))
      })
      update()
    },submit:()=>{if(plan)review(plan,state)}})
}

function review(plan,state) {
  const fields=plan.events.map((e,i)=>{
    const a=assetBy(e.asset)
    if(!a)return `<div class="panel stack" data-leg="${i}">${num('amount',actions[e.type]+'金额（元）',e.amount,'min="0.01"')}</div>`
    const buy=e.type==='buy',fund=buy&&!exchange(a)
    return `<div class="panel stack tight" data-leg="${i}"><div class="row-gap">${tag(actions[e.type],buy?'pale':'sun')}<b>${esc(a.name)}</b></div>
     <div class="fields">
       ${fund?num('amount','实际扣款（元）',e.amount,'min="0.01"'):''}
       ${num('price','确认单价',e.price,'min="0.000001" '+(a.kind==='money'?'readonly':''))}
       ${num('qty','实际'+unit(a)+'数',e.qty,'min="0.000001"')}
       ${num('fee','手续费（元）',e.fee,'min="0"')}
     </div>
     <span class="hint leg-preview"></span>
    </div>`
  }).join('')
  openModal('核对实际成交',`${note('请按真实回单校对日期、单价、份额和费用。若各笔在不同日期确认，请改用「记一笔」分开记录。这里不会向平台下单。','warn')}
    ${dateField('day','统一确认日期',today(),nextDay(S.book))}
    ${fields}
    <div class="panel fields" id="final-balances"></div>
    <label class="checkline"><input type="checkbox" required>以上存取与交易已在平台完成，我已核对成交信息</label>`,
    {ok:'整批记账',size:'medium',back:()=>rebalance(state),
      mount(form){
        const update=e=>{
          const leg=e?.target.closest('[data-leg]')
          if(leg){
            const tx=plan.events[+leg.dataset.leg]
            const a=assetBy(tx.asset)
            if(a && e.target.name!=='qty' && tx.type==='buy' && !exchange(a)) {
              $('[name=qty]',leg).value=buyFromAmount(a,+$('[name=amount]',leg).value,+$('[name=price]',leg).value,+$('[name=fee]',leg).value).qty
            }
          }
          const items=readLegs(form,plan)
          const output=$('#final-balances',form)
          try{
            const result=replay({...S.book,events:[...S.book.events,...items]},S.market,S.quotes)
            output.innerHTML=amountStat('记账后余额（元）',money(result.cash))+amountStat('记账后本金（元）',money(result.capital))
            $('#submit',form).disabled=false
          }catch(err){output.innerHTML=`<div class="full warning">${esc(err.message)}</div>`;$('#submit',form).disabled=true}
        }
        form.addEventListener('input',update)
        update()
      },
      submit:async(fd,form)=>{
        const b=copyBook()
        b.events.push(...readLegs(form,plan))
        await save(b,'调仓已记账，可在交易账本中整批撤回')
      }
    })
}
function readLegs(form,plan) {
  return all('[data-leg]',form).map(row=>{
    const tx={...plan.events[+row.dataset.leg],d:form.elements.day.value}
    for(const input of all('input',row))tx[input.name]=Number(input.value)
    const a=assetBy(tx.asset)
    if(a){
      if(tx.type==='buy' && exchange(a))tx.amount=round(round(tx.price*tx.qty)+tx.fee)
      $('.leg-preview',row).innerHTML=(tx.type==='buy'?'扣款 ':'净到账 ')+money(Math.abs(settlement(tx)))+' 元'
    }
    return tx
  })
}
setActions({rebalance:()=>rebalance()})
