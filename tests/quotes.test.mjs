import test from 'node:test'
import assert from 'node:assert/strict'
import {needsFallback,mergeQuote,compatible} from '../web/core/quotes.mjs'
import {validateSeries} from '../web/core/validation.mjs'

const a={kind:'fund',key:'f000001'}, nav={d:'2024-01-03',p:1}
const clock={d:'2024-01-04',t:'10:30',ms:1e9}
test('主估值缺失时备用源定期重查，时间倒退的报价不能覆盖较新估值',()=>{
  const old={d:clock.d,t:'10:21',p:1.1}, fresh={...old,t:'10:28',p:1.2}
  assert.equal(needsFallback(a,nav,undefined,clock),true)
  assert.equal(needsFallback(a,nav,undefined,clock,clock.ms-60000),false)
  assert.equal(needsFallback(a,nav,undefined,clock,clock.ms-180000),true)
  assert.equal(needsFallback(a,nav,fresh,clock),false)
  assert.equal(needsFallback(a,nav,null,{...clock,force:true},clock.ms-500),true)
  assert.equal(needsFallback(a,{d:clock.d},null,clock),false)
  assert.equal(needsFallback({...a,kind:'money'},nav,null,clock),false)
  assert.equal(needsFallback(a,nav,null,{...clock,d:'2024-01-06'}),false)
  assert.equal(mergeQuote(old,fresh),fresh)
  assert.equal(mergeQuote(fresh,old),fresh)
  assert.equal(mergeQuote(fresh,{...fresh,p:0}),fresh)
})
test('缓存必须匹配标的市场和类型，拒绝未来日期和重复日期',()=>{
  assert.equal(compatible(a,{kind:'money'}),false)
  assert.equal(compatible({...a,pending:true},{kind:'money'}),true)
  const s={...a,points:[nav]}
  assert.equal(validateSeries(s,a.key),s)
  for(const bad of [{...s,kind:'stock'},{...s,points:[nav,nav]},{...s,points:[{...nav,d:'2099-01-01'}]}])
    assert.throws(()=>validateSeries(bad,a.key))
})
