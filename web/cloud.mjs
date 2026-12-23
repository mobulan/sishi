import {S,setActions,openModal,closeModal,toast,save,modal} from './state.mjs'
import {api,bookID} from './api.mjs'
import {get,put} from './storage.mjs'
import {fullBackup,prepareBackup} from './backup.mjs'
import {btn,note,input,esc,download,$} from './ui.mjs'
import {requireThat as check,today} from './core/base.mjs'
import {credentials,relayURL,setupKey,exchange,hash,bookHash,seal,unseal,direction,switchDirectory} from './core/webdav.mjs'

const slot=(id=bookID)=>(S.portable?'dav:portable':'dav:desktop:'+S.storeID)+(id?':'+id:'')
const canSyncEnv=()=>S.local&&(!S.portable||location.protocol==='https:'||location.hostname==='127.0.0.1')
const supported=()=>canSyncEnv()&&!S.damaged
export async function clearCloudSlot(id){
  if(!canSyncEnv())return
  const key=slot(id)
  if(navigator.locks)await navigator.locks.request(key,()=>put(key,null))
  else await put(key,null)
  if(id===bookID)status('')
}
let timer,busy=false,problem=''
function status(label,error='') {
  S.cloudLabel=label
  problem=error
  const banner=$('#cloud-status')
  banner.hidden=!error
  banner.textContent=error?'云端 · '+error+'　查看同步':''
}
function success(conf) {
  status('已同步 · '+new Date(conf.at).toLocaleString('zh-CN',{hour12:false}))
}
function available() {
  check(supported(),'请使用 HTTPS 在线随身版或本机桌面程序连接云端')
  check(crypto.subtle&&navigator.locks&&window.CompressionStream&&window.DecompressionStream,
    '请升级系统浏览器以使用安全存储、加密和压缩功能')
}
function schedule(delay=800) {
  if(!supported())return
  clearTimeout(timer)
  timer=setTimeout(()=>run(),delay)
}

async function run(options={}) {
  const {manual,connect,choice}=options
  if(!supported()||(!manual&&document.hidden))return
  if(busy) {
    if(manual)throw Error('正在同步，请稍候')
    schedule(3000)
    return
  }
  const dialog=S.dialog,version=S.version
  const active=()=>S.version===version&&!S.writing&&!S.damaged&&
    (manual?S.dialog===dialog:!modal().open)
  busy=true
  try {
    if(!manual&&!await get(slot()).catch(()=>null)){status('');return}
    if(!active()&&!manual){schedule(5000);return}
    available()
    await navigator.locks.request(slot(),async()=>{
      const stored=await get(slot())
      if(connect)check(!stored,'其他窗口已连接，请重新打开同步设置')
      const config=connect||stored
      if(!config){status('');return}
      const ensure=async()=>{
        check((await api('book?version='+encodeURIComponent(version))).version===version,
          '本地账本已更新，请重新载入')
        check(active(),'本机正在编辑或已更新，将稍后重试')
      }
      if(!manual&&navigator.onLine===false)throw Error('离线，联网后自动重试')
      if(!active()){if(!manual)schedule(5000);return}
      if(manual)$('#submit').textContent='同步中…'
      const snapshot=S.book?fullBackup():null
      const local=await bookHash(snapshot?.book)
      const {bytes,tag,unchanged}=await exchange(config,{tag:manual?null:config.tag})
      if(connect&&!config.key)Object.assign(config,await setupKey(options.passphrase,bytes))
      let remote=config.base,serial=config.serial||0,revision=config.revision,cloud
      if(!unchanged) {
        cloud=bytes?await unseal(config,bytes):null
        remote=await bookHash(cloud?.book)
        serial=cloud?.serial||0
        revision=bytes?await hash(bytes):'empty'
      }
      let action=direction(config.base,local,remote,serial,config.serial)
      if(choice){
        check(choice.revision===revision&&choice.local===local&&choice.device===config.id,
          '账本已变化，请返回重新核对')
        action=choice.action
      }
      if(action==='conflict') {
        if(manual&&active()) {
          await prepareBackup(cloud)
          if(active())resolveConflict(connect,config,cloud,local,revision)
          return
        }
        throw Error('两端都有更改，已暂停覆盖')
      }
      if(action==='push') {
        serial=Math.max(serial,config.serial||0)+1
        const body=await seal(config,{...snapshot,serial})
        await ensure()
        await exchange(config,{base:revision,body})
        revision=await hash(body)
      } else if(action==='pull') {
        const {book,market}=await prepareBackup(cloud)
        await ensure()
        for(const series of Object.values(market))await api('series',series)
        await ensure()
        const before={market:S.market,quotes:S.quotes}
        S.market=market;S.quotes={}
        try{await save(book,'已从云端更新账本',{replace:true,fromCloud:true})}
        catch(err){Object.assign(S,before);throw err}
      }
      const next={...config,serial,revision,base:action==='push'?local:remote,
        tag:action==='push'?null:unchanged?config.tag:tag,at:Date.now()}
      await put(slot(),next)
      success(next)
      if(manual&&S.dialog===dialog){closeModal();toast('WebDAV 同步完成')}
    })
  }catch(err){
    if(!connect)status('同步待处理',err.message)
    if(manual)throw err
  }finally{
    busy=false
    if(manual&&S.dialog===dialog&&$('#submit'))$('#submit').textContent=dialog.ok
  }
}

