import test from 'node:test'
import assert from 'node:assert/strict'
import {blankBook,assetFor} from '../web/core/base.mjs'
import {validate} from '../web/core/validation.mjs'
import {replay,settlement} from '../web/core/ledger.mjs'
import {stageDraft,confirmLegs} from '../web/core/strategy.mjs'
import {stageOrder,confirmOrder,changeOrder,orderStatus,orderList,pendingKeys,pricedOrder,checkSale,sellable} from '../web/core/orders.mjs'

const fri='2024-03-01',mon='2024-03-04',tue='2024-03-05'
const a={...assetFor({key:'f000901',name:'测试基金',kind:'fund'},'equity','fund'),qty:100,price:1,basis:100}
const book=()=>({...blankBook(fri),assets:[{...a}]})
const sale={id:'sale',type:'sell',asset:a.id,d:fri,navRule:'after',qty:25,fee:0,outside:false}
const points=[{d:fri,p:1},{d:mon,p:1.2345},{d:tue,p:1.4}]
const series={key:a.key,kind:'fund',points},market={[a.key]:series}

test('卖出待办只接受该基金正式净值，周五收盘后申请自动匹配周一，指定日期缺值不替代',()=>{
  const b=stageOrder(book(),sale)
  b.prices.push({asset:a.id,d:mon,p:10})
  assert.equal(orderStatus(sale,a,series,fri).ready,false)
  assert.deepEqual([...pendingKeys(b,{},mon)],[a.key])
  for(const data of [undefined,{...series,key:'f000902'},{...series,kind:'money'},
    {...series,points:points.slice(0,1)},{...series,points:[{d:mon,p:8,estimated:true}]}]){
    assert.equal(orderStatus(sale,a,data,tue).ready,false)
  }
  assert.equal(orderStatus({...sale,navRule:'exact',d:mon},a,{...series,points:[points[0],points[2]]}).ready,false)
  assert.throws(()=>confirmOrder(b,{},sale.id),/尚未公布/)
  assert.equal(pendingKeys(b,market,tue).size,0)
  const {status}=orderList(b,market,tue)[0]
  assert.deepEqual([status.navDate,status.price,status.qty,status.net],[mon,1.2345,25,30.86])
})

test('备份恢复与调费都不改变持仓，确认一次才扣份额，回款去向决定现金和本金',()=>{
  for(const outside of [false,true]){
    const staged=stageOrder(book(),{...sale,outside})
    const b=changeOrder(validate(JSON.parse(JSON.stringify(staged))),sale.id,{fee:1.23})
    const before=replay(b,market,{},tue)
    assert.deepEqual([before.cash,before.capital,before.assets[0].qty],[0,100,100])
    assert.equal(orderList(b,market)[0].status.net,29.63)
    const next=confirmOrder(b,market,sale.id)
    assert.equal(next.pendingSells.length,0)
    assert.deepEqual(next.events,[{id:sale.id,type:'sell',asset:a.id,d:mon,price:1.2345,qty:25,fee:1.23,outside}])
    const v=replay(next,market,{},tue)
    assert.deepEqual([v.assets[0].qty,v.cash,v.capital],[75,outside?0:29.63,outside?70.37:100])
    assert.throws(()=>confirmOrder(next,market,sale.id),/已处理/)
  }
})

test('净到账必须为正，费用可修正，回单可独立确认',()=>{
  const b=stageOrder(book(),{...sale,fee:30.86})
  assert.equal(orderList(b,market)[0].status.ready,false)
  assert.throws(()=>confirmOrder(b,market,sale.id),/手续费/)
  const next=confirmOrder(b,{},sale.id,{d:mon,qty:24,price:1.1,fee:.15})
  assert.equal(replay(next,{}, {},tue).cash,26.25)
  assert.equal(changeOrder(b,sale.id,null).pendingSells.length,0)
})

const draftSell={...sale,id:'ds',batch:'mix',price:9,qty:50}
const draftBuy={type:'buy',asset:a.id,id:'db',batch:'mix',d:mon,navRule:'exact',qty:2,price:5,amount:10,fee:0}
test('调仓买卖共用净值匹配，跳过试算价，支持单笔、批量和旧版清单',()=>{
  const b=stageDraft(book(),{events:[draftSell,draftBuy]})
  const edited=changeOrder(b,draftSell.id,{fee:.23})
  const entries=orderList(edited,market)
  const items=entries.map(({order,status})=>pricedOrder(order,status))
  assert.deepEqual(items.map(settlement),[61.5,-10])
  const premature=confirmLegs(edited,edited.draft,[items[0],{...items[1],d:fri,qty:10,price:1}])
  assert.throws(()=>replay(premature,market,{},tue),/可用余额不足/)
  const batch=confirmLegs(edited,edited.draft,items)
  assert.equal(replay(batch,market,{},tue).cash,51.5)
  assert.equal(batch.draft,undefined)
  const partial=confirmOrder(edited,market,draftSell.id)
  assert.deepEqual(partial.draft.events,[draftBuy])
  assert.equal(replay(partial,market,{},tue).cash,61.5)
  const old=stageDraft(book(),{events:[{...draftSell,navRule:undefined}]})
  assert.equal(confirmOrder(old,market,draftSell.id).events[0].price,1)
})

test('单笔和调仓共享可卖份额，编辑时排除自身，后续持仓不足时禁止入账',()=>{
  const b=stageOrder(stageDraft(book(),{events:[draftSell]}),sale)
  assert.equal(sellable(b,market,a.id,mon),25)
  assert.equal(sellable(b,market,a.id,mon,sale.id),50)
  checkSale(b,market,sale)
  assert.throws(()=>checkSale(b,market,{...sale,qty:51}),/超过持有/)
  assert.throws(()=>checkSale(b,market,{...sale,qty:1.001}),/交易单位/)
  b.events.push({type:'sell',id:'prior',asset:a.id,d:fri,price:1,qty:90})
  assert.throws(()=>replay(confirmOrder(b,market,sale.id),market,{},tue),/超过持有/)
})

test('拦截异常的卖出待办和跨列表重复编号',()=>{
  for(const patch of [{d:'2024-02-30'},{qty:0},{fee:-1},{fee:.001},{amount:1},{price:1},{type:'buy'},{navRule:'bad'},{asset:'missing'}]){
    assert.throws(()=>validate({...book(),pendingSells:[{...sale,...patch}]}))
  }
  for(const kind of ['money','stock','etf','manual'])assert.equal(orderStatus(sale,{...a,kind},series).ready,false)
  assert.throws(()=>validate({...book(),pendingSells:[sale],pendingBuys:[{...draftBuy,id:sale.id}]}),/编号重复/)
  assert.throws(()=>stageOrder(stageOrder(book(),sale),sale),/重复/)
})
