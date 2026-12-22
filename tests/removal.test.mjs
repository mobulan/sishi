import test from 'node:test'
import assert from 'node:assert/strict'
import {blankBook,assetFor} from '../web/core/base.mjs'
import {replay} from '../web/core/ledger.mjs'
import {removeAsset} from '../web/removal.mjs'

function sample(){
  const b=blankBook('2025-01-01')
  b.assets=['one','two'].map(id=>({...assetFor({kind:'manual',name:id},'gold',id),qty:10,basis:100,price:10}))
  b.prices=b.assets.map(a=>({d:b.base,asset:a.id,p:12}))
  return b
}
test('删除含期初的标的仅移除对应报价，不修改原对象或其他持仓',()=>{
  const b=sample(),next=removeAsset(b,'one')
  assert.equal(replay(next,{},{}).capital,100)
  assert.deepEqual(next.prices,[b.prices[1]])
  assert.deepEqual(next.assets,[b.assets[1]])
  assert.equal(b.assets.length,2)
  assert.throws(()=>removeAsset(b,'missing'))
})
test('关联记录需单独确认，不能拆开调仓或抹掉迁移期初',()=>{
  for(const key of ['plans','events','pendingBuys','pendingSells']){
    const b=sample()
    b[key]=[{asset:'one'},{asset:'two'}]
    assert.throws(()=>removeAsset(b,'one'))
    assert.deepEqual(removeAsset(b,'one',true)[key],[b[key][1]])
  }
  const b=sample()
  b.draft={events:[{asset:'one'}]}
  assert.throws(()=>removeAsset(b,'one',true),/调仓/)
  delete b.draft
  b.events=[{asset:'one',batch:'x'}]
  assert.throws(()=>removeAsset(b,'one',true),/调仓/)
  b.events=[]
  b.archive=[{}]
  b.assets[0].opening=100
  assert.throws(()=>removeAsset(b,'one',true),/迁移/)
})
test('删除关联卖出不能让后续提款透支，原账本可继续重放',()=>{
  const b=sample()
  b.events=[{id:'sale',asset:'one',type:'sell',d:b.base,qty:1,price:10},
    {id:'out',type:'withdraw',d:b.base,amount:10}]
  assert.throws(()=>replay(removeAsset(b,'one',true)),/余额不足/)
  assert.equal(replay(b).cash,0)
})
