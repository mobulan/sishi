import {S,copyBook,setActions,save,openModal,confirmBox,closeModal,toast,showError,modal} from './state.mjs'
import {api,bookID,switchBook} from './api.mjs'
import {validate} from './core/validation.mjs'
import {blankBook,uid,round,today,sum} from './core/base.mjs'
import {fullBackup,prepareBackup} from './backup.mjs'
import {clearCloudSlot} from './cloud.mjs'
import {esc,$,all,act,btn,icon,iconBtn,segment,select,input,dateField,num,holdingCostInput,fmt,money,price,columnDigits,pct,note,tag,groupColor,code,download,empty,amountStat} from './ui.mjs'

export const menuEntry=(key,ico,title,subtitle='',id='',cls='')=>`<button type="button" class="${cls}" ${act(key,id)}>${icon(ico,20)}<span>${esc(title)}${subtitle?`<small>${esc(subtitle)}</small>`:''}</span>${icon('right',16)}</button>`

const macApp=!!globalThis.webkit?.messageHandlers?.sishiSave
function settings() {
  openModal('设置与数据',`<div class="panel split"><div><b>${esc(S.book.name)}</b><span class="subtext">期初 ${S.book.base}　${S.book.assets.length} 个标的</span></div>${tag(S.portable?'随身版':S.local?'本机账本':'手机访问','pale')}</div>
  <div class="split theme-choices"><b>外观</b>${segment('appearance',[['system','跟随系统'],['light','浅色'],['dark','深色']],document.documentElement.dataset.appearance)}</div>
  <div class="menu">
  ${S.local?menuEntry('books','book','账本管理','新建、切换、重命名或删除账本'):''}
  ${menuEntry('targets','adjust','目标与规则','类别、占比、再平衡阈值和无风险利率')}
  ${S.book.assets.length?menuEntry('calibrate','edit','核对期初份额','根据开户或迁移日的实际份额校准'):''}
  ${menuEntry('sources','refresh','行情与手动报价')}
  ${S.local&&!S.portable?menuEntry('share','phone','手机访问','同一局域网内临时连接'):''}
  ${S.local?menuEntry('cloud','refresh','WebDAV 账本同步',S.cloudLabel||'自动同步同一账本，默认关闭'):''}
  ${menuEntry('backup','download','导出完整备份','包含账本、历史和已缓存的行情')}
  ${menuEntry('csv','book','导出 CSV 明细')}
  ${S.local?menuEntry('previous','clock','恢复历史版本','保留最近 30 次保存前的账本')+menuEntry('restore','upload','导入四时备份')+(S.portable?'':menuEntry('excel','upload','从 Excel 迁移','读取原模板的历史和期初持仓')):''}
  ${menuEntry('method','info','收益口径与使用说明')}
  ${S.local&&!S.portable?menuEntry('exit','power',macApp?'退出四时':'关闭本机服务','','','danger-text'):''}
  </div><div class="version">四时 v${esc(S.app)}　${S.portable?'本地副本在当前浏览器，请定期备份':macApp?'默认目录 ~/Library/Application Support/四时/data':'数据保存在电脑的 data 目录'}</div>`)
}
async function books(){
  const token=S.dialog
  const list=await api('books')
  if(S.dialog!==token)return
  const others=list.filter(b=>b.id!==bookID)
  const canDelete=list.length>1
  openModal('账本管理',`
    ${S.book?`<div class="panel split"><div><b>${esc(S.book.name)}</b><small class="subtext">当前账本 · ${S.book.base} 起</small></div>
      <div class="actions">${btn('rename-book','重命名','small-outline','edit')}${canDelete?iconBtn('delete-book','删除当前账本','trash',bookID,'danger-text'):''}</div></div>`:''}
    ${others.length?`<div><h3>切换账本</h3><div class="stack tight">${others.map(b=>`<div class="book-line">
      <button type="button" ${act('switch-book',b.id)}><span>${esc(b.name)}<small class="subtext">${(b.base?b.base+' 起 · ':'')+(b.id?b.id.slice(-6):'初始账本')}</small></span>${icon('right',16)}</button>
      ${canDelete?iconBtn('delete-book','删除 '+b.name,'trash',b.id):''}</div>`).join('')}</div></div>`:''}
    ${note('每本账独立保存持仓、流水和历史版本。导入、导出和 WebDAV 同步只作用于当前账本。换账前请确认同步已完成。')}`,
    {size:'small',footer:btn('new-book','新建账本','primary','plus')})
}
async function deleteBookPrompt(id){
  const list=await api('books')
  const target=list.find(b=>b.id===id)
  const fallback=list.find(b=>b.id!==id)
  if(!target)throw Error('找不到该账本')
  if(!fallback)throw Error('至少需保留一本账本')
  const isCurrent=id===bookID
  openModal('删除账本',`<div class="prose">永久删除账本「<b>${esc(target.name)}</b>」？</div>
    ${note('该账本的全部持仓、流水、定投、待办和最近 30 版历史记录将被永久删除，无法恢复。已上传至 WebDAV 云端的备份不会被删除。','warn')}
    ${isCurrent&&S.book?btn('backup','先导出当前账本备份','outline wide-action','download'):''}
    <label class="checkline"><input name="confirmed" type="checkbox" required>我确认永久删除「${esc(target.name)}」</label>`,
    {size:'small',ok:'确认删除',danger:true,back:books,submit:async()=>{
      await api('books/delete',{id})
      await clearCloudSlot(id).catch(()=>{})
      if(isCurrent)return switchBook(fallback.id)
      await books()
      toast('账本「'+target.name+'」已删除')
    }})
}
async function checkName(name,creating=false){
  if(!name)throw Error('请输入账本名称')
  if((await api('books')).some(b=>b.name===name&&(creating||b.id!==bookID)))throw Error('已有同名账本，请换一个名称')
}
function renameBook(){
  openModal('重命名账本',input('name','账本名称',S.book.name,'required maxlength="40"'),
    {size:'small',back:books,ok:'保存名称',mount:form=>form.elements.name.select(),submit:async(fd,form)=>{
      const name=fd.get('name').trim()
      await checkName(name)
      if(form.isConnected)await save({...S.book,name},'账本已重命名')
    }})
}
function targets(create=false,additional=false) {
  const book=create?blankBook():copyBook()
  if(additional)book.name=''
  openModal(additional?'新建账本':create?'创建组合':'目标与规则',`<div class="fields">
    ${input('name',additional?'账本名称':'组合名称',book.name,'required maxlength="40"','full')}
    ${!book.archive.length?dateField('base','期初日期',book.base)+num('cash','期初可用余额（元）',book.cash,'min="0"'):''}
    ${num('threshold','再平衡阈值（百分点）',round(book.threshold*100,6),'min="0" max="100"')}
    ${num('rf','年化无风险利率（%）',round(book.rf*100,6),'min="-50" max="100"')}
    </div>
    <div class="split"><h3>资产类别与目标占比</h3>${btn('equal','平均分配','link')}</div>
    <div class="target-grid muted"><span>名称</span><span>目标（%）</span><span></span></div>
    <div class="stack tight" id="group-list"></div>
    <div class="split">${btn('plus-group','添加类别','quiet','plus')}<b id="weight-total"></b></div>
    ${note(create?'建议将期初设为首次建仓日。已有持仓可以按份额和净投入录入。':'单类偏差严格大于阈值时提示再平衡。无风险利率仅用于夏普比率。已有历史的类别会保留，可将目标设为 0。')}`,
    {back:additional?books:undefined,ok:additional?'创建并切换':create?'创建组合':'保存规则',mount(form){
      const list=$('#group-list',form)
      function total() {
        const n=sum(all('[name=target]',list).map(el=>Number(el.value)))
        const label=$('#weight-total')
        label.className=Math.abs(n-100)<1e-6?'dn':'warning'
        label.textContent='合计 '+fmt(n,4,0)+'%'
      }
      function row(g,i) {
        const removable=g.id!==book.cashGroup && !book.assets.some(a=>a.group===g.id) && (!book.archive.length || i>=book.archive[0].v.length)
        return `<div class="target-grid" data-group="${esc(g.id)}"><span><i class="legend-dot" style="background:${groupColor(i)}"></i><input aria-label="类别名称" name="category" required maxlength="20" value="${esc(g.name)}"></span><input aria-label="目标百分比" name="target" type="number" min="0" max="100" step="any" required inputmode="decimal" value="${round(g.target*100,6)}">${removable?iconBtn('drop-group','移除类别','minus'):g.id===book.cashGroup?'<span class="muted" title="可用余额归属">'+icon('cash')+'</span>':'<span></span>'}</div>`
      }
      list.innerHTML=book.groups.map(row).join('')
      list.addEventListener('input',total)
      form.addEventListener('click',e=>{
        const el=e.target.closest('[data-act]')
        if(!el)return
        if(el.dataset.act==='drop-group')el.closest('.target-grid').remove()
        if(el.dataset.act==='plus-group') {
          if(list.children.length>=24)return toast('最多支持 24 类资产',true)
          list.insertAdjacentHTML('beforeend',row({id:uid(),name:'',target:0},list.children.length))
          list.lastElementChild.querySelector('input').focus()
        }
        if(el.dataset.act==='equal'){
          const fields=all('[name=target]',list),v=Math.floor(10000/fields.length)/100
          fields.forEach((el,i)=>el.value=i===fields.length-1?round(100-v*i):v)
        }
        total()
      })
      total()
    },submit:async(fd,form)=>{
      book.name=fd.get('name').trim()
      book.groups=all('[data-group]',form).map(el=>({id:el.dataset.group,name:$('[name=category]',el).value.trim(),target:+$('[name=target]',el).value/100}))
      book.threshold=+fd.get('threshold')/100;book.rf=+fd.get('rf')/100
      if(!book.archive.length){book.base=fd.get('base');book.cash=+fd.get('cash')}
      if(additional){
        validate(book)
        S.writing=true
        try{
          await checkName(book.name,true)
          const {id}=await api('books',{book})
          switchBook(id)
        }finally{S.writing=false}
        return
      }
      if(!create&&S.local&&book.name!==S.book.name){
        await checkName(book.name)
        if(!form.isConnected)return
      }
      S.backtest=null
      await save(book,create?'组合已创建':'组合规则已保存')
      if(create)S.actions.find()
    }})
}
function calibrate() {
  const book=copyBook(), list=book.assets.filter(a=>a.inferred || a.pending || a.qty || a.basis)
  if(!list.length) return openModal('期初持仓',note('尚无期初标的。可在添加标的时录入，或通过持仓详情修改。'))
  openModal('核对期初份额',`${note('请核对 '+book.base+' 收盘后的份额。校准会重算后续持仓，保留此前的历史和净投入。若要按今天的持有数量调整，请使用「记一笔 → 份额校准」。')}
    <div class="stack">${list.map(a=>{
      const s=S.market[a.key],moneyFund=(s?.kind||a.kind)==='money'
      const dayPrice=moneyFund?1:a.price||s?.points.find(p=>p.d===book.base)?.p
      const q=a.qty || (dayPrice?round((a.opening||0)/dayPrice):0)
      return `<div class="panel stack tight"><div class="split"><b>${esc(a.name)}</b>${tag(a.pending?'待补价':a.inferred?'推算值':'已确认',a.inferred?'sun':'pale')}</div>
      <small class="muted">${esc(code(a))}　期初市值 ${money(a.opening??a.qty*a.price)} 元${a.inferred?moneyFund?'　按面值计':'　近 10 次匹配 '+Number(a.matches||0)+' 次':''}</small>
      ${moneyFund?'<span class="hint">只填期初日的份额。含之后收益的余额请在持仓详情中选择「核对余额」，避免重复计息。</span>':''}
      <div class="fields">${num('qty-'+a.id,'实际份额',q,'min="0"') }${num('price-'+a.id,'期初单价',dayPrice||'','min="0.000001" '+(moneyFund?'readonly':''))}
      ${(s?.kind||a.kind)==='fund'?holdingCostInput('期初',a.holdingCost,'cost-'+a.id):''}</div></div>`
    }).join('')}</div>
    <label class="checkline"><input type="checkbox" required>我已核对上述期初数据</label>`,
  {ok:'确认份额',submit:async fd=>{
    for(const a of list){
      a.qty=+fd.get('qty-'+a.id);a.price=+fd.get('price-'+a.id)
      if(fd.get('cost-'+a.id))a.holdingCost=+fd.get('cost-'+a.id)
      else delete a.holdingCost
      if(a.pending && S.market[a.key])a.kind=S.market[a.key].kind
      a.pending=false;a.inferred=false
    }
    await save(book,'已按期初份额重算持仓')
  }})
}

