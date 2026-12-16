// Development-only packaging. Neither the resulting HTML nor the installed app needs Node.
import {build} from 'esbuild'
import {icons} from './icons.mjs'
import {mkdir,readFile,writeFile,copyFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'

process.chdir(fileURLToPath(new URL('..',import.meta.url)))
const dir='dist/portable'
await mkdir(dir,{recursive:true})
await icons(dir)
const files=['style','forms','pages','compact','lab']
const css=(await Promise.all(files.map(f=>readFile('web/'+f+'.css','utf8')))).join('\n')
const icon='data:image/svg+xml;base64,'+ (await readFile('web/icon.svg')).toString('base64')
const js=(await build({entryPoints:['web/app.mjs'],format:'iife',bundle:true,minify:true,write:false,
  charset:'utf8',target:['es2022'],define:{SISHI_PORTABLE:'true'},legalComments:'none'})).outputFiles[0].text
const theme=await readFile('web/theme.mjs','utf8')
const html=(await readFile('web/index.html','utf8')).replaceAll('./icon.svg',icon)
  .replace('<script src="./theme.mjs"></script>',()=>`<script>${theme}</script>`)
  .replace(/  <link rel="stylesheet".*\n/g,'')
  .replace('</head>',()=>`  <style>${css}</style>\n</head>`)
  .replace('<script type="module" src="./app.mjs"></script>',()=>`<script>${js.replaceAll('./icon.svg',icon).replace(/<\/script/gi,'<\\/script')}</script>`)
const manifest={name:'四时 · 随身版',short_name:'四时',start_url:'./',scope:'./',display:'standalone',
  background_color:'#f4f6f5',theme_color:'#106655',lang:'zh-CN',icons:[
    {src:'./icon-192.png',sizes:'192x192',type:'image/png'},
    {src:'./icon-512.png',sizes:'512x512',type:'image/png'},
    {src:'./maskable.png',sizes:'512x512',type:'image/png',purpose:'maskable'}]}
const key='sishi-'+createHash('sha256').update(html+JSON.stringify(manifest)).digest('hex').slice(0,14)
const worker=`const version='${key}';
self.addEventListener('install',e=>e.waitUntil(caches.open(version).then(c=>c.addAll(['./','./index.html','./icon.svg','./app.webmanifest','./icon-180.png','./icon-192.png','./icon-512.png','./maskable.png'])).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('sishi-')&&k!==version).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
 if(e.request.method!=='GET'||new URL(e.request.url).origin!==location.origin)return;
 if(e.request.mode==='navigate'){
  e.respondWith(fetch(e.request).then(res=>{if(res.ok){const copy=res.clone();caches.open(version).then(c=>c.put('./index.html',copy))}return res}).catch(()=>caches.open(version).then(c=>c.match('./index.html')||c.match('./'))));
  return;
 }
 e.respondWith(caches.open(version).then(c=>c.match(e.request)).then(hit=>hit||fetch(e.request)));
});`
const pwa=html.replace('</head>','<link rel="manifest" href="./app.webmanifest"><link rel="apple-touch-icon" href="./icon-180.png"></head>').replace('</body>',`<script>if('serviceWorker' in navigator && location.protocol!=='file:')navigator.serviceWorker.register('./sw.js').catch(()=>{});</script></body>`)
await Promise.all([
  writeFile('dist/四时随身版.html',html),
  writeFile(dir+'/index.html',pwa),
  writeFile(dir+'/sw.js',worker),
  writeFile(dir+'/app.webmanifest',JSON.stringify(manifest)),
  copyFile('web/icon.svg',dir+'/icon.svg')
])
console.log('Portable HTML',Buffer.byteLength(html),'bytes;',key)
