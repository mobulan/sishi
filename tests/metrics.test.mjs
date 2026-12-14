import test from 'node:test'
import assert from 'node:assert/strict'
import {assetFor,blankBook} from '../web/core/base.mjs'
import {measure, moneyWeighted, correlations, assetSeries, simulate, pearson} from '../web/core/metrics.mjs'

const dates=['2024-01-30','2024-01-31','2024-02-01','2024-02-02']
const series=p=>({kind:'fund',points:p.map((v,i)=>({d:dates[i],p:v}))})
function fixture() {
 const b=blankBook(dates[0])
 b.groups=b.groups.slice(0,2).map(g=>({...g,target:.5}))
 b.assets=b.groups.map((g,i)=>assetFor({name:g.name,key:'f00000'+i,kind:'fund'},g.id,'a'+i))
 b.cashGroup='bond'
 const m={f000000:series([1,2,2,1]),f000001:series([1,1,1,1])}
 return {b,m}
}
function close(a,b) {assert(Math.abs(a-b)<1e-8,String(a)+' vs '+b)}

test('样本波动率、回撤与夏普独立复算，估算值不进入风险样本',()=>{
 const rows=[1,1.1,.99,1.3].map((nav,i)=>({d:dates[i],nav,estimated:i===3}))
 const x=measure(rows)
 close(x.vol,Math.sqrt(.02*252));close(x.maxDD,-.1);close(x.sharpe,0)
 assert.equal(x.n,2);assert.equal(x.from,dates[1]);assert.equal(x.to,dates[2])
 assert.equal(measure(rows.slice(0,2)).vol,null)
 assert.equal(measure(rows.map(r=>({...r,nav:1}))).sharpe,null)
})
test('实际天数资金加权收益剔除中间入金',()=>{
 const year=[{d:'2022-12-31',total:100},{d:'2023-12-31',total:210,flow:100}]
 close(moneyWeighted(year),.1)
 assert.equal(moneyWeighted(year.slice(0,1)),null)
})
test('基金分红按公布收益率，相关性按共同日期，常量不产生假相关',()=>{
 const {b,m}=fixture()
 m.f000000.points[1]={d:dates[1],p:.8,e:'分红',r:.01}
 close(assetSeries(b,m,b.assets[0]).prices.get(dates[1]),1.01)
 const r=correlations(b,m)
 assert.equal(r[0][1].r,null);assert.equal(r[0][0].r,1)
 assert.equal(pearson([1,2,3],[3,2,1]),-1)
 m.f000001.points.splice(1,1)
 assert.equal(correlations(b,m)[0][1].n,2)
})
test('买入持有对照、阈值触发、定期归位、扣费和零前视',()=>{
 const {b,m}=fixture()
 const never=simulate(b,m,{rule:'none',capital:100})
 assert.equal(never.rows.at(-1).total,100)
 const t=simulate(b,m,{rule:'threshold',threshold:.1,capital:100})
 close(t.rows.at(-1).total,112.5)
 assert.equal(t.trades[0].d,dates[1]);assert.equal(t.trades.length,2)
 assert.equal(t.stats.growth,.125);assert.equal(t.hold.growth,0)
 const monthly=simulate(b,m,{rule:'month',capital:100,bps:100})
 assert.equal(monthly.trades[0].d,dates[2]);assert.equal(monthly.trades.length,1)
 close(monthly.fees,.5);close(monthly.rows.at(-1).total,112.125)
 const limited=simulate(b,m,{rule:'month',capital:100,bps:100,end:dates[2]})
 assert.deepEqual(limited.rows,monthly.rows.slice(0,3))
 assert.throws(()=>simulate(b,m,{start:dates[2]}),/日期不足/)
 assert.throws(()=>simulate(b,m,{targets:[.3,.4]}),/100%/)
})
test('周末收益累入下个货基观察日，场内分析使用复权，持仓估值保留原价',()=>{
 const {b,m}=fixture()
 b.assets[0].kind='money'
 const ds=['2024-01-05','2024-01-06','2024-01-07','2024-01-08']
 m.f000000.points=ds.map(d=>({d,p:1,i:1}))
 const h=assetSeries(b,m,b.assets[0])
 assert.equal(h.prices.size,2);close(h.prices.get(ds[3]),1.0001**3)
 b.assets[1].kind='etf'
 m.f000001.points[0].a=.5
 m.f000001.points[1].a=.55
 close(assetSeries(b,m,b.assets[1]).prices.get(dates[1]),1.1)
 assert.equal(m.f000001.points[1].p,1)
})