function sources() {
  openModal('行情详情',`<div class="stack tight">${S.view.assets.map(a=>`<div class="line">
    <div><b>${esc(a.name)}</b><small>${esc(code(a))}　${esc(S.market[a.key]?.source||a.source)}</small>
    <small>${a.kind==='money'?'万份收益 '+fmt(a.rate,4):'已公布 '+price(a.reported)}　${esc(a.published||'—')}</small>
    ${a.quote?`<small>${esc(a.quote.source)} ${price(a.price)}　${esc(a.quote.d)} ${esc(a.quote.t)}</small>`:a.kind==='fund' && a.published<today()?'<small>暂无当日估算，沿用已公布净值</small>':''}
    ${S.issues[a.key]?`<small class="warning">${esc(S.issues[a.key])}</small>`:''}</div>
    ${a.kind!=='money'?btn('source-price','补价','small-outline','',a.id):tag('按日计息')}</div>`).join('')||empty('没有已添加的标的')}</div>
    ${note('开页时补齐历史，交易时段前台约每分钟检查一次报价。估值早于或等于已公布净值日期时不覆盖净值。货币基金按万份收益估算每日再投。')}
    ${note('行情查询只发送搜索词或代码。不会向行情源发送交易、金额或份额。')}`,
  {footer:btn('refresh-close','重新获取行情','primary','refresh')})
}
function manualPrice(id,back) {
  const a=S.view.assets.find(x=>x.id===id)
  const previous=S.book.prices.filter(p=>p.asset===id).sort((a,b)=>b.d.localeCompare(a.d))
  const digits=columnDigits(previous.map(p=>p.p),4)
  openModal('手动报价',`<b>${esc(a.name)}</b>
    <div class="fields">${dateField('d','报价日期') }${num('p','单价（元）',a.price||'','min="0.000001"')}</div>
    ${note('手动价格覆盖同日自动价格。后续有更新日期的行情时，将继续自动计价。')}
    ${previous.map(p=>`<div class="split"><span>${p.d}　${price(p.p,digits)}</span>${btn('remove-price','移除','link danger-text','',p.d)}</div>`).join('')}`,
  {ok:'保存报价',back:back||(()=>S.actions.asset(id)),mount(form){
    form.addEventListener('click',async e=>{
      const el=e.target.closest('[data-act="remove-price"]')
      if(el) {
        const b=copyBook();b.prices=b.prices.filter(p=>p.asset!==id || p.d!==el.dataset.id)
        try{await save(b,'已移除手动报价');manualPrice(id,back)}catch(err){showError(err)}
      }
    })
  },submit:async fd=>{
    const b=copyBook(), d=fd.get('d')
    b.prices=b.prices.filter(p=>p.asset!==id||p.d!==d)
    b.prices.push({asset:id,d,p:+fd.get('p')})
    await save(b,'报价已保存')
  }})
}

