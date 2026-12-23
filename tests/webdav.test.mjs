import test from 'node:test'
import assert from 'node:assert/strict'
import {directory,transfer,hash} from '../web/core/dav.mjs'
import {credentials,relayURL,setupKey,unseal,seal,direction,switchDirectory} from '../web/core/webdav.mjs'
import {handle} from '../relay/worker.mjs'
import {blankBook} from '../web/core/base.mjs'

const root='https://example.test:8443/files/alice/'
const auth='Basic '+btoa('alice:fake')
test('更改目录仅接受同源且密文完全一致的副本，不复用旧目录的缓存标记',async()=>{
  const bytes=new Uint8Array([1,2,3])
  const config={root,revision:await hash(bytes),tag:'old',base:'journal',id:'device'}
  const target=root+'私人/'
  let reads=0
  const read=async next=>{
    reads++
    assert.equal(next.tag,null)
    return {bytes,tag:'new'}
  }
  await assert.rejects(switchDirectory(config,'https://other.example/',read),/同一服务器/)
  assert.equal(reads,0)
  await assert.rejects(switchDirectory(config,target,async()=>({})),/未找到/)
  await assert.rejects(switchDirectory(config,target,async()=>({bytes:new Uint8Array([4])})),/不一致/)
  assert.deepEqual(await switchDirectory(config,target,read),{...config,root:directory(target),tag:'new'})
  assert.equal(config.tag,'old')
})
test('WebDAV 只接受独立 HTTPS 目录，允许非默认端口与子路径',()=>{
  assert.equal(directory(root.slice(0,-1)),root)
  assert.equal(directory(root+'组合/'),root+'%E7%BB%84%E5%90%88/')
  assert.equal(relayURL('https://relay.example.org/'),'https://relay.example.org/sishi')
  for(const bad of ['http://host','https://x@y','https://x/dav?token=1','https://x#key','file:///a'])
    assert.throws(()=>directory(bad))
  assert.throws(()=>relayURL(root))
})
test('本机密钥不可导出，云端重复写入密文不同，改动或口令错误不能解密',async()=>{
  const config=await credentials('alice','fake',root,'direct')
  assert.equal(config.device.extractable,false)
  assert.ok(!JSON.stringify(config).includes('fake'))
  const data={format:'sishi-1',serial:1,book:blankBook(),market:{}}
  const key=await setupKey('example phrase 1')
  const bytes=await seal(key,data)
  assert.equal(key.key.extractable,false)
  assert.notDeepEqual(bytes,await seal(key,data))
  const second=await setupKey('example phrase 1',bytes)
  assert.deepEqual(await unseal(second,bytes),data)
  await assert.rejects(unseal(await setupKey('example phrase 2',bytes),bytes))
  bytes[55]^=1
  await assert.rejects(unseal(second,bytes))
})
test('首次同步、单端修改、同时编辑、回滚与文件丢失',()=>{
  assert.equal(direction(null,'a',null,0),'push')
  assert.equal(direction(null,null,'a',1),'pull')
  assert.equal(direction(null,'b','a',1),'conflict')
  assert.equal(direction('a','a','b',2,1),'pull')
  assert.equal(direction('a','b','a',1,1),'push')
  assert.equal(direction('a','b','b',2,1),'same')
  assert.equal(direction('a','b','c',2,1),'conflict')
  assert.equal(direction('b','b','a',1,2),'conflict')
  assert.throws(()=>direction('a','a',null,0,1))
  assert.throws(()=>direction(null,null,null,0))
})
function server(){
  let file,locked=false,folder=false
  return async(url,{headers,method,body,redirect})=>{
    assert.ok(url.startsWith(root+'SiShi/'))
    assert.equal(headers.Authorization,auth)
    assert.equal(redirect,'manual')
    const respond=status=>new Response(null,{status})
    if(method==='GET')return !file?respond(404):headers['If-None-Match']==='"a"'?respond(304):
      new Response(file,{headers:{ETag:'"a"'}})
    if(method==='MKCOL'){
      if(url.endsWith('writing-v1/')) {
        if(locked)return respond(405)
        locked=true
      }else if(folder)return respond(405)
      else folder=true
      return respond(201)
    }
    assert.ok(locked)
    if(method==='DELETE'){
      assert.ok(url.endsWith('writing-v1/'))
      locked=false
      return respond(204)
    }
    assert.equal(method,'PUT')
    assert.ok(url.endsWith('ledger-v1.bin'))
    file=body
    return respond(201)
  }
}
test('WebDAV 写入期间二次校验云端版本，冲突不覆盖，解锁后可以重试',async()=>{
  const send=server(),data=new Uint8Array(100),base=await hash(data)
  const call=opts=>transfer(send,root,auth,opts)
  assert.equal((await call({})).status,404)
  assert.equal((await call({base:'empty',data})).status,204)
  assert.equal((await call({base:'empty',data})).status,412)
  assert.equal((await call({tag:'"a"'})).status,304)
  const results=await Promise.all([call({base,data:data.map(()=>1)}),call({base,data:data.map(()=>2)})])
  assert.deepEqual(results.map(r=>r.status).sort(),[204,423])
  assert.equal((await call({base,data})).status,412)
  const saved=await new Response((await call({})).body).arrayBuffer()
  assert.notEqual(await hash(saved),base)
  assert.equal((await call({base:await hash(saved),data})).status,204)
})
test('缺少父目录时 GET 返回 409，创建目录后必须重读，重复建目录成功时用文件互斥',async()=>{
  const files=new Map(),data=new Uint8Array(100)
  let folder=false
  const call=opts=>transfer(async(url,{method,headers,body})=>{
    const respond=status=>new Response(null,{status})
    if(method==='GET')return files.has(url)?new Response(files.get(url)):respond(folder?404:409)
    if(method==='MKCOL'){
      assert.equal(url,root+'SiShi/')
      folder=true
      return respond(201)
    }
    if(method==='MOVE'){
      assert.equal(headers.Overwrite,'F')
      assert.equal(headers.Destination,root+'SiShi/writing-v1.lock')
      if(files.has(headers.Destination))return respond(409)
      files.set(headers.Destination,files.get(url))
      files.delete(url)
      return respond(201)
    }
    if(method==='DELETE'){files.delete(url);return respond(204)}
    assert.equal(method,'PUT')
    if(url.endsWith('ledger-v1.bin'))assert.ok(files.has(root+'SiShi/writing-v1.lock'))
    files.set(url,body)
    return respond(url.endsWith('.tmp')?204:201)
  },root,auth,opts)
  assert.equal((await call({})).status,404)
  assert.ok(folder)
  const results=await Promise.all([call({base:'empty',data}),call({base:'empty',data})])
  assert.deepEqual(results.map(x=>x.status).sort(),[204,423])
  assert.deepEqual([...files.keys()],[root+'SiShi/ledger-v1.bin'])
})
test('建目录后依旧返回 409 时保留错误，不误判空账本',async()=>{
  const methods=[]
  const res=await transfer(async(url,{method})=>{
    methods.push(method)
    return new Response(null,{status:method==='GET'?409:405})
  },root,auth,{})
  assert.equal(res.status,409)
  assert.deepEqual(methods,['GET','MKCOL','GET'])
})
test('可选中转限制来源、目标和请求头，预检、创建和读取密文',async()=>{
  const send=server(),data=new Uint8Array(100)
  const request=(headers={},body,method='POST')=>handle(new Request('https://worker.example/sishi',{
    method,headers:{Origin:'https://mobulan.github.io',Authorization:auth,'X-Sishi-Root':root,...headers},body
  }),{DAV_URL:root},send)
  assert.equal((await request({Origin:'null'})).status,403)
  assert.equal((await request({'X-Sishi-Root':'https://other/'})).status,421)
  assert.equal((await request({},null,'OPTIONS')).status,204)
  assert.equal((await request({'X-Sishi-Base':'empty'},data)).status,204)
  const res=await request()
  assert.equal(res.headers.get('X-Sishi-Dav'),'1')
  assert.equal(res.headers.get('X-Sishi-Tag'),'"a"')
  assert.equal(res.headers.get('Authorization'),null)
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()),data)
  // Subdirectories and multi-directory DAV_URL lists work; traversal and sibling prefixes are blocked.
  const sub=root+'book2/'
  const multiSend=async(url,{method})=>new Response(method==='GET'?data:null,{status:method==='GET'?200:204})
  const multiReq=(hdr,davUrl)=>handle(new Request('https://worker.example/sishi',{
    method:'POST',headers:{Origin:'https://mobulan.github.io',Authorization:auth,...hdr}
  }),{DAV_URL:davUrl},multiSend)
  assert.equal((await multiReq({'X-Sishi-Root':sub},root)).status,200)
  assert.equal((await multiReq({'X-Sishi-Root':'https://other.example/alt/'},root+', https://other.example/alt/')).status,200)
  for(const bad of ['https://example.test:8443/files/alice2/',root+'../bob/',root+'%2e%2e/bob/','https://evil.example/files/alice/']){
    assert.equal((await multiReq({'X-Sishi-Root':bad},root)).status,421,bad)
  }
})
