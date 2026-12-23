// Standalone browser adapter. No personal values are passed to a market endpoint.
import {today, isCode, isIndex, isDate, validNum, uid, requireThat as check} from '../web/core/base.mjs'
import {validateSeries} from '../web/core/validation.mjs'

const tt='https://fundcomapi.tiantianfunds.com/mm/newCore/FundValuationLast'
const tx='https://web.ifzq.gtimg.cn/appstock/app/'
const limited=async (url,encoding)=>{
  const c=new AbortController(), timer=setTimeout(()=>c.abort(),11000)
  try {
    const response=await fetch(url,{signal:c.signal,credentials:'omit',referrerPolicy:'no-referrer'})
    check(response.ok,'行情源未响应')
    if(encoding)return new TextDecoder(encoding).decode(await response.arrayBuffer())
    return await response.json()
  }finally{clearTimeout(timer)}
}

// Some public providers expose only legacy script declarations / JSONP. Isolate
// them in a disposable opaque-origin frame. Never grant same-origin access.
// Only constant field names and host paths enter the frame. No eval, credential
// forwarding, user portfolio or unrestricted URLs.
function declarations(kind,value,signal) {
  const code=encodeURIComponent(value)
  const address={
    history:'https://fund.eastmoney.com/pingzhongdata/'+code+'.js',
    recent:'https://api.fund.eastmoney.com/f10/lsjz?fundCode='+code+'&pageIndex=1&pageSize=20&callback=receiveSishi',
    funds:'https://fundsuggest.eastmoney.com/FundSearch/api/FundSearchAPI.ashx?m=1&key='+code+'&callback=receiveSishi',
    stocks:'https://smartbox.gtimg.cn/s3/?v=2&q='+code+'&t=all',
    minutes:'https://stock.finance.sina.com.cn/fundInfo/api/openapi.php/FdFundService.getEstimateNetworthPic?symbol='+code+'&callback=receiveSishi'
  }[kind]
  const nonce=uid()
  const script=`const fields = ${JSON.stringify(kind==='history'?['fS_name','fS_code','fund_minsg','ishb','Data_millionCopiesIncome','Data_netWorthTrend']:kind==='stocks'?['v_hint']:[])};
    const receiveSishi = data=>parent.postMessage(data,'*');
    window.receiveSishi=receiveSishi;
    const remote=document.createElement('script');
    remote.nonce='${nonce}';
    remote.src=${JSON.stringify(address).replaceAll('<','\\u003c')};
    remote.onerror=()=>receiveSishi(null);
    remote.onload=()=>{if(fields.length)receiveSishi(Object.fromEntries(fields.map(k=>[k,window[k]])))};
    document.head.append(remote);`
  return new Promise((resolve,reject)=>{
    const frame=document.createElement('iframe')
    frame.hidden=true
    frame.sandbox='allow-scripts'
    frame.referrerPolicy='no-referrer'
    frame.setAttribute('credentialless','')
    const stop=()=>{
      clearTimeout(timeout)
      removeEventListener('message',receive)
      signal?.removeEventListener('abort',cancel)
      frame.remove()
    }
    function cancel(){stop();reject(new Error('行情请求未完成'))}
    function receive(evt){
      if(evt.source!==frame.contentWindow || evt.origin!=='null')return
      stop()
      if(evt.data==null)reject(new Error('当前浏览器无法读取行情源'))
      else resolve(evt.data)
    }
    const timeout=setTimeout(cancel,11000)
    addEventListener('message',receive)
    signal?.addEventListener('abort',cancel,{once:true})
    frame.srcdoc=`<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src 'none';script-src 'nonce-${nonce}';base-uri 'none';form-action 'none'"><script nonce="${nonce}">${script}<\/script>`
    document.body.append(frame)
  })
}

const pos=v=>validNum(+v,0.000001,1e8)
const good=d=>isDate(d)&&d<=today()
const fromMillis=ms=>today(+ms)
function kindOf(key) {return /^(sh5|sz1)/.test(key)?'etf':/^(sh6|sz[03])/.test(key)?'stock':null}
function combine(old,points) {
  const data=new Map(old.map(p=>[p.d,p]))
  for(const p of points)data.set(p.d,p)
  return [...data.values()].sort((a,b)=>a.d.localeCompare(b.d))
}