function method() {
  openModal('收益口径与使用说明',`<div class="prose">
    <h3>日常只记资金和成交</h3><p>净值按持有份额自动计算。银行卡直接买入、卖出直接取现，选择外部资金即可同时记录本金。用组合可用余额交易时，只在转入转出时改动本金。现金类的货币基金需要赎回后才能作为余额使用。</p>
    <h3>净投入与盈亏</h3><p>总资产减去净投入等于累计盈亏。首页累计收益率沿用 Excel 的盈亏除以净投入口径。单只标的以含费买入额减去卖出净回款及现金分红记净投入。净投入不为正时不计算这个比率。</p>
    <h3>场外基金持有收益率</h3><p>点开持仓可查看剩余份额的盈亏与收益率。买入按含费扣款增加成本，部分卖出按卖出份额占比结转成本，清仓后重新计算。现金分红和已卖出盈亏只计入累计盈亏。红利再投增加份额，成本总额不变。若期初或转入时已有卖出，可按回单补填当时剩余份额的持有成本。</p>
    <h3>时间加权收益率</h3><p>假设资金在日末进出，每日先从资产变化中扣除净入金，再除以上次市值，按日复合。图表按区间起点归零。旧记录按相邻快照的本金变化近似推算。与首页的累计收益率通常不同。</p>
    <h3>分类收益率</h3><p>按所选区间分别计算各类资产的时间加权收益率。同类标的合并计算，现金类含组合余额。剔除存取、买卖和转入资金的影响，保留分红、利息和手续费。首次建仓以前显示空缺，清仓后沿用已有收益率。历史快照按各类本金变化估算。</p>
    <h3>场外卖出待办</h3><p>填写卖出日期和份额。正式净值公布后，按份额乘净值计算赎回总额，扣除手续费后得到净到账。核对费用和资金去向后再确认。调仓清单里的场外卖出也可以逐笔确认。</p>
    <h3>场外买入待办</h3><p>选普通基金，填日期和含费扣款。按北京时间选择提交时段，或直接指定平台注明的净值日。有手续费时按回单填写。应用联网打开后会检查正式净值，按扣款减手续费再除以净值换算份额。点「确认买入」才按净值日记账，盘中估算不会用于确认。</p>
    <h3>行情与确认</h3><p>场内市值按市场价，场外按公布单位净值或更新的当日盘中估算。分时曲线可来自不同估算源。货币基金以 1 元面值按日估计收益再投，具体到账时间和取整方式以平台为准。份额不一致时可按回单校准。</p>
    <h3>调仓</h3><p>单类绝对偏差严格超过 ${fmt(S.book.threshold*100,4,0)} 个百分点时提醒。智能买卖以总资产乘总偏离度为分界，超过时按目标分配，否则存入填坑、取出削峰。调仓只生成清单，请在真实成交后核对再记账。</p>
    <h3>风险指标</h3><p>波动率以观察日收益的样本标准差乘 √252。夏普用日均超额收益除以日波动率再乘 √252，当前无风险年利率为 ${pct(S.book.rf)}。风险样本剔除当日未确认的估算，周末货基收益合并至下一观察日。年化收益与资金加权收益按实际日数和 365 天折算。短于 30 天不年化。</p>
  </div>`,{size:'medium'})
}
function threshold() {
  const v=S.view
  openModal('组合偏差',`<div class="panel split">${amountStat('总偏离度',pct(v.theta))}${amountStat('智能买卖分界（元）',money(v.boundary))}</div>
    <div class="prose">总偏离度是各类别实际占比与目标占比之差的绝对值之和。单类偏差超过 ${fmt(S.book.threshold*100,4,0)} 个百分点才触发再平衡提醒。</div>
    <div>${v.groups.map(g=>`<div class="line"><div><b>${esc(g.name)}</b><small>实际 ${pct(g.ratio)}　目标 ${pct(g.target)}</small></div><div><b>${pct(g.diff,true)}</b><small>调至目标 ${money(g.gap,true)} 元</small></div></div>`).join('')}</div>`,
    {footer:btn('targets','调整规则','outline')+btn('rebalance','试算调仓','primary','swap')})
}

