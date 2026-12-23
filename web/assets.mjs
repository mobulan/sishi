import {S,copyBook,setActions,save,openModal,requestSeries} from './state.mjs'
import {removalImpact,removeAsset} from './removal.mjs'
import {replay} from './core/ledger.mjs'
import {api} from './api.mjs'
import {assetFor,categorize,round,today,monthShift,exchange,types,unit,actions} from './core/base.mjs'
import {esc,$,act,btn,icon,select,input,num,holdingCostInput,fmt,money,price,pct,note,tag,code,empty,amountStat,trend,qty,columnDigits,segment,portfolioSymbol,sourceLabel} from './ui.mjs'
import {bindSearch,searchBox} from './search.mjs'
import {lineChart} from './charts.mjs'

let found=[], previousQuery=''
const lookup=id=>S.view.assets.find(a=>a.id===id)
const titleFor=a=>a.kind==='manual'?'手动计价':exchange(a)?sourceLabel(a)+' · '+types[a.kind]:types[a.kind]

function find(q='') {
  if(!S.book)return
  openModal('添加标的',`${searchBox(q)}
    <div id="matches" aria-live="polite"></div><div class="split"><span class="hint">找不到代码或需要自行计价？</span>${btn('custom','手动添加','link','plus')}</div>`,
    {mount(form){
      const query=$('[type=search]',form)
      bindSearch(query,$('#matches',form),{
        blank:note('同一代码可能同时有场外净值和场内成交价。请按所在交易平台选择，股票和场内 ETF 可自定义每手数量。'),
        render(items,value) {
          previousQuery=value
          found=items
          return `<div class="menu results">${items.map((a,i)=>{
            const owned=S.book.assets.find(x=>x.key===a.key)
            return `<button type="button" ${act(owned?'asset':'choose',owned?.id??i)}>
              ${portfolioSymbol(S.book,categorize(a,S.book))}
              <span><b>${esc(a.name)}</b><small>${esc(code(a))}　${esc(titleFor(a))}${a.kind==='fund'&&a.category?'　'+esc(a.category):''}</small></span>
              ${tag(owned?'已添加':exchange(a)?'成交价':a.kind==='money'?'万份收益':'单位净值',exchange(a)?'pale':'')}
              ${icon('right',15)}</button>`
          }).join('')}</div>`
        }
      })
      query.focus()
    }})
}
function custom() {
  openModal('手动添加',`<div class="fields">${input('name','标的名称','','required maxlength="60"','full')}
    ${select('kind','计价方式',[['manual','自行维护单价'],['fund','场外基金'],['money','货币基金'],['etf','场内基金'],['stock','股票']],'manual','full')}
    <div class="fields full" id="code-fields" hidden>${input('code','六位代码','','pattern="[0-9]{6}" inputmode="numeric" maxlength="6"')}
    ${select('exchange','交易市场',[['sh','上海'],['sz','深圳']],'sh')}</div></div>
    ${note('选择自动计价时请确认代码、市场和类型一致。自行计价的标的可在持仓详情中补充历史报价。')}`,
    {back:()=>find(previousQuery),ok:'下一步',mount(form){
      const kind=form.elements.kind
      kind.onchange=()=>{
        $('#code-fields').hidden=kind.value==='manual'
        form.elements.code.disabled=kind.value==='manual'
        form.elements.code.required=kind.value!=='manual'
        form.elements.exchange.parentElement.hidden=!['stock','etf'].includes(kind.value)
      }
    },submit:fd=>{
      const kind=fd.get('kind')
      if(!fd.get('name').trim())throw Error('请填写标的名称')
      const key=kind==='manual'?null:(['etf','stock'].includes(kind)?fd.get('exchange'):'f')+fd.get('code')
      if(key&&S.book.assets.some(a=>a.key===key))throw Error('此代码已添加，请在持仓中编辑')
      assetForm({kind,name:fd.get('name').trim(),key},null,()=>custom())
    }})
}
async function choose(index) {
  const item=found[+index]
  if(!item)return
  const token=S.dialog
  $('#matches').innerHTML=empty('正在读取历史价格…')
  try{
    const s=await requestSeries(item.key)
    if(token!==S.dialog)return
    S.market[item.key]=s
    assetForm({...item,name:s.name,kind:s.kind,min:s.min||item.min})
  }catch(e){
    if(token===S.dialog)assetForm(item,null,undefined,e.message)
  }
}
function assetForm(item,existing=null,back,warning='') {
  const book=copyBook()
  const a=existing?book.assets.find(a=>a.id===existing):assetFor(item,S.group||categorize(item,book))
  const series=S.market[a.key]
  const last=series?.points.at(-1)
  const original=series?.points.findLast(p=>p.d<=book.base)
  const isMoney=a.kind==='money'
  const canOpen=!book.archive.length
  const value=isMoney?1:(a.price||original?.p||(!existing && book.base===today()?last?.p:0)||'')
  const first=canOpen&&!existing
  const fromOld=existing && a.inferred
  openModal(existing?'编辑标的':'添加持仓',`<div class="panel split"><div><b>${esc(a.name)}</b>
    <small class="subtext">${esc(code(a))}　${esc(titleFor(a))}</small></div>
    ${last?`<div class="align-end"><b>${isMoney?fmt(last.i??0,4):price(last.p)}</b><small class="subtext">${last.d} ${isMoney?'万份':exchange(a)?'收盘':'净值'}</small></div>`:''}</div>
    ${warning?note(esc(warning)+'，可以先添加并在持仓中补价。','warn'):''}
    <div class="fields">
    ${existing?input('name','显示名称',a.name,'required maxlength="80"','full'):''}
    ${select('group','资产类别',book.groups.map(g=>[g.id,g.name]),a.group)}
    ${num('weight','类内权重份数',a.weight,'min="0"')}
    ${exchange(a)?num('step','每手数量（'+unit(a)+'）',a.step,'min="1"','full'):
      num('min','最低申购（元）',a.min,'min="0"')+num('step','份额步长',a.step,'min="0.000001"')}
    </div>
    <p class="hint">同类权重 2 和 1 表示按 2∶1 分配。只观察、不参与加仓和回测可填 0。</p>
    ${canOpen?`<div class="split"><h3>期初持仓</h3><span class="hint">${book.base}</span></div>
      <div class="fields">${num('qty','持有'+unit(a)+'数',a.qty||0,'min="0"') }
      ${num('price','期初单价（元）',value||0,'min="0" '+(isMoney?'readonly':''))}
      ${num('basis','期初净投入（元）',a.basis,'','full')}</div>
      <div class="hint">按期初日期录入，未持有时可全部留为 0。净投入填累计含费买入减卖出净到账和现金分红。${first?'也可以添加后通过「记一笔」买入。':''}</div>`:
      note(fromOld?'迁移标的的份额请在「核对期初份额」修改。':'已保留迁移前的历史。添加后可选择「转入持仓」录入已有份额，或记录实际买入。')}
    ${a.kind==='fund'&&(canOpen||a.qty)?holdingCostInput('期初',a.holdingCost)+
      '<div class="hint">期初前卖过一部分时，可填 '+book.base+' 剩余份额对应的含费成本。已反映在期初的卖出无需再记。</div>':''}
    ${a.kind==='manual'&&!canOpen?num('manual','当前单价',lookup(a.id)?.price||0,'min="0"'):''}`,
    {ok:existing?'保存修改':'添加标的',back:back||(existing?()=>detail(existing):()=>find(previousQuery)),
      footer:existing?btn('remove-asset','删除标的','link danger-text','trash',a.id):'',
      mount:form=>{
        if(canOpen){
          const el=form.elements
          let basisTyped=!!existing
          el.basis.oninput=()=>basisTyped=true
          el.qty.oninput=el.price.oninput=()=>{if(!basisTyped)el.basis.value=round(+el.qty.value * +el.price.value)}
        }
      },submit:async fd=>{
        if(existing)a.name=fd.get('name').trim()
        a.group=fd.get('group');a.weight=+fd.get('weight');a.step=+fd.get('step')
        a.min=+fd.get('min')||0
        if(canOpen){a.qty=+fd.get('qty');a.price=+fd.get('price');a.basis=+fd.get('basis')}
        if(fd.get('holdingCost'))a.holdingCost=+fd.get('holdingCost')
        else delete a.holdingCost
        if(!existing && !book.assets.some(x=>x.id===a.id))book.assets.push(a)
        if(+fd.get('manual')>0) {
          book.prices=book.prices.filter(p=>p.asset!==a.id || p.d!==today())
          book.prices.push({d:today(),asset:a.id,p:+fd.get('manual')})
        }
        await save(book,existing?'标的已更新':'已添加 '+a.name,{refresh:true})
        if(!existing && !a.qty) detail(a.id)
      }})
}