async function fundData(key) {
  const doc=await declarations('history',key.slice(1))
  check(doc.fS_code===key.slice(1) && typeof doc.fS_name==='string','基金代码不匹配')
  const money=doc.ishb===true
  const points=money?(doc.Data_millionCopiesIncome||[]).filter(r=>validNum(r[1],-1000,1000))
    .map(([ms,i])=>({d:fromMillis(ms),p:1,i})):
    (doc.Data_netWorthTrend||[]).filter(p=>pos(p.y)).map(p=>{
      const row={d:fromMillis(p.x),p:+p.y}
      if(p.unitMoney){row.e=String(p.unitMoney);if(validNum(p.equityReturn,-99,1000))row.r=p.equityReturn/100}
      return row
    })
  return {name:doc.fS_name,key,min:+doc.fund_minsg||0,kind:money?'money':'fund',source:'天天基金',points:points.filter(p=>good(p.d))}
}
// Require a matching overlap with the code-verified full history. On a cash
// fund DWJZ is income per 10,000, even when the value happens to be zero.
export function supplement(s,doc) {
  const last=s.points.at(-1), more=[]
  let match=false
  if(!last || doc?.ErrCode!==0 || !Array.isArray(doc.Data?.LSJZList))return s
  for(const r of doc.Data.LSJZList) {
    if(r.FSRQ<last.d)continue
    if(!good(r.FSRQ) || !/^-?\d+(\.\d+)?$/.test(r.DWJZ))return s
    const p={d:r.FSRQ,p:Number(r.DWJZ)}
    if(s.kind==='money'){
      if(!validNum(p.p,-1000,1000))return s
      p.i=p.p;p.p=1
    }else{
      if(!pos(p.p))return s
      const event=r.FHSP?.trim() || (+r.FHFCZ>0?'分红 '+r.FHFCZ:'')
      if(event) {
        p.e=event
        if(r.JZZZL && validNum(+r.JZZZL,-99.9999,999.9999))p.r=+r.JZZZL/100
      }
    }
    if(p.d===last.d){
      if(Math.abs(p.p-last.p)>1e-7 || Math.abs((p.i||0)-(last.i||0))>1e-7)return s
      match=true
    }else more.push(p)
  }
  return match && more.length?{...s,warning:'',source:'天天基金 · 净值明细补齐',points:combine(s.points,more)}:s
}
async function completeHistory(key,old) {
  let s
  try{s=await fundData(key)}catch(e){if(!old)throw e;s=old}
  if(s.points.at(-1)?.d<today()){
    try{s=supplement(s,await declarations('recent',key.slice(1)))}catch{/* keep full history */}
  }
  if(s===old)throw new Error('未能更新净值')
  return s
}
async function kline(key,args) {
  const res=await limited(tx+'fqkline/get?param='+key+',day,'+args)
  const value=res.data?.[key]
  check(value,'未找到证券行情')
  return value
}
async function security(key,old) {
  const unknown=()=>({qfqday:[]})
  const kind=isIndex(key)?'index':kindOf(key)
  const [raw,latest]=await Promise.all([kline(key,',,2000,'),kind==='index'?{}:kline(key,',,640,qfq').catch(unknown)])
  const info=raw.qt?.[key]
  check(info?.[2]===key.slice(2)&&info?.[1]&&kind,'证券代码不匹配')
  const adj=new Map()
  function index(rows){for(const r of rows||[])if(pos(r[2]))adj.set(r[0],+r[2])}
  index(latest.qfqday)
  const oldest=latest.qfqday?.[0]?.[0]
  if(oldest) {
    if(old?.points.find(p=>p.d===oldest)?.a===adj.get(oldest)){
      for(const p of old?.points||[])if(p.a&&p.d<oldest)adj.set(p.d,p.a)
    }
    const gaps=raw.day.map(p=>p[0]).filter(d=>good(d)&&d<oldest&&!adj.has(d))
    while(gaps.length) {
      const window=gaps.splice(0,600)
      const page=await kline(key,window[0]+','+window.at(-1)+',640,qfq').catch(unknown)
      index(page.qfqday)
    }
  }
  const now=new Date(Date.now()+8*3600000)
  const points=raw.day.filter(r=>good(r[0]) && pos(r[2]) && (r[0]<today()||now.getUTCHours()>=15))
    .map(([d,,p,,,,event])=>({d,p:+p,a:adj.get(d),e:event?.FHcontent}))
  const out={key,name:info[1],kind,source:'腾讯行情',points}
  if(kind!=='index'&&!adj.size)out.warning='复权序列暂不可用，分析使用收盘价'
  return out
}
export async function prices(key,old) {
  check(isCode(key),'标的代码无效')
  const s=key.startsWith('f')?await completeHistory(key,old):await security(key,old)
  check(s.points.length>0,'暂无历史行情')
  if(old)check(old.kind===s.kind && old.points.at(-1).d<=s.points.at(-1).d,'行情日期倒退或类型不符')
  s.points=combine(old?.points??[],s.points)
  s.at=new Date().toISOString()
  return validateSeries(s,key)
}

