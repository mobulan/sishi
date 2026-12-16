import {S,after,setActions,showError,openModal,closeModal,confirmBox,toast,requestSeries,pool} from './state.mjs'
import {baseOptions,signature,validateOptions,simulationBook,copyMembers,distribute,rules,idle,maxMembers,interval} from './core/lab.mjs'
import {indexes,types,sum,round,requireThat as check} from './core/base.mjs'
import {simulate} from './core/metrics.mjs'
import {esc,$,all,act,btn,icon,iconBtn,segment,select,input,num,dateField,note,tag,code,fmt,empty,pct} from './ui.mjs'
import {bindSearch,searchBox} from './search.mjs'

const historyCache=new Map()
const storageKey='sishi:lab:presets:1'
const references=[['hold','持有不动'],...Object.entries(indexes)]
let ticket=0
export const referenceName=id=>indexes[id]||'持有不动'

export function getOptions() {
  const o=S.backtest
  if(!o||o.mode==='current'&&(!S.book||o.signature!==signature(S.book)))S.backtest=baseOptions(S.book)
  return S.backtest
}
export function calculate(o){
  const book=simulationBook(o,S.book)
  const market=o.mode==='current'?{...S.market}:{}
  const warnings=[]
  if(o.mode==='custom'){
    for(const [i,a] of o.members.entries()){
      if(!o.targets[i]||a.kind==='cash')continue
      const series=historyCache.get(a.key)
      check(series?.kind===a.kind,a.name+' 的行情不可用或类型变化，请核对后重试')
      market[a.key]=series
    }
  }
  if(o.reference!=='hold')market[o.reference]=historyCache.get(o.reference)
  const result=simulate(book,market,o)
  for(const {key,name} of result.attribution){
    if(market[key]?.warning||o.mode==='current'&&S.issues[key])warnings.push(name)
  }
  if(market[o.reference]?.warning)warnings.push(referenceName(o.reference))
  return {book,market,result,warnings}
}

async function run(o,{refresh=false}={}){
  validateOptions(o,S.book)
  const dialog=S.dialog,seq=++ticket
  const current=()=>S.dialog===dialog&&seq===ticket&&S.page==='research'&&S.analysis==='test'
  const list=o.members.filter((a,i)=>o.targets[i]&&a.kind!=='cash')
  if(o.reference!=='hold')list.push({key:o.reference,name:referenceName(o.reference)})
  const submit=$('#submit'),busy=$('.lab-busy')
  const original=submit?.textContent
  const update=msg=>{if(busy)busy.textContent=msg}
  let count=0
  if(list.length){
    if(submit)submit.textContent='正在取价…'
    update('正在读取 '+list.length+' 条历史行情')
  }
  try {
    const loaded=new Map()
    await pool(list,async ({key,name})=>{
      if(!current())return
      try{
        const s=await requestSeries(key,refresh?'refresh':'auto')
        loaded.set(key,s)
        update('行情已就绪 '+(++count)+' / '+list.length)
      }catch{
        throw new Error(name+' 暂时没有可用的历史行情，请检查网络或更换标的和基准')
      }
    },4)
    if(!current())return
    for(const [key,s] of loaded)historyCache.set(key,s)
    calculate(o)
    S.backtest=o
    if(dialog)closeModal()
    after()
  }catch(err){
    if(current())throw err
  }finally{
    if(seq===ticket)ticket++
    update('')
    if(submit)submit.textContent=original
  }
}

