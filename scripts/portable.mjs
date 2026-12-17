// Development-only packaging. Neither the resulting HTML nor the installed app needs Node.
import {build} from 'esbuild'
import {icons} from './icons.mjs'
import {mkdir,readFile,writeFile,copyFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'

process.chdir(fileURLToPath(new URL('..',import.meta.url)))
const {version}=JSON.parse(await readFile('package.json','utf8'))
if(!(await readFile('server.go','utf8')).includes('const release = "'+version+'"'))throw Error('Desktop release must match package.json')
const dir='dist/portable'
await mkdir(dir,{recursive:true})
await icons(dir)
const files=['style','forms','pages','compact','lab']
const css=(await Promise.all(files.map(f=>readFile('web/'+f+'.css','utf8')))).join('\n')
const icon='data:image/svg+xml;base64,'+ (await readFile('web/icon.svg')).toString('base64')
const relay=(await build({entryPoints:['relay/worker.mjs'],format:'esm',bundle:true,write:false,
  charset:'utf8',target:'es2022'})).outputFiles[0].text
await writeFile('dist/sishi-webdav-worker.mjs',relay)
const js=(await build({entryPoints:['web/app.mjs'],format:'iife',bundle:true,minify:true,write:false,
  charset:'utf8',target:['es2022'],define:{SISHI_PORTABLE:'true',SISHI_RELEASE:JSON.stringify(version),
    SISHI_RELAY:JSON.stringify(relay)},legalComments:'none'})).outputFiles[0].text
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
const [workerSource,clientSource]=await Promise.all(['worker','client'].map(
  f=>readFile('scripts/portable-'+f+'.js','utf8')))
const key=createHash('sha256').update(html+JSON.stringify(manifest)+workerSource+clientSource).digest('hex').slice(0,14)
const worker=workerSource.replaceAll('__SISHI_BUILD__',key)
const client=clientSource.replaceAll('__SISHI_BUILD__',key)
const pwa=html.replace('</head>','<link rel="manifest" href="./app.webmanifest"><link rel="apple-touch-icon" href="./icon-180.png"></head>')
  .replace('</body>',()=>`<button type="button" id="pwa-update" hidden class="btn primary">新版已就绪，点此更新</button><script>${client}</script></body>`)
await Promise.all([
  writeFile('dist/四时随身版.html',html),
  writeFile(dir+'/index.html',pwa),
  writeFile(dir+'/sw.js',worker),
  writeFile(dir+'/app.webmanifest',JSON.stringify(manifest)),
  copyFile('web/icon.svg',dir+'/icon.svg')
])
console.log('Portable HTML',Buffer.byteLength(html),'bytes;',key)
