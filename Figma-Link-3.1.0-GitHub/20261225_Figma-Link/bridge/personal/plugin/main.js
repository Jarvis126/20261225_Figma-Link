// Runs only inside the current Figma document. Each explicitly bound file gets its own session.
var activeSession='',executing=false,versions=new Map(),completed=new Map()
// A Figma host can relay messages without a browser Window as their source.
// Only exchange messages with the UI instance that initiated this handshake.
var uiChannel=''
function send(m){if(uiChannel)figma.ui.postMessage(Object.assign({},m,{channel:uiChannel}))}
function reportFile(){
 try{
  const file=cut(figma.root.name,250),page=cut(figma.currentPage.name,200)
  if(!file)throw Error('empty file')
  const item=c=>({id:c.id,name:cut(c.name,200)})
  send({type:'meta',design31:true,file:file,page:page,id:figma.currentPage.id,pages:(figma.root.children||[]).slice(0,300).map(item),sections:(figma.currentPage.children||[]).filter(c=>c.type==='SECTION').slice(0,150).map(item)})
 }catch(e){send({type:'metaError'})}
}
function ancestry(n,root){
 let path=[],component=false
 while(n){
  if(n.type==='COMPONENT'||n.type==='COMPONENT_SET')component=true
  if(n.id===root.id)break
  check(n.parent&&n.parent.children,'图层不在目标画板内')
  const id=n.id;let idx=n.parent.children.findIndex(c=>c.id===id);check(idx>=0,'图层已变化')
  path.unshift(idx);n=n.parent
 }
 check(n&&n.id===root.id,'图层不在目标画板内')
 for(let parent=n.parent;parent;parent=parent.parent)if(parent.type==='COMPONENT'||parent.type==='COMPONENT_SET')component=true
 return {path:path,component:component}
}
function snapshotOf(root){
 const stack=[root],rows=[]
 while(stack.length){
  const n=stack.pop()
  if(rows.length>=3000)return null
  // Partial property reads must never authorize editing or replacing the original.
  try{
   rows.push([details(n),n.name,n.visible,n.locked,n.characters,n.relativeTransform,n.fills,n.strokes,n.effects,n.constraints,n.boundVariables,n.type==='INSTANCE'?n.componentProperties:null,n.rotation,n.reactions,n.strokeWeight,n.textAlignHorizontal,n.textAlignVertical,n.letterSpacing,n.textAutoResize,n.overflowDirection,n.vectorPaths,n.strokeAlign,n.blendMode,n.layoutWrap,n.minWidth,n.maxWidth,n.minHeight,n.maxHeight])
  }catch(e){return null}
  if(n.children)for(let i=n.children.length-1;i>=0;i--)stack.push(n.children[i])
 }
 const data=JSON.stringify(rows);return data.length<=2000000?data:null
}
function remember(root){
 if(versions.size>=12)versions.delete(versions.keys().next().value)
 let key='v'+Date.now().toString(36)+Math.random().toString(36).slice(2)
 versions.set(key,{id:root.id,data:snapshotOf(root)})
 return key
}
async function modify(a,guard){
 const req=a.requestId
 check(/^[a-zA-Z0-9_.-]{6,80}$/.test(req||''),'请求编号无效')
 const stamp=JSON.stringify([a.id,a.layer,a.mode,a.changes])
 if(completed.has(req)){
  const previous=completed.get(req);check(stamp===previous.stamp,'请勿对不同任务使用相同编号')
  return Object.assign({alreadyExists:true},previous.result)
 }
 let base=versions.get(a.revision)
 check(base&&base.id===a.id,'连接已更新，请先重新读取目标画板')
 let root=await selected(a.id,false),target=await selected(a.layer,false)
 check(['FRAME','INSTANCE','COMPONENT','COMPONENT_SET'].includes(root.type),'编辑时请指定包含目标图层的画板')
 const patch=a.changes||{},mode=a.mode
 check(['edit','copy','replace','delete'].includes(mode),'不支持此操作')
 if(mode!=='delete'){
  check(Object.keys(patch).length&&Object.keys(patch).every(k=>['name','fill','text','padding','gap'].includes(k)),'请明确要修改的属性')
  if(patch.text!==undefined){check(target.type==='TEXT'&&typeof patch.text==='string'&&patch.text.length<=5000,'文字层或文案无效');await useFont(target)}
  if(patch.fill!==undefined)paint(patch.fill)
  if(patch.name!==undefined)check(typeof patch.name==='string'&&patch.name.trim(),'图层名称无效')
  for(const k of ['padding','gap'])if(patch[k]!==undefined){check(target.layoutMode&&target.layoutMode!=='NONE','请选择自动布局容器');number(patch[k],0,0,2048)}
 }
 guard()
 check(!root.removed&&!target.removed,'目标已移除，请重新读取')
 const info=ancestry(target,root)
 const changed=!base.data||base.data!==snapshotOf(root)
 const copy=changed||mode==='copy'
 if(mode==='delete'||mode==='replace'||(info.component&&!copy))check(a.approved===true,'需要在 Mac 端单独确认')
 if(mode==='delete')check(!changed,'原稿变化，已取消删除。请重新核对目标')
 let work=root,layer=target,backup=[],result
 try{
  if(mode==='delete'){
   check(!target.locked,'图层已锁定')
   target.remove()
   result={deleted:true,frames:[],requestId:req}
  }else{
   if(copy){
    check(root.type==='FRAME'||root.type==='INSTANCE','主组件变更需重新核对，请在独立画板中继续')
    let page=root.parent;while(page&&page.type!=='PAGE')page=page.parent
    check(page,'无法定位原画板页面')
    const bounds=root.absoluteBoundingBox
    work=root.clone()
    page.appendChild(work)
    work.x=Math.ceil(page.children.filter(n=>n.id!==work.id).reduce((right,n)=>{let b=n.absoluteBoundingBox;return b?Math.max(right,b.x+b.width):right},0)+80)
    work.y=bounds?bounds.y:root.y
    work.name=cut(root.name,100)+' · 副本'
    work.setPluginData('linkRequest','');work.setPluginData('linkFinished','')
    layer=work;for(const i of info.path)layer=layer.children[i]
   }
   check(layer&&!layer.locked,'图层已锁定，请先手动核对')
   const set=(k,v)=>{const old=layer[k];check(old!==undefined&&old!==figma.mixed,'此属性不可直接修改');backup.push([k,old]);layer[k]=v}
   if(patch.name!==undefined)set('name',cut(patch.name))
   if(patch.fill!==undefined)set('fills',paint(patch.fill))
   if(patch.padding!==undefined)for(const k of ['paddingTop','paddingRight','paddingBottom','paddingLeft'])set(k,patch.padding)
   if(patch.gap!==undefined)set('itemSpacing',patch.gap)
   if(patch.text!==undefined)set('characters',patch.text)
   result={requestId:req,frames:[light(work)],copied:copy,conflict:changed,audit:audit([work],null),revision:remember(work)}
  }
 }catch(e){
  if(work!==root){try{work.remove()}catch(ignore){}}
  else{for(const entry of backup.reverse())try{layer[entry[0]]=entry[1]}catch(ignore){}}
  throw e
 }
 if(completed.size>=100)completed.delete(completed.keys().next().value)
 completed.set(req,{stamp:stamp,result:result});return result
}
async function operate(op,a,guard){
 if(op==='targets')return flTargets(a,guard)
 if(op==='verify'||(op==='apply'&&a.design31===true))return flDesign(a,guard,op==='verify')
 check(['inspect','edit','spec','read','search','apply','audit','screenshot'].includes(op),'不支持的操作')
 if(op==='inspect'){
  const root=await selected(a.id,false),layer=await selected(a.layer,false)
  return {component:ancestry(layer,root).component,layer:cut(layer.name)}
 }
 if(op==='edit')return modify(a,guard)
 if(op==='apply'){
  const target=await selected(a.id,false)
  let page=target;while(page&&page.type!=='PAGE')page=page.parent
  check(page&&page.id===figma.currentPage.id,'请在目标文件切换到画板所在页面，再继续')
  guard()
 }
 if(!a.id&&(op==='read'||op==='spec'))a.id=figma.currentPage.id
 const data=await runEngine(op,a,guard)
 if(op==='read'){
  let root=await selected(a.id,false)
  if(root.type!=='PAGE'){
   data.revision=remember(root)
   if(!versions.get(data.revision).data)data.warnings=['部分组件属性无法安全核对或画板过大，修改将生成副本，禁止覆盖或删除。']
  }
 }
 return data
}
flShowUI()
figma.ui.onmessage=async function(m){
 if(!m||typeof m.channel!=='string'||!/^[0-9a-f]{32}$/.test(m.channel))return
 if(m.type==='ready'&&!uiChannel)uiChannel=m.channel
 if(!uiChannel||m.channel!==uiChannel)return
 if(m.type==='ready'){reportFile();return}
 if(flWindow(m))return
 if(m.type==='stop'){activeSession='';versions.clear();return}
 if(m.type==='bound'){activeSession=m.session;return}
 if(m.type!=='job'||executing||!activeSession||m.session!==activeSession)return
 const session=activeSession,j=m.job
 function guard(){check(activeSession===session,'文件已断开')}
 executing=true
 try{
  let data=await operate(j.op,j.args,guard);guard()
  send({type:'result',id:j.id,session:session,ok:true,data:data})
 }catch(e){send({type:'result',id:j.id,session:session,ok:false,error:cut(e.message||e,350)})}
 finally{executing=false}
}
figma.on('currentpagechange',reportFile)
