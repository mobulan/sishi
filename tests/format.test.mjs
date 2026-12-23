import test from 'node:test'
import assert from 'node:assert/strict'
import {assetFor,blankBook} from '../web/core/base.mjs'
import {qty,price,money} from '../web/ui.mjs'

// Render the same HTML as the desktop and portable apps without mounting charts.
globalThis.location={hostname:'localhost'}
Object.defineProperty(globalThis,'localStorage',{value:{getItem:()=>null},configurable:true})
globalThis.ResizeObserver=class {}
globalThis.document={addEventListener(){}}
const {S,recalc}=await import('../web/state.mjs')
const {dashboard,percentTick}=await import('../web/dashboard.mjs')
const {ledger}=await import('../web/transactions.mjs')

function portfolio(quantities,prices) {
  const book=blankBook()
  book.groups.forEach((g,i)=>g.target=[.25,.245,.2512,.2538][i])
  book.assets=quantities.map((_,i)=>assetFor({kind:'manual',name:'示例'+i},book.groups[i].id))
  book.events=book.assets.map((a,i)=>({id:'t'+i,type:'transfer',d:book.base,asset:a.id,
    qty:quantities[i],price:prices[i],amount:100}))
  S.book=book
  S.group=''
  recalc()
}

test('持仓、流水和目标占比按列补零，数量仍可隐藏',()=>{
  portfolio([1234.2,567.89,100,7.9],[1,2.5,1.2345,1.02])
  const home=dashboard(),events=ledger()
  for(const text of ['1,234.20','567.89','100.00','7.90']){
    const masked='<span class="sensitive">'+text+'</span>'
    assert.ok(home.includes('<div class="quantity"><b>'+masked+'</b>'),text)
    assert.ok(events.includes('<span class="tx-count">'+masked+' 份'),text)
  }
  for(const text of ['25.00%','24.50%','25.12%','25.38%'])assert.ok(home.includes('<span>'+text+'</span>'),text)
})

test('份额与单价各自保留整列需要的精度，筛选后重新确定',()=>{
  portfolio([1.2,0.000001],[1.23456,2])
  const home=dashboard(),events=ledger()
  for(const text of ['1.200000','0.000001','1.23456','2.00000']){
    assert.ok(home.includes('>'+text+'<'),text)
    assert.ok(events.includes(text+'<'),text)
  }
  S.group='equity'
  assert.ok(dashboard().includes(qty(1.2)))
  assert.equal(price(0.000001),'0.000001')
  assert.equal(price(null),'—')
  assert.equal(qty(0),'<span class="sensitive">0.00</span>')
  assert.equal(money(1.2),'<span class="sensitive">1.20</span>')
})

test('同一收益率坐标轴使用一致的小数位',()=>{
  assert.deepEqual([0,.015,.03].map(v=>percentTick(v,.015)),['0.0%','1.5%','3.0%'])
  assert.equal(percentTick(.0125,.0125),'1.25%')
})

test('已清仓标的折叠展示、排序与手机列切换、流水类型与备注筛选、自定义类别图标',()=>{
  const book=blankBook('2025-01-02')
  book.groups.push({id:'extra',name:'商品',target:0})
  const eq=assetFor({kind:'fund',key:'f000001',name:'沪深指数'},'equity','eq')
  const sold=assetFor({kind:'fund',key:'f000002',name:'已清仓基'},'bond','sold')
  const fresh=assetFor({kind:'fund',key:'f000003',name:'新加未买'},'extra','fresh')
  const mm=assetFor({kind:'money',key:'f000198',name:'余额宝'},'cash','mm')
  book.assets=[eq,sold,fresh,mm]
  book.events=[
    {id:'e1',type:'buy',d:'2025-01-03',asset:'eq',amount:1000,qty:1000,price:1,fee:0,outside:true,note:'首笔定投'},
    {id:'e2',type:'buy',d:'2025-01-03',asset:'sold',amount:500,qty:500,price:1,fee:0,outside:true},
    {id:'e3',type:'sell',d:'2025-01-06',asset:'sold',qty:500,price:1.1,fee:0,outside:false},
    {id:'e4',type:'dividend',d:'2025-01-07',asset:'eq',amount:25,outside:false,note:'年度分红'},
    {id:'e5',type:'buy',d:'2025-01-07',asset:'mm',amount:500,qty:500,price:1,fee:0,outside:false},
    {id:'e6',type:'adjust',d:'2025-01-08',asset:'mm',qty:500.2,balanceCheck:true,note:'平台对账'}
  ]
  S.book=book
  S.market={f000198:{key:'f000198',kind:'money',points:[{d:'2025-01-06',p:1,i:0.5},{d:'2025-01-07',p:1,i:0.3},{d:'2025-01-08',p:1,i:0.4}]}}
  S.group='';S.holdSort='';S.mobileCol='daily';S.txFilter='';S.txType='';S.txQuery=''
  recalc()
  const home=dashboard()
  assert.ok(home.includes('<details class="cleared-holdings"'))
  assert.ok(home.includes('已清仓（1）'))
  assert.ok(home.indexOf('新加未买')<home.indexOf('cleared-holdings'))
  assert.ok(home.includes('symbol custom'))
  assert.ok(home.includes('今日盈亏'))
  S.mobileCol='profit'
  const homeProfit=dashboard()
  assert.ok(homeProfit.includes('card holdings show-profit'))
  assert.ok(homeProfit.includes('累计盈亏'))
  S.holdSort='value-desc'
  const sorted=dashboard()
  assert.ok(sorted.indexOf('沪深指数')<sorted.indexOf('余额宝'))
  assert.ok(sorted.indexOf('余额宝')<sorted.indexOf('新加未买'))
  S.txType='dividend'
  assert.ok(ledger().includes('年度分红'))
  assert.ok(!ledger().includes('首笔定投'))
  S.txType='balanceCheck'
  assert.ok(ledger().includes('平台对账'))
  assert.ok(!ledger().includes('年度分红'))
  S.txType='';S.txQuery='首笔'
  assert.ok(ledger().includes('首笔定投'))
  assert.ok(!ledger().includes('平台对账'))
  S.txQuery='';S.holdSort='';S.mobileCol='daily';S.market={}
})
