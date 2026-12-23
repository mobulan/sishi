import test from 'node:test'
import assert from 'node:assert/strict'
import 'fake-indexeddb/auto'
import {blankBook} from '../web/core/base.mjs'
import {localAPI} from '../portable/api.mjs'
import {get,put} from '../web/storage.mjs'

globalThis.SISHI_RELEASE='test'
test('随身版沿用旧账本和历史，其他账本的改名、冲突和备份轮换相互独立',async()=>{
  const original=blankBook()
  await put('book',{book:original,version:'old',versions:['prior']})
  await put('snapshot/prior',original)
  const {id,version}=await localAPI('books',{book:{...original,name:'新账本'}})
  const call=(path,body)=>localAPI(path,body,undefined,id)
  assert.equal((await call('book')).book.name,'新账本')
  assert.deepEqual(await call('backups'),[])
  assert.deepEqual(await localAPI('backups?name=prior'),original)
  await assert.rejects(call('backups?name=prior'))
  let current=version
  for(let i=0;i<32;i++){
    const result=await call('book',{book:{...original,name:'组合'+i},version:current})
    current=result.version
  }
  await assert.rejects(call('book',{book:original,version}),{status:409})
  const names=await call('backups')
  assert.equal(names.length,30)
  assert.equal((await call('backups?name='+names[0])).name,'组合30')
  await assert.rejects(localAPI('backups?name='+names[0]))
  assert.deepEqual(await localAPI('backups'),['prior'])
  assert.equal((await get('book')).version,'old')
  assert.deepEqual((await localAPI('books')).map(b=>[b.id,b.name]),[['',original.name],[id,'组合31']])
  await assert.rejects(localAPI('book',undefined,undefined,'sunknown'),{status:404})
  // Non-book keys in the same lexicographic range must not pollute listBooks.
  await put('book-meta',{ignore:true})
  assert.equal((await localAPI('books')).length,2)
  // Deleting an extra book clears its snapshots while leaving the original book intact.
  await localAPI('books/delete',{id})
  assert.deepEqual((await localAPI('books')).map(b=>b.id),[''])
  await assert.rejects(call('book'),{status:404})
  assert.equal(await get('books/'+id+'/snapshot/'+names[0]),undefined)
  assert.deepEqual(await localAPI('backups?name=prior'),original)
  // Cannot delete the last remaining book.
  await assert.rejects(localAPI('books/delete',{id:''}),{status:400})
})