function editor(mode){
  const previous=getOptions()
  const current=previous.mode==='current'?previous:baseOptions(S.book)
  const initial=previous.mode==='custom'?previous:{members:[],targets:[]}
  const options={...previous,mode:mode||previous.mode}
  const custom=structuredClone({members:initial.members,targets:initial.targets})
  const live={members:S.book?.groups||[],targets:[...current.targets]}
  let searching=[],clearSearch
  const active=()=>options.mode==='custom'?custom:live
  if(!S.book)options.mode='custom'
  openModal('修改回测',`<div class="stack tight">
    ${S.book?segment('lab-mode',[['current','当前组合'],['custom','自选组合']],options.mode,'form-segment'):''}
    <div id="lab-search" class="stack tight" ${options.mode!=='custom'?'hidden':''}>
      ${searchBox()}<div id="lab-matches" aria-live="polite"></div>
    </div>
    <div id="lab-weights" class="stack tight"></div>
    </div>
    <div class="fields">
      ${dateField('start','起始日期',options.start)}${dateField('end','结束日期',options.end)}
      ${select('reference','对照基准',references,options.reference)}
      ${num('capital','初始资金（元）',options.capital,'min="1" max="10000000000"')}
      ${select('rule','再平衡规则',rules,options.rule)}
      ${num('threshold','阈值（百分点）',round(options.threshold*100,6),'min="0" max="100"')}
      ${num('bps','单边费用（bp）',options.bps,'min="0" max="1000"')}
      ${num('rf','无风险年利率（%）',round(options.rf*100,6),'min="-50" max="100"')}
    </div>
    <span class="hint">回测独立于实盘，不会创建交易。1 bp 等于 0.01%。</span>`,
    {ok:'运行回测',size:'medium',footer:'<small class="lab-busy hint" role="status"></small>',
    mount(form){
      const el=form.elements,container=$('#lab-weights',form)
      const update=()=>{
        const total=round(sum(active().targets)*100,6)
        $('#lab-sum',form).textContent='合计 '+fmt(total,6,0)+'%'
        $('#lab-sum',form).classList.toggle('warning',Math.abs(total-100)>1e-6)
      }
      const draw=()=>{
        const {members,targets}=active(),manual=options.mode==='custom'
        $('#lab-search',form).hidden=!manual
        container.innerHTML=`<div class="split"><b>目标占比 <small class="hint">（%）</small></b>
          <div class="hstack">
            ${manual&&S.book?.assets.length?btn('lab-copy','复制持仓','link'):''}
            ${manual?btn('lab-cash','加现金','link','', '',members.some(a=>a.key==='cash')?'disabled':''):''}
            ${members.length?btn('lab-equal','等权','link'):''}
          </div></div>
          ${members.length?members.map((a,i)=>`<div class="lab-weight">
            <label for="weight-${i}">${esc(a.name)}<small class="subtext">${manual?a.kind==='cash'?'不计息':esc(code(a))+' · '+esc(types[a.kind]):S.book.assets.filter(x=>x.group===a.id&&x.weight>0).length+' 个标的'}</small></label>
            <input type="number" inputmode="decimal" name="weight" id="weight-${i}" min="0" max="100" step="any" required value="${round(targets[i]*100,6)}">
            ${manual?iconBtn('lab-remove','移除 '+a.name,'close',i):''}
          </div>`).join(''):note('搜索上方的基金、ETF 或股票，逐只加入模拟组合。')}
          <div class="split"><span id="lab-sum" class="hint"></span>${members.length?btn('lab-normalize','按比例调整至 100%','link'):''}</div>
          <small class="hint">${manual?'按单个标的判断偏差。权重为 0 的标的不参与回测。':'按类别判断偏差，类内沿用已设置的权重。缺少标的的非现金类别可设为 0。'}</small>`
        update()
      }
      container.oninput=e=>{
        if(e.target.name==='weight'){
          const i=all('[name=weight]',form).indexOf(e.target)
          active().targets[i]=Number(e.target.value)/100;update()
        }
      }
      const query=$('[type=search]',form)
      clearSearch=bindSearch(query,$('#lab-matches',form),{
        known:()=>[...(S.book?.assets||[]).filter(a=>a.kind!=='manual'),...[...historyCache.values()].filter(a=>a.kind!=='index')],
        render(items){
          searching=items
          return `<div class="menu results">${items.map((a,i)=>{
            const added=custom.members.some(x=>x.key===a.key)
            return `<button type="button" ${act('lab-add',i)} ${added?'disabled':''}>
              ${icon(added?'check':'plus')}<span><b>${esc(a.name)}</b><small>${esc(code(a))}　${esc(types[a.kind])}</small></span>
              ${tag(added?'已加入':'加入回测',added?'':'pale')}</button>`
          }).join('')}</div>`
        }
      })
      function add(a) {
        check(a&&!custom.members.some(x=>x.key===a.key),'此标的已在模拟组合中')
        check(custom.members.length<maxMembers,'自选组合最多可加入 '+maxMembers+' 个标的')
        const n=custom.members.length
        const equal=n&&custom.targets.every(v=>Math.abs(v-1/n)<.00011)
        custom.members.push({key:a.key,name:a.name,kind:a.kind})
        custom.targets.push(Math.max(0,1-sum(custom.targets)))
        if(equal)custom.targets=distribute(custom.targets.map(()=>1))
        clearSearch()
        query.blur()
      }
      form.addEventListener('click',e=>{
        const target=e.target.closest('[data-act]')
        if(!target||target.disabled||!target.dataset.act.startsWith('lab-'))return
        const {act:key,id}=target.dataset
        $('#form-error',form).hidden=true
        try {
          switch(key){
            case 'lab-mode':
              options.mode=id
              clearSearch()
              for(const el of all('[data-act=lab-mode]',form)){
                const on=el.dataset.id===id
                el.classList.toggle('on',on);el.setAttribute('aria-pressed',String(on))
              }
              break
            case 'lab-copy':{
              const copied=copyMembers(S.book,live.targets)
              check(copied.members.length<=maxMembers,'持仓标的过多，请逐只添加测试')
              check(copied.members.some(a=>a.kind!=='cash'),'当前没有可以复制的自动计价标的')
              Object.assign(custom,copied)
              toast('已按类内权重复制可查询标的，按单只标的回测')
              clearSearch()
              break
            }
            case 'lab-add':add(searching[Number(id)]);break
            case 'lab-cash':add(idle);break
            case 'lab-remove':
              custom.members.splice(Number(id),1);custom.targets.splice(Number(id),1);clearSearch()
              break
            case 'lab-equal':active().targets=distribute(active().members.map(()=>1));break
            case 'lab-normalize':active().targets=distribute(active().targets);break
          }
          draw()
        }catch(err){showError(err)}
      })
      el.rule.onchange=()=>{el.threshold.readOnly=el.rule.value!=='threshold'}
      el.rule.onchange();draw()
      if(options.mode==='custom'&&!custom.members.length)query.focus()
    },
    submit:async(fd,form)=>{
      const manual=options.mode==='custom'
      const o={mode:options.mode,signature:manual?'':current.signature,
        members:manual?structuredClone(custom.members):[],targets:fd.getAll('weight').map(w=>Number(w)/100),
        start:fd.get('start'),end:fd.get('end'),reference:fd.get('reference'),capital:+fd.get('capital'),
        rule:fd.get('rule'),bps:+fd.get('bps'),rf:+fd.get('rf')/100,threshold:+fd.get('threshold')/100}
      const area=$('.modal-body',form)
      area.inert=true
      try{await run(o)}finally{area.inert=false}
    }})
}