function resolveConflict(connect,config,cloud,local,revision) {
  const summary=b=>esc(b.name)+' · '+esc(b.base)+' 起 · '+b.assets.length+' 个标的 · '+b.events.length+' 条流水'
  openModal('选择要保留的账本',`
    ${note('本机与云端内容不同，尚未覆盖。请先导出两份备份核对。确定后将用所选版本替换另一端，不会合并流水。','warn')}
    <div class="panel stack">
      <b>本机</b><span>${summary(S.book)}</span>${btn('backup','导出本机备份','outline')}
      <b>云端</b><span>${summary(cloud.book)}</span>${btn('cloud-export','导出云端备份','outline')}
    </div>
    <label class="checkline"><input type="radio" name="choice" value="pull" required>保留云端，替换本机</label>
    <label class="checkline"><input type="radio" name="choice" value="push" required>保留本机，替换云端</label>`,
    {ok:'确认替换并同步',danger:true,back:settings,
      mount(form){form.querySelector('[data-act=cloud-export]').onclick=()=>download('四时云端备份-'+today()+'.json',JSON.stringify(cloud))},
      submit:fd=>run({manual:true,connect,choice:{local,revision,device:config.id,action:fd.get('choice')}})})
}

async function settings() {
  available()
  const config=await get(slot())
  const back=S.book?S.actions.settings:undefined
  if(config) {
    if(!problem)success(config)
    let address=config.root
    try{address=decodeURI(address)}catch{/* Keep paths with non-UTF-8 escapes as entered. */}
    openModal('WebDAV 同步',`<div class="panel stack"><b>${esc(S.cloudLabel)}</b>
      <span>SiShi / ledger-v1.bin</span>
      <small style="overflow-wrap:anywhere">${esc(address)+(config.relay&&config.relay!=='direct'?'<br>中转 '+esc(config.relay):' · 直连')}</small></div>
      ${problem?note(esc(problem),'warn'):''}
      ${note('保存后、打开应用、回到前台和恢复联网时自动同步。关闭应用后暂停。换账号或更换应用密码请先断开。')}
      ${btn('cloud-directory','更改同步目录','outline')}
      ${btn('cloud-disconnect','断开本机并清除凭据','link danger-text')}`,
      {ok:'立即同步',back,submit:()=>run({manual:true}),mount(form){
        form.querySelector('[data-act=cloud-directory]').onclick=()=>changeDirectory(config)
      }})
    return
  }
  openModal('WebDAV 账本同步',`
    <div class="stack">
    ${input('url','WebDAV 目录地址','','type="url" placeholder="https://example.com/dav/" autocapitalize="none" required')}
    <small>每本账请使用不同的 HTTPS 目录，先在服务器上建好目录。四时会在其中创建 SiShi 文件夹。</small>
    ${S.portable?`<details class="paste-import"><summary>无法跨域直连？设置个人中转（可选）</summary>
    ${note('中转能读取 WebDAV 密码，请只用自己部署的地址。把下方脚本部署到自己的 Cloudflare Worker，将变量 DAV_URL 设为目录或其上级目录地址（支持逗号分隔多个目录）。自托管网页另设 APP_ORIGIN 为网页来源。','warn')}
    ${btn('cloud-script','下载个人中转脚本','link','download')}
    ${input('relay','个人中转地址','','type="url" placeholder="https://…workers.dev" autocapitalize="none"')}</details>`:''}
    ${input('user','WebDAV 用户名','','autocapitalize="none" required maxlength="200"')}
    ${input('password','WebDAV 密码','','type="password" autocomplete="off" required maxlength="128"')}
    <small>优先使用服务商提供的应用专用密码。</small>
    ${input('phrase','独立加密口令（各端相同）','','type="password" autocomplete="new-password" minlength="12" maxlength="256" required placeholder="至少 12 个字符，请妥善保存"')}
    ${input('repeat','再次输入加密口令','','type="password" autocomplete="new-password" required')}
    </div>
    ${note('口令只在本机派生密钥，遗失无法找回。设备会记住密钥和连接凭据，请仅在私人设备使用。')}
    <label class="checkline"><input type="checkbox" required>同意自动同步加密的完整备份。云端为空时上传本机账本，本机为空时下载云端账本。</label>`,
    {ok:'连接并同步',back,submit:async fd=>{
      const passphrase=fd.get('phrase')
      check(passphrase===fd.get('repeat'),'两次加密口令不一致')
      check(passphrase!==fd.get('password'),'加密口令必须与 WebDAV 密码不同')
      const connect=await credentials(fd.get('user').trim(),fd.get('password'),fd.get('url'),
        S.portable?(fd.get('relay')?relayURL(fd.get('relay')):'direct'):null)
      connect.id=crypto.randomUUID()
      return run({manual:true,connect,passphrase})
    }})
}

