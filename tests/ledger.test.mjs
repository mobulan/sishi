import test from 'node:test'
import assert from 'node:assert/strict'
import {blankBook, assetFor, schedule, dayOf, isDate} from '../web/core/base.mjs'
import {categoryReturns} from '../web/core/metrics.mjs'
import {replay,unitsBefore} from '../web/core/ledger.mjs'

const d0='2024-01-01',d1='2024-01-02',d2='2024-01-03',d3='2024-01-04'
function fixture(kind='fund') {
  const b=blankBook(d0)
  b.assets.push(assetFor({key:kind==='etf'?'sh510300':'f000001',name:'样本',kind},kind==='money'?'cash':'equity','a'))
  return b
}
const buy={id:'b',type:'buy',d:d1,asset:'a',price:1,amount:101,fee:1,qty:100,outside:true}
const sell={id:'s',type:'sell',d:d2,asset:'a',price:1.2,fee:1,qty:50}
const data={f000001:{kind:'fund',points:[{d:d0,p:0.99},{d:d1,p:1},{d:d2,p:1.2},{d:d3,p:1.5}]}}
test('净投入只随外部现金流变化，费用计入盈亏，卖出份额和现金分开',()=>{
  const b=fixture()
  b.events=[buy,sell]
  const x=replay(b,data,{},d2)
  assert.equal(x.capital,101); assert.equal(x.cash,59); assert.equal(x.profit,18)
  assert.equal(x.assets[0].qty,50);assert.equal(x.current.pnl,19)
  assert.deepEqual(x.current.b,[42,0,0,59])
  b.events[1]={...sell,outside:true}
  const paid=replay(b,data,{},d2)
  assert.equal(paid.capital,42);assert.equal(paid.cash,0);assert.equal(paid.profit,18)
  assert.equal(paid.current.change,x.current.change)
})
test('存取本身不产生投资回报',()=>{
  const b=fixture()
  b.events=[{id:'a1',type:'deposit',amount:200,d:d1},{id:'a2',type:'withdraw',amount:130,d:d2}]
  const x=replay(b,data,{},d3)
  assert.equal(x.current.nav,1);assert.equal(x.total,70);assert.equal(x.profit,0)
  b.events.push({id:'f',type:'withdraw',amount:71,d:d2})
  assert.throws(()=>replay(b,data,{},d3),/余额不足/)
})
test('只有当日且尚未发布的估值可覆盖展示，不改历史收盘',()=>{
  const b=fixture()
  b.events=[buy]
  const q={f000001:{d:d2,t:'15:00',p:1.21,prev:1,source:'估算'}}
  const reduced={f000001:{...data.f000001,points:data.f000001.points.slice(0,2)}}
  assert.equal(replay(b,reduced,q,d2).total,121)
  assert.equal(replay(b,reduced,q,d3).total,100)
  assert.equal(replay(b,data,q,d2).total,120)
  assert.equal(replay(b,data,q,d3).total,150)
  b.prices=[{asset:'a',p:1.28,d:d2}]
  assert.equal(replay(b,data,q,d2).total,128)
  assert.equal(replay(b,data,q,d3).total,150)
})
test('场内手数、零股、超卖、持仓校准与回填校验',()=>{
  const b=fixture('etf')
  b.events=[{...buy,qty:99,amount:100}]
  assert.throws(()=>replay(b,{}, {},d3),/交易单位/)
  b.events=[buy,{id:'m',type:'adjust',asset:'a',qty:150,d:d2},sell]
  assert.equal(replay(b,{}, {},d3).assets[0].qty,100)
  b.events[2]={...sell,qty:51}
  assert.throws(()=>replay(b,{}, {},d3),/交易单位/)
  b.events=[sell];assert.throws(()=>replay(b,{}, {},d3),/超过/)
  b.events=[buy,{...sell,qty:100}];assert.equal(replay(b,{}, {},d3).assets[0].qty,0)
  b.events=[buy,buy];assert.throws(()=>replay(b,{}, {},d3),/重复/)
})
test('货基不把万份收益当净值，期初日不重计，当天买入次日计息',()=>{
  const b=fixture('money')
  const prices={f000001:{kind:'money',points:[d0,d1,d2,d3].map(d=>({d,p:1,i:0.4}))}}
  b.assets[0].qty=10000;b.assets[0].price=1;b.assets[0].basis=10000
  b.events=[{...buy,qty:10000,amount:10000,fee:0}]
  const x=replay(b,prices,{},d3)
  assert.equal(x.total,20002);assert.equal(x.capital,20000);assert.equal(x.assets[0].income,2)
  assert.equal(replay(b,prices,{},d3).total,x.total)
  assert.throws(()=>replay(b,data,{},d3),/类型/)
})
test('货基按平台日终余额覆盖已计收益，之后逐日计息，补行情和备份重载不重复',()=>{
  const b=fixture('money')
  Object.assign(b.assets[0],{qty:10000,price:1,basis:9800,opening:10000})
  b.archive=[{d:d0,v:[0,0,0,10000],b:[0,0,0,9800],capital:9800,total:10000}]
  const prices={f000001:{kind:'money',points:[d1,d2,d3].map(d=>({d,p:1,i:0.4}))}}
  const first={id:'sat',type:'adjust',asset:'a',d:d1,qty:10000,balanceCheck:true}
  b.events=[first,{...first,id:'sun',d:d2,qty:10001.21}]
  const x=replay(b,prices,{},d3)
  assert.deepEqual(x.rows.map(r=>r.pnl),[0,0,1.21,0.4])
  assert.deepEqual(x.assets[0].checkedBalance,{d:d2,qty:10001.21,income:0.4})
  assert.equal(x.assets[0].income,1.61)
  assert.equal(x.total,10001.61)
  assert.equal(x.capital,9800)
  assert.equal(x.cash,0)
  assert.equal(replay(b,{}, {},d3).total,10001.21)
  prices.f000001.points[1].i=1.1
  assert.equal(replay(JSON.parse(JSON.stringify(b)),prices,{},d3).total,x.total)
  assert.equal(unitsBefore(b,prices,'a',d1),10000)
  b.events.pop()
  assert.equal(replay(b,prices,{},d3).total,10001.5)
})
test('余额核对只适用于货基，按分结算且须在同日成交后，保留旧份额校准语义',()=>{
  const b=fixture('money')
  const check={type:'adjust',asset:'a',id:'check',d:d1,qty:100.01,balanceCheck:true}
  b.events=[buy,check,{...buy,d:d2,id:'later'}]
  const x=replay(b,{}, {},d2)
  assert.equal(x.total,200.01)
  assert.equal(x.capital,202)
  assert.equal(x.assets[0].checkedBalance.income,0)
  b.events=[check,buy]
  assert.throws(()=>replay(b,{}, {},d2),/已核对/)
  b.events=[buy,check,{...check,id:'dup'}]
  assert.throws(()=>replay(b,{}, {},d2),/已核对/)
  b.events=[buy,{...check,qty:100.001}]
  assert.throws(()=>replay(b,{}, {},d2),/两位小数/)
  delete b.events[1].balanceCheck
  assert.equal(replay(b,{}, {},d2).assets[0].checkedBalance,null)
  b.assets[0].kind='fund'
  b.events=[buy,check]
  assert.throws(()=>replay(b,{}, {},d2),/货币基金/)
})
test('现金分红和红利再投不增加净本金，可核销除息提示',()=>{
  const b=fixture()
  b.events=[buy]
  const m={f000001:{kind:'fund',points:[{d:d1,p:1},{d:d2,p:0.99,e:'分红',r:0}]}}
  assert.equal(replay(b,m,{},d2).assets[0].notifications.length,1)
  b.events.push({d:d2,type:'dividend',id:'inc',amount:1,asset:'a'})
  const x=replay(b,m,{},d2)
  assert.equal(x.profit,-1);assert.equal(x.assets[0].notifications.length,0)
  b.events[1]={d:d2,type:'reinvest',id:'ri',asset:'a',qty:1.01}
  assert.equal(replay(b,m,{},d2).profit,-1)
})
test('定投月末保留锚点，去重且跳过不改资产',()=>{
  const b=fixture()
  const p={id:'p',cycle:'monthly',start:'2024-01-31',active:true,outside:true,asset:'a',amount:100}
  b.plans=[p]
  assert.equal(dayOf(p,1),'2024-02-29');assert.equal(dayOf(p,2),'2024-03-31')
  assert(!isDate('2025-02-29'))
  b.events=[{id:'one',type:'skip',plan:'p',period:p.start,d:p.start}]
  assert.deepEqual(schedule(b,p,'2024-03-31').due,['2024-02-29','2024-03-31'])
  assert.equal(replay(b,{}, {},'2024-04-01').total,0)
  b.events.push({...b.events[0],id:'two'})
  assert.throws(()=>replay(b,{}, {},'2024-04-01'),/期次/)
})

