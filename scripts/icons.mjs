// Rasterize the four leaves in web/icon.svg for Windows, macOS and home screens.
// Build-time only. Uses Node's standard library and 4x supersampling.
import {deflateSync,crc32} from 'node:zlib'
import {writeFile,mkdir} from 'node:fs/promises'

function word(n) {
  const buf=Buffer.alloc(4)
  buf.writeUInt32BE(n)
  return buf
}
function chunk(name,content) {
  const body=Buffer.concat([Buffer.from(name),content])
  return Buffer.concat([word(content.length),body,word(crc32(body))])
}
const leaves=[[8,117,100],[119,184,137],[210,164,82],[19,79,70]]
const paper=[248,250,247]
function sample(x,y,bg) {
  const color=leaves[Number(x>=20)+2*Number(y>=20)]
  x=Math.min(x,40-x)
  y=Math.min(y,40-y)
  if(x<2 || y<2 || x>19 || y>19 ||
    x>8 && y<13 && (x-8)**2+(y-13)**2>121 ||
    x<13 && y>8 && (x-13)**2+(y-8)**2>121) return bg
  return color
}
function graphic(n,scale=1,background=null,mac=false) {
  const raw=Buffer.alloc(n*(n*4+1))
  let offset=0
  for(let y=0;y<n;y++){
    offset++
    for(let x=0;x<n;x++){
      let red=0,green=0,blue=0,count=0
      for(let i=0;i<16;i++){
        const u=(x+((i%4)+.5)/4)/n-.5, v=(y+(Math.floor(i/4)+.5)/4)/n-.5
        // Inset the macOS tile and leave the corners transparent in Finder and the Dock.
        if(mac) {
          const dx=Math.max(0,Math.abs(u)-.22),dy=Math.max(0,Math.abs(v)-.22)
          if(dx*dx+dy*dy>.185**2)continue
        }
        const rgb=sample(20+40*u/scale,20+40*v/scale,background)
        if(!rgb)continue
        red+=rgb[0];green+=rgb[1];blue+=rgb[2];count++
      }
      if(count){
        raw[offset]=Math.round(red/count)
        raw[offset+1]=Math.round(green/count)
        raw[offset+2]=Math.round(blue/count)
        raw[offset+3]=Math.round(count/16*255)
      }
      offset+=4
    }
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',Buffer.concat([word(n),word(n),Buffer.from([8,6,0,0,0])])),
    chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))])
}
function macIcon() {
  const sizes={icp4:16,icp5:32,icp6:64,ic07:128,ic08:256,ic09:512,
    ic10:1024,ic11:32,ic12:64,ic13:256,ic14:512}
  const images=new Map()
  const entry=(name,data)=>Buffer.concat([Buffer.from(name),word(data.length+8),data])
  const parts=Object.entries(sizes).map(([name,n])=>{
    if(!images.has(n))images.set(n,graphic(n,.68,paper,true))
    return entry(name,images.get(n))
  })
  return entry('icns',Buffer.concat(parts))
}
export async function icons(dir) {
  await mkdir(dir,{recursive:true})
  await writeFile('dist/brand.png',graphic(512))
  await writeFile('dist/Sishi.icns',macIcon())
  await Promise.all([180,192,512].map(n=>writeFile(dir+'/icon-'+n+'.png',graphic(n,.78,paper))))
  await writeFile(dir+'/maskable.png',graphic(512,.62,paper))
}
