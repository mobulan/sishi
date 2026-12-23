import test from 'node:test'
import assert from 'node:assert/strict'
import {blankBook,assetFor,schedule} from '../web/core/base.mjs'
import {validate} from '../web/core/validation.mjs'
import {replay} from '../web/core/ledger.mjs'
import {firstPossible,ruleAt,stageOrder,confirmOrder,changeOrder,orderStatus,orderList,pendingKeys} from '../web/core/orders.mjs'

const d0='2024-02-07',fri='2024-02-09',mon='2024-02-19',next='2024-02-20'
const a=assetFor({key:'f000901',name:'演示联接基金',kind:'fund'},'equity','a')
const order={id:'o',type:'buy',asset:a.id,d:fri,navRule:'before',amount:1001,fee:1,outside:true}
const market={f000901:{kind:'fund',key:'f000901',points:[{d:d0,p:1},{d:mon,p:2},{d:next,p:2.2}]}}
function fixture(){
  const b=blankBook(d0)
  b.assets=[{...a}]
  return b
}
test('北京时间 15:00 起按下一交易日计价，跨周末、长假和指定日期分开处理',()=>{
  assert.equal(ruleAt(Date.parse('2024-02-09T06:59:59Z')),'before')
  assert.equal(ruleAt(Date.parse('2024-02-09T07:00:00Z')),'after')
  assert.equal(firstPossible(fri,'after'),'2024-02-12')
  assert.equal(firstPossible('2024-02-11','before'),'2024-02-12')
  assert.equal(firstPossible('2024-02-11','exact'),'2024-02-11')
  assert.equal(orderStatus(order,a,market[a.key],fri).ready,false)
  const s=orderStatus(order,a,market[a.key],next)
  assert.equal(s.rolled,true);assert.equal(s.navDate,mon);assert.equal(s.qty,500)
  assert.equal(orderStatus({...order,navRule:'exact'},a,market[a.key],next).ready,false)
  assert.equal(orderStatus({...order,d:mon,navRule:'after'},a,market[a.key],next).navDate,next)
  assert.equal(orderStatus({...order,d:mon,navRule:'before'},a,market[a.key],next).navDate,mon)
})
test('只使用对应基金正式净值，不使用旧价、估算、手动价或未发生的未来报价',()=>{
  const o={...order,d:mon}
  const b=stageOrder(fixture(),o)
  b.prices.push({asset:a.id,d:mon,p:8})
  for(const s of [undefined,{...market[a.key],key:'f999999'},{...market[a.key],kind:'money'},
    {...market[a.key],points:[{d:d0,p:1}]},{...market[a.key],points:[{d:mon,p:7,estimated:true}]}]){
    assert.equal(orderStatus(o,a,s).ready,false)
  }
  assert.equal(orderStatus(o,a,market[a.key],fri).ready,false)
  assert.equal(orderStatus(order,a,{...market[a.key],points:[{d:mon,p:1}]}).ready,false)
  assert.throws(()=>confirmOrder(b,{},o.id),/尚未公布/)
  assert.deepEqual([...pendingKeys(b,{},mon)],[a.key]);assert.equal(pendingKeys(b,market,next).size,0)
  const v=replay(b,{}, {[a.key]:{d:mon,t:'14:00',p:11}},mon)
  assert.equal(v.capital,0);assert.equal(v.total,0)
  assert.equal(orderList(b,market)[0].status.price,2)
})
test('迟到的确认按净值日入账，新份额只参与后续涨跌，扣费一次且不能重复确认',()=>{
  const b=stageOrder(fixture(),order)
  const copy=JSON.parse(JSON.stringify(b))
  const booked=confirmOrder(copy,market,order.id)
  assert.equal(b.events.length,0);assert.equal(b.pendingBuys.length,1)
  assert.equal(booked.pendingBuys.length,0)
  assert.equal(booked.events[0].d,mon)
  const v=replay(booked,market,{},next)
  assert.equal(v.assets[0].qty,500);assert.equal(v.capital,1001)
  assert.equal(v.rows.find(r=>r.d===mon).pnl,-1)
  assert.equal(v.current.pnl,100);assert.equal(v.profit,99)
  assert.throws(()=>confirmOrder(booked,market,order.id),/已处理/)
})
test('定投按每期回单费用算份额，含费扣款只计一次，零手续费保持原收益率',()=>{
  for(const fee of [1,0]){
    const b=fixture()
    for(const d of [d0,mon]){
      const o={...order,id:'o'+d,amount:1000,fee,plan:'plan',period:d,d,navRule:'exact'}
      b.events=confirmOrder(stageOrder(b,o),market,o.id).events
    }
    const v=replay(b,market,{},next),position=v.assets[0]
    assert.equal(position.qty,fee?1498.5:1500)
    assert.equal(position.holdingCost,2000)
    assert.equal(position.holdingProfit,fee?1296.7:1300)
    assert.equal(position.holdingRate,position.holdingProfit/2000)
    assert.equal(v.rate,position.holdingRate)
  }
})
test('调仓待办沿用批次编号，只确认一笔，内部余额买入不会重复计本金',()=>{
  const b=fixture()
  b.cash=1400
  b.draft={created:fri,events:[{...order,batch:'bundle',outside:false,price:7,qty:142.86},
    {id:'cash',d:fri,type:'withdraw',batch:'bundle',amount:10}]}
  const pending=orderList(b,market)
  assert.equal(pending[0].draft,true);assert.equal(pending[0].status.qty,500)
  const nextBook=confirmOrder(b,market,order.id)
  assert.equal(nextBook.draft.events.length,1)
  assert.equal(nextBook.events[0].batch,'bundle')
  const v=replay(nextBook,market,{},next)
  assert.equal(v.cash,399);assert.equal(v.capital,1400)
  assert.equal(v.total,1499)
})
test('定投待办占用期次，撤销恢复提醒，回单可覆盖费用和份额',()=>{
  const b=fixture()
  const p={id:'p',asset:a.id,cycle:'monthly',start:fri,active:true,outside:true,amount:1001}
  b.plans=[p]
  const waiting=stageOrder(b,{...order,plan:p.id,period:fri})
  validate(waiting)
  assert.deepEqual(schedule(waiting,p,next).due,[])
  assert.throws(()=>validate({...waiting,events:[{id:'skip',asset:a.id,d:mon,plan:p.id,period:fri,type:'skip'}]}),/定投/)
  const cancelled=changeOrder(waiting,order.id,null)
  assert.deepEqual(schedule(cancelled,p,next).due,[fri])
  const v=confirmOrder(waiting,{},order.id,{d:mon,qty:500.5,price:2,fee:0})
  validate(v)
  assert.equal(v.events[0].qty,500.5);assert.equal(v.events[0].period,fri)
  assert.equal(schedule(v,p,next).due.length,0)
})
test('拒绝错误日期、重复 ID、非法金额及把场内证券伪装为净值待办',()=>{
  for(const bad of [{amount:0},{fee:-1},{fee:1001},{d:'2024-02-30'},{navRule:'estimate'},{qty:99},{asset:'missing'}])
    assert.throws(()=>validate(stageOrder(fixture(),{...order,...bad})))
  const b=stageOrder(fixture(),order)
  assert.throws(()=>stageOrder(b,order))
  b.assets[0].key='sh510300';b.assets[0].kind='etf';b.assets[0].step=100
  assert.throws(()=>validate(b),/买入待办/)
})

