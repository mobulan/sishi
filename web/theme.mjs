// This small script also runs before the stylesheet in the single-file build.
;(() => {
  const root=document.documentElement
  const system=matchMedia('(prefers-color-scheme: dark)')
  const key='sishi:theme'
  const apply=mode=>{
    root.dataset.appearance=['light','dark'].includes(mode)?mode:'system'
    root.dataset.theme=root.dataset.appearance==='system'?(system.matches?'dark':'light'):mode
    document.querySelector('meta[name="theme-color"]').content=root.dataset.theme==='dark'?'#101817':'#f4f6f5'
    for(const button of document.querySelectorAll('[data-act=appearance]')){
      const on=button.dataset.id===root.dataset.appearance
      button.classList.toggle('on',on)
      button.setAttribute('aria-pressed',String(on))
    }
  }
  let saved
  try{saved=localStorage.getItem(key)}catch{/* Private browsing. */}
  apply(saved)
  system.addEventListener('change',()=>apply(root.dataset.appearance))
  window.addEventListener('storage',e=>{if(e.key===key)apply(e.newValue)})
  document.addEventListener('click',e=>{
    const el=e.target.closest('[data-act=appearance],[data-act=theme]')
    if(!el||el.disabled)return
    const choice=el.dataset.id||(root.dataset.theme==='dark'?'light':'dark')
    apply(choice)
    try{localStorage.setItem(key,choice)}catch{/* Keep this tab's preference. */}
  })
})()
