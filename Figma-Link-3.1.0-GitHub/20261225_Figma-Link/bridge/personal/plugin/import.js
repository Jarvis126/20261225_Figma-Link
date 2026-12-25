// Personal-3.1 design packages are data. The entry points deliberately expose
// neither the plugin host nor script evaluation to a package.
async function flTargets(a,guard){
 const pages=figma.root.children, current=figma.currentPage.id
 const chosen=pages.find(p=>p.id===keyId(a.page||current))
 check(chosen,'找不到目标页面，请刷新文件')
 if(chosen.loadAsync)await chosen.loadAsync()
 guard()
 const items=pages.map(p=>({id:p.id,name:cut(p.name,200),sections:[],frames:[]}))
 const tab=items.find(p=>p.id===chosen.id)
 function scan(parent){
  for(const n of parent.children){
   if(n.type==='SECTION'){
    if(tab.sections.length>=500){tab.limited=true;continue}
    tab.sections.push(light(n));scan(n)
   }else if(n.type==='FRAME'){
    if(tab.frames.length>=1000){tab.limited=true;continue}
    tab.frames.push(light(n))
   }
  }
 }
 scan(chosen)
 return {pages:items,current:current}
}

function flPaint(value){
 if(!value||value==='none'||value==='transparent')return []
 check(typeof value==='string'&&/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(value),'颜色应为 #RRGGBB 或 #RRGGBBAA')
 const p=paint(value.slice(0,7))
 if(value.length===9)p[0].opacity=parseInt(value.slice(7),16)/255
 return p
}
function flBounds(n){
 // Bounding boxes are in page coordinates. Section child positions are local.
 const box=n.absoluteBoundingBox
 if(box){
  const p=n.parent&&n.parent.type==='SECTION'?n.parent.absoluteBoundingBox:null
  return {x:box.x-(p?p.x:0),y:box.y-(p?p.y:0),width:box.width,height:box.height}
 }
 return {x:n.x,y:n.y,width:n.width,height:n.height}
}
function flIntersects(a,b){
 return a.x<b.x+b.width&&b.x<a.x+a.width&&a.y<b.y+b.height&&b.y<a.y+a.height
}
function flArranged(frames){
 let width=0,height=0
 const rects=[]
 for(const d of frames){
  const box={
   x:number(d.x,rects.length?width+72:0,0,500000),y:number(d.y,0,0,500000),
   width:number(d.width,375,.01,50000),height:number(d.height,100,.01,50000)
  }
  check(!rects.some(b=>flIntersects(b,box)),'批次内画板互相重叠，请校正相对坐标')
  rects.push(box)
  width=Math.max(width,box.x+box.width);height=Math.max(height,box.y+box.height)
 }
 return {rects:rects,width:width,height:height}
}
function flPlacement(a,parent,anchor,layout,skip){
 const inSection=parent.type==='SECTION'
 const explicit=a.placement==='point'
 const inset=number(a.margin,0,0,256)
 const obstacles=parent.children.filter(n=>!skip.has(n.id)).map(flBounds)
 const width=layout.width,height=layout.height
 function at(x,y){return {x:x-inset,y:y-inset,width:width+2*inset,height:height+2*inset}}
 function free(box){return !obstacles.some(b=>flIntersects(box,b))}
 function inside(box){return !inSection||(box.x>=0&&box.y>=0&&box.x+box.width<=parent.width&&box.y+box.height<=parent.height)}
 function place(box){
  const result={x:box.x+inset,y:box.y+inset,box:box}
  if(!inside(box)){
   check(a.expand===true&&box.x>=0&&box.y>=0,'分区空间不足，请确认扩大分区或更换位置')
   const large={x:parent.x,y:parent.y,width:Math.max(parent.width,box.x+box.width+48),height:Math.max(parent.height,box.y+box.height+48)}
   check(large.width<=500000&&large.height<=500000,'分区空间不足，已达尺寸限制')
   check(!parent.parent.children.some(n=>n.id!==parent.id&&flIntersects(large,flBounds(n))),'分区空间不足，扩大后会覆盖其他内容')
   if(parent.parent.type==='SECTION')check(large.x+large.width<=parent.parent.width&&large.y+large.height<=parent.parent.height,'外层分区空间不足')
   result.expand=large
  }
  return result
 }
 if(explicit){
  check(Number.isFinite(a.x)&&Number.isFinite(a.y),'请指定准确的 X 和 Y 坐标')
  const box=at(number(a.x,0,-500000,500000),number(a.y,0,-500000,500000))
  check(free(box),'指定坐标已有内容，请更换位置，未覆盖原稿')
  return place(box)
 }
 const edge=obstacles.reduce((r,b)=>!r||b.x+b.width>r.x+r.width?b:r,null)
 const start=anchor?flBounds(anchor):edge
 const left=inSection?Math.max(48,inset):0
 const preferred=at(start?Math.ceil(start.x+start.width+Math.max(80,inset)):left,start?Math.round(start.y):left)
 if(free(preferred)&&inside(preferred))return place(preferred)
 if(!inSection)return place(at(Math.ceil(edge.x+edge.width+Math.max(80,inset)),preferred.y+inset))
 // Probe the right and bottom edges of occupied rows instead of moving old boards.
 const slots=[at(left,left)]
 for(const b of obstacles.slice(0,500)){
  slots.push(at(Math.ceil(b.x+b.width+48),Math.max(left,b.y)),at(Math.max(left,b.x),Math.ceil(b.y+b.height+48)),at(left,Math.ceil(b.y+b.height+48)))
 }
 slots.sort((b,c)=>Math.abs(b.y-preferred.y)+Math.abs(b.x-preferred.x)-Math.abs(c.y-preferred.y)-Math.abs(c.x-preferred.x))
 const available=slots.find(b=>inside(b)&&free(b))
 if(available)return place(available)
 const bottom=obstacles.reduce((y,b)=>Math.max(y,b.y+b.height),0)
 const next=at(left,Math.ceil(bottom+Math.max(48,inset)))
 check(free(next),'没有安全的放置位置')
 return place(next)
}