function presets(){
  let items
  try{items=JSON.parse(localStorage.getItem(storageKey)||'[]')}catch{}
  check(Array.isArray(items)&&items.every(p=>typeof p?.name==='string'&&p.options),'无法读取本浏览器的回测方案')
  return items
}
function storePresets(items){
  try{localStorage.setItem(storageKey,JSON.stringify(items))}
  catch{throw new Error('无法保存到本浏览器，请检查可用空间和网站存储权限')}
}
function savePreset(){
  const o=getOptions()
  openModal('保存回测方案',`${input('name','方案名称','','maxlength="32" required placeholder="例如　稳健配置 · 季度调仓" autofocus')}
    ${note('只在当前浏览器保存标的、日期和回测参数。清理网站数据会删除方案，账本备份不包含方案。')}`,
    {ok:'保存方案',size:'small',submit:fd=>{
      const name=fd.get('name').trim()
      check(name,'请填写方案名称')
      function write(){
        storePresets([{name,options:o},...presets().filter(p=>p.name!==name)])
        closeModal();toast('回测方案已保存')
      }
      if(presets().some(p=>p.name===name))confirmBox('替换同名方案？','替换「'+esc(name)+'」的标的、日期和参数。','替换',write,false,savePreset)
      else write()
    }})
}
function openPresets(){
  const items=presets()
  openModal('我的回测方案',items.length?`<div class="stack tight">${items.map(({name,options:o},i)=>`<div class="preset-line">
    <button type="button" ${act('lab-load',i)}><span>${esc(name)}<small class="subtext">${o.mode==='current'?'当前组合':'自选组合'} · ${esc(o.start)} 至 ${esc(o.end)}</small></span>${icon('right')}</button>
    ${iconBtn('lab-drop','删除 '+name,'trash',i)}</div>`).join('')}</div>
    <span class="lab-busy hint" role="status"></span>`:empty('尚未保存方案。回测后点“保存方案”即可在这里再次运行。'),
    {mount(form){
      form.addEventListener('click',async e=>{
        const el=e.target.closest('[data-act]'),item=items[el?.dataset.id]
        if(!item)return
        const {name,options}=item
        if(el.dataset.act==='lab-load'){
          const list=$('.stack',form);list.inert=true
          try{await run(options)}catch(err){showError(err)}finally{list.inert=false}
        }
        if(el.dataset.act==='lab-drop')confirmBox('删除回测方案？','将移除本浏览器的「'+esc(name)+'」。','删除',()=>{
          storePresets(presets().filter(p=>p.name!==name));openPresets()
        },true,openPresets)
      })
    }})
}

function chooseReference(){
  const o=getOptions()
  openModal('选择对照基准',`<div class="menu">${references.map(([id,label])=>
    `<button type="button" ${act('lab-reference',id)}>${icon(id==='hold'?'dot':'stats')}<span>${label}<small>${id==='hold'?'按初始比例买入，此后不调仓':id.slice(2)+' · 价格指数'}</small></span>${icon(o.reference===id?'check':'right')}</button>`).join('')}</div>
    <span class="lab-busy hint" role="status"></span>${note('按共同可用日期对齐。指数历史不足时会缩短区间，并显示实际起止日。')}`,
    {size:'small'})
}

setActions({
  'test-settings':id=>editor(id),
  'reset-test':()=>{S.backtest=baseOptions(S.book);after()},
  'test-presets':openPresets,'test-save':savePreset,
  'lab-period':months=>run({...getOptions(),...interval(months)}),
  'lab-source':mode=>{
    if(mode===getOptions().mode)return
    if(mode==='custom')editor(mode)
    else {S.backtest=baseOptions(S.book);after()}
  },
  'choose-reference':chooseReference,
  'lab-reference':async id=>{
    const menu=$('.menu',$('#dialog'))
    menu.inert=true
    try{await run({...getOptions(),reference:id})}finally{menu.inert=false}
  },
  'lab-refresh':async(_,el)=>{
    el.disabled=true
    try{
      await run(getOptions(),{refresh:true})
      toast('已重新计算回测')
    }finally{el.disabled=false}
  }
})