test('转入已有持仓时原有浮盈不计入转入日收益',()=>{
  const b=fixture()
  b.events=[{type:'transfer',asset:'a',id:'t',d:d1,price:1,qty:100,amount:83}]
  const x=replay(b,data,{},d2)
  assert.equal(x.rows[1].pnl,0);assert.equal(x.current.pnl,20)
  assert.equal(x.capital,83);assert.equal(x.profit,37);assert.equal(x.cash,0)
  assert.equal(x.current.nav,1.2)
})
test('当日建账的参考单价不会被当成已经公布的当日净值',()=>{
  const b=fixture(); b.base=d1
  Object.assign(b.assets[0],{price:0.99,qty:100,basis:99})
  const market={f000001:{kind:'fund',points:data.f000001.points.slice(0,1)}}
  const q={f000001:{d:d1,p:1.1,t:'10:15',prev:.99}}
  const view=replay(b,market,q,d1)
  assert.equal(view.current.estimated,true)
  assert.equal(view.total,110);assert.equal(view.assets[0].published,d0)
  assert.equal(replay(b,data,q,d1).total,100)
  assert.equal(replay(b,data,q,d1).current.estimated,false)
})
test('第一笔买入当天使用估算要标明，成交价仅在缺行情时计价',()=>{
  const b=fixture()
  b.events=[buy]
  const q={f000001:{d:d1,p:1.1,t:'10:15',prev:.99}}
  const view=replay(b,{},q,d1)
  assert.equal(view.current.estimated,true)
  assert.equal(view.total,110)
  b.base=d1; b.assets[0].price=.99
  assert.equal(replay(b,{},{},d1).total,100)
})
test('期初份额经校准后仍保留原表末行快照，后续按实际份额计价',()=>{
  const b=fixture()
  Object.assign(b.assets[0],{opening:99,price:.99,qty:99.5,basis:100,inferred:false})
  b.archive=[{d:d0,total:99,capital:100,v:[99,0,0,0],b:[100,0,0,0]}]
  const v=replay(b,data,{},d1)
  assert.equal(v.rows[0].total,99);assert.equal(v.total,99.5)
  assert.equal(v.current.pnl,.5);assert.equal(v.capital,100)
})

