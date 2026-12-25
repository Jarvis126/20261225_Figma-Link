'use strict'
// Uses only synthetic documents, browser-intercepted fetch and a simulated Figma host.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const {chromium} = require('playwright-core')
const html = fs.readFileSync('plugin/ui.html','utf8').replace('__LOCAL_LINK_SECRET__','test-only')
const src = fs.readFileSync('plugin/code.js','utf8')
const current = {name:'运营活动',parent:'Main',parentName:'SampleKit',key:'Promo',alias:'',originalName:'运营活动'}
const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a7cAAAAASUVORK5CYII='
async function run(browser,duplicate=false){
 const page=await browser.newPage({viewport:{width:760,height:650}})
 const errors=[],queue=[],moves=[],sizes=[]
 let closed=false,releaseJob
 const events=[],results=[]
 page.on('pageerror',e=>errors.push(e.message))
 page.setDefaultTimeout(3500)
 await page.route('**/*',route=>route.abort())
 const tab={id:'2:3',name:'活动设计',type:'PAGE',children:[{type:'SECTION',id:'2:4',name:'新年',children:[]}]}
 const figma={
  currentPage:tab,root:{name:'运营活动',children:[tab]},
  viewport:{bounds:{x:-100,y:-50,width:500,height:350},zoom:2},
  ui:{resize:(w,h)=>sizes.push([w,h]),reposition:(x,y)=>moves.push([x,y]),postMessage(m){queue.push(m);if(m.type==='result')results.push(m)}},
  showUI(){},closePlugin(){closed=true},on(){}
 }
 vm.runInNewContext(src,{figma,__html__:'',console})
 await page.exposeFunction('dispatch',async m=>{events.push(m.type);await figma.ui.onmessage(m);return queue.splice(0)})
 await page.setContent('<style>html,body{margin:0;width:100%;height:100%;background:#111}</style><button style="width:400px;height:600px">画布</button><iframe style="width:310px;height:226px;position:absolute;top:10px;right:10px;border:0" sandbox="allow-scripts"></iframe>')
 await page.evaluate(({html,current,duplicate,image})=>{
  const frame=document.querySelector('iframe')
  window.onmessage=async e=>{
   const payload=e.data.pluginMessage
   if(!payload||e.source!==frame.contentWindow)return
   if(payload.type==='size'){
    frame.style.width=(payload.small?(payload.badge?218:190):310)+'px'
    frame.style.height=(payload.small?41:Math.max(126,Math.min(510,payload.height)))+'px'
   }
   for(const m of await window.dispatch(payload))frame.contentWindow.postMessage({pluginMessage:m},'*')
  }
  function setup(current,duplicate,image){
   const rows=[current,{name:'我的个人中心',originalName:'个人中心',alias:'我的个人中心',key:'Profile',parent:'Main',parentName:'SampleKit'}]
   if(duplicate)rows.push({...current,key:'Dup'})
   const design=(id,target)=>({id,target,name:'活动设计稿',version:'V1.2',frames:['新年','元旦'],previews:1,state:'pending'})
   const designs=[design('promo','Promo'),design('other','Other'),design('pool','')]
   window.historyMock=[]
   let active=false
   window.fetch=async(url,o)=>{
    const path=new URL(url).pathname,m=JSON.parse(o.body)
    window.historyMock.push({path,...m})
    function answer(data){return new Response(JSON.stringify(data))}
    if(path==='/leave')return answer({off:true})
    if(path==='/media')return answer({src:image})
    if(path==='/targets')return answer({current:'2:3',pages:[{id:'2:3',name:'活动设计',sections:[{id:'2:4',name:'新年'}],frames:[{id:'2:5',name:'现有画板'}]}]})
    if(path==='/design'){designs.splice(designs.findIndex(d=>d.id===m.id),1);return answer({ok:true})}
    if(m.bind)active=true
    if(m.close)return answer({closed:true})
    const data={file:current,designs,key:current.key,remote:true,mcp:true}
    if(window.slow==='start'&&path==='/poll'){
     data.job={id:'slow-31',op:'targets',args:{}};window.slow='other'
    }else if(window.slow&&m.busy){
     data.cancelJob=window.slow==='other'?'other-job':m.jobId
    }
    return answer(active?data:{bind:true,files:rows})
   }
  }
  frame.srcdoc='<script>('+setup.toString()+')('+JSON.stringify(current)+','+duplicate+','+JSON.stringify(image)+')<\/script>'+html
 },{html,current,duplicate,image})
 try{
  const f=page.frames()[1],el=s=>f.locator(s),click=s=>el(s).click(),log=()=>f.evaluate(()=>window.historyMock)
  await el('#status').getByText('待关联').waitFor()
  assert.equal((await log())[0].design31,true)
  if(duplicate){
   assert.equal(await el('#choice').isVisible(),false)
   await click('#main')
   assert.ok((await el('#alert').innerText()).includes('粘贴'))
   assert.ok(!(await log()).some(m=>m.bind))
   await el('#link').fill('https://www.figma.com/design/Main/branch/Promo')
  }else{
   assert.equal(await el('#file').innerText(),'SampleKit / 运营活动')
   await click('#alt')
   const names=await el('option').allTextContents()
   assert.ok(names.includes('SampleKit / 我的个人中心 · 个人中心'))
   assert.equal(names.some(n=>n.includes('Promo')||n.includes('Profile')),false)
   await click('#alt')
  }
  await click('#main')
  await el('main.mini').waitFor()
  assert.equal(await el('#badge').innerText(),'1')
  assert.equal((await log()).find(x=>x.bind).selection,!duplicate)
  await page.waitForTimeout(100)
  assert.ok(sizes.some(([w,h])=>w===218&&h===41))
  assert.ok(moves.some(([x,y])=>x===284.5&&y===-43.5))
  await page.mouse.move(20,400,{steps:8})
  await page.mouse.move(690,30)
  await el('#jobs').waitFor()
  await page.waitForTimeout(180)
  await page.mouse.move(20,400,{steps:8})
  await el('main.mini').waitFor()
  await click('#toggle');await page.mouse.move(20,400,{steps:8})
  await el('#jobs').waitFor()
  await page.waitForTimeout(180)
  await click('#close')
  await el('#confirm').waitFor()
  assert.equal(closed,false)
  await click('#alt')
  if(duplicate){
   await click('#alt')
   assert.equal((await log()).some(m=>m.path==='/leave'),false)
   await click('#main')
   await el('#status').getByText('已断开').waitFor()
   assert.equal((await log()).some(m=>m.path==='/leave'),true)
  }else{
   await click('.job button:first-child')
   await el('#preview img[src]').waitFor()
   await click('#back')
   await click('#jobs .link')
   await click('#jobs .job .primary')
   await el('#regions option[value="2:4"]').waitFor({state:'attached'})
   await el('#method').selectOption('right')
   await click('#main')
   await el('#jobs').waitFor()
   await page.waitForTimeout(180)
   const submitted=(await log()).find(m=>m.path==='/design')
   assert.equal(submitted.id,'pool')
   assert.equal(submitted.target,'Promo')
   assert.equal(submitted.node,'2:5')
   assert.equal(submitted.placement,'right')
   // Hold the engine in an actual awaited Figma API call, then cancel it.
   tab.loadAsync=()=>new Promise(resolve=>{releaseJob=resolve})
   await f.evaluate(()=>{window.slow='start';next(0)})
   await f.waitForFunction(()=>window.historyMock.some(m=>m.jobId==='slow-31'))
   assert.ok(releaseJob)
   assert.equal(events.at(-1)==='stop',false)
   await f.evaluate(()=>{window.slow='cancel';next(0)})
   await f.waitForFunction(()=>stopping==='slow-31')
   await f.evaluate(()=>next(0))
   await f.waitForFunction(()=>window.historyMock.filter(m=>m.jobId==='slow-31').length>=3)
   const stopped=events.indexOf('stop')
   assert.ok(stopped>events.indexOf('job'))
   assert.equal(events.slice(stopped).includes('bound'),false)
   assert.equal(events.filter(x=>x==='stop').length,1)
   releaseJob()
   await f.waitForFunction(()=>!job)
   await page.waitForTimeout(100)
   assert.equal(results.find(m=>m.id==='slow-31').ok,false)
   assert.ok(events.slice(stopped).includes('bound'))
   assert.ok(!(await log()).some(m=>m.path==='/result'&&m.id==='slow-31'))
   await click('#close');await click('#main')
   await page.waitForTimeout(100)
   assert.ok((await log()).some(x=>x.close))
   assert.equal(closed,true)
  }
  assert.deepEqual(errors,[])
 }catch(e){
  console.error('plugin31 failed',duplicate,errors,sizes.slice(-5),await page.frames()[1].locator('body').innerText())
  throw e
 }finally{await page.close()}
}
;(async()=>{
 // Keep the opaque sandbox in this process so CDP mouse.move delivers
 // pointerleave to the iframe as the pointer crosses the simulated window.
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome',args:['--no-sandbox','--disable-background-networking','--no-proxy-server','--disable-features=IsolateSandboxedIframes']})
 try{await run(browser);await run(browser,true);console.log('plugin31 passed')}
 finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
