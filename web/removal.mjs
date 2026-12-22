// Removing a position corrects the local ledger. Never split a rebalance
// or change the opening totals that belong to imported category snapshots.
export function removalImpact(book,id){
  const a=book.assets.find(a=>a.id===id)
  if(!a)throw Error('标的已不存在，请重新载入')
  if(book.archive.length&&(a.opening||a.qty||a.basis||a.pending||a.inferred))
    throw Error('该标的关联迁移前的历史快照。请在设置中核对期初份额，清仓请记录卖出。')
  const match=e=>e.asset===id
  if(book.draft?.events.some(match))throw Error('请先在概览中处理或放弃关联的调仓清单。')
  const events=book.events.filter(match)
  if(events.some(e=>e.batch))throw Error('该标的有调仓成交。请先在交易账本核对关联批次，避免拆分调仓记录。')
  return {
    opening:!!(a.qty||a.basis||a.opening),
    events:events.length,
    plans:book.plans.filter(match).length,
    orders:(book.pendingBuys||[]).filter(match).length+(book.pendingSells||[]).filter(match).length,
    prices:book.prices.filter(match).length
  }
}
export function removeAsset(book,id,confirmed=false){
  const {events,plans,orders}=removalImpact(book,id)
  if(!confirmed&&(events||plans||orders))throw Error('请确认删除关联记录')
  const next={...book,assets:book.assets.filter(a=>a.id!==id)}
  for(const key of ['events','plans','pendingBuys','pendingSells','prices']){
    if(book[key])next[key]=book[key].filter(e=>e.asset!==id)
  }
  return next
}
