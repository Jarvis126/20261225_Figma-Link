'use strict'
// UI contract test. No real application, file, bridge, OAuth credentials, or network.
const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const load=files=>files.map(name=>fs.readFileSync(path.join(__dirname,'../bridge/personal/ui',name),'utf8')).join('\n')
const rawHTML=process.env.MAC31_BUNDLE?fs.readFileSync(path.join(__dirname,'../bridge/personal/index.html'),'utf8'):'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>'+load(['base.css','desktop.css','files.css','tasks.css'])+'</style><body><div id="app"></div><div id="layer"></div><div id="toast" hidden></div><div id="down" hidden></div><script>'+load(['icons.js','files.js','tasks.js','ui.js'])+'</script>'
const policy=fs.readFileSync(path.join(__dirname,'../bridge/personal_messages.go'),'utf8').match(/<meta http-equiv="Content-Security-Policy"[^>]*>/)[0]
const html=rawHTML.replace('<meta charset="utf-8">','<head><meta charset="utf-8">'+policy)
async function main(){
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome',args:['--no-sandbox','--disable-background-networking','--no-proxy-server','--disable-dev-shm-usage']})
 try{
  const p=await browser.newPage({viewport:{width:1000,height:695},locale:'zh-CN'})
  const errors=[],requests=[]
  p.on('pageerror',e=>{errors.push(e.message);console.error(e)})
  p.on('request',r=>requests.push(r.url()))
  await p.route('**/*',route=>route.abort())
  p.setDefaultTimeout(2300)
  await p.evaluate(()=>{
   const image=document.createElement('canvas')
   image.width=1280;image.height=680
   const ctx=image.getContext('2d')
   ctx.fillStyle='white';ctx.fillRect(0,0,1280,680)
   ctx.fillStyle='#2861ee';ctx.fillRect(225,230,830,220)
   ctx.fillStyle='white';ctx.font='56px sans-serif';ctx.fillText('交互预览 · 点击查看第二张',300,360)
   const src=image.toDataURL()
   window.__FL_DESKTOP__=true;window.__FL_TICKET__='test'
   const files=[
    ['base','示例设计库','','本地已连接'],['a','运营活动','base','本地已连接'],
    ['b','个人中心','base','待连接'],['c','移动端和 iPad 适配','base','等待重连'],
    ['d','过程稿','base','已断开'],['extra','个人待办','','云端可读'],
    ['other','<img src="forbidden">','','待连接']
   ].map(([key,name,parent,access],i)=>({key,name,originalName:name,parent,access,managed:key!=='b',updated:1798070400-i,off:key==='d',page:'页面一'}))
   const design={id:'project',name:'页面导航 · 新设计',version:'V1.2',series:'nav',created:1798070400,frames:['首页','详情'],state:'pending',previews:2,shots:0,target:'',interactive:true}
   const designs=[design,{...design,id:'fixed',name:'首页更新',series:'home',target:'a',node:'3:5',page:'首页',section:'活动'},
    {...design,id:'previous',version:'V1.1',star:true},
    {...design,id:'done',series:'published',name:'个人中心',target:'a',node:'3:5',page:'运营活动',state:'done',shots:2,canPlay:true,results:[{id:'4:5',name:'首页'}]},
    {...design,id:'failed',series:'failed',name:'设置页面',target:'a',node:'3:5',state:'error',fault:'unknown',error:'未收到回执'}]
   window.fixture={files,groups:['工作文件'],designs,tasks:[{Name:'修改指定图层',ID:'task',Done:true,Stage:'完成',Key:'base'}],theme:'auto',ready:true,remote:true,mcp:true,cloud:true,storage:{pending:1024,source:4096,logs:512,preview:2048,days:[30,90,90],removable:[4096,2048,512]}}
   window.calls=[]
   window.webkit={messageHandlers:{figmaLink:{postMessage(raw){
    const {route,data,id,ticket}=JSON.parse(raw)
    if(ticket!=='test')throw Error('invalid ticket')
    window.calls.push({route,data})
    const f=files.find(x=>x.key===data.key)
    const d=designs.find(x=>x.id===data.id)
    let reply=window.fixture,delay=0
    if(route==='alias'){f.alias=data.alias;f.name=f.alias||f.originalName}
    if(route==='star')f.star=!f.star
    if(route==='media')reply={src,hotspots:[{x:.18,y:.34,width:.64,height:.32,to:1},{x:-1,y:0,width:1,height:1,to:3}]}
    if(route==='targets'){
     delay=data.key==='base'?120:0
     reply={current:'1:1',pages:[{id:'1:1',name:data.key==='base'?'旧页面':'活动页面',sections:[{id:'1:2',name:'运营分区'}],frames:[{id:'1:3',name:'落地页'}]}]}
    }
    if(route==='storage'&&data.action==='policy')reply.storage.days=data.days
    if(route==='design'){
     if(data.action==='star')d.star=!d.star
     if(data.action==='copy')designs.unshift({...d,id:'copy',version:d.version+' · 副本',state:'pending',target:'',node:''})
     if(data.action==='start'){d.state='running';d.target=data.target;d.node=data.node;d.progress=25}
     if(data.action==='delete')designs.splice(designs.indexOf(d),1)
    }
    setTimeout(()=>window.flReceive(id,structuredClone(reply),''),delay)
   }}}}
  })
  await p.setContent(html)
  const l=selector=>p.locator(selector)
  const click=key=>l('[data-a="'+key+'"]').first().click()
  const last=route=>p.evaluate(route=>window.calls.filter(x=>x.route===route).at(-1)?.data,route)
  const snap=async key=>{if(process.env.MAC31_SHOTS)await p.screenshot({path:path.join(process.env.MAC31_SHOTS,'mac31-'+key+'.png')})}
  const resize=async(width,height)=>{await p.setViewportSize({width,height});await p.waitForTimeout(45)}
  const fits=async selector=>assert.deepEqual(await l(selector).evaluateAll(els=>els.filter(n=>n.clientWidth&&n.scrollWidth>n.clientWidth+2).map(n=>[n.className,n.clientWidth,n.scrollWidth])),[])
  await l('.filerow').first().waitFor()
  await snap('files')
  assert.equal(await l('.filetable .child').count(),4)
  assert.equal(await l('.filetable img').count(),0)
  await click('fold:base');assert.equal(await l('.filetable .child').count(),0)
  await p.fill('#search','活动')
  assert.equal(await l('.filename').count(),1)
  assert.match(await l('.filename').innerText(),/示例设计库/)
  await p.fill('#search','');await click('fold:base')
  await click('more:a');await click('alias:a');await p.fill('#alias','夏季活动');await click('saveAlias:a')
  await l('.filename').filter({hasText:'夏季活动'}).waitFor()
  assert.deepEqual(await last('alias'),{key:'a',alias:'夏季活动'})
  await click('connect:b');assert.deepEqual(await last('connect'),{key:'b'})
  await click('visit:a');assert.deepEqual(await last('visit'),{key:'a',node:''})
  await click('detail:d');await l('.dialog').waitFor()
  await l('.dialog [data-a="connect:d"]').click();assert.deepEqual(await last('connect'),{key:'d'})
  await click('more:a');await click('disconnect:a');await click('close');assert.equal(await last('disconnect'),undefined)
  await click('detail:base');await click('branches:base')
  assert.deepEqual(await last('branches'),{key:'base'})
  await click('close');await click('detail:b');await click('adopt:b');await click('close')
  assert.deepEqual(await last('adopt'),{key:'b'})
  await click('grid');await fits('.filebody,.file-cards,.filerow')
  await click('list')
  for(const w of [862,740,536,375]){await resize(w,510);await fits('.filebody,.filerow,.toolbar')}
  await resize(1000,695)
  console.log('PASS branches, aliases, actions, escaping, responsive file list and grid')
  await click('go:tasks');await l('.media-stage img').waitFor()
  await snap('tasks')
  assert.equal(await l('.design-card').count(),2)
  await click('design-play:project')
  assert.equal(await l('.media-hotspot').count(),1)
  await l('.media-hotspot').click();await l('.dialog [data-index="1"]').waitFor()
  await l('.dialog .media-image').waitFor();await click('close')
  await click('design-versions:project');await click('design-version:previous')
  await l('[data-id="previous"]').waitFor()
  await click('design-star:previous');assert.deepEqual(await last('design'),{id:'previous',action:'star'})
  await click('design-select:fixed');await click('design-import:fixed')
  assert.equal(await l('#destination').isDisabled(),true)
  assert.equal(await l('#branch').inputValue(),'a')
  assert.equal(await l('#targetPage').count(),0);await click('close')
  await click('design-select:project');await click('design-import:project')
  await p.selectOption('#destination','base');await p.selectOption('#branch','a')
  await p.waitForTimeout(160)
  assert.match(await l('#targetPage').innerText(),/活动页面/)
  assert.equal(await l('.dialog .primary').isDisabled(),true)
  await p.selectOption('#targetPage','1:1')
  await l('#placement').waitFor()
  await p.selectOption('#placement','right')
  assert.equal(await l('.dialog .primary').isDisabled(),true)
  await p.selectOption('#nearFrame','1:3')
  await p.selectOption('#placement','point');await p.selectOption('#targetSection','new')
  await p.fill('#sectionName','新分区');await p.fill('#pointX','-40');await p.fill('#pointY','30')
  await snap('import')
  await click('design-submit:project')
  await l('.design-progress').waitFor()
  assert.deepEqual(await last('design'),{action:'start',id:'project',target:'a',page:'活动页面',node:'1:1',section:'新分区',placement:'point',x:-40,y:30})
  await p.evaluate(()=>{window.fixture.designs[0].state='done';return sync()})
  await l('.design-tabs .active').filter({hasText:'已完成'}).waitFor()
  console.log('PASS media hotspots, versions, locked targets, lookup races, explicit page and coordinates, import state transitions')
  await click('design-tab:pending');await l('[data-a="design-select:previous"]').waitFor()
  await click('design-select:previous');await click('design-versions:previous');await click('design-version:project')
  await l('.design-tabs .active').filter({hasText:'已完成'}).waitFor()
  await click('design-select:done');await click('design-swap:done');await l('[data-kind="shot"]').waitFor()
  await click('design-locate:done');await click('play:a:4:5')
  assert.deepEqual(await last('visit'),{key:'a',node:'4:5',play:true})
  await click('design-more:done');await click('design-replace:done');await click('design-submit:done')
  await l('.dialog h2').filter({hasText:'确认覆盖'}).waitFor()
  assert.equal((await last('design')).action,'start')
  await click('design-confirm:done:replace')
  assert.deepEqual(await last('design'),{id:'done',action:'replace',target:'a',node:'3:5',confirmed:true})
  await click('design-copy:done');await l('#destination').waitFor()
  assert.equal(await l('#destination').inputValue(),'')
  await click('close')
  await click('design-more:copy');await click('design-delete:copy');await click('design-confirm:copy:delete')
  await click('design-tab:error');await click('design-issue:failed');await click('design-check:failed')
  assert.deepEqual(await last('design'),{id:'failed',action:'check'})
  await p.evaluate(()=>{Object.assign(window.fixture.designs.find(d=>d.id==='failed'),{fault:'component',error:'组件不可用'});return sync()})
  await click('design-issue:failed');await click('design-import:failed');await click('design-submit:failed')
  assert.deepEqual(await last('design'),{id:'failed',action:'start',target:'a',node:'3:5'})
  for(const [fault,action] of [['space','expand'],['fallback','fallback'],['partial','check'],['shot','shots']]){
   await p.evaluate(fault=>{Object.assign(window.fixture.designs.find(d=>d.id==='failed'),{fault,state:fault==='shot'?'done':'error',error:'测试异常'});return sync()},fault)
   await click('design-issue:failed')
   await l('.dialog [data-a="design-'+action+':failed"]').click()
   if(['expand','fallback'].includes(action)){
    assert.notEqual((await last('design')).action,action)
    await click('design-confirm:failed:'+action)
    assert.equal((await last('design')).confirmed,true)
   }
   assert.equal((await last('design')).action,action)
  }
  await click('design-tab:records');await l('.taskdetail').waitFor()
  await p.evaluate(()=>window.goNative('add'));await p.fill('#links','尚未提交的输入')
  await p.evaluate(()=>{window.fixture.review={id:'review',name:'已关联文件',action:'删除图层',node:'1:2',layer:'1:3',layerName:'旧图层'};return sync()})
  await l('#layer.suspended').waitFor({state:'attached'})
  await l('[data-a="answer:cancel"]').waitFor()
  await p.evaluate(()=>{delete window.fixture.review;return sync()})
  assert.equal(await l('#links').inputValue(),'尚未提交的输入')
  await click('close')
  await click('design-tab:pending')
  for(const w of [900,800,740,536,375]){await resize(w,510);await fits('.task-center,.design-detail,.design-list .design-card');if(w===536)await snap('small')}
  await resize(1000,695)
  console.log('PASS re-import, overwrite confirmation, cleanup, prototype link, unknown outcome, legacy records')
  await click('go:settings');await l('.setting.version').waitFor()
  await snap('settings')
  assert.match(await l('.setting.version').innerText(),/3.1.0（310）/)
  await click('go:storage')
  await p.selectOption('[data-policy="0"]','0')
  assert.deepEqual(await last('storage'),{action:'policy',days:[0,90,90]})
  await click('design-cleanup')
  assert.equal(await l('#estimate').innerText(),'2 KB')
  await l('[data-clean="source"]').check()
  assert.equal(await l('#estimate').innerText(),'6 KB')
  await click('design-clean')
  assert.deepEqual(await last('storage'),{action:'clean',confirmed:true,source:true,preview:true,logs:false})
  await p.emulateMedia({colorScheme:'dark'});await snap('storage')
  assert.deepEqual(errors,[]);assert.deepEqual(requests,[])
  console.log('PASS preferences, retention, storage preview and scoped confirmation, zero external requests')
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
