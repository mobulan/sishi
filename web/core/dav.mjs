// Shared by direct browser connections and the optional personal relay.
const file='ledger-v1.bin', fileLock='writing-v1.lock', limit=16*1024**2
const reply=(status,body=null,tag='')=>({status,body,tag})
const errorCode=status=>status>=400?status:502
export async function hash(data) {
  const hash=await crypto.subtle.digest('SHA-256',data)
  return [...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,'0')).join('')
}


export async function bounded(stream,max) {
  const chunks=[]
  let length=0
  const reader=stream.getReader()
  for(;;){
    const {done,value}=await reader.read()
    if(done)break
    length+=value.length
    if(length>max){await reader.cancel();throw Error('同步文件过大，请使用完整备份迁移')}
    chunks.push(value)
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer())
}

export function directory(value) {
  let url
  try{url=new URL(value)}catch{throw Error('请填写 WebDAV 的 HTTPS 目录地址')}
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||/[?#]/.test(value))
    throw Error('请填写 HTTPS 目录地址，账号、密码和参数不能放在地址中')
  return url.href.replace(/\/+$/,'')+'/'
}

export async function transfer(send,root,auth,{base,data,tag}) {
  root=directory(root)+'SiShi/'
  async function dav(method,path,body,tag) {
    const headers={Authorization:auth}
    if(method==='MOVE'){
      headers.Destination=root+fileLock
      headers.Overwrite='F'
    }
    if(tag)headers['If-None-Match']=tag
    if(body)headers['Content-Type']='application/octet-stream'
    const res=await send(root+path,{method,headers,body,redirect:'manual',cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',
      signal:AbortSignal.timeout(15000)})
    if(method==='GET'&&res.status===200)return res
    await res.body?.cancel()
    return res
  }
  if(!base) {
    let res=await dav('GET',file,null,tag)
    // Some servers return Conflict instead of Not Found for a missing parent.
    // Never infer an empty journal from 409, even after a successful MKCOL.
    if(res.status===409){
      const dir=await dav('MKCOL','')
      if(![201,405].includes(dir.status))return reply(errorCode(dir.status))
      res=await dav('GET',file)
    }
    if(res.status===304&&tag)return reply(304)
    if(res.status!==200)return reply(errorCode(res.status))
    if(Number(res.headers.get('content-length'))>limit)return reply(413)
    return reply(200,res.body,res.headers.get('etag'))
  }
  if(!data||data.byteLength<48||data.byteLength>limit)return reply(413)
  // Probe the app directory, not the lock. An idempotent MKCOL cannot
  // distinguish an acquired lock from one owned by another writer.
  let dir=await dav('MKCOL','')
  if(dir.status===201)dir=await dav('MKCOL','')
  let lock='writing-v1/'
  if(dir.status===201){
    lock=fileLock
    const temp='lock-'+crypto.randomUUID()+'.tmp'
    const staged=await dav('PUT',temp,crypto.getRandomValues(new Uint8Array(16)))
    if(![200,201,204].includes(staged.status))return reply(errorCode(staged.status))
    let moved
    try{moved=await dav('MOVE',temp)}
    finally{if(moved?.status!==201)await dav('DELETE',temp)}
    if(moved.status!==201)return reply([409,412].includes(moved.status)?423:errorCode(moved.status))
  }else if(dir.status===405){
    const acquired=await dav('MKCOL',lock)
    if(acquired.status!==201)return reply(acquired.status===405?423:errorCode(acquired.status))
  }else{
    return reply(errorCode(dir.status))
  }
  try {
    const old=await dav('GET',file)
    if(![200,404].includes(old.status))return reply(errorCode(old.status))
    if(Number(old.headers.get('content-length'))>limit)return reply(413)
    const actual=old.status===404?'empty':await hash(await bounded(old.body,limit))
    if(actual!==base)return reply(412)
    const saved=await dav('PUT',file,data)
    if(![200,201,204].includes(saved.status))return reply(errorCode(saved.status))
    const check=await dav('GET',file)
    if(check.status!==200||await hash(await bounded(check.body,limit))!==await hash(data))return reply(502)
    return reply(204)
  } finally {
    const released=await dav('DELETE',lock)
    if(![200,204].includes(released.status))throw Error('lock')
  }
}
