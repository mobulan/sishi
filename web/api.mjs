export const portable=typeof SISHI_PORTABLE!=='undefined' && SISHI_PORTABLE
let key='local'
if(!portable && location.hostname!=='127.0.0.1' && location.hostname!=='localhost') {
  const fragment=new URLSearchParams(location.hash.slice(1))
  if(fragment.has('pair')) {
    sessionStorage.setItem('sishi-pair',fragment.get('pair'))
    history.replaceState(null,'',location.pathname)
  }
  key=sessionStorage.getItem('sishi-pair')||''
}
// Bind each open window once. Switching starts a fresh document so that
// pending form submissions, quotes and cloud callbacks keep their old scope.
export let bookID=''
let selection
export async function selectInitialBook(){
  if(key!=='local')return
  const scope=portable?'portable':(await api('ping')).id
  selection='sishi:book:'+scope
  try{
    const id=sessionStorage.getItem(selection)??localStorage.getItem(selection)
    if(id&&(portable?/^s[a-z0-9]+$/:/^[a-f0-9]{32}$/).test(id))bookID=id
    sessionStorage.setItem(selection,bookID)
  }catch{/* Default book works without preferences. */}
}
export function switchBook(id){
  try{
    sessionStorage.setItem(selection,id)
    try{localStorage.setItem(selection,id)}catch{/* This tab only. */}
  }catch{throw Error('请允许浏览器保存本地数据后再切换账本')}
  if(location.hash)history.replaceState(null,'',location.pathname)
  location.reload()
}
export async function api(path,body,signal) {
  if(portable)return (await import('../portable/api.mjs')).localAPI(path,body,signal,bookID)
  const binary=body instanceof Blob
  const opts={signal,headers:{'X-Sishi':key}}
  if(bookID)opts.headers['X-Sishi-Book']=bookID
  if(body!==undefined) {
    opts.method='POST'
    opts.body=binary?body:JSON.stringify(body)
    opts.headers['Content-Type']=binary?'application/octet-stream':'application/json'
  }
  let res
  try{res=await fetch('./api/'+path,opts)}
  catch(err) {
    if(err.name==='AbortError')throw err
    throw new Error('无法连接本机服务，请检查电脑上的四时是否正在运行')
  }
  const data=await res.json().catch(()=>null)
  if(!res.ok || data==null) {
    const err=new Error(data?.error || '本机服务返回异常，请重试')
    err.status=res.status
    throw err
  }
  return data
}
