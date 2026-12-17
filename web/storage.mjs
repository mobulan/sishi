let database
function open() {
  return database??=new Promise((resolve,reject)=>{
    let request
    try{request=indexedDB.open('sishi.portfolio.v1',1)}
    catch{return reject(new Error('浏览器禁用了本地存储，请使用普通窗口或在电脑打开四时。请勿使用聊天应用的预览窗口。'))}
    request.onupgradeneeded=()=>request.result.createObjectStore('local')
    request.onsuccess=()=>resolve(request.result)
    request.onerror=()=>reject(new Error('当前浏览器不允许本地存储，请在普通浏览窗口或独立站点中打开'))
  })
}
export async function access(mode,action) {
  const db=await open()
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('local',mode)
    let result
    tx.oncomplete=()=>resolve(result)
    tx.onabort=()=>reject(tx.error||new Error('浏览器存储写入失败，请导出备份并检查剩余空间'))
    const store=tx.objectStore('local')
    action(store,v=>{result=v},e=>{reject(e);tx.abort()})
  })
}
export const get=k=>access('readonly',(store,done)=>{
  const req=store.get(k);req.onsuccess=()=>done(req.result)
})
export const put=(k,v)=>access('readwrite',(store,done)=>{store.put(v,k);done(true)})