function changeDirectory(config) {
  openModal('更改同步目录',`
    ${note('先将 SiShi 文件夹复制到同一服务器的新目录，再填入新目录地址（不含 SiShi）。四时会核对密文，保留本机凭据和账本。其他设备需分别切换。')}
    ${config.relay&&config.relay!=='direct'?note('请先将个人中转的 DAV_URL 改为新目录。','warn'):''}
    ${input('url','新 WebDAV 目录地址',config.root,'type="url" required autocapitalize="none"')}`,
    {ok:'核对并切换',back:settings,submit:async(fd,form)=>{
      await navigator.locks.request(slot(),async()=>{
        const current=await get(slot())
        check(current?.id===config.id&&current?.root===config.root,'其他窗口已更改连接，请重新打开设置')
        const next=await switchDirectory(current,fd.get('url'))
        if(!form.isConnected)return
        await put(slot(),next)
        success(next)
      })
      if(form.isConnected){await settings();toast('已切换同步目录')}
    }})
}

setActions({cloud:settings,
  'cloud-script':()=>download('sishi-webdav-worker.mjs',SISHI_RELAY,'text/javascript'),
  'cloud-disconnect':()=>{
  openModal('断开 WebDAV',note('仅清除此浏览器的同步密钥、应用凭据和连接记录。本机及云端账本都会保留，未上传的更改将留在本机。'),
    {ok:'确认断开',danger:true,back:settings,submit:async()=>{
      await navigator.locks.request(slot(),()=>put(slot(),null))
      status('');closeModal();toast('本机已断开云端')
    }})
}})

export function startCloud() {
  if(!canSyncEnv())return
  S.onBookSaved=()=>schedule()
  schedule(0)
  window.addEventListener('online',()=>schedule())
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)schedule()})
  setInterval(()=>{if(!document.hidden&&!modal().open)void run()},120000)
}
