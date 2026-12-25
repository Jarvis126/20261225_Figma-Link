'use strict'
const {chromium}=require('playwright-core'),assert=require('assert/strict'),fs=require('fs'),cp=require('child_process'),path=require('path'),vm=require('vm')
const root=process.env.MAC+'/Library/Application Support/Figma Link/Plugin3/'
const src=fs.readFileSync(root+'code.js','utf8'),ui=fs.readFileSync(root+'ui.html','utf8')
const bin=path.resolve('build/personal/linux-amd64')
const url=JSON.parse(fs.readFileSync(process.env.MAC+'/.figma-link/personal-url.json','utf8'))
const testPNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a7cAAAAASUVORK5CYII='
const errors=[]
const wait=ms=>new Promise(r=>setTimeout(r,ms))
const watch=p=>{p.setDefaultTimeout(8000);p.on('pageerror',e=>{errors.push(e.message);console.log(e.message)})}
async function setup(head,browser){
 let count=0,last
 class N{
  constructor(type,name){
   this.type=type;this.id='1:'+(++count);this.name=name||type;this.x=0;this.y=0;this.width=100;this.height=60;this.layoutMode='NONE';this.fills=[];this.visible=true;this.store={};
   if(['PAGE','DOCUMENT','FRAME','INSTANCE','COMPONENT'].includes(type))this.children=[]
  }
  drop(){if(this.parent){this.parent.children=this.parent.children.filter(n=>n!==this);this.parent=null}}
  appendChild(n){n.drop();n.parent=this;this.children.push(n);return n}
  remove(){this.drop();this.removed=true}
  resize(w,h){this.width=w;this.height=h}
  get absoluteBoundingBox(){return {x:this.x,y:this.y,width:this.width,height:this.height}}
  getPluginData(k){return this.store[k]||''}
  setPluginData(k,v){this.store[k]=v}
  clone(){const c=new N(this.type,this.name);Object.assign(c,{width:this.width,height:this.height,characters:this.characters,fontName:this.fontName,fontSize:this.fontSize,lineHeight:this.lineHeight});for(const child of this.children||[])c.appendChild(child.clone());return c}
  getRangeAllFontNames(){return [{family:'Inter',style:'Regular'}]}
  async loadAsync(){}
  async setReactionsAsync(a){this.reactions=a}
  async exportAsync(){return new Uint8Array(Buffer.from(testPNG,'base64'))}
  createInstance(){const i=new N('INSTANCE','Button');i.main=this;return i}
  async getMainComponentAsync(){return this.main}
 }
 const root=new N('DOCUMENT',head),p=root.appendChild(new N('PAGE','Home')),frame=p.appendChild(new N('FRAME','Style Reference'));p.selection=[frame]
 frame.fills=[{type:'SOLID',color:{r:0,g:1,b:0}}];frame.layoutMode='VERTICAL';frame.itemSpacing=8
 const msg=frame.appendChild(new N('TEXT','Label'));msg.characters='untouched';msg.fontName={family:'Inter',style:'Regular'};msg.fontSize=14;msg.lineHeight={unit:'PIXELS',value:22}
 const comp=root.appendChild(new N('PAGE','Components')).appendChild(new N('COMPONENT','Button'));comp.key='key-1'
 const search=(n,id)=>n.id===id?n:(n.children||[]).map(x=>search(x,id)).find(Boolean)
 const mock={root,currentPage:p,viewport:{scrollAndZoomIntoView(){}},on(){},ui:{resize(){},postMessage(m){last=m}},showUI(){},clientStorage:{setAsync:async()=>{}},getLocalPaintStylesAsync:async()=>[],getLocalTextStylesAsync:async()=>[],variables:{getLocalVariablesAsync:async()=>[]},getNodeByIdAsync:async id=>search(root,id),base64Encode:b=>Buffer.from(b).toString('base64'),loadFontAsync:async()=>{},importComponentByKeyAsync:async k=>{assert.equal(k,comp.key);return comp},mixed:Symbol()}
 for(const n of ['Frame','Text','Rectangle','Ellipse'])mock['create'+n]=()=>p.appendChild(new N(n.toUpperCase()))
 return attach(mock,browser,'https://www.figma.com/design/'+head+'/doc',{frame,p,msg})
}
async function attach(mock,browser,link,refs={}){
 let last
 mock.ui.postMessage=m=>{last=m}
 vm.runInNewContext(src,{figma:mock,__html__:'',console})
 const page=await browser.newPage({viewport:{width:410,height:510}});watch(page)
 await page.exposeFunction('host',async m=>{
  last=null;await mock.ui.onmessage(m);return last
 })
 await page.setContent('<iframe style="width:320px;height:410px" sandbox="allow-scripts"></iframe>')
 await page.evaluate(ui=>{
  const iframe=document.querySelector('iframe')
  window.onmessage=async e=>{let r=await window.host(e.data.pluginMessage);if(r)iframe.contentWindow.postMessage({relay:r},'*')}
  iframe.srcdoc='<script>addEventListener("message",e=>{if(e.data.relay)window.dispatchEvent(new MessageEvent("message",{data:{pluginMessage:e.data.relay}}))})<\/script>'+ui
 },ui)
 const uiFrame=page.frameLocator('iframe')
 await uiFrame.getByText('待关联',{exact:true}).waitFor()
 if(await uiFrame.locator('#bind').isHidden())await uiFrame.locator('#alt').click()
 await uiFrame.locator('#link').fill(link)
 await uiFrame.locator('#main').click()
 await uiFrame.getByText('已连接',{exact:true}).waitFor()
 return {page,uiFrame,...refs}
}
let ns=0
async function rpc(name,args={},bad=false){
 const c=cp.spawn(bin,['mcp'],{env:{HOME:process.env.DEV,PATH:'/usr/bin:/bin'},stdio:['pipe','pipe','inherit']})
 const lines=require('readline').createInterface({input:c.stdout})[Symbol.asyncIterator]()
 c.stdin.write(JSON.stringify({jsonrpc:'2.0',id:++ns,method:'tools/call',params:{name:'figma_'+name,arguments:args}})+'\n')
 try{
  let r=JSON.parse((await lines.next()).value).result
  if(bad){assert(r.isError);return r.content[0].text}
  if(r.isError)throw Error(name+' '+r.content[0].text)
  return name==='screenshot'?r.content[0].data:JSON.parse(r.content[0].text)
 }finally{c.kill()}
}
async function main(){
 const b=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome',args:['--no-sandbox','--disable-background-networking','--no-proxy-server','--disable-dev-shm-usage']})
 try{
 const page=await b.newPage({viewport:{width:1060,height:680},locale:'zh-CN'});watch(page)
 const shot=async name=>page.screenshot({path:'build/personal/'+name+'.png'})
 const c=async a=>{await page.locator('button[data-a="'+a+'"]:visible').first().click();for(let i=0;i<100&&await page.evaluate(()=>locked);i++)await wait(25)}
 const see=s=>page.getByText(s,{exact:false}).filter({visible:true}).first().waitFor()
 await page.goto(url)
 if(process.argv[2]==='persistence'){
  await see('我的文件');await see('Target')
  assert.equal(await page.evaluate('s.files.find(f=>f.key==="Target").off'),true)
  assert.equal(await page.evaluate('s.notify'),false)
  assert.equal(await page.evaluate('s.boot'),false)
  assert.equal(await page.evaluate('s.files.find(f=>f.key==="Target").star'),true)
  await c('go:tasks');await c('design-tab:records');await see('修改指定图层');console.log('PASS Mac state persists, no phantom connections');return
 }
 await see('连接这台 Mac');await shot('start');await c('next');await c('local');await page.locator('.dialog summary').click();await c('upgrade');await c('confirmUpgrade');await c('finish')
 await c('group');await page.fill('#group','个人项目');await c('savegroup');await c('add')
 await page.fill('#links','https://figma.com.example.com/design/invalid');await c('save');await see('请核对 Figma 文件或分支链接')
 await page.fill('#links','https://www.figma.com/design/Target/待办?node-id=1-3\nhttps://figma.com/design/Target/test\nhttps://www.figma.com/design/Source/规范');await c('save')
 assert.equal(await page.evaluate('s.files.length'),2)
 await c('star:Target');await c('go:settings');await c('toggle:boot');await c('toggle:notify');await c('go:files')
 console.log('PASS first use, bad link rejection, deduplication, directory, preferences')
 const dst=await setup('Target',b),ref=await setup('Source',b)
 await see('本地已连接');await wait(2100);await shot('files')
 assert(await dst.uiFrame.locator('section').isHidden())
 console.log('PASS plugin UIs with isolated Figma doubles, actual local HTTP transport')
 let state=await rpc('status');assert(state.personalMac);assert.equal(state.sessions.length,2)
 const session='https://www.figma.com/design/Target/name?node-id=1-3'
 const read=await rpc('read',{session});assert(read.revision);assert.equal(read.nodes[0].id,dst.frame.id)
 let plan={session,referenceSession:'file:Source',referenceId:ref.frame.id,requestId:'create-001',frames:[{type:'FRAME',layout:'VERTICAL',name:'New frame',fill:'#FF3300',width:375,height:812}]}
 const applied=await rpc('apply',plan);assert.equal(applied.frames.length,1);assert.equal(applied.audit.reference.file,'Source')
 assert((await rpc('apply',plan)).alreadyExists);assert.equal(dst.p.children.length,2)
 assert.equal(await rpc('screenshot',{session}),testPNG)
 assert.equal((await rpc('audit',{session})).audit.reference,null)
 console.log('PASS MCP URL routing, explicit source, no implicit reference, writes, deduplication, screenshot and audit')
 let edit={session,mode:'edit',revision:read.revision,layer:dst.msg.id,changes:{text:'first change'},requestId:'edit-001'}
 let result=await rpc('edit',edit);assert.equal(dst.msg.characters,'first change')
 dst.frame.name='new original';dst.msg.characters='manual change'
 edit.revision=result.revision;edit.changes.text='new copy';edit.requestId='edit-002'
 const copied=await rpc('edit',edit)
 assert(copied.conflict);assert.equal(dst.msg.characters,'manual change');assert.equal(dst.p.children[2].children[0].characters,'new copy')
 assert(dst.p.children[2].name.includes('new original'))
 console.log('PASS edit, conflict copy from latest, original preserved')
 edit.revision=(await rpc('read',{session})).revision
 edit.mode='delete';edit.requestId='delete-1';delete edit.changes
 const denied=rpc('edit',{...edit,approved:true},true)
 await see('删除图层需确认');await shot('approval');await c('answer:cancel');assert((await denied).includes('取消'));assert(!dst.msg.removed)
 edit.requestId='delete-2'
 const approved=rpc('edit',edit)
 await see('删除图层需确认');await c('answer:approve');assert((await approved).deleted);assert(dst.msg.removed)
 console.log('PASS risk confirmation is Mac-only, cancel / approve')
 const incoming={requestId:'import-310',name:'从任务中心导入',series:'demoDesign',version:'V1.0',session:'file:Target',id:'1:2',frames:[{type:'FRAME',name:'新画板',width:360,height:480,fill:'#EEEEEE'}],previews:['data:image/png;base64,'+testPNG]}
 const queued=await rpc('design',incoming)
 assert(queued.queued)
 await page.waitForFunction(()=>s.designs.find(j=>j.id==='import-310')?.state==='pending')
 const prior=dst.p.children.length
 assert.equal(prior,3)
 await c('go:tasks');await c('design-tab:pending');await shot('pending31')
 await c('design-import:import-310')
 await c('design-submit:import-310')
 await page.waitForFunction(()=>['done','error'].includes(s.designs.find(j=>j.id==='import-310')?.state))
 const job=await page.evaluate(()=>s.designs.find(j=>j.id==='import-310'))
 assert.equal(job.state,'done',job.error)
 assert.equal(job.shots,1,job.error)
 assert.equal(dst.p.children.length,prior+1)
 assert((await rpc('design',incoming)).duplicate)
 await c('design-tab:done');await shot('completed31')
 console.log('PASS 3.1 pending design via MCP, relay, Mac UI, plugin script and PNG callback')
 const direct={...incoming,mode:'direct',requestId:'direct-310',name:'明确指定位置'}
 const sent=await rpc('design',direct)
 assert(sent.directEligible)
 await page.waitForFunction(()=>s.designs.find(j=>j.id==='direct-310')?.state==='done',null,{timeout:15000})
 assert.equal(dst.p.children.length,prior+2)
 console.log('PASS explicit direct, target fixed, 2nd version, relay acknowledgement')
 await c('go:files');await c('detail:Source');await c('remove:Source');await c('confirm:remove:Source')
 await c('detail:Target');await c('disconnect:Target');await c('confirm:disconnect:Target')
 await see('已断开');await dst.uiFrame.getByText('已断开',{exact:true}).waitFor()
 assert((await rpc('read',{session},true)).includes('断开'))
 await wait(1600);assert.equal(await page.evaluate('s.files.length'),1)
 assert.equal(errors.length,0);console.log('PASS removal / disconnect blocks live plugin & MCP reads')
 }finally{await b.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
