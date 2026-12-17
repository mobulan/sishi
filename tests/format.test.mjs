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
