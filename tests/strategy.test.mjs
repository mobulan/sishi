import test from 'node:test'
import assert from 'node:assert/strict'
import {round,sum,assetFor,blankBook} from '../web/core/base.mjs'
import {replay} from '../web/core/ledger.mjs'
import {decision,propose,allocate} from '../web/core/strategy.mjs'

const base='2024-01-01',d='2024-01-02'
function setup(values,etf=false) {
 const b=blankBook(base)
 b.assets=values.map((v,i)=>({
   ...assetFor({name:'测试'+i,key:etf?'sh50000'+i:'f00000'+i,kind:etf?'etf':'fund'},b.groups[i].id,'a'+i),
   qty:v,price:1,basis:v
 }))
 return b
}
test('宏的两个严格大于判断与全量归位',()=>{
 const b=setup([340,200,230,230])
 const v=replay(b,{}, {},d)
 assert.equal(v.triggered.length,0);assert.equal(v.boundary,180)
 assert.equal(decision(v,180).mode,'gap')
 assert.equal(decision(v,-180).mode,'gap')
 assert.deepEqual(decision(v,180.04).changes,[45.01,45.01,45.01,45.01])
 assert.deepEqual(decision(v,-40).changes,[-40,0,0,0])
 assert.deepEqual(decision(v,0,'full').changes,[-90,50,20,20])
 assert.equal(replay(setup([341,199,230,230]),{},{},d).triggered.length,1)
 const draft=propose(b,v,0,'full',d)
 const after=replay({...b,events:draft.events},{},{},d)
 assert.equal(after.theta,0);assert.equal(after.capital,1000)
})
test('按操作后目标的正缺口比例填坑，卖出封顶并分摊，不超卖',()=>{
 const v=replay(setup([400,200,150,250]),{},{},d)
 assert.deepEqual(decision(v,100).changes,[0,33.33,55.56,11.11])
 assert.deepEqual(decision(v,-1000).changes,[-400,-200,-150,-250])
 assert.throws(()=>decision(v,-1000.01),/超过/)
 assert.deepEqual(allocate(10,[100,1,1],[1,1,100]),[1,1,8])
})
test('整手尾差留在现金，取款向上凑整，先卖后买',()=>{
 const b=setup([400,200,100,300],true)
 const x=replay(b,{}, {},d)
 const p=propose(b,x,501,'target',d)
 assert.equal(p.balance,101)
 assert.equal(replay({...b,events:p.events},{},{},d).capital,1501)
 const q=propose(b,x,-25,'smart',d)
 assert.equal(q.events[0].qty,100)
 assert.equal(q.balance,75)
 const y=replay({...b,events:q.events},{},{},d)
 assert.equal(y.total,975);assert.equal(y.cash,75)
})
test('同类多基金按类内目标分配，已有现金和货基不重复计入',()=>{
 const b=setup([50,250,250,200])
 b.cash=50
 b.assets.push({...assetFor({kind:'fund',key:'f123456',name:'子项'},'equity','b'),qty:200,price:1,basis:200})
 const p=propose(b,replay(b,{},{},d),0,'full',d)
 const x=replay({...b,events:p.events},{},{},d)
 assert.deepEqual(x.assets.map(a=>a.value),[125,250,250,250,125])
 assert.equal(x.capital,1000);assert.equal(x.cash,0)
})
test('稳定样本压力回归，计划净额、份额、余额和本金守恒',()=>{
 let seed=9231
 const next=()=>{seed=seed*16807%2147483647;return seed%3000+1}
 for(let i=0;i<350;i++) {
  const b=setup([next(),next(),next(),next()],i%2===0)
  const x=replay(b,{},{},d)
  const amount=round(Math.min(x.total,next()/2)*(i%3?-1:1))
  const p=propose(b,x,amount,['target','gap','smart','full'][i%4],d)
  assert.equal(round(sum(p.changes)),p.flow)
  const y=replay({...b,events:p.events},{},{},d)
  assert.equal(y.capital,x.capital+p.flow)
  assert.equal(y.total,x.total+p.flow)
  assert.equal(y.cash,p.balance)
  assert(y.cash>=0 && y.assets.every(a=>a.qty>=0))
 }
})