async function share() {
  const status=await api('share')
  const connected=status.active
  if(connected&&status.book!==bookID){
    return confirmBox('其他账本正在共享','当前链接仍指向开启共享时的账本。如需共享当前账本，请先关闭旧链接。','关闭旧链接',async()=>{
      await api('share',{enable:false})
      await share()
    },true)
  }
  openModal('手机访问',`${connected?
    `<div class="center"><h3>用同一 Wi-Fi 下的手机扫码</h3><p class="hint">电脑保持运行，本次连接于 ${esc(status.until)} 到期</p></div>
    <img class="qr" alt="手机访问二维码" src="${esc(status.qr)}">
    <div class="inline-action"><input name="link" readonly aria-label="访问链接" value="${esc(status.link)}">${btn('copy-share','复制','outline','copy')}</div>
    ${note('持有链接者可以查看和修改账本，请妥善保管。仅在可信局域网使用，传输为 HTTP 明文。关闭后链接立即失效。','warn')}`:
    `<div class="prose"><h3>让手机与电脑用同一本账</h3>选择电脑所连 Wi-Fi 的局域网地址。开启后扫码即可读写账本，有效期两小时。电脑需要保持运行。</div>
    ${status.ips.length?select('ip','本机局域网地址',status.ips.map(x=>[x,x]),status.ips[0]):note('暂未检测到局域网，请先连接 Wi-Fi。','warn')}
    ${note('二维码在本机生成。局域网连接使用 HTTP 明文，仅在可信的私人网络开启。系统如提示网络权限，请仅允许专用网络。','warn')}`}
    <p class="hint">扫码后无法打开时，请用系统浏览器打开链接，检查两台设备是否在同一局域网、路由器是否开启了设备隔离，或换一个网卡地址。</p>`,
    {ok:connected?'关闭手机访问':status.ips.length?'开启临时访问':'',danger:connected,
      submit:async fd=>{await api('share',{enable:!connected,ip:fd.get('ip')||''});if(connected){closeModal();toast('已关闭手机访问')}else await share()}})
}

