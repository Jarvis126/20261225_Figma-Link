'use strict'
const collapsedFiles=new Set()
const fileLabel=f=>f.alias||f.branchName||f.name||f.originalName||'未命名文件'
const mainLabel=f=>f.parent&&(file(f.parent)?fileLabel(file(f.parent)):f.parentName||'未关联主文件')
const filePath=f=>[mainLabel(f),fileLabel(f)].filter(Boolean).join(' / ')
const fileStatus=['本地已连接','待连接','云端可读','等待重连','已断开','需授权','无访问权限']
function fileIcon(f){
 const hue=[218,282,153,335,18,188,258,205][Array.from(f.key).reduce((n,c)=>(31*n+c.charCodeAt(0))%8,0)]
 const shape=f.parent?icon('branch',17):`<svg width="22" height="24" viewBox="0 0 22 24" fill="currentColor"><path d="M2 4Q2 1 5 1H14L20 7V20Q20 23 17 23H5Q2 23 2 20Z"/><path fill="#fff" opacity=".55" d="M14 1V5Q14 7 16 7H20Z"/><path stroke="#fff" stroke-width="1.5" stroke-linecap="round" d="M7 11H15M7 16H15M8.5 9.5V17.5M13.5 9.5V17.5"/></svg>`
 return `<span class="file-icon ${f.parent?'branch-icon':''}" style="--h:${hue}" aria-hidden="true">${shape}</span>`
}
function fileAction(f,detail=false){
 const live=f.access==='本地已连接',retry=f.off||['等待重连','已断开'].includes(f.access)
 return btn((live?'visit:':'connect:')+f.key,live?'在 Figma 中打开':retry?'重新连接':'连接插件',live?'external-link':retry?'refresh-cw':'link',detail?'primary':'file-action'+(live?' live':''))
}
function fileItems(){
 const term=query.toLowerCase().trim()
 const items=s.files.filter(f=>{
  if(page==='group'&&f.group!==group||page==='star'&&!f.star||filter&&f.access!==filter)return false
  return !term||[filePath(f),f.originalName,f.branchName,f.key].some(n=>n?.toLowerCase().includes(term))
 }).sort((a,b)=>(reverse?1:-1)*((a.updated||0)-(b.updated||0)))
 const parents=new Set(items.filter(f=>!f.parent).map(f=>f.key))
 const children=new Map(),roots=[]
 for(const f of items){
  if(!parents.has(f.parent)){roots.push(f);continue}
  if(!children.has(f.parent))children.set(f.parent,[])
  children.get(f.parent).push(f)
 }
 function entry(f,nested,last){
  const count=children.get(f.key)?.length||0,closed=collapsedFiles.has(f.key)&&!term
  const name=fileLabel(f),desc=(!nested||grid)&&mainLabel(f)
  const toggle=count&&!grid&&!term?ib('fold:'+f.key,closed?'chevron-right':'chevron-down',(closed?'展开':'收起')+name+'的分支','fold'):'<span class="fold"></span>'
  const date=f.updated?new Date(f.updated*1000).toLocaleDateString('zh-CN',{month:'short',day:'numeric'}):'—'
  return `<div data-a="detail:${esc(f.key)}" class="frow filerow ${nested?'child':''} ${last?'last':''}">
  <div class="fname">${toggle}${fileIcon(f)}
  <button class="filename" data-a="detail:${esc(f.key)}" title="${esc(filePath(f))}"><span>${esc(name)}</span>${desc?'<small>'+esc(desc)+'</small>':''}</button>
  ${count?'<span class="branch-count">'+count+' 个分支</span>':''}
  ${ib('star:'+f.key,'star',f.star?'取消收藏':'收藏',f.star?'fav':'notfav')}</div>
  ${status(f)}<span class="timecol">${esc(date)}</span>
  <div class="file-buttons">${fileAction(f)}${ib('more:'+f.key,'more','管理 '+name,'dots')}</div></div>`
 }
 const rows=roots.map(f=>{
  const kids=children.get(f.key)||[]
  return entry(f)+(grid||term||!collapsedFiles.has(f.key)?kids.map((k,i)=>entry(k,true,i===kids.length-1)).join(''):'')
 }).join('')
 const table=rows?`<div class="${grid?'file-cards':'filetable'}">${grid?'':`<div class="frow tablehead"><div>文件名称</div><div>连接状态</div>${btn('sort','最近使用'+icon('chevron-down',13),'','timecol'+(reverse?' asc':''))}<div>操作</div></div>`}${rows}</div>`:`<div class="empty"><div class="tint">${icon('files',26)}</div><h3>${term||filter?'未找到匹配的文件':page==='star'?'还没有收藏':page==='group'?'分组里还没有文件':'添加第一份 Figma 文件'}</h3>
 <p>${term||filter?'换个关键词或清除筛选。':page==='star'?'点击文件名右侧的星标即可收藏。':'粘贴文件、分支或画板链接，也可以直接在 Codex 对话中指定。'}</p>
 ${term||filter?btn('clear','清除筛选'):page==='star'?btn('go:files','查看我的文件'):btn('add','添加文件','plus','primary')}</div>`
 const branches=items.filter(f=>f.parent).length
 return {table,summary:`${items.length-branches} 个文件　·　${branches} 个分支　·　${items.filter(f=>f.access==='本地已连接').length} 个本地连接`}
}
function list(){
 const {table,summary}=fileItems()
 return `<div class="library">${title(btn('add','添加文件','plus','primary'))}
 <div class="toolbar"><label class="search">${icon('search',17)}<input type="search" id="search" placeholder="搜索文件或分支" aria-label="搜索文件或分支" value="${esc(query)}"><kbd>⌘ K</kbd></label><div class="push"></div>
 <label class="file-filter">${icon('filter',15)}<select id="filter" aria-label="连接状态"><option value="">全部状态</option>${fileStatus.map(label=>`<option ${filter===label?'selected':''}>${label}</option>`).join('')}</select>${icon('chevron-down',13)}</label>
 <div class="seg">${ib('list','list','列表视图',!grid?'active':'')}${ib('grid','grid','网格视图',grid?'active':'')}</div></div></div>
 <div class="filebody">${s.waiting?'<div class="linkReminder">插件正在等待确认。请回到 Figma 核对文件，点击「确认关联当前文件」。</div>':''}<div id="fileRows">${table}</div></div>
 <footer class="fileFoot"><span>${summary}</span>${btn('go:connect',(s.remote?'已连接开发机':'开发机连接中')+icon('chevron-right',13),'','')}</footer>`
}
function searchFiles(){
 const {table,summary}=fileItems()
 $('#fileRows').innerHTML=table
 $('.fileFoot span').textContent=summary
 $('.filebody').scrollTop=0
}
function fileMenu(f,anchor){
 const pop=document.createElement('div')
 pop.className='file-menu'
 const item=(key,label,glyph,css='')=>btn(key+':'+f.key,label,glyph,css)
 pop.innerHTML=item('detail','文件详情','info')+item('alias','编辑别名','edit')+item('star',f.star?'取消收藏':'收藏文件','star')+item('move','移动到分组','folder')+'<hr>'+(f.off?'':item('disconnect','断开连接','unplug'))+item('remove','移除文件','trash','red')
 $('#app').append(pop)
 const r=anchor.getBoundingClientRect()
 pop.style.top=Math.max(5,r.bottom+pop.offsetHeight+6>innerHeight?r.top-pop.offsetHeight-4:r.bottom+4)+'px'
 pop.style.right=Math.min(innerWidth-pop.offsetWidth-4,innerWidth-r.right)+'px'
 pop.querySelector('button').focus({preventScroll:true})
}
function dismissMenu(){$('.file-menu')?.remove()}
document.addEventListener('pointerdown',e=>{if(!e.target.closest('.file-menu'))dismissMenu()})
document.addEventListener('scroll',e=>{if(!e.target.closest?.('.file-menu'))dismissMenu()},true)
window.addEventListener('resize',dismissMenu)
function fileDetails(f){
 const key=f.key,line=(label,value,after='')=>`<div><dt>${label}</dt><dd>${esc(value||'—')}${after}</dd></div>`
 const cloud=s.cloud&&!f.off
 return `<div class="file-banner">${fileIcon(f)}<strong>${esc(fileLabel(f))}</strong>${status(f)}</div>
 <dl class="facts">
 ${f.parent?line('主文件',mainLabel(f)):''}
 ${line(f.parent?'分支原名':'文件原名',f.branchName||f.originalName||f.name)}
 ${line('本地别名',f.alias||'未设置',btn('alias:'+key,'编辑','','linkbtn'))}
 ${line('文件分组',f.group||'未分组',btn('move:'+key,'移动','','linkbtn'))}
 ${f.managed===false?line('文件来源','云端发现',btn('adopt:'+key,'加入管理','','linkbtn')):''}
 ${line('文件标识',key)}
 ${f.access==='本地已连接'?line('当前页面',f.page):''}
 ${!f.parent&&cloud?line('分支发现',s.files.filter(b=>b.parent===key).length+' 个分支',btn('branches:'+key,'刷新分支','','linkbtn')):''}
 ${cloud?line('云端访问','',btn('check:'+key,'检测云端读取','','linkbtn')):''}</dl>
 <div class="actions">${btn('remove:'+key,'移除文件','','linkbtn red')}<span class="push"></span>${f.off?'':btn('disconnect:'+key,'断开连接')}${fileAction(f,true)}</div>`
}
