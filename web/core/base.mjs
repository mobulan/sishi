// Calendar strings throughout the application are dates in mainland China.
export const DAY = 86400000
export const today = (ms = Date.now()) => new Date(ms + 8 * 3600000).toISOString().slice(0, 10)
export const shift = (d, n) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10)
export const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY)
export const weekday = d => ![0, 6].includes(new Date(d).getUTCDay())
export function isDate(d) {
  return typeof d === 'string' && /^(19|20)\d\d-\d\d-\d\d$/.test(d)
    && Number.isFinite(Date.parse(d)) && shift(d, 0) === d
}
export function monthShift(d, n) {
  const first = new Date(d.slice(0,7) + '-01')
  first.setUTCMonth(first.getUTCMonth() + n)
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth()+1, 0)).getUTCDate()
  first.setUTCDate(Math.min(last, Number(d.slice(-2))))
  return first.toISOString().slice(0,10)
}
export function round(n, digits = 2) {
  const factor = 10 ** digits
  const v = Math.abs(n) * factor
  return (Math.sign(n) * Math.round(v + Number.EPSILON * v) / factor) || 0
}
export const units = n => round(n, 6)
export const sum = arr => arr.reduce((s, n) => s + n, 0)
export const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, hi))
export const exchange = a => a.kind === 'stock' || a.kind === 'etf'
export const unit = a => a.kind === 'stock' ? '股' : '份'
export const types = {fund:'场外基金', money:'货币基金', etf:'场内基金', stock:'股票', manual:'手动计价'}
export const actions = {transfer:'转入持仓',buy:'买入', sell:'卖出', deposit:'存入', withdraw:'取出', dividend:'现金分红',
  reinvest:'红利再投', adjust:'份额校准', interest:'现金利息', skip:'跳过定投'}
export const cycles = {daily:'每天', weekly:'每周', biweekly:'每两周', monthly:'每月'}
export const uid = () => 's' + [...crypto.getRandomValues(new Uint32Array(3))].map(x=>x.toString(36)).join('')
export function requireThat(cond, message) { if (!cond) throw new Error(message) }
export const validNum = (n, min = -1e12, max = 1e12) => Number.isFinite(n) && n >= min && n <= max
export const indexes = Object.freeze({sh000300:'沪深300',sh000905:'中证500',sh000016:'上证50'})
export const isIndex = key => Object.hasOwn(indexes,key)
export const isCode = key => /^(f|sh|sz)\d{6}$/.test(key)
export const floorStep = (n, step) => units(Math.floor(n / step + 1e-8) * step)
export const ceilStep = (n, step) => units(Math.ceil(n / step - 1e-8) * step)
export const isMultiple = (n, step) => Math.abs(n - units(Math.round(n/step)*step)) < 1e-7

export function blankBook(base = today()) {
  return {
    schema:1, name:'永久投资组合', base, threshold:0.09, rf:0, cashGroup:'cash', cash:0,
    groups:['股票','债券','黄金','现金'].map((name,i)=>({
      id:['equity','bond','gold','cash'][i], name, target:0.25
    })),
    assets:[], events:[], plans:[], prices:[], archive:[]
  }
}
export function assetFor(item, group, id = uid()) {
  return {
    id, key:item.key || 'm'+id, name:item.name, kind:item.kind, group,
    step:exchange(item) ? 100 : 0.01, weight:1, min:item.min || (exchange(item) ? 0 : 1),
    qty:0, price:0, basis:0
  }
}
export function categorize(item, book) {
  const info = [item.name, item.category || ''].join(' ')
  const id = item.kind==='money' ? book.cashGroup :
    /黄金|金价|贵金属/.test(info) ? 'gold' : /债|固收/.test(info) ? 'bond' : 'equity'
  return book.groups.find(g=>g.id===id)?.id || book.groups[0].id
}
export const dayOf = (plan, n) => plan.cycle==='monthly' ? monthShift(plan.start,n)
  : shift(plan.start, n*({daily:1, weekly:7, biweekly:14}[plan.cycle]))
// Always derive from the original day, so Jan 31 -> Feb 28 -> Mar 31.
export function schedule(book, plan, asOf = today()) {
  const done = new Set(book.events.filter(e=>e.plan===plan.id).map(e=>e.period))
  for(const o of book.pendingBuys||[])if(o.plan===plan.id)done.add(o.period)
  const due = []
  let next = plan.start
  for(let n=0; next<=asOf && n<50000; next=dayOf(plan,++n)) {
    if (!done.has(next)) due.push(next)
  }
  return {due, next, count:done.size}
}
