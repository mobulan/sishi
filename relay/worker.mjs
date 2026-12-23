import {directory,transfer} from '../web/core/dav.mjs'

// Personal relay. Never log credentials or bodies. No caller-controlled
// upstream URL, cookies, redirects, or arbitrary WebDAV operations.
const defaultOrigin='https://mobulan.github.io'
const cors=origin=>({
  'Access-Control-Allow-Origin':origin,
  'Access-Control-Allow-Methods':'POST',
  'Access-Control-Allow-Headers':'Authorization, Content-Type, X-Sishi-Base, X-Sishi-Tag, X-Sishi-Root',
  'Access-Control-Expose-Headers':'X-Sishi-Dav, X-Sishi-Tag',
  'Access-Control-Max-Age':'600',
  'Cache-Control':'no-store',
  'Content-Type':'application/octet-stream',
  'X-Content-Type-Options':'nosniff',
  'X-Sishi-Dav':'1'
})
const reply=(origin,{status,body,tag})=>new Response(body,{status,
  headers:tag?{...cors(origin),'X-Sishi-Tag':tag}:cors(origin)})

function allowedRoot(configured,raw) {
  if(!configured||!raw)return null
  let target
  try{target=directory(raw)}catch{return null}
  if(/%2e|%2f|%5c/i.test(new URL(target).pathname))return null
  for(const item of configured.split(/[\s,]+/).filter(Boolean)) {
    try{if(target.startsWith(directory(item)))return target}catch{}
  }
  return null
}

export async function handle(request,env,send) {
  const origin=env.APP_ORIGIN||defaultOrigin
  if(request.headers.get('Origin')!==origin || new URL(request.url).pathname!=='/sishi')
    return new Response(null,{status:403})
  if(request.method==='OPTIONS')return reply(origin,{status:204})
  const auth=request.headers.get('Authorization'),base=request.headers.get('X-Sishi-Base')
  if(request.method!=='POST'||!/^Basic [a-zA-Z0-9+/=]{4,2040}$/.test(auth)||
    (base!==null&&!/^(empty|[a-f0-9]{64})$/.test(base)))return reply(origin,{status:400})
  const target=allowedRoot(env.DAV_URL,request.headers.get('X-Sishi-Root'))
  if(!target)return reply(origin,{status:421})
  if(Number(request.headers.get('content-length'))>16*1024**2)return reply(origin,{status:413})
  const data=base?await request.arrayBuffer():null
  const tag=request.headers.get('X-Sishi-Tag')
  const result=await transfer(send,target,auth,{base,data,tag})
  return reply(origin,result)
}

export default {
  fetch(request,env,ctx) {
    const work=handle(request,env,fetch).catch(e=>reply(env.APP_ORIGIN||defaultOrigin,{status:e.message==='lock'?423:502}))
    // Finish write and cleanup even if the phone closes its connection.
    ctx.waitUntil(work.then(()=>{}))
    return work
  }
}