async function searchFunds(q,signal) {
  const doc=await declarations('funds',q,signal)
  return (doc?.Datas??[]).filter(a=>a.FundBaseInfo?.FCODE===a.CODE && isCode('f'+a.CODE))
    .map(a=>({key:'f'+a.CODE,name:String(a.NAME),category:String(a.FundBaseInfo.FTYPE||''),
      kind:a.FundBaseInfo.FUNDTYPE==='005'||/货币/.test(a.FundBaseInfo.FTYPE)?'money':'fund',min:+a.FundBaseInfo.MINSG||0}))
}
const exchangeCategories=new Set(['ETF','GP-A','LOF','JJ','KJ','FUND','GP-K'])
async function searchSecurities(q,signal) {
  const doc=await declarations('stocks',q,signal)
  return (doc.v_hint||'').split('^').flatMap(line=>{
    const [market,code,name,,category]=line.split('~'),key=market+code,kind=kindOf(key)
    if(!kind||!isCode(key)||!name||!exchangeCategories.has(category))return []
    return [{key,kind,name,category}]
  })
}
export async function search(q,signal) {
  check(q.length>0&&q.length<=40,'请输入有效关键词')
  const [funds,stocks]=await Promise.all([searchFunds(q,signal).catch(()=>[]),searchSecurities(q,signal).catch(()=>[])])
  if(!signal?.aborted && (/^\d{6}$/.test(q)||/^(sh|sz)\d{6}$/.test(q))){
    if(!funds.length && /^\d{6}$/.test(q))try{const {points,...meta}=await fundData('f'+q);funds.push(meta)}catch{}
    const key=q.length===6?(/^[56]/.test(q)?'sh':'sz')+q:q
    if(!stocks.length && kindOf(key))try{
      const doc=await kline(key,',,3,')
      if(doc.qt[key]?.[1])stocks.push({key,kind:kindOf(key),name:doc.qt[key][1]})
    }catch{}
  }
  return [...funds,...stocks].sort((a,b)=>Number(b.kind==='etf'&&b.key.endsWith(q))-Number(a.kind==='etf'&&a.key.endsWith(q)))
}
export async function quoteList(keys) {
  const f=keys.filter(k=>isCode(k)&&k.startsWith('f')),x=keys.filter(k=>isCode(k)&&!k.startsWith('f'))
  const out={}
  if(f.length)try{
    const args=new URLSearchParams({FCODES:f.map(k=>k.slice(1)).join(','),FIELDS:'FCODE,SHORTNAME,GSZZL,GZTIME,GSZ,NAV,PDATE'})
    const res=await limited(tt+'?'+args)
    for(const r of res.data||[]) {
      const key='f'+r.FCODE,d=r.GZTIME?.slice(0,10),t=r.GZTIME?.slice(11,16)
      if(!f.includes(key)||!good(d)||!good(r.PDATE)||r.PDATE>=d||!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)||!pos(r.NAV))continue
      let p=pos(r.GSZ)?+r.GSZ:0
      if(!p && r.GSZZL!=null && r.GSZZL!==''){
        const rate=Number(r.GSZZL)
        if(Number.isFinite(rate))p=+r.NAV*(1+rate/100)
      }
      if(pos(p))out[key]={d,t,p,prev:+r.NAV,navDate:r.PDATE,source:'天天基金估算'}
    }
  }catch{}
  if(x.length)try{
    const raw=await limited('https://qt.gtimg.cn/q='+x.join(','),'gbk')
    for(const row of raw.split(';')) {
      const [v,str]=row.trim().split('=')
      if(!str)continue
      const a=str.split('~'),key=v.slice(2),time=a[30]||''
      const d=time.slice(0,4)+'-'+time.slice(4,6)+'-'+time.slice(6,8)
      if(x.includes(key)&&a[2]===key.slice(2)&&good(d)&&pos(a[3]))out[key]={
        d,t:time.slice(8,10)+':'+time.slice(10,12),p:+a[3],prev:+a[4],source:'腾讯行情'}
    }
  }catch{}
  return out
}
export function fundMinutes(data,code){
  const prices=new Map()
  let d=''
  for(const v of data?.networth||[]){
    const t=v.min_time?.slice(0,5)
    if(v.symbol!==code||!good(v.pre_date)||v.pre_date<d||!/^([01]\d|2[0-3]):[0-5]\d$/.test(t))continue
    const p=pos(v.pre_nav2)?+v.pre_nav2:+v.pre_nav
    if(!pos(p))continue
    if(d<v.pre_date){prices.clear();d=v.pre_date}
    prices.set(t,p)
  }
  const reported=String(data?.worth_date||'').replace(/^(\d{4})(\d{2})(\d{2})$/,'$1-$2-$3')
  check(prices.size||(!data?.networth?.length&&good(reported)),'无分时数据')
  return {d,source:'新浪基金分时估算',points:[...prices.keys()].sort().map(t=>({t,p:prices.get(t)}))}
}
export async function minutes(key){
  check(isCode(key),'代码无效')
  if(key.startsWith('f')){
    const doc=await declarations('minutes',key.slice(1))
    return fundMinutes(doc?.result?.data,key.slice(1))
  }
  const r=(await limited(tx+'minute/query?code='+key)).data[key].data
  return {d:r.date.replace(/^(\d{4})(\d{2})(\d{2})$/,'$1-$2-$3'),source:'腾讯分时成交价',
    points:r.data.map(line=>line.split(' ')).filter(a=>pos(a[1])).map(([time,p])=>({t:time.slice(0,2)+':'+time.slice(2,4),p:+p}))}
}
