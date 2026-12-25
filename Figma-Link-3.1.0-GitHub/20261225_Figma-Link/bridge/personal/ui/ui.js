'use strict'
const $=q=>document.querySelector(q)
const esc=x=>String(x??'').replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]))
const desktop=window.__FL_DESKTOP__===true
const ticket=desktop?window.__FL_TICKET__:null
const key=desktop?'':location.hash.slice(1),system=matchMedia('(prefers-color-scheme:dark)')
const pending=new Map()
let composing=false
let stateSync=null,queuedMenu='',refreshTimer
if(desktop){
 // Only AppKit initiates external actions. This local document never navigates.
 for(const type of ['click','auxclick','submit','drop','dragover']){
  document.addEventListener(type,e=>{
   if(type!=='click'&&type!=='auxclick'||e.target.closest?.('a[href],area[href]'))e.preventDefault()
  },true)
 }
 window.flReceive=(id,value,errorString)=>{
  const wait=pending.get(id)
  if(!wait)return
  clearTimeout(wait.timer)
  pending.delete(id)
  if(errorString)wait.reject(Error(String(errorString)))
  else wait.resolve(value)
 }
}
function nativeRequest(id,route,data){
 return new Promise((resolve,reject)=>{
  const handler=window.webkit?.messageHandlers?.figmaLink
  if(!handler||typeof ticket!=='string'||!ticket)throw Error('本机助手尚未就绪，正在重试。')
  const timer=setTimeout(()=>window.flReceive(id,null,route==='state'?'助手暂未响应，正在重试。':'操作超时，请先检查最新状态。'),route==='state'?6000:30000)
  pending.set(id,{resolve,reject,timer})
  try{handler.postMessage(JSON.stringify({id,route,data,ticket}))}
  catch{window.flReceive(id,null,'未能连接本机助手，正在重试。')}
 })
}
async function browserRequest(route,data){
 const res=await fetch('/'+route,{method:'POST',headers:{'Content-Type':'application/json','X-Link-Session':key},body:JSON.stringify(data)})
 const value=await res.json()
 if(!res.ok)throw Error(value.error||'请从菜单栏重新打开 Figma Link。')
 return value
}
let s,page='',group='',query='',filter='',tid='',dialog='',grid=false,reverse=false,drawer=false,setup=0,serial=0,applied=0,locked=false,shownReview='',toastTimer
const titles={files:'我的文件',star:'我的收藏',tasks:'任务中心',connect:'连接管理',settings:'偏好设置',help:'使用帮助',storage:'存储管理'}
const btn=(a,t,i='',c='secondary')=>`<button type="button" data-a="${esc(a)}" class="${c}">${i?icon(i,16):''}${t}</button>`
const ib=(a,i,t,c='')=>`<button type="button" class="ib ${c}" data-a="${esc(a)}" title="${esc(t)}" aria-label="${esc(t)}">${icon(i,17)}</button>`
const dot=c=>`<i class="dot ${c}"></i>`
const tag=(t,c='gray')=>`<span class="tag ${c}">${dot(c)}${esc(t)}</span>`
const versionText=()=>esc(s.version||'3.1.0')+'（'+esc(s.build||310)+'）'
const status=f=>tag(f.access,({'本地已连接':'green','云端可读':'blue','已断开':'gray','待连接':'gray'})[f.access]||'amber')
const file=k=>s.files.find(f=>f.key===k)
const row=(t,sub,iconName,action)=>`<div class="setting"><div class="leading">${icon(iconName,18)}<div><strong>${esc(t)}</strong><small>${esc(sub)}</small></div></div><div class="push"></div>${action}</div>`
const heading=()=>page==='group'?group:titles[page]
const title=(after='')=>`<div class="pageHeading"><h1>${esc(heading())}</h1><div class="push"></div>${after}</div>`
function toast(t){$('#toast').textContent=t;$('#toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').hidden=true,3800)}
function sync(route='state',data={}){
 if(route!=='state')return dispatch(route,data)
 if(!stateSync)stateSync=dispatch(route,data).finally(()=>{stateSync=null})
 return stateSync
}
async function dispatch(route,data){
 const seq=++serial
 const value=desktop?await nativeRequest(seq,route,data):await browserRequest(route,data)
 if(value===null&&route!=='state')return
 if(!value||!Array.isArray(value.files)||!Array.isArray(value.groups))throw Error('助手返回的文件状态无效，正在重新读取。')
 if(seq<applied)return
 applied=seq
 value.tasks=value.tasks||[]
 value.designs=value.designs||[]
 if(!page)page=value.ready?'files':'setup'
 const changed=JSON.stringify(s)!==JSON.stringify(value)
 if(s&&page==='tasks'&&selectedDesign&&designTab!=='records'&&designTab!=='star'){
  const previous=designByID(selectedDesign)
  if(previous){
   const next=value.designs.find(v=>v.id===previous.id)
   if(next&&previous.state!==next.state)designTab=next.state
  }
 }
 s=value
 if(s.review&&shownReview!==s.review.id){designTab='records';shownReview=s.review.id;page='tasks';tid=s.tasks[0]?.ID}
 if(page==='setup'&&setup===1&&s.cloud){setup=2;dialog=''}
 if(s.review&&dialog){$('#layer').hidden=false;$('#layer').classList.add('suspended');paint()}
 if(!s.review&&dialog)$('#layer').classList.remove('suspended')
 if(changed&&!dialog&&!composing)paint()
 $('#down').hidden=true
 if(queuedMenu){const dest=queuedMenu;queuedMenu='';window.goNative(dest).catch(report)}
}
function nav(){
 const attention=taskCount()
 const side=(k,i)=>btn('go:'+k,`<span>${titles[k]}</span>${k==='tasks'&&attention?'<b class="numb">'+attention+'</b>':''}`,i,'navlink '+(page===k||k==='settings'&&page==='storage'?'sel':''))
 return `<aside class="sidebar"><div class="brand">${logo(36)}Figma Link</div><div class="navmain">
 ${side('files','files')}${side('star','star')}${side('tasks','tasks')}
 <div class="navlabel">文件分组 ${ib('group','plus','新建分组','push')}</div>
 ${s.groups.map((g,i)=>btn('folder:'+i,`<i class="square" style="--sq:${['#7386fb','#23b8a9','#ffad53','#bd83ea'][i%4]}"></i><span>${esc(g)}</span>`,'','navlink group '+(page==='group'&&group===g?'sel':''))).join('')}</div>
 <div class="nfoot">${side('connect','link')}${side('settings','settings')}${side('help','help')}
 ${btn('go:connect',dot(s.mcp?'green':'amber')+(s.mcp?'Codex 在线':s.remote?'等待 Codex':'检查连接')+icon('chevron-right',13),'','footstat')}</div></aside>
 <div class="drawerBg" data-a="sidebar"></div>`
}
function taskList(){
 const t=s.tasks.find(t=>t.ID===tid)||s.tasks[0]
 const state=x=>tag(x.Stage,x.Failed?'red':x.Stage==='仅缓存'?'amber':x.Done?'green':'blue')
 if(!t&&!s.review)return `<div class="empty"><div class="tint">${icon('tasks',26)}</div><h3>还没有任务</h3><p>在 Codex 中发送目标画板链接和修改要求，执行进度会显示在这里。</p>${btn('go:help','查看使用帮助')}</div>`
 let r=s.review
 return `${r?`<div class="note"><b>${esc(r.action)}需确认</b><br>${esc(r.name)} · 画板 ${esc(r.node)} · 图层 ${esc(r.layerName)}（${esc(r.layer)}）${r.changes&&r.action!=='删除图层'?'<br>'+Object.entries(r.changes).map(([k,v])=>esc(({text:'文案',fill:'填充',name:'名称',padding:'内边距',gap:'间距'})[k]||k)+' → '+esc(v)).join('　'):''}<div class="actions">${btn('answer:cancel','取消') }${r.action==='删除图层'?'':btn('answer:copy','保留原稿并复制')}${btn('answer:approve','确认'+esc(r.action),'','primary')}</div></div>`:''}
 `+(t?`<div class="twopane"><div class="tasklist">${s.tasks.map(x=>btn('task:'+x.ID,`<strong>${esc(x.Name)}</strong><small>${esc(file(x.Key)?.name||'未关联')} · ${esc(x.Time)}</small>${state(x)}`,'','taskitem '+(x.ID===t.ID?'chosen':''))).join('')}</div>
 <article class="taskdetail"><div class="split"><h2>${esc(t.Name)}</h2>${state(t)}</div>
 <div class="pairtext">目标　${esc(file(t.Key)?.name||'文件未关联')} ${esc(t.Node)}${t.Ref?'<br>参考　'+esc(file(t.Ref)?.name||'文件已移除'):''}</div>
 ${t.Error?`<div class="note danger">${esc(t.Error)}</div>`:''}
 ${t.Detail?`<div class="infobox">${esc(t.Detail)}</div>`:''}
 ${t.Results&&file(t.Key)&&!file(t.Key).off?`<div class="result"><strong>任务结果</strong><div>${t.Results.map(id=>btn('visit:'+t.Key+':'+id,'画板 '+esc(id),'arrow-up-right','resultbtn')).join('')}</div></div>`:''}
 <div class="actions">${t.Failed?btn('go:connect','检查连接'):t.Done?'':btn('stop:'+t.ID,'停止任务')}</div></article></div>`:'')
}
function connect(){
 return title(btn('retry','重新检测','refresh-cw'))+`<div class="settingsPage"><h3>设备与服务</h3><div class="box">
 ${row('这台 Mac','Figma Link 3.1.0（310） · 关闭窗口后仍会留在菜单栏','monitor',tag('助手运行中','green'))}
 ${row('远程开发机',s.problem||'使用已有设备配置','cloud',s.remote?tag('已连接','green'):tag('正在重连','amber'))}
 ${row('Codex','在对话中指定目标文件与参考内容','code',s.mcp?tag('在线','green'):tag('等待连接','amber'))}</div>
 <h3>文件访问</h3><div class="box">
 ${row('Figma 本地插件','随附版本 3.1.0 · 请在目标文件运行插件并确认关联。','layers',btn('guide','连接插件','link'))}
 ${row('Figma 云端读取',s.authError||(s.cloud?'已授权，访问范围由 Figma 决定。':s.authorizing?'等待你在浏览器中确认。':'可选，需要在 Figma 注册 OAuth 应用。'),'cloud',s.cloud?btn('logout','断开授权'):btn('oauth','前往授权','arrow-up-right'))}
 ${row('已关联 '+s.files.length+' 个文件','手动断开后不会自动重连。','files',btn('go:files','管理文件'))}</div>
 <h3>后台服务</h3><div class="box">${row('退出 Figma Link','暂停后台连接，文件关联记录保留。','unplug',btn('quit','退出助手'))}</div></div>`
}
function settings(){
 const toggle=k=>`<button type="button" role="switch" aria-label="${k==='boot'?'登录时自动启动':'任务通知'}" aria-checked="${s[k]}" class="switch" data-a="toggle:${k}"><span></span></button>`
 return title()+`<div class="settingsPage">
 <div class="box"><div class="setting version"><div class="leading">${logo(50)}<div><strong>Figma Link</strong><small>Mac 应用 ${versionText()}　·　Figma 插件 3.1.0</small></div></div><div class="push"></div>${btn('about','关于')}</div></div>
 <h3>通用</h3><div class="box">
 ${row('登录时自动启动','登录 Mac 后在菜单栏运行','monitor',toggle('boot'))}
 ${row('任务通知','提醒设计完成、异常、授权失效和风险确认','bell',toggle('notify'))}
 ${row('外观','调整窗口主题','grid','<select id="theme" aria-label="外观">'+[['auto','跟随系统'],['light','浅色'],['dark','深色']].map(([k,v])=>`<option value="${k}" ${s.theme===k?'selected':''}>${v}</option>`).join('')+'</select>')}
 ${s.storage?row('存储管理','当前占用 '+byteLabel(totalStorage())+'，可管理保存周期和本地文件。','archive',btn('go:storage','管理存储空间')):''}</div>
 <h3>设计与访问</h3><div class="box">
 ${row('设计稿导入','默认进入待导入列表。明确要求直接写入时，按指定目标执行。','download','')}
 ${row('目标画板','只使用对话中指定的链接，不跟踪当前选区','frame',tag('按需读取','blue'))}
 ${row('参考规范','只读取本次明确指定的参考内容','layers',tag('由你指定','blue'))}
 ${row('保护原稿','冲突时基于最新版本创建副本。删除、覆盖或修改主组件需要确认。','copy',tag('已开启','green'))}</div></div>`
}
function help(){
 return title()+`<div class="settingsPage"><h3>用画板链接发起任务</h3><div class="box">
 ${row('1　关联文件','复制 Figma 文件或画板链接。多个链接请分行粘贴。','link',btn('add','添加文件'))}
 ${row('2　在文件中打开插件','选择对应文件并确认，保持插件运行。每个需要读写的文件分别连接。','layers',btn('guide','连接指引'))}
 ${row('3　在 Codex 说明需求','发送画板链接和操作要求。如需参考其他规范，请附上具体链接。','msg',btn('go:tasks','任务中心'))}</div>
 <h3>常见问题</h3><div class="box">${row('切换文件后还可以继续吗？','可以保留关联。窗口休眠、插件被关闭或网络异常会暂停实时访问，写入前需恢复连接。','help','')}
 ${row('如何区别同名文件？','打开文件详情，设置本地别名。别名会同步到插件，首次关联时请核对文件标识。','files','')}
 ${row('3.0 版插件怎样升级？','Mac 助手更新时会同步更新原目录中的 3.0 版插件。请关闭旧窗口后重新运行，并核对插件版本。','layers',btn('guide','连接指引'))}
 ${row('如何添加分支？','授权后可从主文件详情刷新分支。未开启云端读取时，直接粘贴分支链接即可。','branch',btn('add','添加文件'))}
 ${row('如何导入新的设计稿？','打开待导入任务，预览后选择文件、分支和放置位置。写入时请保持目标文件中的插件运行。','download',btn('go:tasks','任务中心'))}</div></div>`
}
function wizard(){
 const views=[
 [logo(64),'连接这台 Mac',s.remote?'已识别原有设备配置，无需重新配对。':s.problem||'正在检查设备与开发机连接…',s.remote?btn('next','继续','arrow-right','primary'):btn('retry','重新检测','refresh-cw','primary')],
 [figMark(58),'连接 Figma','本地插件可直接读写当前文件。需要在插件关闭后读取云端内容时，再配置账号授权。',btn('local','使用本地插件','layers','primary')+btn('oauth','前往 Figma 授权','arrow-up-right')],
 [logo(62),'连接检测',s.files.some(f=>f.access==='本地已连接')?'本地插件已接入文件，打开文件列表查看状态。':s.cloud?'已完成账号授权。添加文件后可检查读取权限。':'插件尚未接入文件。先添加链接，再在目标文件中运行插件。',btn('finish','打开我的文件','arrow-right','primary')+btn('guide','查看插件连接步骤','','linkbtn')]
 ]
 const [i,h,desc,actions]=views[setup]
 return `<div class="window setup"><div class="wizard"><div class="steps">${['连接设备','授权 Figma','连接检测'].map((t,n)=>`<div class="${n<=setup?'now':''}"><b>${n+1}</b>${t}</div>`).join('<i></i>')}</div>
 <div class="center"><div class="setupico">${i}</div><h1>${h}</h1><p>${esc(desc)}</p>
 <div class="setupcard"><div class="split">远程开发机 ${s.remote?tag('已连接','green'):tag('未连接','amber')}</div><div class="split">Codex ${s.mcp?tag('在线','green'):tag('等待连接','amber')}</div>
 ${setup===2?`<div class="split">插件读写 ${tag(s.files.filter(f=>f.access==='本地已连接').length+' 个文件','blue')}</div>`:''}</div>
 <div class="wizardActions">${actions}</div></div>${btn('finish','进入文件管理','','linkbtn')}</div></div>`
}
function paint(){
 if(!s)return
 document.documentElement.classList.toggle('dark',s.theme==='dark'||s.theme==='auto'&&system.matches)
 const focus=document.activeElement?.id, caret=focus==='search'?$('#search').selectionStart:null
 const sc=$('.scroll,.filebody')?.scrollTop||0,ts=$('.tasklist,.design-list')?.scrollTop||0
 const active=$('.design-detail')?.dataset.id,dy=$('.design-detail')?.scrollTop||0
 $('#app').innerHTML=page==='setup'?wizard():`<div class="window main ${drawer?'drawer':''}">${nav()}<main class="page">
 <div class="ttl tools">${ib('sidebar','box','侧栏','expand')}<span class="context">${esc(heading())}</span><div class="push"></div>${ib('retry','refresh-cw','重新检测') }${ib('go:settings','slider','偏好设置')}</div>
 ${['files','star','group'].includes(page)?list():`<div class="scroll ${page==='tasks'?'task-center':''}">${({tasks:taskCenter,settings,help,connect,storage:storagePage})[page]()}</div>`}</main></div>`
 if($('.scroll,.filebody'))$('.scroll,.filebody').scrollTop=sc
 if($('.tasklist,.design-list'))$('.tasklist,.design-list').scrollTop=ts
 if(page==='tasks'){
  if(active&&active===$('.design-detail')?.dataset.id)$('.design-detail').scrollTop=dy
  loadDesignMedia($('#app'))
 }
 if(caret!==null&&$('#search')){$('#search').focus();$('#search').setSelectionRange(caret,caret)}
}
function close(){resetImport();$('#layer').classList.remove('suspended');dialog='';$('#layer').innerHTML='';paint()}
function go(k){$('#toast').hidden=true;drawer=false;filter=query='';page=k;close();if($('.scroll,.filebody'))$('.scroll,.filebody').scrollTop=0}
function modal(kind,k){
 const f=file(k),select=`<select id="folder" aria-label="文件分组"><option value="">未分组</option>${s.groups.map(g=>`<option ${g===(f?.group??(page==='group'?group:''))?'selected':''}>${esc(g)}</option>`).join('')}</select>`
 let title='',body='',ok='',label=''
 const prompt=(h,b,a,l)=>{title=h;body=b;ok=a;label=l}
 switch(kind){
 case 'add':prompt('添加文件',`<p>粘贴文件、分支或画板链接，每行一个。${s.cloud?'添加主文件后会发现可访问的分支。':'未连接云端，可手动添加分支链接。'}</p><textarea id="links" rows="4" spellcheck="false" placeholder="https://www.figma.com/design/…"></textarea><label class="field">文件分组 ${select}</label>`,'save','添加文件');break
 case 'group':prompt('新建分组','<input class="fieldinput" id="group" placeholder="输入分组名称" maxlength="24">','savegroup','创建');break
 case 'move':prompt('移动到分组','<p>'+esc(f.name)+'</p>'+select,'saveMove:'+k,'保存');break
 case 'detail':title='文件详情';body=fileDetails(f);break
 case 'alias':prompt('编辑别名',`<p>${f.parent?'分支':'文件'}原名　${esc(f.branchName||f.originalName||f.name)}</p>
 <label for="alias">本地别名</label><input id="alias" class="fieldinput" maxlength="72" value="${esc(f.alias)}" placeholder="输入名称，留空可恢复原名">
 <p>别名会同步显示在 Mac 和插件中，Figma 文件原名保持不变。</p>`,'saveAlias:'+k,'保存');break
 case 'about':title='关于 Figma Link';body=`<div class="about">${logo(76)}<h2>Figma Link 3</h2><p>版本 ${versionText()}</p>${row('Figma 插件','随附版本','layers','3.1.0')}</div>`;break
 case 'guide':title='连接本地插件';body=`<div class="infobox"><b>运行 Figma Link 3.1.0</b><p>${s.waiting?'插件已连到本机。回到 Figma 核对文件，点击「确认关联当前文件」。':'在目标文件运行 Figma Link 3.1.0，核对文件后点击「确认关联当前文件」。'}${esc(s.pluginWarning)}</p>${btn('figma','打开 Figma','arrow-up-right','primary')}</div>
 <details class="infobox"><summary>升级已导入的 2.0 插件</summary><p>先退出旧助手，点击下方升级按钮。原插件会自动备份。关闭文件中正在运行的插件，再重新运行。</p>${btn('upgrade','升级已导入插件','refresh-cw')}</details>
 <div class="infobox"><b>首次导入或找不到旧插件</b><p>点击「定位插件」，在 Figma 中打开 Plugins → Development → Import plugin from manifest，选择刚定位的 manifest.json。</p>${btn('finder','定位插件','folder')}</div>
`;break
 case 'oauth':prompt('授权 Figma 云端读取',`<p>只申请读取文件内容的权限。没有注册 OAuth 应用时，可直接使用本地插件。</p>
 ${s.authError?'<div class="note">'+esc(s.authError)+'</div>':''}
 ${s.configured?'':'<div class="infobox">OAuth 应用回调地址<br><code>http://127.0.0.1:17454/figma/callback</code><br>所需权限　file_content:read</div><input id="client" class="fieldinput" placeholder="Client ID" autocomplete="off"><input id="secret" type="password" class="fieldinput" placeholder="Client Secret" autocomplete="off">'}
 <p>授权信息存入此 Mac 的钥匙串。</p>${btn('local','使用本地插件','','linkbtn')}`,'authorize','前往 Figma 授权');break
 case 'upgrade':prompt('升级已导入的插件？','<p>仅更新旧版默认目录里的 Figma Link。应用会先备份 2.0 插件，保留原安装包。</p>','confirmUpgrade','备份并升级');break
 case 'disconnect':case 'remove':{
  let l=kind==='disconnect'?'断开连接':'移除文件'
  prompt(l+'？',`<p>停止访问「${esc(filePath(f))}」，清除设计缓存。${kind==='disconnect'?'关联记录保留，之后需手动重连。':'同时删除关联记录。'}原始 Figma 文件保留。${s.files.some(x=>x.parent===f.key)?'已关联的分支仍可独立使用。':''}</p>`,'confirm:'+kind+':'+k,l);break}
 case 'logout':prompt('断开云端授权？','<p>删除 Mac 钥匙串中的本应用授权信息及设计缓存，保留本地插件连接。可在 Figma 账号设置中撤销应用权限。</p>','confirm:logout','确认断开');break
 case 'quit':prompt('退出 Figma Link？','<p>后台连接将暂停。仅关闭窗口时，助手会继续运行。</p>','confirm:quit','退出助手');break
 }
 showDialog(kind,title,body,ok?btn('close','取消')+btn(ok,label,'',kind==='disconnect'||kind==='remove'?'primary destructive':'primary'):'')
}
function showDialog(kind,title,body,actions='',css=''){
 dialog=kind
 $('#layer').innerHTML=`<div class="shade"><section class="dialog ${css}" role="dialog" aria-modal="true"><div class="split"><h2>${title}</h2>${ib('close','x','关闭')}</div>${body}<div id="error" role="alert"></div>${actions?`<div class="actions">${actions}</div>`:''}</section></div>`
 $('.dialog textarea,.dialog input')?.focus()
}
async function action(x,anchor){
 let [a,b,...tail]=x.split(':'),k=tail.join(':')
 if(a.startsWith('design-'))return designAction(a.slice(7),b,k)
 switch(a){
 case 'more':return fileMenu(file(b),anchor)
 case 'fold':if(collapsedFiles.has(b))collapsedFiles.delete(b);else collapsedFiles.add(b);break
 case 'saveAlias':await sync('alias',{key:b,alias:$('#alias').value.trim()});close();return toast('已更新本地别名')
 case 'connect':await sync('connect',{key:b});close();return toast('请在「'+fileLabel(file(b))+'」中运行 Figma Link，核对后确认关联。')
 case 'branches':case 'adopt':await sync(a,{key:b});return modal('detail',b)
 case 'close':return close()
 case 'go':return go(b)
 case 'next':setup=1;break
 case 'local':if(page==='setup')setup=2;paint();return modal('guide')
 case 'finish':await sync('ready');return go('files')
 case 'folder':group=s.groups[+b];return go('group')
 case 'clear':filter=query='';break
 case 'sidebar':drawer=!drawer;break
 case 'grid':case 'list':grid=a==='grid';break
 case 'sort':reverse=!reverse;break
 case 'task':tid=b;break
 case 'save':await sync('add',{links:$('#links').value,group:$('#folder').value});go('files');return toast('文件已添加。点击「连接插件」完成关联。')
 case 'savegroup':group=$('#group').value.trim();await sync('group',{group});return go('group')
 case 'saveMove':await sync('move',{key:b,group:$('#folder').value});return close()
 case 'toggle':await sync('prefs',{[b]:!s[b]});break
 case 'answer':await sync('answer',{id:shownReview,answer:b});break
 case 'stop':await sync('stop',{id:b});break
 case 'star':await sync(a,{key:b});break
 case 'reconnect':await sync(a,{key:b});return modal('detail',b)
 case 'check':await sync(a,{key:b});return modal('detail',b)
 case 'play':case 'visit':await sync('visit',a==='play'?{key:b,node:k,play:true}:{key:b,node:k});return close()
 case 'confirm':await sync(b,{key:k});close();if(b==='quit')$('#app').innerHTML='<div class="empty">Figma Link 已退出</div>';return
 case 'confirmUpgrade':await sync('upgrade');close();return toast('升级完成，请在 Figma 中重新运行插件。')
 case 'authorize':await sync('authorize',{client:$('#client')?.value,secret:$('#secret')?.value});close();return toast('请在浏览器中完成 Figma 授权。')
 case 'finder':case 'figma':await sync(a);return
 case 'retry':await sync(a);toast('已发起连接检测');break
 default:return modal(a,b)
 }
 paint()
}
function report(e){if($('#error'))$('#error').textContent=e.message;else toast(e.message)}
document.addEventListener('click',async e=>{
 const b=e.target.closest('[data-a]');if(locked||!b||b.disabled)return
 locked=true;b.setAttribute('aria-busy','true')
 try{dismissMenu();await action(b.dataset.a,b)}catch(e){report(e)}finally{locked=false;b.removeAttribute('aria-busy')}
})
document.addEventListener('compositionstart',()=>{composing=true})
document.addEventListener('compositionend',()=>{composing=false})
document.addEventListener('input',e=>{if(e.target.id==='search'){query=e.target.value;searchFiles()}})
document.addEventListener('change',e=>{
 if(e.target.id==='filter'){filter=e.target.value;paint()}
 if(e.target.id==='theme')sync('prefs',{theme:e.target.value}).catch(report)
})
document.addEventListener('keydown',e=>{
 if(e.isComposing)return
 if(e.key==='Escape'){drawer=false;close()}
 if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'&&!dialog){e.preventDefault();$('#search')?.focus()}
 if(e.key==='Enter'&&['group','alias'].includes(dialog))$('.dialog .primary')?.click()
})
window.goNative=async k=>{
 if(!s){queuedMenu=k;return}
 if(k==='tasks'&&!s.review){
  const latest=s.designs[0]
  designTab=s.tasks[0]?.at>(latest?.created||0)?'records':latest?.state||'pending'
  selectedDesign=latest?.id||''
 }
 if(k==='tasks'&&dialog){page='tasks';paint();return}
 if(k==='result'){
  const newest=s.designs.find(j=>j.state==='done'&&j.results?.length&&file(j.target)&&!file(j.target).off)
  if(newest&&(!s.tasks[0]?.Done||!s.tasks[0].Results?.length||s.tasks[0].at<=newest.created))return action('visit:'+newest.target+':'+newest.results[0].id).catch(report)
  let t=s.tasks[0]
  if(t?.Done&&t.Results?.length&&file(t.Key)&&!file(t.Key).off)return action('visit:'+t.Key+':'+t.Results[0]).catch(report)
  k='tasks'
 }
 if(k==='add'||k==='quit')return modal(k)
 if(Object.hasOwnProperty.call(titles,k))go(k)
}
system.addEventListener('change',()=>s&&paint())
async function refresh(){
 if(!locked)try{await sync()}catch(e){
  if(desktop)$('#down').textContent='本机助手连接中断，正在自动重试。'
  $('#down').hidden=false
 }
 clearTimeout(refreshTimer)
 refreshTimer=setTimeout(refresh,1800)
}
refresh()
