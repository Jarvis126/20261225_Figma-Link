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
function docInfo(){return {file:cut(figma.root.name,250),page:cut(figma.currentPage.name,250),selection:figma.currentPage.selection.slice(0,10).map(light)}}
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
 const a=figma.currentPage.selection
 if(allowPage&&!a.length)return figma.currentPage
 check(a.length===1,'请选择一个画板或提供节点 ID');return a[0]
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
