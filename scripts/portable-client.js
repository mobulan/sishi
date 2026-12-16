// A newer worker may arrive while an order is being edited. Leave the page
// intact until the user chooses to reload.
if('serviceWorker' in navigator && location.protocol!=='file:'){
  const sw=navigator.serviceWorker
  const update=document.getElementById('pwa-update')
  update.onclick=()=>location.reload()
  sw.addEventListener('message',e=>{
    if(e.source===sw.controller && e.data?.type==='sishi-build')
      update.hidden=e.data.build==='__SISHI_BUILD__'
  })
  sw.addEventListener('controllerchange',()=>sw.controller?.postMessage('sishi-build'))
  sw.register('./sw.js',{updateViaCache:'none'}).then(reg=>{
    let checked=Date.now()
    document.addEventListener('visibilitychange',()=>{
      if(!document.hidden && navigator.onLine && Date.now()-checked>1800000){
        checked=Date.now()
        reg.update().catch(()=>{})
      }
    })
  }).catch(()=>{})
}
