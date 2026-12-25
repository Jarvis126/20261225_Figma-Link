// This fixture loads the real UI inline. It contacts no running application or network service.
'use strict'
const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
const fs=require('node:fs'), path=require('node:path')
const read=name=>fs.readFileSync(path.join(__dirname,'../bridge/personal/ui',name),'utf8')
const script=['icons.js','files.js','tasks.js','ui.js'].map(read).join('\n')
const html='<!DOCTYPE html><html><head><meta charset="utf-8"><style>'+['base.css','desktop.css','files.css','tasks.css'].map(read).join('\n')+'</style></head><body><div id="app"></div><div id="layer"></div><div id="toast" hidden></div><div id="down" hidden>连接中断</div><script>'+script+'</script></body></html>'
const state={files:[],groups:[],tasks:[],theme:'auto',boot:true,notify:true,ready:true,remote:true,mcp:true}
async function main(){
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome',args:['--no-sandbox','--disable-background-networking','--no-proxy-server','--disable-dev-shm-usage']})
 const errors=[],requests=[]
 try{
  async function init(native,available=true){
   const p=await browser.newPage({viewport:{width:1060,height:690},locale:'zh-CN'})
   p.on('pageerror',e=>errors.push(e.message))
   p.on('request',r=>requests.push(r.url()))
   await p.route('**/*',route=>route.abort())
   p.setDefaultTimeout(1800)
   await p.clock.install()
   await p.evaluate(({native,available,state})=>{
    if(native){window.__FL_DESKTOP__=true;window.__FL_TICKET__='mock-ticket'}
    window.calls=[];window.http=[]
    window.attach=()=>{window.webkit={messageHandlers:{figmaLink:{postMessage(raw){
     if(typeof raw!=='string')throw Error('Expected JSON string')
     const m=JSON.parse(raw)
     if(m.ticket!=='mock-ticket'||!Number.isSafeInteger(m.id)||m.id<=0||!/^[a-z]+$/.test(m.route)||typeof m.data!=='object')throw Error('Bad message')
     window.calls.push(m)
    }}}}}
    if(available)window.attach()
    window.fetch=async (url,init)=>{
     window.http.push({url,method:init.method,body:init.body,session:init.headers['X-Link-Session']})
     return {ok:true,json:async()=>state}
    }
   },{native,available,state})
   await p.setContent(html)
   return p
  }
  const answer=(p,id,value,error='')=>p.evaluate(({id,value,error})=>window.flReceive(id,value,error),{id,value,error})
  const calls=p=>p.evaluate(()=>window.calls)
  const click=(p,a)=>p.locator('[data-a="'+a+'"]').first().click()
  const none=async p=>{
   assert.deepEqual(await p.evaluate(()=>window.http),[])
   assert.equal(p.url(),'about:blank')
  }
  const p=await init(true)
  assert.deepEqual(await calls(p),[{id:1,route:'state',data:{},ticket:'mock-ticket'}])
  await p.evaluate(()=>{window.goNative('files');window.goNative('connect')})
  await p.clock.fastForward(2100)
  assert.equal((await calls(p)).length,1)
  await answer(p,1,state)
  await p.getByRole('heading',{name:'连接管理'}).waitFor()
  assert.match(await p.locator('.settingsPage').innerText(),/3\.1\.0（310）/)
  assert.match(await p.locator('.settingsPage').innerText(),/随附版本 3\.1\.0/)
  await click(p,'retry')
  assert.equal((await calls(p)).at(-1).route,'retry')
  await answer(p,2,null,'检测请求失败')
  assert.equal(await p.locator('#toast').innerText(),'检测请求失败')
  await click(p,'retry')
  await answer(p,3,state)
  assert.equal(await p.locator('#toast').innerText(),'已发起连接检测')
  await p.evaluate(()=>window.goNative('add'))
  const link='https://www.figma.com/design/Sample/Test'
  await p.fill('#links',link)
  await click(p,'save')
  assert.deepEqual((await calls(p)).at(-1),{id:4,route:'add',data:{links:link,group:''},ticket:'mock-ticket'})
  await answer(p,4,{...state,files:[{key:'Sample',name:'测试文件',group:'',access:'待连接',updated:1}]})
  await p.getByText('测试文件',{exact:true}).waitFor()
  await answer(p,4,state)
  await answer(p,88,state)
  assert.equal(await p.getByText('测试文件',{exact:true}).count(),1)
  await p.evaluate(()=>{
   let a=document.createElement('a');a.href='#navigated';document.body.appendChild(a);a.click()
   let form=document.createElement('form');document.body.appendChild(form);form.requestSubmit()
  })
  await p.waitForTimeout(30)
  await none(p)
  await p.close()
  console.log('PASS native launch, deferred menu, versions, action, error recovery, stale replies, navigation blocked')
  const q=await init(true,false)
  await q.locator('#down:visible').waitFor()
  await none(q);await q.evaluate(()=>window.attach())
  await q.clock.fastForward(2000)
  assert.equal((await calls(q)).length,1)
  const id=(await calls(q))[0].id
  await q.clock.fastForward(12000)
  await q.clock.fastForward(2000)
  assert.equal((await calls(q)).length,2)
  await answer(q,id,state)
  assert.equal(await q.locator('#app').innerHTML(),'')
  await answer(q,(await calls(q)).at(-1).id,state)
  await q.getByRole('heading',{name:'我的文件'}).waitFor()
  assert.equal(await q.locator('#down').isHidden(),true)
  await none(q);await q.close()
  console.log('PASS missing handler, deadline and retry with no HTTP fallback')
  const w=await init(false)
  await w.getByRole('heading',{name:'我的文件'}).waitFor()
  assert.deepEqual(await w.evaluate(()=>window.http),[{url:'/state',method:'POST',body:'{}',session:''}])
  assert.deepEqual(await calls(w),[])
  assert.deepEqual(errors,[]);assert.deepEqual(requests,[])
  console.log('PASS browser HTTP compatibility and zero real network requests')
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
