import {test} from 'node:test'
import assert from 'node:assert/strict'
import {csvFile,download} from '../web/ui.mjs'

test('Mac 窗口通过系统保存面板导出 JSON 和带 BOM 的 CSV',t=>{
  const files=[]
  globalThis.webkit={messageHandlers:{sishiSave:{postMessage(file){files.push(file)}}}}
  t.after(()=>{delete globalThis.webkit})
  const backup=JSON.stringify({format:'sishi-1',book:{name:'测试四时'}})
  download('四时备份.json',backup)
  csvFile('四时流水',[['名称','金额'],['测试',12.34]])
  assert.deepEqual(files[0],['四时备份.json',backup])
  assert.match(files[1][0],/^四时流水-\d{4}-\d{2}-\d{2}\.csv$/)
  assert.equal(files[1][1],'\ufeff"名称","金额"\r\n"测试","12.34"')
})
