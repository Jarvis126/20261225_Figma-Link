'use strict'
const {chromium}=require('playwright-core')
const fs=require('fs'), assert=require('assert/strict'),vm=require('node:vm')
const base='Figma Link 3.app/Contents/Resources/Plugin/'
const entry=name=>fs.readFileSync('build/personal/'+base+name,'utf8')
const html=entry('ui.html').replace('__LOCAL_LINK_SECRET__','fake_for_testing_only_12'),src=entry('code.js')
async function probe(browser,mode){
 const page=await browser.newPage({viewport:{width:410,height:440},colorScheme:'dark'});const errors=[];page.on('pageerror',e=>errors.push(e.message))
 const figma={root:{name:'个人待办'},currentPage:{name:'移动端布局'},ui:{resize(){},postMessage(m){queue.push(m)}},showUI(){},on(){}}
 if(mode==='badName')Object.defineProperty(figma.root,'name',{get(){throw Error('name unavailable')}})
 const queue=[]
 vm.runInNewContext(src,{figma,__html__:'',console})
 await page.exposeFunction('dispatch',async m=>{await figma.ui.onmessage(m);return queue.splice(0)})
 await page.setContent('<iframe sandbox="allow-scripts" width="340" height="418"></iframe>')
 await page.evaluate(({mode,html})=>{
   const frame=document.querySelector('iframe')
   window.received=0
   window.onmessage=async e=>{
    if(e.source!==frame.contentWindow||!e.data.pluginMessage)return
    const messages=await window.dispatch(e.data.pluginMessage)
    for(const m of messages){
     window.received++
     if(mode==='lost'||(mode==='firstSkipped'&&window.received===1))continue
     if(mode==='wrong'){frame.contentWindow.postMessage({pluginMessage:{...m,channel:'not-our-session'}},'*');continue}
     frame.contentWindow.postMessage(['parent','macDown','firstSkipped'].includes(mode)?{pluginMessage:m}:{relay:m,mode},'*')
    }
   }
   if(mode==='duplicate')html='<script>window.duplicate=true</script>'+html
   if(mode==='macDown')html='<script>window.unavailable=true</script>'+html
   frame.srcdoc='<script>window.calls=0;window.fetch=async()=>{window.calls++;if(window.unavailable)throw new Error("Failed to fetch");return new Response(JSON.stringify({bind:true,files:[{key:"TestFile",name:"个人待办"}].concat(window.duplicate?[{key:"TestFile2",name:"个人待办"}]:[])}))};window.addEventListener("message",e=>{if(!e.data.relay)return;const data={pluginMessage:e.data.relay};if(e.data.mode==="self")window.postMessage(data,"*");else window.dispatchEvent(new MessageEvent("message",{data}))})<\/script>'+html
 },{mode,html})
 await page.waitForTimeout(mode==='firstSkipped'?1800:['lost','null','self'].includes(mode)?5100:900)
 const f=page.frames()[1]
 if(mode==='lost'){
  assert.equal(await f.locator('#status').innerText(),'等待 Figma 回应');const before=await page.evaluate(()=>window.received)
  await f.locator('#main').click()
  await page.waitForTimeout(120)
  assert.ok(await page.evaluate(()=>window.received)>before,'manual retry must send ready immediately')
 }
 const out=await f.evaluate(()=>({status:document.querySelector('#status').innerText,file:document.querySelector('#file').innerText,macCalls:window.calls}))
 console.log(mode,JSON.stringify({...out,metadataSent:await page.evaluate(()=>window.received),errors}))
 assert.deepEqual(errors,[])
 if(mode==='duplicate')assert.equal(await f.locator('#choice').inputValue(),'')
 if(mode==='null'&&out.status==='待关联')assert.equal(await f.locator('#choice').inputValue(),'https://www.figma.com/design/TestFile')
 if(process.env.FL_SCREEN && mode==='null')await page.screenshot({path:'build/personal/plugin-boot.png'})
 await page.close();return out
}
;(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome',args:['--no-sandbox','--disable-background-networking','--no-proxy-server']})
 try{
 const modes=process.argv.slice(2);if(!modes.length)modes.push('null','self','parent','macDown','lost','firstSkipped','wrong','badName','duplicate')
 const data=await Promise.all(modes.map(m=>probe(browser,m)))
 for(let i=0;i<modes.length;i++){
  if(modes[i]==='lost'||modes[i]==='wrong'){assert.equal(data[i].macCalls,0);continue}
  if(modes[i]==='badName'){assert.equal(data[i].status,'文件信息不可用');continue}
  if(modes[i]==='macDown'){assert.equal(data[i].status,'连接异常');continue}
  assert.equal(data[i].status,'待关联',modes[i]+' currently shows '+data[i].status)
  assert.equal(data[i].file,'个人待办')
 }
 }finally{await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1})
