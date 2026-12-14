import test from 'node:test'
import assert from 'node:assert/strict'
import {supplement} from '../portable/market.mjs'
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
