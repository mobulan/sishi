import {blankBook,assetFor,monthShift,today,round,sum,isDate,isCode,isIndex,validNum,requireThat as check} from './base.mjs'

export const rules=[['threshold','偏差超限'],['month','每月'],['quarter','每季度'],['year','每年'],['none','不再平衡']]
export const horizons=[['3','近3月'],['6','近6月'],['12','近1年'],['36','近3年'],['all','全部']]
export const idle={key:'cash',kind:'cash',name:'闲置现金'}
export const maxMembers=20

export function interval(months,end=today()){
  check(horizons.some(row=>row[0]===months),'请选择回测区间')
  return {start:months==='all'?'1980-01-01':monthShift(end,-Number(months)),end}
}

export function signature(book){
  // No quantities, prices, trades, notes or account names belong in a preset.
  return JSON.stringify([book.cashGroup,book.groups.map(g=>g.id),
    book.assets.map(a=>[a.group,a.key,a.kind,a.weight])])
}

export function baseOptions(book){
  return {...interval('36'),capital:100000,bps:0,rule:'threshold',reference:'hold',
    threshold:book?.threshold??.09,rf:book?.rf??0,
    mode:book?'current':'custom',signature:book?signature(book):'',
    members:[],targets:book?book.groups.map(g=>g.target):[]}
}

// Assign residual units by largest remainder so the displayed weights always sum to 100.
export function distribute(weights){
  if(!weights.length)return []
  const total=sum(weights)
  const ideal=weights.map(w=>10000*(total>0?w/total:1/weights.length))
  const value=ideal.map(Math.floor)
  const order=ideal.map((v,i)=>({i,part:v-value[i]})).sort((a,b)=>b.part-a.part)
  const remaining=10000-sum(value)
  for(let k=0;k<remaining;k++)value[order[k].i]++
  return value.map(v=>v/10000)
}
export function copyMembers(book,targets){
  const members=[],weights=[]
  for(const [i,group] of book.groups.entries()){
    const groupAssets=book.assets.filter(a=>a.group===group.id&&a.weight>0)
    const denom=sum(groupAssets.map(a=>a.weight))
    for(const {key,kind,name,weight} of groupAssets){
      if(!isCode(key)||isIndex(key))continue
      members.push({key,kind,name})
      weights.push(targets[i]*weight/denom)
    }
    if(!groupAssets.length && group.id===book.cashGroup) {
      members.push({...idle});weights.push(targets[i])
    }
  }
  return {members,targets:distribute(weights)}
}

export function validateOptions(o,book) {
  check(o&&['current','custom'].includes(o.mode),'回测方案格式有误')
  check(isDate(o.start)&&isDate(o.end)&&o.start<o.end&&o.end<=today(),'结束日期须晚于起始日期且不晚于今天')
  check(o.reference==='hold'||isIndex(o.reference),'请重新选择基准')
  check(rules.some(([k])=>k===o.rule)&&validNum(o.capital,1,1e10)&&validNum(o.bps,0,1000)&&
    validNum(o.threshold,0,1)&&validNum(o.rf,-.5,1),'请检查金额、费率、阈值与无风险利率')
  const {members,targets}=o
  check(Array.isArray(members)&&Array.isArray(targets),'请检查方案中的回测标的')
  if(o.mode==='current') {
    check(book&&o.signature===signature(book)&&targets.length===book.groups.length&&members.length===0,
      '当前组合的类别、标的或类内权重已变化，请根据当前配置重新设置回测')
  } else {
    check(members.length>0&&members.length<=maxMembers&&targets.length===members.length,'请添加 1 至 '+maxMembers+' 个回测标的')
    check(new Set(members.map(a=>a.key)).size===members.length,'不能重复选择同一标的')
    for(const a of members) {
      check(typeof a.name==='string'&&a.name.trim()&&a.name.length<=120&&typeof a.key==='string'&&
        (a.key==='cash'?a.kind==='cash':isCode(a.key)&&!isIndex(a.key)&&
          (a.key.startsWith('f')?['fund','money']:['etf','stock']).includes(a.kind)),'回测标的名称、代码或类型有误')
    }
    check(members.some((a,i)=>a.key!=='cash'&&targets[i]>0),'请至少选择一个权重大于零、可取得行情的标的')
  }
  check(targets.every(n=>validNum(n,0,1))&&Math.abs(sum(targets)-1)<1e-8,'目标占比合计须为 100%')
  return o
}

export function simulationBook(o,current) {
  validateOptions(o,current)
  if(o.mode==='current')return current
  // A synthetic category per security allows drift checks on individual weights.
  // There is deliberately no access to account events, manual prices or balances.
  const b=blankBook(o.start)
  b.rf=o.rf;b.threshold=o.threshold
  b.groups=o.members.map(({key,name},i)=>({id:key,name,target:o.targets[i]}))
  b.assets=o.members.filter(a=>a.key!=='cash').map(a=>assetFor(a,a.key,'lab-'+a.key))
  return b
}
