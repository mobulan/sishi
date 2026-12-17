import {directory,transfer,bounded,hash} from './dav.mjs'
export {hash}
import {requireThat as check} from './base.mjs'

const utf8=new TextEncoder(),decode=new TextDecoder('utf-8',{fatal:true})
const magic=utf8.encode('SS01')
const limit=16*1024**2
const random=n=>crypto.getRandomValues(new Uint8Array(n))
export const bookHash=book=>book?hash(utf8.encode(JSON.stringify(book))):null

// Reuse the saved credentials only on the same server, and only switch to
// an exact copy of the last synchronized ciphertext. Never seed a second book.
export async function switchDirectory(config,value,read=exchange) {
  const root=directory(value)
  check(new URL(root).origin===new URL(config.root).origin,'仅可更改同一服务器下的目录。更换服务器请先断开并重新连接')
  check(root!==config.root,'请填写不同的目录地址')
  const next={...config,root,tag:null}
  const {bytes,tag}=await read(next)
  check(bytes,'新目录下未找到 SiShi/ledger-v1.bin，原连接已保留')
  check(await hash(bytes)===config.revision,'新目录账本与上次同步版本不一致，已保留原连接。请先核对两端版本')
  return {...next,tag}
}

export function relayURL(value) {
  let url
  try{url=new URL(value)}catch{throw Error('请填写自己的 HTTPS 中转地址')}
  check(url.protocol==='https:'&&!url.username&&!url.password&&!url.search&&!url.hash&&
    ['/','/sishi'].includes(url.pathname),'请填写自己的 HTTPS 中转域名，不含账号、参数或其他路径')
  return url.origin+'/sishi'
}

// Persist a non-extractable device key and wrapped Basic auth, never the
// passphrase. Same-origin scripts with database access are still trusted.
export async function credentials(user,password,url,relay) {
  check(user&&!/:/.test(user)&&password,'请填写 WebDAV 账号与应用密码')
  const device=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const iv=random(12)
  const auth=await crypto.subtle.encrypt({name:'AES-GCM',iv},device,utf8.encode(user+':'+password))
  return {device,iv,auth,root:directory(url),relay}
}
export async function setupKey(passphrase,bytes) {
  check(passphrase.trim().length>=12,'请使用至少 12 个字符的独立加密口令')
  const salt=bytes?bytes.slice(4,20):random(16)
  const secret=await crypto.subtle.importKey('raw',utf8.encode(passphrase),'PBKDF2',false,['deriveKey'])
  const key=await crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',iterations:600000,salt},
    secret,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  return {key,salt}
}

export async function seal({key,salt},data) {
  const plain=utf8.encode(JSON.stringify(data))
  check(plain.length<=80*1024**2,'完整备份超过 80 MiB，无法同步')
  const packed=await bounded(new Blob([plain]).stream().pipeThrough(new CompressionStream('gzip')),limit-48)
  const iv=random(12)
  const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,packed)
  return new Uint8Array(await new Blob([magic,salt,iv,encrypted]).arrayBuffer())
}
export async function unseal({key,salt},bytes) {
  try{
    check(bytes.length>48&&magic.every((v,i)=>bytes[i]===v)&&salt.every((v,i)=>bytes[4+i]===v))
    const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(20,32)},key,bytes.subarray(32))
    const decoded=await bounded(new Blob([plain]).stream().pipeThrough(new DecompressionStream('gzip')),80*1024**2)
    const data=JSON.parse(decode.decode(decoded))
    check(data.format==='sishi-1'&&data.book&&Number.isSafeInteger(data.serial)&&data.serial>0)
    return data
  }catch{throw Error('加密口令不符或云端账本损坏，已停止同步')}
}

// Only compare journal contents. Refreshed market caches and local version IDs
// are intentionally independent. A missing cloud copy is never a deletion.
export function direction(base,local,remote,serial,lastSerial=0) {
  if(!remote) {
    check(!base,'找不到已连接的云端账本，请检查 WebDAV 文件，或断开后重新连接')
    check(local,'云端暂无账本，请先在有账本的设备开启同步')
    return 'push'
  }
  if(local===remote)return 'same'
  if(serial<lastSerial || (serial===lastSerial&&remote!==base))return 'conflict'
  if(!local||local===base)return 'pull'
  if(remote===base)return 'push'
  return 'conflict'
}


async function bridge(config,headers,body,signal) {
  if(!config.relay)headers['X-Sishi']='local'
  headers['X-Sishi-Root']=config.root
  const res=await fetch(config.relay||'./api/webdav',{method:'POST',headers,body,signal,
    credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer'})
  check(res.headers.get('X-Sishi-Dav')==='1','未连接到四时中转，请检查部署和地址')
  return {status:res.status,body:res.body,tag:res.headers.get('X-Sishi-Tag')}
}

export async function exchange(config,{base,body,tag}={}) {
  const cred=await crypto.subtle.decrypt({name:'AES-GCM',iv:config.iv},config.device,config.auth)
  const auth='Basic '+btoa(String.fromCharCode(...new Uint8Array(cred)))
  const headers={Authorization:auth}
  if(base)headers['X-Sishi-Base']=base
  if(tag)headers['X-Sishi-Tag']=tag
  const direct=config.relay==='direct'
  try {
    const res=direct?await transfer(fetch,config.root,auth,{base,data:body,tag}):
      await bridge(config,headers,body,AbortSignal.timeout(75000))
    if(!base&&res.status===404)return {}
    if(!base&&tag&&res.status===304)return {unchanged:true}
    if(!base&&res.status===200)return {bytes:await bounded(res.body,limit),tag:res.tag}
    if(base&&res.status===204)return {}
    throw Error(({401:'请检查 WebDAV 账号与密码',403:'WebDAV 拒绝访问，请检查权限',
      409:'WebDAV 目录读写失败，请检查上级目录是否存在且允许创建子目录',
      412:'云端账本版本已变化，请重新同步并核对',413:'同步文件过大',
      421:'中转未配置此 WebDAV 地址，请检查 DAV_URL',423:'云端正在写入，请稍后重试。持续出现请检查写入锁',
      429:'请求过于频繁，请稍后重试',503:'WebDAV 暂时繁忙，请稍后重试',507:'云端空间不足'})[res.status]||
      'WebDAV 同步失败（'+res.status+'）')
  } catch(err) {
    if(err.message==='lock')throw Error('未能释放写入锁，请检查云端 SiShi 下的 writing-v1 目录或 writing-v1.lock 文件')
    if(['TimeoutError','AbortError','TypeError'].includes(err.name))throw Error(direct?
      '无法直连，请检查地址、网络和跨域权限（CORS）。服务未允许跨域时可使用个人中转。':
      '无法连接，请检查网络'+(config.relay?'和个人中转地址':''))
    throw err
  }
}
