'use strict'
// Only ordinary commands return a state snapshot. Media and target lookups never replace it.
function designRead(route,data){
 return desktop?nativeRequest(++serial,route,data):browserRequest(route,data)
}
const designTabs={pending:'待导入',running:'执行中',done:'已完成',error:'异常',star:'已收藏',records:'操作记录'}
let designTab='',selectedDesign='',view={id:'',kind:'preview',index:0,play:false,zoom:false}
const designByID=id=>s.designs.find(j=>j.id===id)
const designCode=j=>encodeURIComponent(j.id)
const designGroup=j=>j.series||j.id
const designVersions=j=>s.designs.filter(v=>designGroup(v)===designGroup(j))
const targetLabel=j=>j.target?file(j.target)?filePath(file(j.target)):'文件已移除':'待指定文件'
function locationLabel(j){
 const label=[j.page,j.section].filter(Boolean).join(' / ')||(j.node?'节点 '+j.node:'导入时选择')
 if(j.placement==='point')return label+' · X '+j.x+'，Y '+j.y
 if(j.placement==='right')return label+' · 参考画板右侧'
 return label
}
const designTime=j=>j.created?new Date(j.created*1000).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'—'
const designStar=j=>ib('design-star:'+designCode(j),'star',j.star?'取消收藏此版本':'收藏此版本',j.star?'fav':'')
const designBadge=j=>tag(j.fault==='shot'?'待取图':j.fault==='offline'?'待同步':designTabs[j.state]||'未知',{pending:'amber',running:'blue',done:'green',error:'red'}[j.state])
const designButton=(j,action,label,glyph='',css='secondary')=>btn('design-'+action+':'+designCode(j),label,glyph,css)
// Group versions within each status. An imported version must remain locatable
// while a newer design in the same series is waiting for confirmation.
function latestDesigns(){
 const seen=new Set()
 return s.designs.filter(j=>{
  const key=JSON.stringify([designGroup(j),j.state])
  if(seen.has(key))return false
  seen.add(key)
  return true
 })
}
function taskCount(){
 return latestDesigns().filter(j=>['pending','running','error'].includes(j.state)).length+s.tasks.filter(t=>!t.Done&&!t.Failed).length
}
function taskCenter(){
 const latest=latestDesigns(),groups={star:s.designs.filter(j=>j.star),records:s.tasks}
 for(const k of ['pending','running','done','error'])groups[k]=latest.filter(j=>j.state===k)
 if(!designTab)designTab=groups.pending.length?'pending':latest[0]?.state||(s.tasks.length?'records':'pending')
 if(s.review)designTab='records'
 const list=groups[designTab]||[]
 const header=title()+`<div class="design-tabs">${Object.entries(designTabs).map(([k,label])=>{
  const count=groups[k].length
  return btn('design-tab:'+k,label+(count?'<small>'+count+'</small>':''),k==='star'?'star':'',k===designTab?'active':'')
 }).join('')}</div>`
 if(designTab==='records')return header+`<div class="design-records">${taskList()}</div>`
 const j=designByID(selectedDesign)
 const host=x=>designTab==='star'?x:list.find(v=>x.state===designTab&&designGroup(x)===designGroup(v))
 const current=j&&list.includes(host(j))?j:list[0]
 if(!current){
  selectedDesign=''
  const hint={pending:'在 Codex 中生成设计稿后，可在这里预览并选择放置位置。',star:'点击任务标题旁的星标，长期保留该版本。',running:'正在导入的任务会显示在这里。',done:'导入完成后，可以查看实图和定位画板。',error:'导入遇到问题时，可在这里查看详情并处理。'}
  return header+`<div class="empty"><div class="tint">${icon(designTab==='star'?'star':'tasks',26)}</div><h3>暂无${designTabs[designTab]}的任务</h3><p>${hint[designTab]}</p></div>`
 }
 selectedDesign=current.id
 const cards=list.map(v=>{
  const card=`<strong><span>${esc(v.name)}</span>${v.star?icon('star',14):''}</strong>
  <span>${icon(file(v.target)?.parent?'branch':'files',13)}<span>${esc(targetLabel(v))}</span></span>
  <small><span>${esc(v.version)} · ${v.frames?.length||0} 张</span><time>${esc(designTime(v))}</time></small>`
  return designButton(v,'select',card,'','design-card'+(v===host(current)?' active':''))
 }).join('')
 return header+`<div class="design-panes"><div class="design-list">${cards}</div>${designPanel(current)}</div>`
}
function designNotice(j){
 if(j.state==='running'){
  const percent=Math.max(0,Math.min(100,Number(j.progress)||0))
  return `<div class="design-progress"><div class="split"><strong>${esc(j.step||'正在检查设计稿')}</strong>${percent}%</div><progress max="100" value="${percent}"></progress></div>`
 }
 if(j.error||j.fault||j.state==='error')return `<div class="design-warning">${icon('alert',15)}<span>${esc(j.error||issueName(j))}</span>${designButton(j,'issue','查看详情','','linkbtn')}</div>`
 const message=[j.state==='done'?'已写入 '+(j.results?.length||0)+' 张画板':'',j.note].filter(Boolean).join(' · ')
 return message?`<div class="design-note ${j.state==='done'?'success':''}">${esc(message)}</div>`:''
}
function primaryActions(j){
 const primary=(action,label,ic)=>designButton(j,action,label,ic,'primary')
 if(j.state==='running')return designButton(j,'stop','停止导入','stop','secondary red')
 if(j.state==='done'){
  const extra=j.fault==='shot'?designButton(j,'shots','重新取图','refresh-cw'):j.sourceGone?'':designButton(j,'copy','再导入一份','copy')
  return extra+primary('locate','定位画板','external-link')
 }
 if(j.fault||j.state==='error')return primary('issue',({partial:'核对画板',unknown:'检查画布',failure:'重试',space:'调整分区',offline:'查看详情'})[j.fault]||'重新检查','refresh-cw')
 return j.sourceGone?'<small>源文件已清理</small>':primary('import','导入设计稿','download')
}
function designPanel(j){
 const id=designCode(j),versions=designVersions(j)
 if(view.id!==j.id)view={id:j.id,kind:j.previews?'preview':'shot',index:0,play:false,zoom:false}
 return `<article class="design-detail" data-id="${esc(j.id)}">
 <div class="design-title"><h2 title="${esc(j.name)}">${esc(j.name)}</h2>
 ${designButton(j,'versions',esc(j.version)+icon('chevron-down',13),'','version-chip')}
 <span class="push"></span>${designStar(j)}${ib('design-more:'+id,'more','更多操作')}</div>
 <div class="design-meta">${designBadge(j)}${versions[0]!==j?'<span>历史版本</span>':''}<time>${esc(designTime(j))}</time><span>${j.frames?.length||0} 张画板</span>
 ${versions.length>1?designButton(j,'versions','历史版本','clock','linkbtn push'):''}</div>
 ${mediaPanel(j,false)}
 ${designNotice(j)}
 <dl class="facts"> <div><dt>目标文件</dt><dd>${esc(targetLabel(j))}</dd></div><div><dt>放置位置</dt><dd>${esc(locationLabel(j))}</dd></div></dl>
 <div class="actions">${designButton(j,'details','任务详情','info','linkbtn')}<span class="push"></span>${primaryActions(j)}</div></article>`
}
function chooseVersion(j,preferStar=false){
 selectedDesign=j.id
 designTab=preferStar&&j.star?'star':j.state
 close()
 $('.design-card.active')?.scrollIntoView({block:'nearest',inline:'nearest'})
}
function versionDialog(j){
 const history=designVersions(j).map((v,i)=>`<div class="history-line ${v===j?'current':''}">
 ${designButton(v,'version',`<strong>${esc(v.version)}</strong>${i?'':'<small>最新</small>'}<time>${esc(designTime(v))}</time>${designBadge(v)}`,'','history-item')}
 ${designStar(v)}</div>`).join('')
 showDialog('versions','设计版本',`<p>${esc(j.name)}</p>${history}`)
}
function detailDialog(j){
 const entries=[['任务编号',j.id],['方案版本',j.name+' · '+j.version],['设计画板',j.frames?.join('、')],['目标文件',targetLabel(j)],['放置位置',locationLabel(j)],['目标节点',j.node],['原型连线',j.canPlay?'包含原型交互':''],['源文件',j.sourceGone?'已清理':j.size?byteLabel(j.size):''],['相关说明',j.note],['异常详情',j.error],['导入结果',j.results?.map(x=>x.name+'（'+x.id+'）').join('、')]]
 const rows=entries.filter(([k,v])=>v).map(([k,v])=>`<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')
 showDialog('details','任务详情',`<dl class="facts">${rows}</dl>`,btn('close','关闭')+(j.previews||j.shots?designButton(j,'preview','查看预览','','primary'):''))
}
function designMenu(j){
 let items=designButton(j,'details','任务详情','info')+designButton(j,'versions','设计版本','clock')+designButton(j,'star',j.star?'取消收藏此版本':'收藏此版本','star')
 if(j.state==='done'&&!j.sourceGone&&j.results?.length){
  items+=designButton(j,'copy','再导入一份','copy')+designButton(j,'replace','覆盖已有画板','layers','secondary red')
 }
 if(j.state!=='running')items+=designButton(j,'delete','删除此版本','trash','secondary red')
 showDialog('design-menu','更多操作',`<p>${esc(j.name)} · ${esc(j.version)}</p><div class="buttons">${items}</div>`)
}

const mediaReads=new Map()
let recentMedia
function mediaPanel(j,large){
 const id=designCode(j)
 const kind=view.kind==='shot'&&j.shots?'shot':j.previews?'preview':'shot'
 view.kind=kind
 const count=kind==='shot'?j.shots:j.previews
 if(!count)return `<div class="design-empty">${icon('image',26)}${j.previewGone?'预览已清理':'暂无预览图'}</div>`
 if(view.index>=count)view.index=0
 const index=view.index,play=large&&view.play&&kind==='preview'
 const buttons=Array.from({length:count},(_,i)=>`<button data-a="design-frame:${esc(id)}:${i}" title="${esc(j.frames?.[i])}" class="${i===index?'active':''}">${i+1}</button>`).join('')
 const tools=(j.interactive&&kind==='preview'?designButton(j,'play',play?'退出交互':'交互预览','play','linkbtn'):'')+
 (j.previews&&j.shots?designButton(j,'swap',kind==='preview'?'画板实图':'方案预览','image','linkbtn'):'')
 return `<div class="media-panel ${large?'large':''}">
 <div class="media-board ${large&&view.zoom?'zoomed':''} ${play?'playing':''}">
 <div class="media-stage" data-media="${esc(j.id)}" data-kind="${kind}" data-index="${index}" ${play?'':'data-a="design-'+(large?'zoom':'preview')+':'+esc(id)+'"'}>正在读取预览…</div>
 ${kind==='shot'?'<small>画板实图</small>':''}${ib('design-'+(large?'zoom':'preview')+':'+id,'zoom',large?'切换放大比例':'查看大图')}</div>
 <div class="media-controls"><div class="media-pages">${buttons}</div><span title="${esc(j.frames?.[index])}">${esc(j.frames?.[index])}</span>${tools}</div>
 ${play?'<small>点击画板中的高亮区域切换画面。</small>':''}</div>`
}
function previewDialog(j){
 showDialog('preview',esc(j.name)+' · '+esc(j.version),mediaPanel(j,true),'','wide')
 loadDesignMedia($('#layer'))
}
async function loadDesignMedia(root){
 const el=root.querySelector('[data-media]')
 if(!el)return
 const {media:id,kind}=el.dataset,index=Number(el.dataset.index),j=designByID(id)
 const key=JSON.stringify([id,kind,index])
 try{
  if(recentMedia?.key!==key&&!mediaReads.has(key)){
   mediaReads.set(key,designRead('media',{id,kind,index}).finally(()=>mediaReads.delete(key)))
  }
  const data=recentMedia?.key===key?recentMedia.data:await mediaReads.get(key)
  if(!el.isConnected)return
  if(typeof data?.src!=='string'||!/^data:image\/(png|jpe?g|webp);base64,/i.test(data.src))throw Error('预览格式不可用')
  recentMedia={key,data}
  const img=new Image(),area=document.createElement('div')
  img.alt=j.frames?.[index]||'画板预览'
  img.onerror=()=>{el.textContent='预览图无法显示';recentMedia=null}
  img.src=data.src
  area.className='media-image'
  area.append(img)
  // Coordinates are normalized to the image, never to the containing preview panel.
  if(el.closest('.playing'))for(const spot of data.hotspots||[]){
   const {x,y,width,height,to}=spot
   if(![x,y,width,height].every(n=>Number.isFinite(n)&&n>=0&&n<=1)||x+width>1.00001||y+height>1.00001||!Number.isInteger(to)||to<0||to>=j.previews)continue
   const hot=document.createElement('button')
   hot.dataset.a='design-frame:'+designCode(j)+':'+to
   hot.title='跳转到 '+(j.frames?.[to]||'画板 '+(to+1))
   hot.className='media-hotspot'
   Object.assign(hot.style,{left:x*100+'%',top:y*100+'%',width:width*100+'%',height:height*100+'%'})
   area.append(hot)
  }
  el.replaceChildren(area)
 }catch(e){
  if(!el.isConnected)return
  el.textContent=e.message+'　'
  el.insertAdjacentHTML('beforeend',designButton(j,'reload','重新加载','','linkbtn'))
 }
}
function issueName(j){
 return ({component:'缺少主组件',font:'原组件字体缺失',fallback:'新文字需要候选字体',space:'分区空间不足',failure:'导入失败',unknown:'连接中断，等待核对',partial:'发现部分导入的画板',shot:'画板已写入，截图失败',offline:'等待同步'})[j.fault]||'导入异常'
}
function issueDialog(j){
 const action={
  component:['请恢复指定主组件或组件库权限，然后重新检查。','import','重新检查'],
  font:['请安装缺失的字体。已有组件的字体将保持不变。','import','重新检查'],
  fallback:['仅对缺少指定字体的新建文字使用设计稿提供的候选字体。','fallback','使用候选字体'],
  space:['允许扩充分区后，将重新检查空位并尝试导入。','expand','允许扩充分区'],
  unknown:['核对原页面上的实际画板，避免重复写入。','check','检查实际画布'],
  partial:['保留现有画板。请先在 Figma 中核对，可另建完整副本。','check','重新核对'],
  shot:['只重新获取实图，已导入的画板保持不变。','shots','重新获取截图'],
  offline:['连接恢复后可继续接收任务。','network','检查连接']
 }[j.fault]||['请按提示修复问题，核对目标后重试。','import','重试']
 const [hint,command,label]=action
 const partial=j.fault==='partial'?(j.results?.length?designButton(j,'locate','定位画板'):'')+(!j.sourceGone?designButton(j,'copy','另建完整副本'):''):''
 showDialog('issue',issueName(j),`<div class="note">${esc(j.error||j.note||issueName(j))}</div><p>${esc(hint)}</p><small>${esc(targetLabel(j))}　·　${esc(locationLabel(j))}</small>`,btn('close','取消')+partial+designButton(j,command,label,'','primary'))
}
function locateDialog(j){
 const rows=(j.results||[]).map(r=>`<div class="setting"><strong>${esc(r.name||r.id)}</strong><span class="push"></span>${j.canPlay?btn('play:'+j.target+':'+r.id,'演示','play','linkbtn'):''}${btn('visit:'+j.target+':'+r.id,'定位','external-link','linkbtn')}</div>`)
 if(!rows.length&&j.target)rows.push(btn('visit:'+j.target+':'+(j.node||''),'在 Figma 中打开','external-link'))
 showDialog('locate','定位画板',`<p>${esc(targetLabel(j))}　·　${esc(locationLabel(j))}</p>${rows.join('')}`)
}
function confirmDesign(j,command){
 const [label,message]={
  replace:['确认覆盖','仅覆盖此版本上一次生成的画板。请确认目标和版本。'],
  delete:['删除此版本','将删除这个版本的本地任务、源文件与预览。Figma 中的画板保留。'],
  stop:['停止导入','将请求停止本次导入。请等待任务结果，再检查画板。'],
  expand:['允许扩充分区','将调整原分区的尺寸，为新画板留出空间并继续导入。'],
  fallback:['使用候选字体','允许此次导入使用设计稿预设的候选字体。']
 }[command]
 const title=command==='replace'?'确认覆盖已有画板？':label+'？'
 const targets=command==='replace'?`<p>${esc(j.results?.map(r=>r.name+'（'+r.id+'）').join('、'))}</p>`:''
 showDialog('confirm-design',title,`<p>${esc(j.name)} · ${esc(j.version)}</p><div class="infobox">${esc(targetLabel(j))}　·　${esc(locationLabel(j))}${targets}</div><p>${message}</p>`,
 btn('close','取消')+btn('design-confirm:'+designCode(j)+':'+command,label,'','primary'+(['replace','delete','stop'].includes(command)?' destructive':'')))
}

// The form holds the exact file and node IDs the user reviewed. A delayed page
// response cannot populate a newer branch, even if the user switches back.
let importForm,lookupRevision=0
function resetImport(){importForm=null;lookupRevision++}
function optionHTML(options,value){
 return options.map(([id,name])=>`<option value="${esc(id)}" ${id===value?'selected':''}>${esc(name)}</option>`).join('')
}
function namedOptions(items,label){
 const counts=new Map()
 for(const item of items)counts.set(label(item),(counts.get(label(item))||0)+1)
 return items.map(item=>{
  const key=item.key||item.id,name=label(item)
  return [key,counts.get(name)>1?name+' · 标识 '+key:name]
 })
}
function startImport(j,mode='start'){
 if(j.sourceGone)throw Error('此版本源文件已清理。')
 if(j.target&&!file(j.target))throw Error('请先恢复原目标文件的关联。')
 const root=f=>f?.parent&&file(f.parent)?f.parent:f?.key
 const roots=s.files.filter(f=>root(f)===f.key)
 const fixed=file(j.target),rootKey=root(fixed)
 const options=[['','请选择文件'],...namedOptions(roots,f=>f.parent?filePath(f):fileLabel(f))]
 const field=(id,label,content='',disabled=false)=>`<label class="field"><span>${label}</span><select id="${id}" ${disabled?'disabled':''}>${content}</select></label>`
 const lockedNode=Boolean(j.target&&j.node)
 importForm={id:j.id,mode,lockedNode}
 const body=`<div class="infobox"><strong>${esc(j.name)} · ${esc(j.version)}</strong>　${j.frames?.length||0} 张画板</div>
 <div id="importFields">
 ${field('destination','目标文件',optionHTML(options,rootKey),!!fixed)}
 ${field('branch','目标分支')}
 ${lockedNode?`<div class="infobox">指定位置　${esc(locationLabel(j))}<br>节点标识　${esc(j.node)}</div>`:`
 <div id="positionFields" hidden>
 ${field('targetPage','目标页面')}
 ${field('targetSection','目标分区')}
 <label class="field" id="newSection" hidden><span>分区名称</span><input id="sectionName" maxlength="60" class="fieldinput" value="${esc(j.name.slice(0,60))}"></label>
 ${field('placement','放置方式',optionHTML([['auto','自动寻找空位'],['right','指定画板右侧'],['point','指定坐标']],'auto'))}
 ${field('nearFrame','参考画板')}
 <div class="field" id="coordinates" hidden><span>起始坐标</span><label>X<input aria-label="X 坐标" type="number" step="any" id="pointX" value="0"></label><label>Y<input aria-label="Y 坐标" type="number" step="any" id="pointY" value="0"></label></div>
 </div>`}</div>
 <div class="import-hint" id="importHint" aria-live="polite"></div>`
 const replace=mode==='replace'
 showDialog('import',replace?'覆盖已有画板':'导入设计稿',body,btn('close','取消')+designButton(j,'submit',replace?'下一步':'确认导入','','primary'))
 selectRoot(fixed)
}
function selectRoot(fixed){
 const key=$('#destination').value,branches=s.files.filter(f=>key&&f.parent===key)
 const opts=[['',!key?'请先选择文件':file(key)?.parent?'已选择分支':'主文件'],...namedOptions(branches,fileLabel)]
 $('#branch').innerHTML=optionHTML(opts,fixed?.key)
 $('#branch').disabled=!!fixed||!branches.length
 loadTarget()
}
function importHint(message,label='',enable=false){
 const button=$('.dialog .primary')
 $('#importHint').textContent=message
 button.textContent=label||(importForm.mode==='replace'?'下一步':'确认导入')
 button.disabled=!enable
}
const importKey=()=>$('#branch').value||$('#destination').value
async function loadTarget(pageID=''){
 const run=++lookupRevision,form=importForm,key=importKey(),f=file(key)
 const fields=$('#positionFields')
 if(fields&&!pageID)fields.hidden=true
 $('#error').textContent=''
 form.ready=false
 form.page=''
 if(!f){
  importHint('请先选择文件和目标页面。')
  if(!s.files.length)$('#importHint').innerHTML=btn('add','添加文件','plus')
  return
 }
 if(f.access!=='本地已连接'){
  form.blocked=true
  return importHint('请连接目标文件，回到这里重新检测并确认位置。',f.off||f.access==='等待重连'?'重新连接':'连接插件',true)
 }
 form.blocked=false
 if(form.lockedNode){
  form.ready=true
  return importHint('已锁定任务指定的位置，切换文件或选区不会改变目标。','',true)
 }
 importHint('正在读取目标页面…')
 try{
  const response=await designRead('targets',pageID?{key,page:pageID}:{key})
  if(run!==lookupRevision||form!==importForm||dialog!=='import')return
  const pages=response.pages||[]
  // Selecting a page is explicit. The live canvas and selection can change at any time.
  if(!pageID){
   if(!pages.length)throw Error('没有可用的页面。请检查目标文件。')
   $('#targetPage').innerHTML=optionHTML([['','请选择页面'],...namedOptions(pages,p=>p.name)],'')
   fields.hidden=false
   for(const field of ['targetSection','placement','nearFrame'])$('#'+field).parentElement.hidden=true
   $('#newSection').hidden=$('#coordinates').hidden=true
   return importHint('请选择要写入的页面。')
  }
  const picked=pages.find(p=>p.id===pageID)
  if(!picked)throw Error('页面已经变化，请重新选择。')
  const toOptions=list=>namedOptions(list||[],x=>x.name)
  $('#targetSection').innerHTML=optionHTML([['','页面右侧空白处'],['new','新建分区'],...toOptions(picked.sections)],'')
  $('#placement').value='auto'
  $('#placement').parentElement.hidden=false
  $('#nearFrame').innerHTML=optionHTML([['','请选择画板'],...toOptions(picked.frames)],'')
  $('#placement').querySelector('[value="right"]').disabled=!picked.frames?.length
  form.page=pageID
  form.ready=true
  importPosition()
 }catch(e){
  if(run!==lookupRevision||form!==importForm)return
  form.blocked=false
  importHint(e.message||'未能读取目标位置。','重新检测',true)
 }
}
function importPosition(){
 const right=$('#placement').value==='right',point=$('#placement').value==='point'
 $('#targetSection').parentElement.hidden=right
 $('#targetSection').options[0].textContent=point?'页面内':'页面右侧空白处'
 $('#nearFrame').parentElement.hidden=!right
 $('#newSection').hidden=right||$('#targetSection').value!=='new'
 $('#coordinates').hidden=!point
 importHint(right?'将以指定画板为参考，在其右侧寻找空位。':'只写入本次选择的位置，已有画板保留。','',!right||!!$('#nearFrame').value)
}
async function submitImport(j){
 const form=importForm,key=importKey(),f=file(key)
 if(!form||form.id!==j.id||!f||j.target&&j.target!==key)throw Error('目标已变化，请重新核对。')
 if(form.blocked||!form.ready||f.access!=='本地已连接'){
  if(f.access!=='本地已连接'&&form.blocked){
   await sync('connect',{key})
   if(form!==importForm)return
   form.blocked=false
   return importHint('请在目标文件中运行插件并确认关联。','重新检测',true)
  }
  return loadTarget()
 }
 const data={target:key,node:j.node}
 if(!form.lockedNode){
  if(!form.page||form.page!==$('#targetPage').value)throw Error('请重新核对目标页面。')
  data.page=$('#targetPage').selectedOptions[0].textContent
  data.placement=$('#placement').value
  const section=$('#targetSection').value
  data.node=form.page
  if(data.placement==='right'){
   data.node=$('#nearFrame').value
   if(!data.node)throw Error('请选择参考画板。')
  }else{
   if(section==='new'){
    data.section=$('#sectionName').value.trim()
    if(!data.section)throw Error('请输入分区名称。')
   }else if(section)data.node=section
   if(data.placement==='point'){
    data.x=$('#pointX').valueAsNumber
    data.y=$('#pointY').valueAsNumber
    if(!Number.isFinite(data.x)||!Number.isFinite(data.y))throw Error('请填写有效的 X 和 Y 坐标。')
   }
  }
 }
 if(!data.node)throw Error('请选择目标页面、分区或画板。')
 if(form.mode==='replace'){
  form.data=data
  return confirmDesign(j,'replace')
 }
 return runDesign(j,'start',data)
}
document.addEventListener('change',e=>{
 if(!e.target.closest('#importFields'))return
 const id=e.target.id
 if(id==='destination')selectRoot()
 else if(id==='branch')loadTarget()
 else if(id==='targetPage')loadTarget(e.target.value)
 else if(importForm.ready)importPosition()
})

async function runDesign(j,command,data={}){
 const before=command==='copy'?new Set(s.designs.map(v=>v.id)):null
 if(['delete','shots','replace','start'].includes(command))recentMedia=null
 await sync('design',{id:j.id,action:command,...data})
 const current=designByID(j.id)
 if(command==='star'){
  if(dialog==='versions'&&current)return versionDialog(designByID(selectedDesign)||current)
  return close()
 }
 if(command==='copy'){
  const copy=designVersions(j).find(v=>!before.has(v.id)&&v.state==='pending')
  if(copy){chooseVersion(copy);return startImport(copy)}
  designTab='pending';selectedDesign='';close()
  return toast('副本将在待导入列表中显示。')
 }
 if(current)return chooseVersion(current)
 selectedDesign=''
 close()
}
async function designAction(action,code,arg){
 if(action==='tab'){
  if(s.review)return toast('请先处理需要确认的操作。')
  selectedDesign='';designTab=code;return close()
 }
 if(action==='cleanup')return cleanupDialog()
 if(action==='clean')return cleanStorage()
 const j=designByID(decodeURIComponent(code))
 if(!j)throw Error('该任务已移除，请刷新任务列表。')
 switch(action){
 case 'select':case 'version':return chooseVersion(j,designTab==='star')
 case 'versions':return versionDialog(j)
 case 'details':return detailDialog(j)
 case 'more':return designMenu(j)
 case 'issue':return issueDialog(j)
 case 'locate':return locateDialog(j)
 case 'network':return go('connect')
 case 'import':return startImport(j)
 case 'replace':return startImport(j,'replace')
 case 'submit':return submitImport(j)
 case 'stop':case 'expand':case 'fallback':case 'delete':return confirmDesign(j,action)
 case 'confirm':
  if(arg==='replace'&&(!importForm?.data||importForm?.id!==j.id||importForm.mode!=='replace'))throw Error('请重新核对覆盖目标。')
  return runDesign(j,arg,{...(arg==='replace'?importForm.data:{}),confirmed:arg!=='stop'})
 case 'copy':case 'check':case 'star':case 'shots':return runDesign(j,action)
 case 'preview':case 'play':case 'frame':case 'swap':case 'zoom':case 'reload':{
  if(action==='preview'){view.play=false;view.zoom=false}
  if(action==='swap'){view.play=false;view.kind=view.kind==='shot'?'preview':'shot';view.index=0}
  if(action==='play'){view.play=dialog!=='preview'||!view.play;view.zoom=false}
  if(action==='zoom')view.zoom=!view.zoom
  if(action==='frame'){view.index=+arg;view.zoom=false}
  if(action==='reload')recentMedia=null
  if(dialog==='preview'||action==='play'||action==='preview')return previewDialog(j)
  return paint()
 }
 }
}
const storageKeys=['pending','source','preview','logs']
const storageNames=['待导入设计稿','已导入设计源文件','历史设计预览','任务操作记录']
const totalStorage=()=>storageKeys.reduce((v,k)=>v+(s.storage?.[k]||0),0)
function byteLabel(value){
 let v=Number(value)||0,i=0
 while(v>=1024&&i<4){i++;v/=1024}
 return Number(v.toFixed(1))+' '+['B','KB','MB','GB','TB'][i]
}
function storagePage(){
 if(!s.storage)return title(btn('go:settings','返回偏好设置','arrow-left'))+'<p>本机助手暂未提供存储信息。</p>'
 const total=totalStorage(),values=storageKeys.map(k=>s.storage[k]||0)
 const bar=values.map((v,i)=>`<i class="size-${i}" style="width:${total?v/total*100:0}%"></i>`).join('')
 const legend=values.map((v,i)=>`<span><i class="size-${i}"></i>${storageNames[i]} ${byteLabel(v)}</span>`).join('')
 const retention=s.storage.days.map((days,i)=>{
  const name=storageNames[i+1]
  const policies=[7,30,60,90,180,0].map(v=>[v,v?v+' 天':'永久保留'])
  return row(name,['清理后仍可定位已导入的 Figma 画板。','过期后清除本地缓存的预览图。','仅清理已结束的任务记录。'][i],['archive','image','clock'][i],
   `<select data-policy="${i}" aria-label="${name}的保留周期">${optionHTML(policies,days)}</select>`)
 }).join('')
 return `<div class="pageHeading">${ib('go:settings','arrow-left','返回偏好设置')}<h1>存储管理</h1><span class="push"></span>${btn('design-cleanup','手动清理','trash','primary')}</div>
 <div class="settingsPage"><div class="box storage-box"><strong>${byteLabel(total)}</strong>　<span class="sub">本机占用</span><div class="storage-meter">${bar}</div><div class="storage-legend">${legend}</div></div>
 <h3>自动清理周期</h3><div class="box">${row('待导入设计稿','保留到你主动导入或删除任务。','clock','长期保留')}${retention}</div>
 <h3>保留规则</h3><div class="box">${row('收藏的设计版本','长期保留源文件和预览。手动清理也会跳过收藏。','star','')}
 ${row('开发机暂存','Mac 完整接收新任务后清除对应的暂存副本。','cloud','')}</div></div>`
}
function cleanupDialog(){
 const options=s.storage.removable.map((v,i)=>`<label class="setting"><input type="checkbox" data-clean="${storageKeys[i+1]}" value="${Number(v)}" ${!v?'disabled':i===1?'checked':''}>${storageNames[i+1]}<span class="push">${byteLabel(v)}</span></label>`).join('')
 showDialog('cleanup','手动清理',`<p>仅清理这台 Mac 上已完成、未收藏的内容，保留待导入任务和 Figma 原稿。清理后无法恢复本地内容。</p>${options}
 <div class="setting"><strong>预计释放</strong><strong id="estimate" class="push"></strong></div>`,btn('close','取消')+btn('design-clean','确认清理','','primary destructive'))
 updateEstimate()
}
function updateEstimate(){
 const bytes=Array.from(document.querySelectorAll('[data-clean]:checked')).reduce((n,input)=>n+Number(input.value),0)
 $('#estimate').textContent=byteLabel(bytes)
 $('.dialog .primary').disabled=!bytes
 return bytes
}
async function cleanStorage(){
 if(!updateEstimate())return
 const data={action:'clean',confirmed:true}
 document.querySelectorAll('[data-clean]').forEach(input=>{data[input.dataset.clean]=input.checked})
 await sync('storage',data)
 recentMedia=null;close();toast('已清理所选本地内容。')
}
document.addEventListener('change',async e=>{
 if(e.target.hasAttribute('data-clean'))return updateEstimate()
 if(!e.target.hasAttribute('data-policy'))return
 const days=s.storage.days.slice()
 days[Number(e.target.dataset.policy)]=Number(e.target.value)
 document.querySelectorAll('[data-policy]').forEach(el=>{el.disabled=true})
 try{await sync('storage',{action:'policy',days});toast('已保存清理周期。')}
 catch(e){report(e)}
 finally{paint()}
})