test('补录历史卖出时按当时实际份额操作，未来待办与后续成交不会影响“全部卖出”',()=>{
  const b=fixture()
  b.events=[buy,sell]
  b.draft={created:d3,events:[{id:'future',d:d3,batch:'pending',type:'deposit',amount:10}]}
  assert.equal(unitsBefore(b,data,'a',d0),0)
  assert.equal(unitsBefore(b,data,'a',d1),100)
  assert.equal(unitsBefore(b,data,'a',d2,'s'),100)
  assert.equal(unitsBefore(b,data,'a',d2),50)
  assert.equal(b.draft.created,d3)
  assert.equal(b.events.length,2)
})

const closeRate=(actual,expected)=>assert.ok(Number.isFinite(actual)&&Math.abs(actual-expected)<1e-10,actual+' != '+expected)
test('9 月 1 日卖出 600 份净收 662.94，剩余成本按份额结转，累计盈亏保留已实现部分',()=>{
  const b=fixture()
  const d='2025-09-01'
  b.events=[{...buy,qty:1000,amount:1000,fee:0},{...sell,d,price:1.105,qty:600,fee:.06}]
  for(const outside of [true,false]){
    b.events[1].outside=outside
    const v=replay(b,{}, {},d),a=v.assets[0]
    assert.equal(v.cash,outside?0:662.94)
    assert.equal(v.capital,outside?337.06:1000)
    assert.equal(a.basis,337.06)
    assert.equal(a.profit,104.94)
    assert.equal(a.qty,400)
    assert.equal(a.holdingCost,400)
    assert.equal(a.holdingProfit,42)
    closeRate(a.holdingRate,.105)
  }
})
test('转入和期初可单独补剩余成本，旧快照按净投入估算，不改变原表和组合收益',()=>{
  const b=fixture()
  Object.assign(b.assets[0],{qty:400,price:1.105,basis:337.06,opening:442})
  b.archive=[{d:d0,total:442,capital:337.06,v:[442,0,0,0],b:[337.06,0,0,0]}]
  b.events=[{type:'transfer',asset:'a',id:'t',d:d1,price:1,qty:100,amount:75}]
  const old=replay(b,data,{},d2)
  assert.equal(old.assets[0].holdingCost,412.06)
  assert.equal(old.assets[0].estimatedCost,true)
  b.assets[0].holdingCost=400
  b.events[0].holdingCost=100
  const v=replay(JSON.parse(JSON.stringify(b)),data,{},d2)
  assert.deepEqual(old.rows,v.rows)
  assert.equal(v.assets[0].estimatedCost,false)
  closeRate(v.assets[0].holdingRate,.2)
  b.events[0].holdingCost=-1
  assert.throws(()=>replay(b,data,{},d2),/持有成本/)
  b.events[0].holdingCost=100
  b.assets[0].holdingCost=1.001
  assert.throws(()=>replay(b,data,{},d2),/持有成本/)
})
test('含费买入按平均成本结转，现金分红、清仓再买不把历史收益混入新持仓',()=>{
  const b=fixture()
  b.events=[buy,{...buy,id:'second',price:1.2,amount:121,d:d2},sell,
    {type:'dividend',asset:'a',d:d2,id:'div',amount:3}]
  const a=replay(b,data,{},d2).assets[0]
  assert.equal(a.holdingCost,166.5)
  closeRate(a.holdingRate,13.5/166.5)
  b.events.push({...sell,id:'all',qty:150})
  const flat=replay(b,data,{},d2).assets[0]
  assert.equal(flat.holdingCost,0)
  assert.equal(flat.holdingRate,null)
  b.events.push({...buy,id:'again',d:d3,price:1.5,amount:151})
  closeRate(replay(b,data,{},d3).assets[0].holdingRate,-1/151)
})

