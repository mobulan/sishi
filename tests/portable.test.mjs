import test from 'node:test'
import assert from 'node:assert/strict'
import {supplement,fundMinutes} from '../portable/market.mjs'
test('随身版只补齐有重叠证据的正式净值，货基的 0 也有效',()=>{
  const original={kind:'fund',points:[{d:'2024-01-02',p:1.2}]}
  const doc={ErrCode:0,Data:{LSJZList:[
    {FSRQ:'2024-01-03',DWJZ:'1.15',FHSP:'分红',JZZZL:'0.21'},
    {FSRQ:'2024-01-02',DWJZ:'1.20'}
  ]}}
  const s=supplement(original,doc)
  assert.equal(original.points.length,1)
  assert.equal(s.points.length,2)
  assert.equal(s.points.at(-1).r,.0021)
  assert.equal(supplement(s,doc),s)
  const money={kind:'money',points:[{d:'2024-01-02',p:1,i:.2}]}
  assert.equal(supplement(money,doc),money)
  doc.Data.LSJZList[0].DWJZ='0.0000'
  doc.Data.LSJZList[1].DWJZ='0.2000'
  assert.deepEqual(supplement(money,doc).points.at(-1),{d:'2024-01-03',p:1,i:0})
  doc.Data.LSJZList[0].DWJZ=''
  assert.equal(supplement(money,doc),money)
})

test('分时只取最新有效日，同日按时点排序，只有净值时不捏造走势',()=>{
  const data={worth_date:'20240103',networth:null}
  assert.deepEqual(fundMinutes(data,'000001').points,[])
  assert.throws(()=>fundMinutes({},'000001'))
  data.networth=[
    {symbol:'000001',pre_date:'2024-01-03',min_time:'10:00',pre_nav:1.1},
    {symbol:'000001',pre_date:'2024-01-02',min_time:'15:00',pre_nav:8},
    {symbol:'000001',pre_date:'2024-01-03',min_time:'09:30',pre_nav:1,pre_nav2:'0'},
    {symbol:'000002',pre_date:'2024-01-03',min_time:'10:30',pre_nav:9}
  ]
  assert.deepEqual(fundMinutes(data,'000001').points,[{t:'09:30',p:1},{t:'10:00',p:1.1}])
})
