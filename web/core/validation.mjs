import {requireThat as check, isDate, validNum, isCode, isIndex, types, actions, cycles, exchange, sum, round, isMultiple, today} from './base.mjs'

const idOK = id => typeof id==='string' && /^[a-zA-Z0-9_-]{1,80}$/.test(id) && !(id in Object.prototype)
const label = (s, max = 80) => typeof s==='string' && s.trim().length>0 && s.length<=max
const amount = x => validNum(x,0.01) && round(x)===x
function checkHoldingCost(item){
  if(item.holdingCost!=null)check(item.qty>0 && amount(item.holdingCost),'持有成本须对应已有份额，金额为正且最多两位小数')
}

function ids(arr, n, name) {
  check(Array.isArray(arr) && arr.length<=n, name+'列表缺失或过长')
  const result = new Set()
  for (const item of arr) {
    check(item && idOK(item.id) && !result.has(item.id), name+'编号无效或重复')
    result.add(item.id)
  }
  return result
}

export function validate(book, end = today()) {
  check(book && book.schema===1, '不支持的账本版本')
  check(label(book.name,40), '请填写组合名称（最多 40 字）')
  check(isDate(book.base) && book.base<=end && book.base>='1980-01-01', '期初日期无效或晚于今天')
  check(validNum(book.threshold,0,1) && validNum(book.rf,-0.5,1), '请检查再平衡阈值和无风险利率')
  check(validNum(book.cash,0) && round(book.cash)===book.cash, '期初可用余额无效')
  const groups = ids(book.groups,24,'资产类别')
  const assets = ids(book.assets,150,'标的')
  const eventIDs=ids(book.events,50000,'流水')
  ids(book.plans,300,'定投')
  check(groups.has(book.cashGroup), '请保留余额对应的现金类别')
  check(book.groups.every(g=>label(g.name,20) && validNum(g.target,0,1)) &&
    Math.abs(sum(book.groups.map(g=>g.target))-1)<1e-8,'各类目标必须非负且合计 100%')
  check(new Set(book.groups.map(g=>g.name)).size===groups.size,'类别名称不能重复')
  const keys=new Set()
  for(const a of book.assets) {
    check(groups.has(a.group) && label(a.name) && Object.hasOwn(types,a.kind), '请检查标的名称、类型或所属类别')
    check(typeof a.key==='string' && !keys.has(a.key) && (a.kind==='manual' ? /^m[\w-]{1,80}$/.test(a.key)
      : isCode(a.key) && !isIndex(a.key) && exchange(a)===!a.key.startsWith('f')), a.name+' 的代码与市场不匹配或已添加')
    keys.add(a.key)
    check(validNum(a.weight,0,1e6) && validNum(a.step,0.000001,1e6) && validNum(a.min,0,1e9), a.name+' 的交易单位或权重无效')
    check(!exchange(a) || Number.isInteger(a.step) && Number.isInteger(a.qty), '场内数量与每手单位应为整数')
    check(validNum(a.qty,0) && validNum(a.price,0,1e8) && validNum(a.basis) && (!a.qty || a.price>0), a.name+' 的期初份额、价格或本金无效')
    checkHoldingCost(a)
    check((a.opening==null || validNum(a.opening,0)) && (!a.pending || validNum(a.opening,0)), '待核对市值无效')
    check(!a.inferred || validNum(a.opening,0),'原始持仓市值缺失')
    check(a.kind!=='money' || !a.qty || a.price===1, '货币基金按面值 1 元计价')
  }
  check(Array.isArray(book.archive) && book.archive.length<=20000,'历史快照缺失或过长')
  let last=''
  for(const r of book.archive) {
    check(isDate(r.d) && r.d>last && r.d<=book.base && Array.isArray(r.v) && Array.isArray(r.b)
      && r.v.length===r.b.length && r.v.length<=groups.size && r.v.every(n=>validNum(n,0))
      && r.b.every(n=>validNum(n)) && validNum(r.total,0) && validNum(r.capital)
      && Math.abs(sum(r.v)-r.total)<.011 && Math.abs(sum(r.b)-r.capital)<.011,'历史快照日期或总计不一致')
    last=r.d
  }
  check(!last || last===book.base,'期初日期与历史末行不一致')
  const periods=new Set()
  const orders=book.pendingBuys===undefined?[]:book.pendingBuys
  const orderIDs=ids(orders,5000,'买入待办')
  const sells=book.pendingSells===undefined?[]:book.pendingSells
  for(const id of ids(sells,5000,'卖出待办')){
    check(!orderIDs.has(id),'买卖待办编号重复')
    orderIDs.add(id)
  }
  const eligible=new Set(book.assets.filter(a=>a.kind==='fund'&&!a.pending).map(a=>a.id))
  const rules=['exact','before','after']
  for(const list of [orders,sells])for(const o of list){
    const selling=list===sells
    check(!eventIDs.has(o.id)&&eligible.has(o.asset)&&!o.batch&&
      isDate(o.d)&&o.d>=book.base&&(!last||o.d>last)&&(o.navRule==='exact'||o.d<=today())&&rules.includes(o.navRule)&&
      validNum(o.fee,0)&&round(o.fee)===o.fee&&
      typeof o.outside==='boolean'&&o.price==null&&
      (o.note==null||typeof o.note==='string'&&o.note.length<=300),selling?'卖出待办的标的、日期或手续费无效':'买入待办的标的、日期或金额无效')
    if(selling){
      check(o.type==='sell'&&o.plan==null&&o.period==null&&o.amount==null&&validNum(o.qty,.000001)&&round(o.qty,6)===o.qty,'卖出待办的数量或类型无效')
    }else check(o.type==='buy'&&amount(o.amount)&&o.fee<o.amount&&o.qty==null,'买入待办金额或类型无效')
    if(o.plan!=null||o.period!=null){
      const key=o.plan+'/'+o.period
      check(idOK(o.plan)&&isDate(o.period)&&o.period<=o.d&&!periods.has(key),'定投期次已处理或日期无效')
      periods.add(key)
    }
  }
  const staged=book.draft?.events
  if(book.draft!=null){
    const pendingIDs=ids(staged,302,'待核对清单')
    check(isDate(book.draft.created) && book.draft.created<=end && staged.length>0 &&
      [...pendingIDs].every(id=>!eventIDs.has(id)&&!orderIDs.has(id)) &&
      staged.every(e=>(e.navRule==null||['sell','buy'].includes(e.type)&&eligible.has(e.asset)&&rules.includes(e.navRule))&&idOK(e.batch) && e.batch===staged[0].batch && !e.plan && !e.outside &&
        ['deposit','withdraw','buy','sell'].includes(e.type) && (e.type==='buy'||e.type==='sell'?assets.has(e.asset):!e.asset)),
      '待核对清单无效或已经记账')
  }
  const moneyAssets=new Set(book.assets.filter(a=>a.kind==='money').map(a=>a.id))
  const checkedBalances=new Set()
  for(const e of staged?[...book.events,...staged]:book.events) {
    check(e.batch==null || idOK(e.batch),'调仓批次编号无效')
    check(isDate(e.d) && e.d>=book.base && (!last || e.d>last || !eventIDs.has(e.id)) && (e.d<=end||(!eventIDs.has(e.id)&&e.navRule==='exact')),
      '流水日期必须在期初'+(last?'之后':'当天或以后')+'且不晚于今天')
    check(Object.hasOwn(actions,e.type) && (e.note==null || typeof e.note==='string' && e.note.length<=300),'流水类型或备注无效')
    check(e.outside==null || typeof e.outside==='boolean','资金来源无效')
    if(e.balanceCheck!=null){
      check(e.balanceCheck===true && e.type==='adjust' && moneyAssets.has(e.asset) &&
        validNum(e.qty,0) && round(e.qty)===e.qty,'货币基金核对余额须为非负金额，最多两位小数')
    }
    if(eventIDs.has(e.id) && moneyAssets.has(e.asset) && e.type!=='skip'){
      const key=e.asset+'/'+e.d
      check(!checkedBalances.has(key),e.d+' 已核对日终余额，请编辑已有核对记录。补记同日交易前请先删除核对记录。')
      if(e.balanceCheck)checkedBalances.add(key)
    }
    if(e.plan || e.type==='skip') {
      const key=e.plan+'/'+e.period
      check(idOK(e.plan) && isDate(e.period) && e.period<=e.d && !periods.has(key),'定投期次已处理或确认日早于计划日')
      periods.add(key)
    }
    if(e.type==='skip')continue
    if(!['deposit','withdraw','interest'].includes(e.type)) check(assets.has(e.asset),'该标的还有关联流水，无法删除')
    if(['deposit','withdraw','interest','dividend','buy'].includes(e.type)) check(amount(e.amount),'金额须为正数，最多保留两位小数')
    if(e.type==='transfer'){
      check(validNum(e.amount,0)&&round(e.amount)===e.amount&&validNum(e.price,0.000001,1e8),'转入的净投入或当日单价无效')
      checkHoldingCost(e)
    }
    if(['transfer','buy','sell','adjust','reinvest'].includes(e.type)) {
      check(validNum(e.qty,e.type==='adjust'?0:0.000001) && round(e.qty,6)===e.qty,'请输入有效份额，最多六位小数')
      if(['buy','sell'].includes(e.type)) {
        check(validNum(e.price,0.000001,1e8), '请填写实际成交价或确认净值')
        check(validNum(e.fee??0,0) && round(e.fee??0)===(e.fee??0),'手续费无效')
      }
    }
  }
  for (const p of book.plans) {
    check(assets.has(p.asset) && amount(p.amount) && Object.hasOwn(cycles,p.cycle) && isDate(p.start) && p.start>=book.base
      && (!last || p.start>last) && typeof p.active==='boolean' && typeof p.outside==='boolean', '请检查定投标的、金额、周期及起始日期')
  }
  check(Array.isArray(book.prices) && book.prices.length<=50000,'手动报价列表无效')
  const dates=new Set()
  for(const p of book.prices) {
    check(assets.has(p.asset) && isDate(p.d) && p.d<=end && validNum(p.p,0.000001,1e8) && !dates.has(p.asset+p.d),'手动报价日期、标的或价格无效')
    dates.add(p.asset+p.d)
  }
  return book
}