test('旧调仓单不用参考价入账，价格补齐后才能确认，缺失指定日不能改用下一天',()=>{
  const b=fixture()
  const leg={...order,batch:'old',outside:false,price:10,qty:100,d:mon}
  delete leg.navRule
  b.cash=1100
  b.draft={created:fri,events:[leg]}
  const missing={[a.key]:{...market[a.key],points:[{d:d0,p:1},{d:next,p:2.2}]}}
  validate(b)
  assert.equal(orderList(b,missing)[0].status.ready,false)
  assert.throws(()=>confirmOrder(b,missing,leg.id),/尚未公布/)
  assert.equal(pendingKeys(b,missing,next).size,0)
  assert.equal(pendingKeys(b,missing,next,true).size,1)
  assert.throws(()=>stageOrder(b,order),/重复/)
  const done=confirmOrder(b,market,leg.id)
  assert.equal(done.events[0].price,2)
  assert.equal(done.events[0].qty,500)
  assert.equal(done.draft,undefined)
  assert.equal(replay(done,market,{},next).cash,99)
})
test('买入日期和金额可在待办更正，自选未来净值日不能提前记账',()=>{
  const waiting=stageOrder(fixture(),order)
  const o=changeOrder(waiting,order.id,{d:mon,navRule:'exact',amount:120.5,fee:.5})
  validate(o)
  assert.equal(o.events.length,0)
  assert.equal(orderList(o,market)[0].status.qty,60)
  assert.equal(waiting.pendingBuys[0].amount,1001)
  const b=fixture()
  const leg={...order,batch:'batch',d:'2099-01-01',navRule:'exact',outside:false,price:10,qty:100}
  b.draft={created:fri,events:[leg]}
  validate(b)
  assert.equal(pendingKeys(b,market,next).size,0)
  assert.throws(()=>confirmOrder(b,market,leg.id),/尚未公布/)
  assert.throws(()=>validate({...b,draft:undefined,events:[leg]}),/流水日期/)
  assert.throws(()=>validate({...b,draft:{...b.draft,events:[{...leg,navRule:'after'}]}}),/流水日期/)
})
test('同只基金多笔只刷新一次，组合余额不足时确认失败不丢待办',()=>{
  const b=fixture()
  const o={...order,outside:false}
  const both=stageOrder(stageOrder(b,o),{...o,id:'o2'})
  assert.equal(pendingKeys(both,{},mon).size,1)
  assert.equal(pendingKeys(both,market,next).size,0)
  const proposed=confirmOrder(both,market,o.id)
  assert.throws(()=>replay(proposed,market,{},next),/余额不足/)
  assert.equal(both.pendingBuys.length,2)
  assert.equal(both.events.length,0)
  assert.equal(proposed.pendingBuys.length,1)
  assert.equal(proposed.pendingBuys[0].id,'o2')
})
test('正式净值已公布但不足最小份额时保留净值日期并拦截确认，校验遵循截止日期参数',()=>{
  const tiny={...order,amount:0.01,fee:0,d:mon,navRule:'exact'}
  const expensive={...market[a.key],points:[{d:d0,p:1},{d:mon,p:5}]}
  const status=orderStatus(tiny,a,expensive,next)
  assert.equal(status.ready,false)
  assert.equal(status.navDate,mon)
  assert.match(status.reason,/不足最小份额/)
  const b=stageOrder(fixture(),{...order,d:next,navRule:'before'})
  assert.throws(()=>validate(b,mon),/买入待办/)
  validate(b,next)
})
