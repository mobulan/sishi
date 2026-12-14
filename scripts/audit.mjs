// Local release check. Never logs personal values or codes.
// Optional --backup writes a new file only, never overwrites an existing one.
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import {isCode,round,today,sum} from '../web/core/base.mjs'
import {replay} from '../web/core/ledger.mjs'
import {validateSeries} from '../web/core/validation.mjs'
import {measure,correlations} from '../web/core/metrics.mjs'
const dir=process.argv[2]
if(!dir)throw Error('Usage: node scripts/audit.mjs <data-directory> [--backup]')
const read=(...parts)=>JSON.parse(fs.readFileSync(path.join(dir,...parts),'utf8'))
const book=read('book.json')
const market=Object.fromEntries(book.assets.filter(a=>isCode(a.key)).map(a=>[
  a.key,validateSeries(read('market',a.key+'.json'),a.key)
]))
const view=replay(book,market)
assert.ok(view.rows.every((r,i)=>!i||view.rows[i-1].d<r.d))
assert.ok(view.rows.every(r=>Math.abs(sum(r.v)-r.total)<.011 && Math.abs(sum(r.b)-r.capital)<.011))
assert.equal(round(sum(view.assets.map(a=>a.value))+view.cash),view.total)
assert.equal(view.profit,round(view.total-view.capital))
if(book.archive.length && book.assets.every(a=>a.inferred)){
  const original=book.archive.at(-1),base=view.rows.find(r=>r.d===book.base)
  assert.equal(round(base.total),round(original.total))
  assert.equal(round(base.capital),round(original.capital))
}
const metrics=measure(view.rows,book.rf)
const matrix=correlations(book,market)
for(let i=0;i<matrix.length;i++)for(let j=0;j<matrix.length;j++){
  const {r}=matrix[i][j]
  assert.ok(r===null||Number.isFinite(r)&&Math.abs(r)<=1)
  assert.deepEqual(matrix[i][j],matrix[j][i])
}
const backup={format:'sishi-1',createdAt:new Date().toISOString(),book,market}
const restored=JSON.parse(JSON.stringify(backup))
assert.deepEqual(replay(restored.book,restored.market).rows,view.rows)
if(process.argv[3]==='--backup'){
  const target=path.join(dir,'四时备份-'+today()+'.json')
  fs.writeFileSync(target,JSON.stringify(backup),{flag:'wx',mode:0o600})
  console.log('Private backup written in the selected ledger folder.')
}
console.log('Verified',view.rows.length,'daily rows,',metrics.n,'risk intervals,',
  matrix.length,'assets, full backup round trip, capital and cash reconciliation.')
