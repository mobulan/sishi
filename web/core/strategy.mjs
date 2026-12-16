import {requireThat as check, round, units, sum, validNum, uid, exchange, floorStep, ceilStep, today} from './base.mjs'

// Largest-remainder allocation in cents. Redistribute capped portions until no
// remaining vehicle can accept them. Zero-weight instruments are a last resort.
export function allocate(amount, weights, limits) {
  const cents=weights.map(()=>0)
  const cap=weights.map((_,i)=>limits ? Math.max(0,Math.round(limits[i]*100)) : Number.MAX_SAFE_INTEGER)
  let left=Math.round(Math.abs(amount)*100)
  while(left>0) {
    const pool=weights.map((w,i)=>({w:Math.max(0,w),i})).filter(x=>cap[x.i]>cents[x.i])
    if(!pool.length) break
    let total=sum(pool.map(x=>x.w))
    if(total<1e-10) {pool.forEach(x=>x.w=1);total=pool.length}
    const full=pool.filter(x=>left*x.w/total>=cap[x.i]-cents[x.i])
    if(full.length) {
      for(const {i} of full){left-=cap[i]-cents[i];cents[i]=cap[i]}
      continue
    }
    const shares=pool.map(x=>({...x,part:left*x.w/total}))
    for(const {i,part} of shares) {
      const k=Math.floor(part)
      cents[i]+=k;left-=k
    }
    shares.sort((a,b)=>(b.part%1)-(a.part%1))
    for(const {i} of shares){if(left<=0)break;cents[i]++;left--}
  }
  return cents.map(c=>c?Math.sign(amount)*c/100:0)
}

export function decision(snapshot, flow, mode='smart') {
  const {groups,total,boundary}=snapshot
  check(['smart','full','target','gap'].includes(mode),'请选择调仓方式')
  if(mode==='full') {
    check(total>0,'暂无可调仓资产')
    const targets=allocate(total,groups.map(g=>g.target))
    return {mode,flow:0,label:'全量再平衡',changes:groups.map((g,i)=>round(targets[i]-g.value))}
  }
  check(validNum(flow) && flow!==0 && round(flow)===flow, '请输入非零存取金额，最多两位小数')
  check(flow>=-total, '取款不能超过组合总市值')
  const chosen=mode==='smart' ? (Math.abs(flow)>boundary+1e-8?'target':'gap') : mode
  const sign=Math.sign(flow)
  const weights=groups.map(g=>chosen==='target' ? g.target : Math.max(0,sign*((total+flow)*g.target-g.value)))
  const limits=flow<0?groups.map(g=>g.value):undefined
  return {mode:chosen,flow,label:chosen==='target' ? '按目标比例'+(flow>0?'买入':'卖出') : (flow>0?'填坑买入':'削峰卖出'),
    changes:allocate(flow,weights,limits)}
}

function splitGroup(g,change,full,available,cashGroup,warnings) {
  const actual=g.assets
  if(!actual.length) {
    if(change>0 && !cashGroup) warnings.push(g.name+' 尚未添加标的，预算留在可用余额')
    return []
  }
  let diff=change
  if(cashGroup) diff=full ? round(diff+available) : diff<0?Math.min(0,round(diff+available)):diff
  const values=actual.map(a=>a.value), weights=actual.map(a=>a.weight)
  if(!sum(weights)) {
    if(diff || full) warnings.push(g.name+' 的标的权重均为 0，未安排交易')
    return []
  }
  const target=allocate(round(sum(values)+diff),weights)
  const gaps=target.map((v,i)=>round(v-values[i]))
  const deltas=full?gaps:allocate(diff,gaps.map(n=>Math.max(0,Math.sign(diff)*n)),diff<0?values:undefined)
  return actual.flatMap((a,i)=>{
    if(!deltas[i])return []
    if(!a.price || a.pending) {warnings.push(a.name+' 缺少价格或份额，未安排交易');return []}
    return [{a,amount:deltas[i]}]
  })
}

function sellUnits(a, need, raisingCash) {
  if(need>=a.value-0.005)return a.qty
  const n=need/a.price
  const normal=raisingCash?ceilStep(n,a.step):floorStep(n,a.step)
  const odd=units(a.qty-floorStep(a.qty,a.step))
  if(!exchange(a) || !odd)return Math.min(a.qty,normal)
  const withOdd=units(odd+(raisingCash?ceilStep(n-odd,a.step):floorStep(n-odd,a.step)))
  return Math.min(a.qty,raisingCash?Math.min(normal,withOdd):Math.max(normal,withOdd))
}
// Keep the NAV and unit size as exact decimal factors until we round the
// number of steps. For example, 1.13 / 2 is exactly 56.5 hundredths.
function decimalParts(value){
  const [mantissa,exponent='0']=String(value).split('e')
  const [whole,fraction='']=mantissa.split('.')
  return {digits:BigInt(whole+fraction),scale:fraction.length-Number(exponent)}
}
function subscriptionQty(amount,fee,price,step){
  const fen=BigInt(Math.round(amount*100))-BigInt(Math.round(fee*100))
  const p=decimalParts(price),s=decimalParts(step)
  const power=p.scale+s.scale-2
  const numerator=fen*10n**BigInt(Math.max(power,0))
  const divisor=p.digits*s.digits*10n**BigInt(Math.max(-power,0))
  const count=(2n*numerator+divisor)/(2n*divisor)
  return units(Number(count)*step)
}
export function buyFromAmount(a,amount,price=a.price,fee=0) {
  if(!(amount>fee&&price>0&&a.step>0)||![amount,fee,price,a.step].every(Number.isFinite))return {amount:0,qty:0}
  if(!exchange(a))return {amount,qty:subscriptionQty(amount,fee,price,a.step)}
  const qty=floorStep((amount-fee)/price,a.step)
  return {amount:round(round(qty*price)+fee),qty}
}

