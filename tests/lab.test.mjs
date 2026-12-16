import test from 'node:test'
import assert from 'node:assert/strict'
import {blankBook,assetFor,shift} from '../web/core/base.mjs'
import {baseOptions,validateOptions,copyMembers,interval,idle,distribute,simulationBook} from '../web/core/lab.mjs'
import {measure,rollingReturns,simulate} from '../web/core/metrics.mjs'
import {validateSeries} from '../web/core/validation.mjs'
import {prices} from '../portable/market.mjs'

const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,`${a} ≠ ${b}`)
const rows=values=>values.map((nav,i)=>({d:shift('2024-01-30',i),nav}))
const item={name:'虚拟基金',key:'f000901',kind:'fund'}
const custom=()=>({...baseOptions(null),start:'2024-01-01',end:'2024-04-01',members:[item,idle],targets:[.5,.5],capital:100,rule:'month',bps:100})
const series=values=>rows(values).map(({d,nav})=>({d,p:nav}))
const market=()=>({f000901:{...item,points:series([1,2,3,3,1.5])},sh000300:{key:'sh000300',kind:'index',points:series([5,10,20,9,12])}})

test('自选组合与账本隔离，闲置现金不计息，收益贡献扣费后等于组合收益',()=>{
  const original=blankBook('2024-01-01')
  original.prices.push({asset:'lab-f000901',d:'2024-02-03',p:999})
  original.events.push({type:'deposit',d:'2024-01-01',amount:789})
  const old=structuredClone(original)
  const o=custom(),b=simulationBook(o,original),r=simulate(b,market(),o)
  assert.deepEqual(original,old)
  assert.equal(b.prices.length+b.events.length,0)
  assert.equal(r.attribution.length,2)
  near(r.attribution[0].growth,.5);near(r.attribution[1].contribution,0)
  near(r.attribution.reduce((s,x)=>s+x.contribution,0)-r.fees/o.capital,r.stats.growth)
  near(r.attribution.reduce((s,x)=>s+x.end,0),1)
  near(r.hold.growth,.25)
  assert.equal(r.trades.length,1)
  assert.ok(r.fees>0)
})
test('跨市场对照只用共同日期，缺一日指数不能跳过组合的调仓日',()=>{
  const o={...custom(),reference:'sh000300'},b=simulationBook(o),m=market()
  m.sh000300.points.splice(2,1)
  m.sh000300.points.shift()
  const r=simulate(b,m,o)
  assert.equal(r.rows[0].d,'2024-01-31')
  assert.deepEqual(r.comparison.map(p=>p.d),['2024-01-31','2024-02-02','2024-02-03'])
  assert.equal(r.trades[0].d,'2024-02-01')
  near(r.comparison[0].ref,1);near(r.referenceStats.growth,.2)
  near(r.referenceStats.maxDD,-.1);near(r.comparison[1].refDD,-.1)
  assert.equal(r.clipped,true)
  m.sh000300.points.pop()
  assert.throws(()=>simulate(b,m,o),/共同交易日期/)
  delete m.sh000300
  assert.throws(()=>simulate(b,m,o),/指数行情/)
})
test('最大回撤修复按谷底到首次回到前高的自然日计算，未修复和无回撤分开',()=>{
  const x=measure(rows([1,1.2,1.2,.6,.9,1.2,1.05]))
  near(x.maxDD,-.5);assert.equal(x.from,'2024-02-01');assert.equal(x.repairDays,2)
  assert.equal(x.recovered,'2024-02-04')
  assert.equal(measure(rows([1,.5,.9])).repairDays,null)
  assert.equal(measure(rows([1,2,3])).from,null)
})
test('滚动持有对齐闰日、休市和样本尾端，持平不算盈利，过大缺口不伪造样本',()=>{
  const x=[['2024-01-30',1],['2024-01-31',2],['2024-02-29',2],['2024-04-01',1.5],['2024-12-30',99]].map(([d,nav])=>({d,nav}))
  const [one,six]=rollingReturns(x,[1,6])
  assert.equal(one.n,3);assert.equal(one.wins,1);near(one.average,.25);near(one.probability,1/3)
  near(one.best,1);near(one.worst,-.25)
  assert.equal(six.n,0);assert.equal(six.probability,null)
  assert.equal(interval('12','2024-02-29').start,'2023-02-28')
})
test('方案按类别和标的绑定，等权精确到 100%，拒绝重复代码、越界输入和失效方案',()=>{
  const b=blankBook()
  b.assets.push(assetFor(item,'equity','a1'),assetFor({...item,key:'f000902'},'equity','a2'))
  b.assets[1].weight=3
  const old=baseOptions(b)
  assert.deepEqual(copyMembers(b,old.targets).targets,[.125,.375,.5])
  assert.equal(simulationBook(old,b),b)
  b.assets.reverse()
  assert.throws(()=>simulationBook(old,b),/已变化/)
  for(let n=1;n<=20;n++){
    const w=distribute(Array(n).fill(0))
    near(w.reduce((x,y)=>x+y),1);assert.ok(Math.max(...w)-Math.min(...w)<.00011)
  }
  for(const invalid of [{members:[item,item]},{targets:[0,1]},{targets:[.2,.1]},{reference:'sz123456'},
    {members:[{...item,key:'sh000300',kind:'stock'},idle]},{start:'2024-02-30'},{bps:-1},{rf:5}]){
    assert.throws(()=>validateOptions({...custom(),...invalid},null))
  }
})
test('随身版指数读取价格日线，不发起复权请求，指数代码和类型必须对应',async t=>{
  const requests=[]
  t.mock.method(globalThis,'fetch',async url=>{
    requests.push(url)
    return Response.json({data:{sh000300:{qt:{sh000300:['','沪深300','000300']},day:[['2024-01-05','0','3250.32']]}}})
  })
  const value=await prices('sh000300')
  assert.equal(requests.length,1);assert.doesNotMatch(requests[0],/qfq$/)
  assert.equal(value.kind,'index');assert.equal(value.points[0].p,3250.32)
  assert.throws(()=>validateSeries({...value,kind:'stock'},'sh000300'))
  assert.throws(()=>validateSeries({...value,key:'sh012345'},'sh012345'))
})