function detail(id,period='3',scrollTop=0) {
  const a=lookup(id)
  if(!a)return
  const s=S.market[a.key],moneyFund=a.kind==='money',canMinute=!moneyFund&&a.kind!=='manual'
  const merged=new Map((s?.points??[]).map(p=>[p.d,p]))
  for(const p of S.book.prices.filter(p=>p.asset===a.id))merged.set(p.d,p)
  const rows=[...merged.values()].sort((a,b)=>a.d.localeCompare(b.d)).filter(p=>period==='all'||period==='now'||p.d>=monthShift(today(),-Number(period)))
  const label=moneyFund?'万份收益':exchange(a)?'收盘价':'单位净值'
  const historyChart=()=>lineChart(rows,[{label,get:p=>moneyFund?p.i??0:p.p,format:v=>fmt(v,4)}],{size:'detail-plot'})
  const periods=[...(canMinute?[['now','分时']]:[]),['1','近1月'],['3','近3月'],['12','近1年'],['all','全部']]
  const allTrades=S.book.events.filter(e=>e.asset===id&&e.type!=='skip').reverse().sort((x,y)=>y.d.localeCompare(x.d))
  const trades=allTrades.slice(0,5)
  const digits=columnDigits(trades.map(e=>e.qty),2)
  const checked=a.checkedBalance
  const stamp=[a.price,a.markDate,a.quote?.t,s?.at,S.issues[a.key]].join('|')
  openModal(a.name,`<div class="split"><div class="row-gap">${portfolioSymbol(S.book,a.group)}<div><b>${esc(code(a))}　${esc(titleFor(a))}</b><small class="subtext">${esc(a.source)}　${esc(a.markDate||'无有效行情')} ${esc(a.quote?.t)}</small></div></div>
    <div class="actions">${btn('edit-asset','编辑','small-outline','edit',id)}${btn('remove-asset','删除','link danger-text','trash',id)}</div></div>
    ${a.inferred?`<div class="panel split"><span class="hint">${a.pending?'期初价格缺失':'期初份额由工作簿市值推算'}</span>${btn('calibrate','核对份额','link')}</div>`:''}
    <div class="fields panel">
      ${amountStat('持有市值（元）',money(a.value))}
      ${amountStat('持有数量（'+unit(a)+'）',a.pending?'—':qty(a.qty))}
      ${amountStat('净投入（元）',money(a.basis))}
      ${amountStat('累计盈亏（元）',money(a.profit,true),trend(a.profit))}
      ${a.kind==='fund'&&a.qty&&!a.pending?`
        ${amountStat('持有成本（元）',money(a.holdingCost))}
        ${amountStat('持有盈亏（元）',money(a.holdingProfit,true),trend(a.holdingProfit))}
        ${amountStat('持有收益率',pct(a.holdingRate,true),trend(a.holdingRate))}
        ${amountStat('累计收益率',pct(a.basis>0?a.profit/a.basis:null,true),trend(a.basis>0?a.profit:null))}`:''}
    </div>
    ${moneyFund&&!a.pending?`<div class="stack tight">
      <div class="split"><b>平台余额</b>${btn('check-balance','核对余额','small-outline','edit',id)}</div>
      ${checked?`<div class="split"><span class="hint">${checked.d} 已核对</span><b>${money(checked.qty)} 元</b></div>
        <div class="split"><span class="hint">核对后估算收益</span><b>${money(checked.income,true)} 元</b></div>`:
        '<span class="hint">尚未核对。请按平台最近已到账的收益日核对余额。</span>'}
      <span class="hint">${a.lastIncome?'万份收益公布至 '+a.lastIncome+'。':'暂无万份收益。'}按日估算的收益可能与平台到账时间和金额有差异。</span>
    </div>`:''}
    ${a.kind==='fund'&&a.qty&&!a.pending?`<div class="hint">持有收益率按剩余份额的含费平均成本计算。累计收益率还计入已卖出盈亏和现金分红，以净投入为分母。${a.estimatedCost?'期初或转入成本未填，暂按正净投入估算。可编辑标的或转入流水补填。':''}</div>`:''}
    <div class="split"><div><b>${moneyFund?'万份收益':a.source}　${moneyFund?fmt(a.rate,4):price(a.price)}</b>
    ${a.quote?`<small class="subtext">最近公布 ${price(a.reported)}　${esc(a.published)}</small>`:''}</div>
    ${moneyFund?tag('按 1 元面值计价'):btn('manual-price','手动报价','link','edit',id)}</div>
    ${segment('asset-period',periods,period,'ranges asset-period')}
    <div id="asset-plot">${period==='now'?empty('正在查询分时数据…'):historyChart()}</div>
    <p class="hint" id="asset-source">${period==='now'?'':esc(s?.source||'本地报价')+'　'+label+'走势，未计入未公布的估算。'}</p>
    ${a.notifications.map(n=>note(esc(n.d+' '+n.text)+'，请按平台回单补记现金分红、红利再投或份额校准。','warn')).join('')}
    ${S.issues[a.key]?note(esc(S.issues[a.key]),'warn'):''}
    <div class="split"><h3>交易记录</h3><div class="actions">${allTrades.length?btn('asset-ledger','全部（'+allTrades.length+'）','link','',id):''}${btn('asset-record','其他记录','link','plus',id)}</div></div>
    ${trades.length?`<div class="detail-trades">${trades.map(e=>`<button type="button" class="line detail-trade" ${act('edit-event',e.id)}><span>${e.d}　${e.balanceCheck?'余额核对':actions[e.type]}</span><span class="row-gap"><b>${e.balanceCheck?money(e.qty)+' 元':e.qty!=null?qty(e.qty,digits)+' '+unit(a):money(e.amount)+' 元'}</b>${icon('right',14)}</span></button>`).join('')}</div>`:`<span class="hint">暂无逐笔成交。期初持仓独立保留。</span>`}`,
    {size:'medium',footer:`${a.qty?btn('asset-plan','定投','link','calendar',id):btn('asset-transfer','转入持仓','link','download',id)}
    ${a.qty?btn('asset-sell','卖出','outline','sell',id):''}${btn('asset-buy','买入','primary','buy',id)}`,
    onMarket:period==='now'?undefined:()=>{
      const next=lookup(id)
      if(!next)return
      const nextStamp=[next.price,next.markDate,next.quote?.t,S.market[next.key]?.at,S.issues[next.key]].join('|')
      if(nextStamp!==stamp)detail(id,period,$('.modal-body',document.getElementById('dialog'))?.scrollTop||0)
    },
    mount:form=>{
      if(scrollTop)$('.modal-body',form).scrollTop=scrollTop
      form.querySelector('.asset-period').addEventListener('click',e=>{
        const target=e.target.closest('button')
        if(target)detail(id,target.dataset.id)
      })
      if(period==='now')loadMinutes(a)
    }})
}
async function loadMinutes(a) {
  const plot=$('#asset-plot'),src=$('#asset-source')
  try {
    const data=await api('minutes?key='+a.key)
    if(!plot.isConnected)return
    if(!data.points?.length){
      plot.innerHTML=empty('该标的暂无分时估算，可切换至历史走势')
      src.textContent='估值沿用最近公布的净值或有效报价。'
      return
    }
    plot.innerHTML=lineChart(data.points.map(r=>({d:r.t,p:r.p})),[{label:exchange(a)?'成交价':'估算净值',get:r=>r.p,format:v=>fmt(v,4)}],{size:'detail-plot'})
    src.textContent=data.d+'　'+data.source+(exchange(a)?'':'。分时与首页估算来自不同数据源，数值可能有差异。')
    const {mountCharts}=await import('./charts.mjs')
    mountCharts()
  }catch{plot.innerHTML=empty('该标的当前没有可用的分时数据，可切换至历史净值')}
}
function confirmRemoval(id){
  const back=()=>detail(id)
  let impact,preview
  try{
    impact=removalImpact(S.book,id)
    preview=replay(removeAsset(S.book,id,true),S.market,S.quotes)
  }catch(e){
    return openModal('暂时无法删除',note(esc(e.message),'warn'),{size:'small',back,footer:btn('close','知道了','outline')})
  }
  const {opening,events,plans,orders,prices}=impact
  const linked=events+plans+orders
  const items=[opening&&'期初持仓和净投入',events&&events+' 条流水',plans&&plans+' 个定投计划',
    orders&&orders+' 笔买卖待办',prices&&prices+' 条手动报价'].filter(Boolean)
  openModal('删除标的',`<div class="prose">从「${esc(S.book.name)}」删除「${esc(lookup(id).name)}」${items.length?'，同时删除'+items.join('、'):''}。</div>
    ${opening||linked?`<div class="panel stack tight">
      <div class="split">删除后总资产<b>${money(preview.total)} 元</b></div>
      <div class="split">删除后净投入<b>${money(preview.capital)} 元</b></div>
      <div class="split">删除后可用余额<b>${money(preview.cash)} 元</b></div></div>
      ${note('删除会重算历史。若要保留收益记录，请用「卖出」记录清仓。此操作不会在交易平台卖出。','warn')}`:''}
    ${linked?'<label class="checkline"><input name="confirmed" type="checkbox" required>我确认一并删除以上关联记录</label>':''}`,
    {size:'small',ok:'确认删除',danger:true,back,submit:fd=>save(removeAsset(S.book,id,fd.has('confirmed')),'已删除标的',{refresh:true})})
}
setActions({
  find:()=>find(),custom,choose,asset:detailWrapper,'edit-asset':id=>assetForm(lookup(id),id),
  'remove-asset':confirmRemoval
})
function detailWrapper(id){detail(id)}
