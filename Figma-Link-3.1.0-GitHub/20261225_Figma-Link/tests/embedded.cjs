// Go supplies the embedded document and every response. Only WK's transport
// is substituted, and stdout is reserved for messages to the parent process.
'use strict'
const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
const input=require('node:readline').createInterface({input:process.stdin})
const lines=input[Symbol.asyncIterator]()
async function receive(){
 const {value,done}=await lines.next()
 assert.ok(!done,'Go bridge closed before replying')
 return JSON.parse(value)
}
async function main(){
 const {html}=await receive()
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome',
  args:['--no-sandbox','--disable-background-networking','--no-proxy-server','--disable-dev-shm-usage']})
 const errors=[]
 try{
  const page=await browser.newPage({viewport:{width:1060,height:690},locale:'zh-CN',offline:true})
  page.setDefaultTimeout(4000)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
  page.on('request',r=>errors.push('Network request '+r.url()))
  await page.route('**/*',route=>route.abort())
  let queue=Promise.resolve()
  await page.exposeFunction('sendToGo',raw=>{
   queue=queue.then(async()=>{
    assert.equal(typeof raw,'string')
    process.stdout.write(raw+'\n')
    const script=await receive()
    await page.evaluate(script)
   }).catch(e=>errors.push(e.message))
  })
  await page.evaluate(()=>{
   window.webkit={messageHandlers:{figmaLink:{postMessage(raw){window.sendToGo(raw)}}}}
  })
  await page.setContent(html)
  const heading=name=>page.getByRole('heading',{name,exact:true}).waitFor()
  const menu=key=>page.evaluate(k=>window.goNative(k),key)
  const click=key=>page.locator('[data-a="'+key+'"]').click()
  await heading('连接这台 Mac')
  assert.match(await page.locator('head meta[http-equiv="Content-Security-Policy"]').getAttribute('content'),/connect-src 'none'/)
  await click('finish')
  await heading('我的文件')
  await menu('add')
  await page.fill('#links','https://www.figma.com/design/EmbeddedTest/本地窗口测试?node-id=1-3')
  await click('save')
  await page.getByText('本地窗口测试',{exact:true}).waitFor()
  assert.ok(await page.locator('#down').isHidden())
  if(process.env.FL_SCREENSHOT)await page.screenshot({path:process.env.FL_SCREENSHOT})
  await menu('connect')
  await heading('连接管理')
  await menu('quit')
  await heading('退出 Figma Link？')
  await click('confirm:quit')
  await page.getByText('Figma Link 已退出',{exact:true}).waitFor()
  await queue
  assert.equal(page.url(),'about:blank')
  assert.deepEqual(errors,[])
 }catch(e){
  if(errors.length)console.error(errors)
  throw e
 }finally{
  await browser.close()
 }
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{input.close();process.stdin.destroy()})