test('分类收益率按范围归零，申赎扣费，空仓保留结果，再买延续收益',()=>{
  const b=fixture()
  b.events=[buy,{...sell,qty:100},{...buy,id:'again',d:d3,amount:150,fee:0,price:1.5}]
  const {rows}=replay(b,data,{},d3)
  const series=categoryReturns(rows)
  assert.deepEqual(series[0].rates,[null,null,null,null])
  closeRate(series[1].rates[0],100/101-1)
  closeRate(series[2].rates[0],119/101-1)
  closeRate(series[3].rates[0],119/101-1)
  assert.equal(series[2].rates[3],0)
  const recent=categoryReturns(rows.slice(1))
  assert.equal(recent[0].rates[0],0)
  closeRate(recent[1].rates[0],.19)
  assert.equal(categoryReturns(rows.slice(2))[0].rates[0],null)
})
test('分类收益率合并同类标的，排除转入前浮盈、调仓与存取，保留分红及现金利息',()=>{
  const b=fixture()
  Object.assign(b.assets[0],{qty:100,price:1,basis:100})
  b.assets.push({...b.assets[0],id:'other',key:'f000002',name:'同类基金'})
  b.cash=100
  b.events=[
    {id:'t',type:'transfer',d:d1,asset:'a',qty:100,price:1,amount:70},
    {id:'d',type:'deposit',d:d1,amount:100},
    {id:'w',type:'withdraw',d:d2,amount:50},
    {id:'c',type:'dividend',d:d2,asset:'a',amount:5},
    {id:'i',type:'interest',d:d2,amount:2},
    {...sell,fee:0}
  ]
  const {rows}=replay(b,{f000001:{kind:'fund',points:[{d:d1,p:1},{d:d2,p:1.2}]}}, {},d2)
  const series=categoryReturns(rows)
  assert.deepEqual(series[1].rates,[0,null,null,0])
  closeRate(series[2].rates[0],45/300)
  closeRate(series[2].rates[3],2/200)
})
test('分类收益率支持旧快照和中途增加类别，不把调入本金当收益',()=>{
  const series=categoryReturns([
    {d:d0,v:[100],b:[80]},
    {d:d1,v:[210,50],b:[180,50]},
    {d:d2,v:[231,45],b:[180,50]}
  ])
  closeRate(series[2].rates[0],.21)
  assert.equal(series[1].rates[1],0)
  closeRate(series[2].rates[1],-.1)
})
test('迁移日新增同类空标的不会误继承原快照市值产生虚构盈亏',()=>{
  const b=blankBook(d1)
  b.archive=[
    {d:d0,v:[100,0,0,0],b:[100,0,0,0],total:100,capital:100},
    {d:d1,v:[110,0,0,0],b:[100,0,0,0],total:110,capital:100}
  ]
  b.assets=[
    {...assetFor({key:'f000001',name:'原持仓',kind:'fund'},'equity','a'),qty:100,price:1.1,basis:100,opening:110},
    assetFor({key:'f000002',name:'新加空标的',kind:'fund'},'equity','b')
  ]
  const v=replay(b,{},{},d1)
  assert.equal(v.assets[0].pnl,10)
  assert.equal(v.assets[1].pnl,0)
})