function backup() {
  const data=fullBackup()
  const name=S.book.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_')
  download('四时备份-'+name+'-'+today()+'.json',JSON.stringify(data))
  toast('已导出含个人持仓的备份，请妥善保管')
}
async function previous() {
  const names=await api('backups')
  openModal('恢复历史版本',`${note('每次保存前自动留存一份账本，最新版本在前。选择后可先预览。')}
  <div class="menu">${names.map(s=>menuEntry('preview-backup','clock',
   s.slice(0,4)+'-'+s.slice(4,6)+'-'+s.slice(6,8)+'　'+s.slice(9,11)+':'+s.slice(11,13)+':'+s.slice(13,15),'',s)).join('') || empty('暂无历史版本')}</div>`)
}
async function importFile(f,excel=false) {
  if(!f)return
  if(f.size>(excel?12:80)*1024**2)throw new Error('文件过大，请检查导入文件')
  const token=S.dialog
  let data
  if(excel) {
    openModal('读取文件',empty('正在核对历史记录并查询期初净值…'))
    const loading=S.dialog
    data={book:await api('workbook',f)}
    if(loading!==S.dialog)return
  } else {
    try{data=JSON.parse(await f.text())}
    catch{throw new Error('备份文件格式无效，请选择由四时导出的 JSON 备份')}
    if(token!==S.dialog)return
    if(data?.format!=='sishi-1')throw new Error('请选择由四时导出的完整 JSON 备份')
  }
  await previewImport(data,excel?'从工作簿迁移':'导入备份',()=>pickFile(excel))
}
function pickFile(excel=false) {
  const ios=/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1)
  const standalone=window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone===true
  const accept=excel?'.xlsx,.xlsm':ios?'':'.json,application/json,text/plain'
  openModal(excel?'从 Excel 迁移':'导入四时备份',`${!excel && standalone && !S.book?note('iPhone 主屏幕应用与 Safari 浏览器的数据相互独立，在此导入一次后即可离线长期使用。'):''}
    ${note(excel?'仅读取工作簿中的数值与历史快照，不运行宏，不修改原文件。':'请选择由四时「设置 → 导出完整备份」生成的 JSON 文件。导入前可先预览确认。')}
    <label class="btn primary wide-action file-pick">${icon('upload')}${excel?'选择 Excel 工作簿（.xlsm / .xlsx）':'选择四时备份文件（.json）'}<input type="file" id="import-file" ${accept?`accept="${accept}"`:''}></label>
    ${excel?'':`<details class="paste-import"><summary>无法选择文件？粘贴备份 JSON 内容</summary>
      <div class="stack tight">
        <textarea name="raw" rows="5" placeholder="将四时备份 JSON 文件的完整内容粘贴到这里…"></textarea>
        ${btn('import-paste','读取粘贴内容','outline wide-action','upload')}
      </div></details>`}`,
  {size:'small',back:S.book?settings:undefined,mount(form){
    const input=$('#import-file',form)
    input.addEventListener('change',async()=>{
      const f=input.files?.[0]
      if(!f)return
      try{await importFile(f,excel)}
      catch(e){showError(e)}
      finally{if(input.isConnected)input.value=''}
    })
    form.addEventListener('click',async e=>{
      if(!e.target.closest('[data-act="import-paste"]'))return
      const text=$('textarea[name=raw]',form)?.value.trim()||''
      if(!text)return showError(new Error('请先粘贴完整的 JSON 备份内容'))
      try {
        let data
        try{data=JSON.parse(text)}catch{throw new Error('粘贴的内容不是有效的 JSON，请确认已复制完整文件')}
        if(data?.format!=='sishi-1')throw new Error('请粘贴由四时导出的完整 JSON 备份')
        await previewImport(data,'导入备份',()=>pickFile(false))
      }catch(err){showError(err)}
    })
  }})
}
async function previewImport(data,title,back) {
  const token=S.dialog
  const {book:b,market,summary}=await prepareBackup(data)
  if(token!==S.dialog)return
  const pending=b.assets.filter(a=>a.pending).length
  openModal(title,`<div class="panel stack"><h3>${esc(b.name)}</h3>
    <div class="fields">${amountStat('期初日期',esc(b.base))}${amountStat('历史快照',b.archive.length+' 条')}
    ${amountStat('持仓标的',b.assets.length+' 个') }${amountStat('交易流水',b.events.length+' 条')}
    ${b.pendingSells?.length?amountStat('单笔卖出待办',b.pendingSells.length+' 笔'):''}
    ${b.pendingBuys?.length||b.draft?amountStat('单笔与定投买入待办',(b.pendingBuys?.length||0)+' 笔')+amountStat('调仓待办',(b.draft?.events.length||0)+' 笔'):''}
    ${amountStat('净投入',money(summary.capital))}${amountStat('按现有报价估值',money(summary.total))}</div></div>
    ${pending?note(pending+' 项缺少期初净值，将暂按原市值保留，导入后请核对。','warn'):''}
    ${b.assets.some(a=>a.inferred)?note('工作簿没有实际份额，已按期初市值推算。请在导入后核对。'):''}
    ${S.book||S.damaged?note('确认后会替换当前账本'+(S.book?'「'+esc(S.book.name)+'」':'')+'，本机会保留原版副本。若已开启同步，此修改也会同步到 WebDAV。','warn'):''}`,
    {ok:'确认导入',back,submit:async()=>{
      const old=S.market,oldQuotes=S.quotes
      S.market=market;S.quotes={}
      try {
        if(data.market)for(const s of Object.values(market))await api('series',s)
        await save(b,'已导入账本',{repair:S.damaged,replace:true})
      }catch(e){S.market=old;S.quotes=oldQuotes;throw e}
    }})
}
function quit() {
  confirmBox(macApp?'退出四时':'关闭本机服务','本机与手机将断开连接，已保存的数据会保留。下次双击程序即可重新打开。',macApp?'退出':'关闭服务',async()=>{
    await api('exit',{})
    if(macApp)return
    closeModal()
    document.body.innerHTML='<main class="loading"><img width="48" src="./icon.svg" alt=""><h2>本机服务已关闭</h2>可以关闭此标签页了</main>'
  },true,settings)
}

setActions({settings,books,'rename-book':renameBook,'new-book':()=>targets(true,true),'switch-book':id=>switchBook(id),'delete-book':deleteBookPrompt,
  targets:()=>targets(),new:()=>targets(true),method,calibrate,threshold,sources,share,
  backup,previous,restore:()=>pickFile(),excel:()=>pickFile(true),exit:quit,
  'manual-price':id=>manualPrice(id),'source-price':id=>manualPrice(id,sources),
  'preview-backup':async name=>previewImport({book:await api('backups?name='+encodeURIComponent(name))},'恢复此版本',previous),
  'refresh-close':()=>{closeModal();return S.actions.refresh()},
  'copy-share':async()=>{
    const input=$('input[name=link]',modal())
    try{await navigator.clipboard.writeText(input.value);toast('链接已复制')}
    catch{input.select();toast('请复制已选中的文字')}
  }
})