export function verifyUnits(a, qty, available, selling) {
  check(!a.pending,'请先核对 '+a.name+' 的期初份额')
  if (selling) check(qty<=available+1e-7, a.name+' 的卖出数量超过持有数量')
  if(exchange(a)) check(Number.isInteger(qty),'场内交易数量必须是整数')
  const all=selling && Math.abs(available-qty)<1e-7
  const odd=selling && exchange(a) && isMultiple(available-qty,a.step)
  check(all || odd || isMultiple(qty,a.step), a.name+' 的数量须符合交易单位 '+a.step+'，也可全部卖出')
}

export function validateSeries(series, key) {
  check(series?.key===key && isCode(key) &&
    (isIndex(key)?['index']:key.startsWith('f')?['fund','money']:['stock','etf']).includes(series.kind) && Array.isArray(series.points) &&
    series.points.length>0 && series.points.length<=30000, '行情数据格式不符')
  let prev=''
  const max=today()
  for(const p of series.points) {
    check(isDate(p.d) && p.d>prev && p.d<=max && validNum(p.p,0.000001,1e8) &&
      (p.e==null || typeof p.e==='string' && p.e.length<=500) &&
      (series.kind!=='money' || p.p===1 && validNum(p.i??0,-1000,1000)) &&
      (p.r===undefined || validNum(p.r,-1,10)) && (p.a==null || validNum(p.a,0.000001,1e8)),'行情记录异常')
    prev=p.d
  }
  return series
}