// This function returns a draft. No mutation of the book or automatic execution.
export function propose(book, view, flow, mode='smart', d=today()) {
  const plan=decision(view,flow,mode)
  const full=plan.mode==='full',warnings=[],events=[]
  const lines=view.groups.flatMap((g,i)=>splitGroup(g,plan.changes[i],full,view.cash,g.id===book.cashGroup,warnings))
  const batch=uid()
  const push=fields=>events.push({id:uid(),d,batch,note:plan.label,...fields})
  if(plan.flow>0) push({type:'deposit',amount:plan.flow})
  let balance=round(view.cash+plan.flow)
  const sells=lines.filter(x=>x.amount<0).map(({a,amount})=>{
    const qty=sellUnits(a,-amount,false), upper=sellUnits(a,-amount,true)
    const value=round(qty*a.price)
    balance=round(balance+value)
    return {a,qty,upper,extra:round(round(upper*a.price)-value),gap:-amount-value}
  })
  // Round down first. Lifting every sale to a full lot can liquidate several
  // hundred units just to fund a small withdrawal. Fill only the shared gap.
  if(plan.flow<0) {
    const options=sells.filter(s=>s.extra>0)
    while(balance<0 && options.length) {
      options.sort((a,b)=>Math.max(0,a.extra+balance)-Math.max(0,b.extra+balance) || b.gap-a.gap)
      const choice=options.shift()
      choice.qty=choice.upper
      balance=round(balance+choice.extra)
    }
  }
  for(const {a,qty} of sells) {
    if(!qty || round(qty*a.price)<=0){warnings.push(a.name+' 不足一个卖出单位，已略过');continue}
    push({type:'sell',asset:a.id,qty,price:a.price,fee:0})
  }
  const buys=lines.filter(x=>x.amount>0)
  const budgets=buys.map(x=>x.amount)
  const intended=round(sum(budgets))
  if(intended>Math.max(0,balance)) warnings.push('可用资金低于理论买入额，已缩减买入预算')
  const debits=allocate(Math.max(0,Math.min(balance,intended)),budgets,budgets)
  buys.forEach(({a},i)=>{
    const trade=buyFromAmount(a,debits[i])
    if(trade.amount<a.min || !trade.qty || trade.amount>balance) {
      warnings.push(a.name+' 未达到起购金额或一个交易单位，预算保留为余额')
      return
    }
    push({type:'buy',asset:a.id,...trade,price:a.price,fee:0})
    balance=round(balance-trade.amount)
  })
  if(plan.flow<0)push({type:'withdraw',amount:-plan.flow})
  if(balance<0)warnings.push('预计到账不足，还差 '+(-balance).toFixed(2)+' 元，请调整卖出数量')
  return {...plan,events,balance,warnings}
}

// A saved proposal is deliberately separate from the journal. Only the lines
// explicitly selected at confirmation become events. Each carries a stable ID.
export function stageDraft(book,plan,replace=false) {
  check(!book.draft || replace,'已有待核对的清单，请先处理或确认替换')
  check(plan.events?.length,'清单没有可保存的操作')
  return {...book,draft:{created:plan.created||plan.events[0].d,events:structuredClone(plan.events)}}
}

export function confirmLegs(book,plan,selected) {
  check(selected.length,'请选择本次已完成的操作')
  const byID=new Map(selected.map(e=>[e.id,e]))
  const already=new Set(book.events.map(e=>e.id))
  const remaining=[],confirmed=[]
  for(const source of plan.events) {
    const item=byID.get(source.id)
    if(!item){remaining.push(source);continue}
    check(!already.has(item.id) && source.type===item.type && source.asset===item.asset && source.batch===item.batch,
      '清单已有变动，请重新载入')
    confirmed.push(item)
  }
  check(confirmed.length===selected.length,'有重复或不属于清单的记录')
  const next={...book,events:[...book.events,...confirmed]}
  if(book.draft?.events[0].batch===plan.events[0].batch)delete next.draft
  return remaining.length?stageDraft(next,{created:plan.created||plan.events[0].d,events:remaining}):next
}
