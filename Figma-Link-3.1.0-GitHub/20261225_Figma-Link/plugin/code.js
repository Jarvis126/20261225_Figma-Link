// Plain Plugin API, no eval, no arbitrary code, no remote file credentials.
function check(ok, msg){if(!ok)throw Error(msg)}
function number(n,d,lo,hi){if(n===undefined||n===null)return d;check(typeof n==='number'&&Number.isFinite(n)&&n>=lo&&n<=hi,'数值超出范围 '+lo+' ~ '+hi);return n}
function cut(s,n){return String(s||'').slice(0,n||128)}
function keyId(v){return String(v||'').replace(/^(\d+)-(\d+)$/,'$1:$2')}
function hex(c){return '#'+[c.r,c.g,c.b].map(function(v){return ('0'+Math.round(v*255).toString(16)).slice(-2)}).join('').toUpperCase()}
function paint(s){
 if(s==='none')return []
 check(/^#[0-9a-f]{6}$/i.test(s),'请使用 #RRGGBB 或 none')
 var v=parseInt(s.slice(1),16)
 return [{type:'SOLID',color:{r:(v>>16)/255,g:((v>>8)&255)/255,b:(v&255)/255}}]
}
function fills(n){
 if(!Array.isArray(n.fills))return []
 return n.fills.filter(p=>p.type==='SOLID'&&p.visible!==false).map(p=>hex(p.color))
}
function light(n){return {id:n.id,name:cut(n.name),type:n.type}}
function details(n){
 var d=light(n)
 for(const k of ['x','y','width','height','opacity','cornerRadius','layoutMode','layoutPositioning','layoutSizingHorizontal','layoutSizingVertical','paddingTop','paddingRight','paddingBottom','paddingLeft','itemSpacing','primaryAxisAlignItems','counterAxisAlignItems','clipsContent','fontSize','lineHeight','fontName','textStyleId','fillStyleId','key']){
  const v=n[k];if(v!==undefined&&v!==figma.mixed&&v!=='')d[k]=v
 }
 d.colors=fills(n)
 if(n.type==='TEXT')d.text=cut(n.characters,800)
 if(n.type==='INSTANCE'){try{d.properties=n.componentProperties}catch(e){}}
 if(n.children)d.childCount=n.children.length
 return d
}
function walk(root,max,depth){
 const out=[],stack=[[root,0]]
 while(stack.length&&out.length<max){
  const pair=stack.pop(),n=pair[0],d=pair[1]
  if(n.visible===false&&n.id!==root.id)continue
  out.push([n,d])
  if(n.children&&d<depth){let a=n.children;for(let i=Math.min(a.length,max)-1;i>=0;i--)stack.push([a[i],d+1])}
 }
 return out
}
async function selected(id,allowPage){
 if(id){const n=await figma.getNodeByIdAsync(keyId(id));check(n&&n.type!=='DOCUMENT','当前文件中找不到节点 '+id);if(n.type==='PAGE')await n.loadAsync();return n}
 throw Error('请指定画板 ID')
}
function component(n){var c=light(n);c.key=n.key||'';c.remote=!!n.remote;if(n.parent&&n.parent.type==='COMPONENT_SET')c.set=cut(n.parent.name);return c}
async function search(q,limit,components){
 let terms=q.split('|').map(s=>s.trim().toLowerCase()).filter(Boolean).slice(0,12)
 check(terms.length,'请提供搜索关键词')
 let results=[],visited=0,pages=0,truncated=false
 const others=figma.root.children.filter(p=>p.id!==figma.currentPage.id)
 for(const p of [figma.currentPage].concat(others)){
  if(pages>=60){truncated=true;break}
  await p.loadAsync();pages++
  let stack=p.children.slice().reverse()
  while(stack.length){
   const n=stack.pop()
   if(++visited>40000||results.length>=limit){truncated=true;break}
   const comp=n.type==='COMPONENT'||n.type==='COMPONENT_SET'
   if((!components||comp)&&terms.some(t=>(n.name+' '+(comp&&n.parent.type==='COMPONENT_SET'?n.parent.name:'')).toLowerCase().includes(t))){
    const d=comp?component(n):light(n);d.page=cut(p.name);d.pageId=p.id;results.push(d)
   }
   if(n.type!=='INSTANCE'&&n.children){const a=n.children;for(let i=a.length-1;i>=0;i--)stack.push(a[i])}
  }
  if(truncated)break
 }
 return {results:results,pagesSearched:pages,nodesVisited:visited,truncated:truncated}
}
function unique(a,k,max){
 let set=new Set(),out=[]
 for(const v of a){const id=k(v);if(id&&!set.has(id)){set.add(id);out.push(v);if(out.length===max)break}}
 return out
}
function catalog(a){return unique(a,x=>String(x),100).sort((a,b)=>a-b)}
async function spec(a){
 const root=await selected(a.id,true),rows=walk(root,1800,24)
 let colors=[],fonts=[],radii=[],spacing=[],components=[],styles=[],warnings=[],variables=[]
 let inst=0
 for(const pair of rows){
  const n=pair[0]
  for(const c of fills(n))colors.push(c)
  if(n.type==='TEXT'&&n.fontName!==figma.mixed&&n.fontSize!==figma.mixed)fonts.push({family:n.fontName.family,style:n.fontName.style,size:n.fontSize,lineHeight:n.lineHeight===figma.mixed?null:n.lineHeight})
  if(n.type==='COMPONENT'||n.type==='COMPONENT_SET')components.push(component(n))
  if(n.type==='INSTANCE'&&inst++<60){try{const orig=await n.getMainComponentAsync();if(orig)components.push(component(orig))}catch(e){warnings.push('部分实例无法定位到组件库')}}
  if(typeof n.cornerRadius==='number')radii.push(n.cornerRadius)
  if(n.layoutMode&&n.layoutMode!=='NONE')for(const k of ['itemSpacing','paddingTop','paddingRight','paddingBottom','paddingLeft'])if(typeof n[k]==='number')spacing.push(n[k])
 }
 let matched
 if(Array.isArray(a.queries)&&a.queries.length){matched=await search(a.queries.join('|'),80,true);components=matched.results.concat(components);if(matched.truncated)warnings.push('组件搜索已达上限，请改用更具体的名称')}
 try{
  const ps=await figma.getLocalPaintStylesAsync(),ts=await figma.getLocalTextStylesAsync()
  for(const s of ps.slice(0,70))styles.push({name:cut(s.name),type:'PAINT',key:s.key,colors:fills({fills:s.paints})})
  for(const s of ts.slice(0,70))styles.push({name:cut(s.name),type:'TEXT',key:s.key,font:s.fontName,size:s.fontSize,lineHeight:s.lineHeight})
  if(ps.length>70||ts.length>70)warnings.push('仅列出部分本地样式')
 }catch(e){warnings.push('无法加载本地样式')}
 try{
  const vars=await figma.variables.getLocalVariablesAsync()
  for(const v of vars.slice(0,120)){
   if(v.resolvedType!=='COLOR'&&v.resolvedType!=='FLOAT')continue
   const vals={}
   for(const mode in v.valuesByMode){let val=v.valuesByMode[mode];vals[mode]=typeof val==='number'?val:val&&typeof val.r==='number'?hex(val):'alias'}
   variables.push({name:cut(v.name),key:v.key,type:v.resolvedType,values:vals})
  }
 }catch(e){warnings.push('无法加载本地变量')}
 if(rows.length===1800)warnings.push('规范采样达到 1800 个节点，建议指定单个画板')
 return {file:cut(figma.root.name),scope:light(root),sampled:rows.length,colors:unique(colors,x=>x,128),fonts:unique(fonts,x=>JSON.stringify(x),90),spacing:catalog(spacing),radii:catalog(radii),components:unique(components,x=>x.id,150),styles:styles,variables:variables,warnings:unique(warnings,x=>x,12)}
}
function audit(roots,ref){
 const issues=[],counts={},tokens=ref||{},seen=new Set()
 let checked=0,auto=0,truncated=false
 function warn(n,k,detail){
  const id=n.id+'|'+k+'|'+detail;if(seen.has(id))return;seen.add(id)
  counts[k]=(counts[k]||0)+1
  if(issues.length<100)issues.push({id:n.id,name:cut(n.name,80),rule:k,detail:detail})
 }
 for(const root of roots){
  const rows=walk(root,1800,28)
  if(rows.length>=1800)truncated=true
  for(const pair of rows){
   const n=pair[0];checked++
   if(n.type==='INSTANCE'&&tokens.components&&tokens.components.length){
    if(!tokens.components.some(c=>c.name===n.name||c.set===n.name))warn(n,'instance_name','名称未匹配参考组件，请检查是否为重命名实例')
   }
   if(n.type==='TEXT'){
    if(n.hasMissingFont)warn(n,'missing_font','缺少字体')
    if(n.fontName===figma.mixed||n.fontSize===figma.mixed)warn(n,'mixed_text','混合字形，请人工确认')
    else if(tokens.fonts&&tokens.fonts.length&&!tokens.fonts.some(f=>f.family===n.fontName.family&&f.style===n.fontName.style&&f.size===n.fontSize&&(f.lineHeight===null||!f.lineHeight||f.lineHeight.unit===n.lineHeight.unit&&f.lineHeight.value===n.lineHeight.value)))warn(n,'font',n.fontName.family+' '+n.fontName.style+' '+n.fontSize+' 与参考字号、字重或行高不一致')
   }
   if(tokens.colors&&tokens.colors.length)for(const c of fills(n))if(tokens.colors.indexOf(c)<0)warn(n,'fill',c+' 未在参考范围内出现')
   if(typeof n.cornerRadius==='number'&&n.cornerRadius>0&&tokens.radii&&tokens.radii.length&&!tokens.radii.includes(n.cornerRadius))warn(n,'radius',String(n.cornerRadius))
   if(!n.children||n.type==='PAGE')continue
   const active=n.layoutMode==='HORIZONTAL'||n.layoutMode==='VERTICAL'
   const kids=n.children.filter(x=>x.visible!==false)
   if(active){
    auto++
    for(const k of ['itemSpacing','paddingTop','paddingRight','paddingBottom','paddingLeft']){
     const v=n[k];if(v<0)warn(n,'negative_spacing',k+' '+v)
     if(v>0&&tokens.spacing&&tokens.spacing.length&&!tokens.spacing.includes(v))warn(n,'spacing',k+' '+v+' 未在参考中出现')
    }
   }else if(n.type==='FRAME'&&kids.length>=2&&!kids.some(x=>x.rotation)&&kids.every((x,i)=>!i||x.x>=kids[i-1].x+kids[i-1].width-0.1||x.y>=kids[i-1].y+kids[i-1].height-0.1)){
    warn(n,'auto_layout_candidate','连续排列的图层可以考虑自动布局')
   }
   let prev=null
   for(const c of kids){
    if(c.rotation)continue
    if(c.x<-.6||c.y<-.6||c.x+c.width>n.width+.6||c.y+c.height>n.height+.6)warn(c,n.clipsContent?'clipped':'overflow','超出容器 '+cut(n.name,50))
    if(active&&c.layoutPositioning!=='ABSOLUTE'){
     if(prev&&c.x<prev.x+prev.width-.5&&c.y<prev.y+prev.height-.5&&c.x+c.width>prev.x+.5&&c.y+c.height>prev.y+.5)warn(c,'overlap','与上一个自动布局子项重叠')
     prev=c
    }
   }
  }
 }
 return {checked:checked,autoLayoutFrames:auto,reference:ref?{file:ref.file,scope:ref.scope}:null,counts:counts,issueCount:seen.size,issues:issues,truncated:truncated||seen.size>100,notes:ref?['比对指定参考范围内的纯色、文本、间距和圆角。渐变、图标、变量别名和视觉层级请结合截图复核。'].concat(ref.warnings||[]):['缺少参考稿，仅检查布局与字体缺失。']}
}
function nodeByComponent(n,ref){
 if(!n.componentName)return n.componentKey
 const matches=((ref&&ref.components)||[]).filter(c=>c.type==='COMPONENT'&&(c.name===n.componentName||(c.set&&c.set+'/'+c.name===n.componentName)))
 check(matches.length===1,'没有唯一匹配的可用组件，请查询准确的组件名、变体或 key。'+n.componentName)
 check(matches[0].key,'参考组件未发布，请用组件库发布后重试')
 return matches[0].key
}
async function useFont(t){
 let fs=t.characters.length?t.getRangeAllFontNames(0,t.characters.length):[t.fontName]
 for(const f of fs){check(f!==figma.mixed,'请先明确文字字体');await figma.loadFontAsync(f)}
}
function tag(n,x){n.setPluginData('linkRequest',x)}
async function create(a,guard){
 const request=a.requestId
 check(typeof request==='string'&&/^[A-Za-z0-9_.-]{6,80}$/.test(request),'请提供 6 到 80 位稳定请求编号')
 check(Array.isArray(a.frames)&&a.frames.length&&a.frames.length<=8,'每次可新增 1 到 8 张画板')
 const page=figma.currentPage, roots=[],refs=new Map(),allCreated=[],warn=[],scope=a.reference
 let count=0
 function samePage(){guard();check(page.id===figma.currentPage.id,'操作中切换了页面，已停止')}
 const existing=page.children.filter(r=>r.getPluginData('linkRequest')===request)
 if(existing.length){
  check(existing.length===a.frames.length&&existing.every(n=>n.getPluginData('linkFinished')==='yes'),'同编号画板不完整，先核对画布，未重复创建')
  return {alreadyExists:true,frames:existing.map(light),audit:audit(existing,scope)}
 }
 let x=0,y=0;const obstacles=page.children.map(n=>n.absoluteBoundingBox).filter(Boolean)
 if(obstacles.length){
  let edge=obstacles.reduce((a,b)=>a.x+a.width>b.x+b.width?a:b)
  x=Math.ceil(edge.x+edge.width+80);y=Math.round(edge.y)
 }
 function track(n){allCreated.push(n);return n}
 async function cloneLocal(d){
  check(d.sourceId,'缺少副本来源 ID')
  const src=await selected(d.sourceId,false)
  check(src.type==='FRAME'||src.type==='INSTANCE','只能复制当前文件中的画板或实例')
  const changes=d.changes||[];check(Array.isArray(changes)&&changes.length<=80,'副本变更过多')
  const paths=[]
  for(const c of changes){
   let origin=await selected(c.id,false);const path=[]
   while(origin&&origin.id!==src.id){
    check(origin.parent&&origin.parent.type!=='DOCUMENT','修改范围超出副本')
    const id=origin.id;path.unshift(origin.parent.children.findIndex(ch=>ch.id===id));origin=origin.parent
   }
   check(origin&&origin.id===src.id,'修改范围超出副本');paths.push(path)
  }
  samePage()
  const copy=track(src.clone());page.appendChild(copy);copy.locked=false;copy.visible=true
  copy.setPluginData('linkFinished','')
  for(let i=0;i<changes.length;i++){
   const c=changes[i];let target=copy
   for(const ix of paths[i])target=target.children[ix]
   if(typeof c.text==='string'){check(target.type==='TEXT'&&c.text.length<=5000,'请选择正确的文字层');await useFont(target);samePage();target.characters=c.text}
   if(c.fill)target.fills=paint(c.fill)
   if(c.name)target.name=cut(c.name)
  }
  return copy
 }
 async function build(d,p,depth){
  samePage();check(d&&depth<16&&++count<=350,'单次设计限制为 350 个声明节点和 16 层嵌套')
  const type=d.type||'FRAME'
  if(p.id===page.id)check(type==='FRAME'||type==='CLONE','顶层仅支持新建画板或复制现有画板')
  let n
  if(type==='FRAME'){n=track(figma.createFrame());n.fills=[];n.clipsContent=!!d.clip}
  else if(type==='RECT')n=track(figma.createRectangle())
  else if(type==='ELLIPSE')n=track(figma.createEllipse())
  else if(type==='TEXT'){
   const f={family:cut(d.fontFamily||'Inter'),style:cut(d.fontStyle||'Regular')}
   try{await figma.loadFontAsync(f)}catch(e){throw Error('缺少字体 '+f.family+' '+f.style+'，请安装或替换为可用字体。')}
   samePage();n=track(figma.createText());n.fontName=f;n.fontSize=number(d.size,14,1,400)
   if(d.lineHeight)n.lineHeight={unit:'PIXELS',value:number(d.lineHeight,24,1,800)}
   check(typeof d.text==='string'&&d.text.length<=5000,'文字层需要 text，最长 5000 字')
   n.characters=d.text;n.fills=paint(d.color||'#252B3A')
   if(d.alignText)n.textAlignHorizontal=d.alignText
  }else if(type==='INSTANCE'){
   let c
   if(d.componentId){c=await selected(d.componentId,false)}else{
    const k=nodeByComponent(d,scope);check(k,'缺少组件 key 或本文件的组件 ID')
    try{c=await figma.importComponentByKeyAsync(k)}catch(e){throw Error('无法导入组件。请检查组件是否已发布及当前账号的组件库权限。')}
   }
   samePage();check(c.type==='COMPONENT','请选择具体组件变体');n=track(c.createInstance())
   if(d.properties)n.setProperties(d.properties)
   if(scope&&scope.components&&scope.components.length&&!scope.components.some(comp=>comp.key===c.key||comp.name===c.name))warn.push('请核对参考稿外的组件 '+cut(c.name))
  }else if(type==='CLONE'){n=await cloneLocal(d)}
  else throw Error('不支持的图层 '+type)
  samePage();p.appendChild(n)
  if(p.id===page.id){roots.push(n);tag(n,request);n.setPluginData('linkFinished','')}
  if(d.name)n.name=cut(d.name)
  if(d.ref){check(!refs.has(d.ref),'ref 不能重复');refs.set(d.ref,n)}
  if(d.fill)n.fills=paint(d.fill)
  if(d.stroke){n.strokes=paint(d.stroke);n.strokeWeight=number(d.strokeWeight,1,0,40);n.strokeAlign='INSIDE'}
  if(d.radius!==undefined){check('cornerRadius' in n,'节点不支持圆角');n.cornerRadius=number(d.radius,0,0,2000)}
  const auto=d.layout&&d.layout!=='NONE'
  if(auto){
   check(type==='FRAME'&&['VERTICAL','HORIZONTAL'].includes(d.layout),'请在新画板上设置水平或垂直自动布局')
   n.layoutMode=d.layout;n.primaryAxisSizingMode='FIXED';n.counterAxisSizingMode='FIXED'
   n.itemSpacing=number(d.gap,0,0,1024)
   let pad=Array.isArray(d.padding)?d.padding:[d.padding,d.padding,d.padding,d.padding]
   check(pad.length===4,'内边距顺序为上右下左')
   for(let i=0;i<4;i++)n[['paddingTop','paddingRight','paddingBottom','paddingLeft'][i]]=number(pad[i],0,0,2048)
   n.primaryAxisAlignItems=d.align||'MIN';n.counterAxisAlignItems=d.cross||'MIN'
  }
  if(d.width!==undefined||d.height!==undefined||type==='FRAME'){
   const w=number(d.width,type==='FRAME'?375:Math.max(n.width,1),.01,16000)
   const h=number(d.height,type==='FRAME'?100:Math.max(n.height,1),.01,16000)
   n.resize(w,h)
   if(type==='TEXT')n.textAutoResize=d.height?'NONE':'HEIGHT'
  }
  if(p.id!==page.id&&p.layoutMode&&p.layoutMode!=='NONE'){
   if(d.fillWidth)n.layoutSizingHorizontal='FILL'
   if(d.fillHeight)n.layoutSizingVertical='FILL'
  }else if(p.id!==page.id){n.x=number(d.x,0,-16000,16000);n.y=number(d.y,0,-16000,16000)}
  if(d.children!==undefined){
   check(type==='FRAME'&&Array.isArray(d.children),'仅新画板支持 children')
   for(const child of d.children)await build(child,n,depth+1)
  }
  if(auto&&d.hugHeight)n.layoutSizingVertical='HUG'
  return n
 }
 try{
  for(const d of a.frames){const n=await build(d,page,0);n.x=x;n.y=y;x+=Math.ceil(n.width)+72}
  for(const l of a.links||[]){
   samePage();const from=refs.get(l.from),to=refs.get(l.to)
   check(from&&to&&roots.some(r=>r.id===to.id),'原型连线缺少起点或顶层目标 ref')
   await from.setReactionsAsync([{trigger:{type:'ON_CLICK'},actions:[{type:'NODE',destinationId:to.id,navigation:'NAVIGATE',transition:null,preserveScrollPosition:false}]}])
  }
  samePage()
  const report=audit(roots,scope)
  for(const n of roots)n.setPluginData('linkFinished','yes')
  page.selection=roots;figma.viewport.scrollAndZoomIntoView(roots)
  return {frames:roots.map(light),requestId:request,audit:report,warnings:warn}
 }catch(e){
  for(let i=allCreated.length-1;i>=0;i--){try{if(!allCreated[i].removed)allCreated[i].remove()}catch(ignore){}}
  throw e
 }
}
async function runEngine(op,a,guard){
 if(op==='search')return search(cut(a.query,240),number(a.limit,45,1,150),false)
 if(op==='spec')return spec(a)
 if(op==='apply')return create(a,guard)
 const n=await selected(a.id,op==='read')
 if(op==='read'){
  const limit=number(a.limit,120,1,400),rows=walk(n,limit,number(a.depth,4,0,14))
  return {file:cut(figma.root.name),nodes:rows.map(pair=>Object.assign({depth:pair[1]},details(pair[0]))),limited:rows.length===limit}
 }
 if(op==='audit')return {audit:audit([n],a.reference)}
 if(op==='screenshot'){
  const scale=number(a.scale,1,.1,2)
  check(n.type!=='PAGE'&&n.width*n.height*scale*scale<=12000000,'请选择较小的画板或降低 scale')
  const bytes=await n.exportAsync({format:'PNG',constraint:{type:'SCALE',value:scale}})
  check(bytes.length<7400000,'截图过大，请降低 scale')
  return {id:n.id,data:figma.base64Encode(bytes),mimeType:'image/png'}
 }
 throw Error('未知操作')
}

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

// Figma owns the native title bar. The inner close button is handled by ui.html.
var flSize={width:310,height:226},flLastBounds=''
function flPosition(width){
 try{
  var bounds=figma.viewport.bounds,z=figma.viewport.zoom
  if(!(z>0&&bounds.width>0))return null
  return {x:bounds.x+Math.max(0,bounds.width-(width+13)/z),y:bounds.y+13/z}
 }catch(e){return null}
}
function flDock(force){
 try{
  if(typeof figma.ui.reposition!=='function')return
  var v=figma.viewport,z=v.zoom,b=v.bounds,signature=[Math.round(b.width*z),Math.round(b.height*z)].join('/')
  if(!force&&signature===flLastBounds)return
  var pos=flPosition(flSize.width)
  if(pos){figma.ui.reposition(pos.x,pos.y);flLastBounds=signature}
 }catch(e){/* Hosts without positioning support keep their default location. */}
}
function flShowUI(){
 var options={width:flSize.width,height:flSize.height,themeColors:true}
 var pos=flPosition(options.width)
 if(pos)options.position=pos
 figma.showUI(__html__,options)
 flDock(true)
}
function flWindow(m){
 if(m.type==='close'){
  if(m.confirmed===true){
   activeSession=''
   figma.closePlugin()
  }
  return true
 }
 if(m.type==='dock'){flDock(false);return true}
 if(m.type!=='size')return false
 var width=m.small?(m.badge?218:190):310
 var height=m.small?41:Math.min(510,Math.max(126,Math.ceil(Number(m.height)||226)))
 if(width!==flSize.width||height!==flSize.height){
  figma.ui.resize(width,height)
  flSize={width:width,height:height}
  flDock(true)
 }
 return true
}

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