// A change detector for repeat delivery and persisted revision checks. This
// never grants access: Mac confirmation and ownership are checked separately.
function flStamp(text){
 if(!text)return ''
 let a=0,b=5381
 for(let i=0;i<text.length;i++){const c=text.charCodeAt(i);a=(a*31+c)|0;b=(b*33^c)|0}
 return text.length+'-'+(a>>>0).toString(36)+'-'+(b>>>0).toString(36)
}
function flSorted(v){
 if(!v||typeof v!=='object')return v
 if(Array.isArray(v))return v.map(flSorted)
 const o=Object.create(null)
 for(const key of Object.keys(v).sort())o[key]=flSorted(v[key])
 return o
}
function flRevision(n){
 const snapshot=snapshotOf(n)
 return snapshot?flStamp(n.parent.id+'|'+n.id+'|'+snapshot):''
}
function flScan(page,request){
 let found=[]
 // Also find boards moved into a group or frame. Prefer a host-side plugin
 // data filter to traversing all descendants of large component instances.
 if(typeof page.findAllWithCriteria==='function'){
  try{
   found=page.findAllWithCriteria({types:['FRAME','INSTANCE'],pluginData:{keys:['linkRequest']}}).filter(n=>n.getPluginData('linkRequest')===request)
  }catch(e){found=[]}
 }
 function visit(parent){
  for(const n of parent.children){
   if(n.type==='SECTION')visit(n)
   else if(n.getPluginData('linkRequest')===request)found.push(n)
  }
 }
 if(!found.length)visit(page)
 return found.sort((u,v)=>Number(u.getPluginData('flIndex'))-Number(v.getPluginData('flIndex')))
}
function flValidSvg(s){
 check(typeof s==='string'&&s.length<=500000&&/^\s*<svg[\s>]/i.test(s),'SVG 内容无效')
 check(!/(?:<!|<\?|\\|&|@|\son[a-z]+\s*=|\bhref\s*=|url\s*\((?!#[\w.-]+\)))/i.test(s),'SVG 不允许脚本、外部链接、实体或嵌入内容')
 const allowed=['svg','path','g','rect','ellipse','circle','polygon','polyline','line','defs','lineargradient','radialgradient','stop','clippath','mask','title','desc']
 const tags=s.match(/<\/?[^\s/>]+/g)||[]
 check(tags.length<=8000&&tags.every(t=>allowed.includes(t.replace(/^<\/?/,'').toLowerCase())),'SVG 包含不支持的元素或路径过多')
}
function flWalk(n,visit){
 const stack=[n]
 let count=0
 while(stack.length){
  check(++count<=20000,'组件图层过多，请拆分导入')
  const child=stack.pop();visit(child)
  if(child.children)for(const c of child.children)stack.push(c)
 }
}
function flTextTargets(n,overrides){
 const byName=new Map()
 flWalk(n,t=>{
  if(t.type!=='TEXT'||!Object.prototype.hasOwnProperty.call(overrides,t.name))return
  check(!byName.has(t.name),'组件内文字层重名，无法唯一覆盖 '+cut(t.name))
  byName.set(t.name,t)
 })
 for(const k of Object.keys(overrides)){
  check(byName.has(k),'组件中缺少文字图层 '+cut(k))
  check(typeof overrides[k]==='string'&&overrides[k].length<=10000,'组件文字内容无效')
 }
 return byName
}
async function flDesign(a,guard,verify){
 const request=a.requestId
 check(typeof request==='string'&&/^[a-zA-Z0-9_.-]{6,80}$/.test(request),'请提供 6 到 80 位稳定请求编号')
 check(a.id&&typeof a.id==='string','请明确指定页面、分区或画板')
 check(Array.isArray(a.frames)&&a.frames.length&&a.frames.length<=32,'每次导入 1 至 32 张画板')
 const target=await figma.getNodeByIdAsync(keyId(a.id))
 check(target&&['PAGE','SECTION','FRAME'].includes(target.type),'目标页面、分区或画板不存在')
 let page=target
 while(page&&page.type!=='PAGE')page=page.parent
 check(page,'无法定位目标页面')
 if(page.loadAsync)await page.loadAsync()
 guard()
 const anchor=target.type==='FRAME'?target:null, scope=anchor?anchor.parent:target
 check(scope&&['PAGE','SECTION'].includes(scope.type),'请选择页面或分区下的独立画板，不能改变原稿内部布局')
 const stamp=flStamp(JSON.stringify(flSorted([a.id,a.frames,a.links||[],a.section||'',a.placement||'auto',a.x,a.y])))
 const old=flScan(page,request)
 if(old.length||verify){
  const complete=old.length===a.frames.length&&old.every((r,i)=>r.getPluginData('linkFinished')==='yes'&&
   r.getPluginData('flIndex')===String(i)&&r.getPluginData('flBatch')===stamp&&
   r.getPluginData('flNode')===r.id&&r.parent&&r.getPluginData('flParent')===r.parent.id)
  if(!verify)check(complete,'同编号设计不完整或内容已变化，保留现状，请先核对画布')
  return {requestId:request,frames:old.map(light),revisions:old.map(n=>n.getPluginData('flRevision')),complete:complete,alreadyExists:complete,warnings:[],audit:complete?audit(old,a.reference):null}
 }
 if(a.requirePage)check(page.name===a.requirePage,'目标页面名称与设计要求不符')
 if(figma.currentPage.id!==page.id){
  check(typeof figma.setCurrentPageAsync==='function','请先切换到目标页面')
  await figma.setCurrentPageAsync(page)
 }
 const constraints=[]
 check(!a.requireNodes||(Array.isArray(a.requireNodes)&&a.requireNodes.length<=300),'目标节点校验表无效')
 for(const item of a.requireNodes||[])constraints.push([item,await figma.getNodeByIdAsync(keyId(item.id))])
 function stable(){
  guard()
  check(figma.currentPage.id===page.id&&!target.removed&&!scope.removed,'页面或目标已变化，停止导入')
  if(anchor)check(anchor.parent&&anchor.parent.id===scope.id,'目标画板位置已变更')
  let p=scope
  while(p&&p.type!=='PAGE'){check(!p.locked,'目标分区已锁定');p=p.parent}
  check(p&&p.id===page.id,'目标分区已移出当前页面')
  for(const [item,n] of constraints){
   check(n&&!n.removed&&(!item.type||n.type===item.type)&&(!item.name||n.name===item.name)&&(!item.parentId||(n.parent&&n.parent.id===keyId(item.parentId)))&&
    (item.width===undefined||Math.abs(item.width-n.width)<.51)&&(item.height===undefined||Math.abs(item.height-n.height)<.51),
    '依赖节点或组件已变化，请核对 '+cut(item.name||item.id))
  }
 }
 stable()
 const warnings=[],fonts=new Map(),masters=new Map(),sources=new Map(),images=new Map(),loaded=new Map()
 let count=0
 async function load(f){
  check(f&&typeof f.family==='string'&&typeof f.style==='string'&&f.family.length<=150&&f.style.length<=100,'字体参数无效')
  const k=JSON.stringify([f.family,f.style])
  if(!loaded.has(k)){
   try{await figma.loadFontAsync(f);loaded.set(k,true)}catch(e){loaded.set(k,false)}
  }
  return loaded.get(k)
 }
 async function fontFor(d){
  const main={family:d.fontFamily||'Inter',style:d.fontStyle||'Regular'}
  if(await load(main))return main
  check(!d.fallbackFonts||(Array.isArray(d.fallbackFonts)&&d.fallbackFonts.length<=15),'候选字体配置无效')
  for(const f of d.fallbackFonts||[])if(await load(f)){
   const msg=main.family+' '+main.style+' → '+f.family+' '+f.style
   check(a.fallback===true,'缺少字体，请确认候选字体 '+msg)
   if(!warnings.includes(msg))warnings.push(msg)
   return f
  }
  throw Error('缺少字体 '+main.family+' '+main.style+'，请启用后重试')
 }
 async function checkFonts(master){
  const needed=new Map()
  flWalk(master,t=>{
   if(t.type!=='TEXT')return
   const fs=t.characters.length&&t.getRangeAllFontNames?t.getRangeAllFontNames(0,t.characters.length):[t.fontName]
   for(const f of fs){
    check(f&&f!==figma.mixed,'组件文字字体不可用，请修复主组件')
    needed.set(JSON.stringify(f),f)
   }
  })
  for(const f of needed.values())check(await load(f),'组件缺少字体 '+f.family+' '+f.style+'，请启用原字体后重试')
 }
 async function prepare(d,depth){
  check(d&&typeof d==='object'&&++count<=3000&&depth<=32,'设计超出 3000 个声明节点或 32 层嵌套')
  const type=d.type||'FRAME'
  check(['FRAME','TEXT','INSTANCE','SVG','IMAGE','RECT','ELLIPSE','COMPONENT','COMPONENT_SET','CLONE'].includes(type),'不支持的图层 '+cut(type))
  if(depth===1)check(type==='FRAME'||type==='CLONE','顶层必须是画板或副本')
  if(type==='TEXT'){
   check(typeof d.text==='string'&&d.text.length<=10000,'文字层需要 text，最多 10000 字')
   fonts.set(d,await fontFor(d))
  }else if(type==='INSTANCE'&&!d.componentRef){
   const key=d.componentId?'id:'+keyId(d.componentId):'key:'+nodeByComponent(d,a.reference)
   if(!masters.has(key)){
    let c
    if(d.componentId)c=await figma.getNodeByIdAsync(keyId(d.componentId))
    else{
     check(key!=='key:undefined'&&key.length>4,'缺少组件 ID 或已发布的组件 key')
     try{c=await figma.importComponentByKeyAsync(key.slice(4))}catch(e){throw Error('无法导入组件，请检查发布状态和组件库权限')}
    }
    check(c&&!c.removed&&c.type==='COMPONENT','缺少主组件 '+cut(d.componentId||d.componentKey)+'，请选择具体变体')
    await checkFonts(c)
    masters.set(key,c)
   }
   const c=masters.get(key);sources.set(d,c)
   if(d.overrides&&!d.properties&&Object.keys(d.overrides).length)flTextTargets(c,d.overrides)
  }else if(type==='SVG')flValidSvg(d.svg)
  else if(type==='IMAGE'){
   check(typeof d.data==='string'&&d.data.length<=12000000&&/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(d.data),'图片需要 PNG 或 JPEG 内嵌数据')
   if(!images.has(d.data))images.set(d.data,figma.createImage(figma.base64Decode(d.data.split(',')[1])).hash)
  }else if(type==='CLONE'){
   check(d.sourceId,'缺少副本来源 ID')
   const src=await figma.getNodeByIdAsync(keyId(d.sourceId))
   check(src&&(src.type==='FRAME'||src.type==='INSTANCE'),'请指定本文件中可复制的画板或实例')
   await checkFonts(src)
   sources.set(d,src)
   if(d.width===undefined)d.width=src.width
   if(d.height===undefined)d.height=src.height
  }
  if(d.children!==undefined){
   check(['FRAME','COMPONENT','COMPONENT_SET'].includes(type)&&Array.isArray(d.children),'此图层不允许 children')
   for(const child of d.children)await prepare(child,depth+1)
  }
 }
 for(const d of a.frames)await prepare(d,1)
 stable()
 check(!flScan(page,request).length,'导入期间收到同编号内容，请先检查画布')
 const layout=flArranged(a.frames)
 const roots=[],ledger=[],refs=new Map(),skip=new Set(),copies=[],largeBefore=[]
 let parent=scope,replacing=[],copied=false,position,origin,newSection=null,previousSelection=page.selection
 const newArea=!!a.section
 check(!newArea||(typeof a.section==='string'&&a.section.trim()&&a.section.length<=200&&scope.type==='PAGE'),'请在页面下创建已命名的新分区')
 check(!a.placement||['point','auto','right'].includes(a.placement),'请选择有效的放置方式')
 const keepOriginal=()=>{
  copied=true;replacing=[];skip.clear();parent=scope
  warnings.push('无法安全覆盖原画板，已保留原稿并生成副本')
 }
 function intact(){
  return replacing.length>0&&replacing.every((n,i)=>n&&!n.removed&&!n.locked&&n.type==='FRAME'&&n.parent&&n.parent.id===parent.id&&
   n.getPluginData('linkRequest')===a.replaceRequestId&&n.getPluginData('linkFinished')==='yes'&&
   n.getPluginData('flIndex')===String(i)&&n.getPluginData('flNode')===n.id&&
   n.getPluginData('flParent')===parent.id&&n.getPluginData('flRevision')===a.replaceRevisions[i]&&
   a.replaceRevisions[i]&&flRevision(n)===a.replaceRevisions[i])
 }
 if(a.replaceIds){
  check(a.approved===true,'覆盖需在 Mac 端单独确认')
  check(Array.isArray(a.replaceIds)&&a.replaceIds.length&&a.replaceIds.length<=32&&
   new Set(a.replaceIds).size===a.replaceIds.length&&typeof a.replaceRequestId==='string'&&a.replaceRequestId!==request,'覆盖目标或版本无效')
  for(const id of a.replaceIds)replacing.push(await figma.getNodeByIdAsync(keyId(id)))
  stable()
  const prior=flScan(page,a.replaceRequestId)
  if(newArea&&replacing[0]&&replacing[0].parent){
   const candidate=replacing[0].parent
   if(candidate.type==='SECTION'&&!candidate.locked&&candidate.parent.id===scope.id&&candidate.name===a.section)parent=candidate
  }
  let safe=(!newArea||parent!==scope)&&Array.isArray(a.replaceRevisions)&&prior.length===replacing.length&&
   (replacing.length===1||typeof figma.group==='function')&&intact()
  if(safe)for(const n of replacing){
   // Deleting local masters breaks instances elsewhere, even in unrelated pages.
   flWalk(n,c=>{if(c.type==='COMPONENT'||c.type==='COMPONENT_SET'||c.locked)safe=false})
   skip.add(n.id)
  }
  if(!safe)keepOriginal()
 }
 // A legacy package may have run under another plugin id. Names do not
 // authorize ownership. Preserve such boards and require inspection.
 if(a.requireNodes&&a.requireNodes.length&&!copied&&!replacing.length){
  const names=new Set(a.frames.map(d=>d.name).filter(Boolean))
  check(!parent.children.some(n=>names.has(n.name)),'发现同名历史画板，无法确认是否不完整，保留现状，请核对后再试')
 }
 const makeSection=newArea&&!replacing.length
 const plan=makeSection?{width:layout.width+96,height:layout.height+96}:layout
 const options=copied?Object.assign({},a,{placement:'auto'}):a
 if(replacing.length){
  const first=replacing[0]
  position=flPlacement(Object.assign({},a,{placement:'point',x:first.x-layout.rects[0].x,y:first.y-layout.rects[0].y}),parent,null,layout,skip)
 }else position=flPlacement(options,parent,anchor,plan,skip)
 origin=makeSection?{x:48,y:48}:position
 function record(n){ledger.push(n);return n}
 function bind(n,d){
  if(!d.ref)return
  check(typeof d.ref==='string'&&d.ref.length<=180&&!refs.has(d.ref),'图层 ref 无效或重复')
  refs.set(d.ref,n)
 }
 function spawn(c){
  check(c&&c.type==='COMPONENT'&&!c.removed,'找不到主组件，请先声明组件及变体')
  // Some hosts throw after attaching an instance but before returning it.
  // Only reclaim the unique synchronous delta matching this exact master.
  const before=new Set(page.children.map(n=>n.id))
  try{return record(c.createInstance())}catch(e){
   const delta=page.children.filter(n=>!before.has(n.id)&&n.type==='INSTANCE')
   if(delta.length===1)copies.push({node:delta[0],source:c})
   throw e
  }
 }
 function duplicate(d){
  const original=sources.get(d)
  check(original&&!original.removed,'副本来源已移除')
  const changes=d.changes||[]
  check(Array.isArray(changes)&&changes.length<=80,'副本修改过多')
  const paths=new Map()
  function pathsOf(n,route){
   paths.set(n.id,route)
   if(n.children)n.children.forEach((c,i)=>pathsOf(c,route.concat(i)))
  }
  pathsOf(original,[])
  const copy=record(original.clone())
  for(const c of changes){
   const route=paths.get(keyId(c.id))
   check(route,'修改范围超出副本')
   let n=copy
   for(const i of route)n=n.children[i]
   if(c.text!==undefined){check(n.type==='TEXT'&&typeof c.text==='string'&&c.text.length<=10000,'副本文案无效');n.characters=c.text}
   if(c.name)n.name=cut(c.name)
   if(c.fill)n.fills=flPaint(c.fill)
  }
  return copy
 }
 function variants(d,p){
  check(d.children&&d.children.length>=2&&d.children.every(c=>c.type==='COMPONENT'&&c.name&&c.name.includes('='))&&
    new Set(d.children.map(c=>c.name)).size===d.children.length,'组件集需要至少两个不同的命名变体')
  const group=d.children.map(c=>draw(c,p))
  let set
  try{set=record(figma.combineAsVariants(group,p))}catch(e){
   const shell=group[0].parent
   if(shell&&shell.type==='COMPONENT_SET'&&shell.children.every(n=>group.some(g=>g.id===n.id)))record(shell)
   throw e
  }
  return set
 }
 function draw(d,p){
  const type=d.type||'FRAME'
  let n
  if(type==='FRAME')n=record(figma.createFrame())
  else if(type==='COMPONENT')n=record(figma.createComponent())
  else if(type==='COMPONENT_SET')n=variants(d,p)
  else if(type==='INSTANCE')n=spawn(d.componentRef?refs.get(d.componentRef):sources.get(d))
  else if(type==='SVG')n=record(figma.createNodeFromSvg(d.svg))
  else if(type==='TEXT')n=record(figma.createText())
  else if(type==='CLONE')n=duplicate(d)
  else if(type==='ELLIPSE')n=record(figma.createEllipse())
  else n=record(figma.createRectangle())
  if(!n.parent||n.parent.id!==p.id)p.appendChild(n)
  if(type==='INSTANCE'){
   if(d.properties){
    try{n.setProperties(d.properties)}catch(e){throw Error('组件属性或变体不可用，请检查组件定义')}
   }
   if(d.overrides&&Object.keys(d.overrides).length){
    const text=flTextTargets(n,d.overrides)
    for(const [k,t] of text)t.characters=d.overrides[k]
   }
  }else if(type==='TEXT'){
   n.fontName=fonts.get(d)
   n.fontSize=number(d.size,14,1,1000)
   if('autoRename' in n)n.autoRename=false
   n.characters=d.text
   if(d.lineHeight)n.lineHeight={unit:'PIXELS',value:number(d.lineHeight,24,1,4000)}
   if(d.alignText)n.textAlignHorizontal=d.alignText
   if(d.verticalAlign)n.textAlignVertical=d.verticalAlign
   if(d.height)n.textAutoResize='NONE'
   n.fills=flPaint(d.color||'#252B3A')
  }else if(type==='IMAGE'){
   const mode=d.scaleMode||'FILL'
   check(['FILL','FIT','TILE'].includes(mode),'图片缩放方式无效')
   n.fills=[{type:'IMAGE',imageHash:images.get(d.data),scaleMode:mode}]
  }else if(type==='FRAME'||type==='COMPONENT'||type==='COMPONENT_SET'){
   n.clipsContent=!!d.clip
   n.fills=flPaint(d.fill)
   n.strokes=[]
   if(d.layout&&d.layout!=='NONE'){
    check(['VERTICAL','HORIZONTAL'].includes(d.layout),'请使用水平或垂直自动布局')
    n.layoutMode=d.layout;n.primaryAxisSizingMode='FIXED';n.counterAxisSizingMode='FIXED'
    n.primaryAxisAlignItems=d.align||'MIN';n.counterAxisAlignItems=d.cross||'MIN'
    n.itemSpacing=number(d.gap,0,-1000,4000)
    const pad=Array.isArray(d.padding)?d.padding:[d.padding,d.padding,d.padding,d.padding]
    check(pad.length===4,'内边距按上右下左顺序填写')
    const sides=['paddingTop','paddingRight','paddingBottom','paddingLeft']
    for(let i=0;i<4;i++)n[sides[i]]=number(pad[i],0,0,4000)
   }
  }
  if(d.name)n.name=cut(d.name,250)
  if(d.opacity!==undefined)n.opacity=number(d.opacity,1,0,1)
  if(d.fill&&type!=='IMAGE')n.fills=flPaint(d.fill)
  if(d.stroke){n.strokes=flPaint(d.stroke);n.strokeWeight=number(d.strokeWeight,1,0,200);n.strokeAlign='INSIDE'}
  if(d.radius!==undefined)n.cornerRadius=number(d.radius,0,0,5000)
  const flow=p.layoutMode==='VERTICAL'||p.layoutMode==='HORIZONTAL'
  if(flow&&d.absolute)n.layoutPositioning='ABSOLUTE'
  if(type==='FRAME'||d.width!==undefined||d.height!==undefined){
   const w=number(d.width,type==='FRAME'?375:Math.max(.01,n.width),.01,50000)
   const h=number(d.height,type==='FRAME'?100:Math.max(.01,n.height),.01,50000)
   if(type==='COMPONENT_SET'&&n.resizeWithoutConstraints)n.resizeWithoutConstraints(w,h)
   else n.resize(w,h)
   if(type==='TEXT')n.textAutoResize=d.height?'NONE':'HEIGHT'
  }
  if(flow&&!d.absolute){
   if(d.fillWidth)n.layoutSizingHorizontal='FILL'
   if(d.fillHeight)n.layoutSizingVertical='FILL'
  }else{
   n.x=number(d.x,0,-500000,500000);n.y=number(d.y,0,-500000,500000)
  }
  bind(n,d)
  if(type==='COMPONENT_SET'){
   if(!d.layout||d.layout==='NONE'){
    let offset=0
    n.children.forEach((c,i)=>{
     c.x=number(d.children[i].x,offset,0,50000);c.y=number(d.children[i].y,0,0,50000)
     offset=c.x+c.width+16
    })
   }
  }else if(d.children){
   for(const child of d.children)draw(child,n)
  }
  if(d.scroll){
   check(type==='FRAME'&&['HORIZONTAL','VERTICAL','BOTH'].includes(d.scroll),'请明确画板的滚动方向')
   n.clipsContent=true;n.overflowDirection=d.scroll
  }
  if(d.hugHeight)n.layoutSizingVertical='HUG'
  if(d.hugWidth)n.layoutSizingHorizontal='HUG'
  return n
 }
 let owned=null
 function ownTree(n){
  if(!owned)return true
  let safe=true
  flWalk(n,c=>{if(!owned.has(c.id))safe=false})
  return safe
 }
 function validate(){
  stable()
  check(parent&&!parent.removed&&!parent.locked,'写入期间目标位置已变化')
  if(position.expand){
   const b=position.expand
   check(parent.width===b.width&&parent.height===b.height&&parent.x===b.x&&parent.y===b.y&&
    !parent.parent.children.some(n=>n.id!==parent.id&&flIntersects(b,flBounds(n))),'扩区期间布局发生变化，已中止')
  }
  if(newSection){
   check(ownTree(newSection),'分区中出现其他内容，已保留')
   check(newSection.parent&&newSection.parent.id===scope.id&&newSection.x===position.x&&newSection.y===position.y&&
    !scope.children.some(n=>n.id!==newSection.id&&flIntersects(position.box,flBounds(n))),'新建分区位置已被占用')
  }
  const generated=new Set(roots.map(n=>n.id))
  const others=parent.children.filter(n=>!generated.has(n.id)&&!skip.has(n.id))
  for(let i=0;i<roots.length;i++){
   const n=roots[i],r=layout.rects[i]
   check(!n.removed&&ownTree(n)&&n.parent&&n.parent.id===parent.id&&Math.abs(n.width-r.width)<.51&&Math.abs(n.height-r.height)<.51&&
     Math.abs(n.x-origin.x-r.x)<.51&&Math.abs(n.y-origin.y-r.y)<.51,'导入画板位置或尺寸发生变化')
   const b=flBounds(n)
   check(!others.some(c=>flIntersects(b,flBounds(c))),'导入位置已被占用，已保留其他内容')
   check(roots.slice(0,i).every(c=>!flIntersects(b,flBounds(c))),'导入画板互相重叠')
   if(parent.type==='SECTION')check(b.x>=0&&b.y>=0&&b.x+b.width<=parent.width+.01&&b.y+b.height<=parent.height+.01,'分区空间不足')
  }
  if(replacing.length)check(intact(),'覆盖前原稿发生变化，已保留原稿，请重新检查')
 }
 function retire(){
  if(!replacing.length)return
  if(replacing.length===1){replacing[0].remove();return}
  // A single remove avoids half-deleted versions. Restore exact child order
  // and positions when grouping or removal fails.
  const children=parent.children
  const positions=replacing.map(n=>({n:n,i:children.findIndex(c=>c.id===n.id),x:n.x,y:n.y})).sort((u,v)=>u.i-v.i)
  let wrapper
  try{
   wrapper=figma.group(replacing,parent)
   wrapper.remove()
  }catch(e){
   if(!wrapper)wrapper=replacing[0].parent
   for(const item of positions)if(!item.n.removed){
    parent.insertChild(item.i,item.n);item.n.x=item.x;item.n.y=item.y
   }
   if(wrapper&&!wrapper.removed&&wrapper.type==='GROUP'&&!wrapper.children.length)wrapper.remove()
   throw e
  }
 }
 try{
  if(position.expand){
   largeBefore.push(parent.width,parent.height)
   parent.resizeWithoutConstraints(position.expand.width,position.expand.height)
  }
  if(makeSection){
   newSection=record(figma.createSection())
   if(newSection.parent.id!==scope.id)scope.appendChild(newSection)
   newSection.name=a.section.trim()
   newSection.resizeWithoutConstraints(plan.width,plan.height)
   newSection.x=position.x;newSection.y=position.y
   parent=newSection
  }
  for(const [i,d] of a.frames.entries()){
   const n=draw(d,parent),r=layout.rects[i]
   n.x=origin.x+r.x;n.y=origin.y+r.y
   n.setPluginData('linkRequest',request);n.setPluginData('linkFinished','')
   n.setPluginData('flBatch',stamp);n.setPluginData('flIndex',String(i))
   n.setPluginData('flNode',n.id);n.setPluginData('flParent',parent.id)
   roots.push(n)
  }
  const links=a.links||[],linked=new Set()
  check(Array.isArray(links)&&links.length<=300,'原型连线数量超出限制')
  if(links.length){
   const ids=new Set()
   for(const root of newSection?[newSection]:roots)flWalk(root,n=>ids.add(n.id))
   owned=ids
  }
  for(const link of links){
   const from=refs.get(link.from),to=refs.get(link.to)
   check(from&&to&&roots.some(n=>n.id===to.id)&&!linked.has(from.id),'原型连线缺少起点、目标画板或同一点击事件重复')
   linked.add(from.id)
   await from.setReactionsAsync([{trigger:{type:'ON_CLICK'},actions:[{type:'NODE',destinationId:to.id,navigation:'NAVIGATE',transition:null,preserveScrollPosition:false}]}])
   stable()
  }
  validate()
  const report=audit(roots,a.reference)
  const revisions=roots.map(flRevision)
  if(revisions.some(s=>!s))warnings.push('部分组件属性或画板无法完整核对，后续导入将保留原稿')
  const result={requestId:request,frames:roots.map(light),revisions:revisions,audit:report,warnings:warnings,copied:copied,complete:true,declaredNodes:count}
  roots.forEach((n,i)=>{n.setPluginData('flRevision',revisions[i]);n.setPluginData('linkFinished','yes')})
  retire()
  try{page.selection=roots;figma.viewport.scrollAndZoomIntoView(roots)}catch(e){warnings.push('已写入，请在目标页面查看画板')}
  return result
 }catch(error){
  for(const pending of copies){
   try{
    const n=pending.node,c=await n.getMainComponentAsync()
    if(!n.removed&&n.parent&&n.parent.id===page.id&&c&&c.id===pending.source.id)ledger.push(n)
   }catch(ignore){}
  }
  let partial=false
  for(let i=ledger.length-1;i>=0;i--){
   const n=ledger[i]
   try{
    if(n.removed)continue
    if(!ownTree(n)){partial=true;continue}
    n.remove()
   }catch(e){partial=true}
  }
  if(largeBefore.length){
   try{
    if(parent.width===position.expand.width&&parent.height===position.expand.height)parent.resizeWithoutConstraints(largeBefore[0],largeBefore[1])
    else if(parent.width!==largeBefore[0]||parent.height!==largeBefore[1])partial=true
   }catch(e){partial=true}
  }
  try{if(figma.currentPage.id===page.id)page.selection=previousSelection}catch(ignore){}
  if(partial)throw Error('回滚不完整，请检查画布，禁止自动重试。'+cut(error.message,180))
  throw error
 }
}
