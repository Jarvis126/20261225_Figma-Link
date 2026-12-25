from pathlib import Path
import tempfile,subprocess as sp,os,time,json,base64,shutil,ssl,hashlib,urllib.request
exe=str(Path('build/personal/linux-amd64').resolve())
def wait(check):
 for i in range(100):
  if check():return
  time.sleep(.08)
 raise AssertionError('timeout')
def test():
 with tempfile.TemporaryDirectory(prefix='fl31-') as td:
  base=Path(td);dev=base/'dev';mac=base/'mac';r=base/'res'
  for d in [dev,mac]:d.mkdir()
  shutil.copytree('build/personal/Figma Link 3.app/Contents/Resources/Plugin',r/'Plugin')
  pairdir=mac/'Library/Application Support/EXMini-Codex-v3';pairdir.mkdir(parents=True)
  client=pairdir/'mac-identity.pem'
  sp.run(['openssl','req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:P-256','-keyout',str(client),'-nodes','-days','2','-out',str(base/'public'),' -subj'.strip(),'/CN=mock-device','-addext','extendedKeyUsage=serverAuth'],stderr=sp.DEVNULL,check=True)
  pem=(base/'public').read_text()
  client.write_text(pem+client.read_text());client.chmod(0o600)
  pin=lambda raw:base64.urlsafe_b64encode(hashlib.sha256(raw).digest()).decode().rstrip('=')
  pk=pin(ssl.PEM_cert_to_DER_cert(pem))
  env=lambda d:dict(PATH=os.environ['PATH'],HOME=str(d),LINK_TEST_RESOURCES=str(r))
  def ctl(*args):return sp.check_output([exe,*args],env=env(dev))
  new=lambda home,mode:sp.Popen([exe,mode],stdin=sp.PIPE,stdout=sp.PIPE,env=env(home))
  def stop(p):
   if p is not None and p.poll()==None:p.terminate();p.wait(4)
  app=mcp=None
  try:
   if os.environ.get('FIGMA_LINK_BIND'):
    bind=os.environ['FIGMA_LINK_BIND']
    sp.check_output([exe,'pair'],env={**env(dev),'FIGMA_LINK_BIND':bind})
   else:ctl('pair')
   devroot=dev/'.figma-link';(devroot/'ticket.json').unlink()
   addr=(devroot/'listen.json').read_text()
   cert=base64.b64decode(json.loads((devroot/'tls.json').read_text())['Cert'])
   ctl('revoke')
   time.sleep(.25)
   (devroot/'listen.json').write_text(addr);(devroot/'desktop-trust.json').write_text(json.dumps(pk))
   (r/'profile.json').write_text(json.dumps(dict(Addr=json.loads(addr),Pin=pin(cert),Device=pk)))
   mcp=new(dev,'mcp')
   wait(lambda:(devroot/'hub.sock').exists())
   app=new(mac,'personal')
   webpage=mac/'.figma-link/personal-url.json'
   wait(webpage.exists)
   url,key=json.loads(webpage.read_text()).split('/#')
   def request(path,body={}):
    host=url
    headers={'Content-Type':'application/json','Origin':url}
    headers['X-Link-Session']=key
    req=urllib.request.Request(host+path,data=json.dumps(body).encode(),headers=headers)
    return json.load(urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req,timeout=4))
   wait(lambda:request('/state')['mcp'])

   docs=mac/'Library/Application Support/Figma Link/Plugin3'
   old=docs.parent/'Plugin';old.mkdir()
   (old/'manifest.json').write_text(json.dumps(dict(id='1692308567015280701',name='Figma Link 2.0')))
   (old/'ui.html').write_text('old ui')
   (old/'code.js').write_text('old code')
   def browser(phase):
    sp.run(['node','tests/personal.cjs',phase],env={**env(mac),'NODE_PATH':os.environ.get('NODE_PATH',''),'CHROME_BIN':os.environ.get('CHROME_BIN',''),'MAC':str(mac),'DEV':str(dev)},check=True,timeout=115)
   browser('full')
   assert (docs.parent/'Plugin-2.0-backup/ui.html').read_text()=='old ui' and (docs/'code.js').read_bytes()==(old/'code.js').read_bytes()
   request('/quit');app.wait(4)
   app=new(mac,'personal')
   wait(webpage.exists)
   url,key=json.loads(webpage.read_text()).split('/#')
   wait(lambda:request('/state')['mcp'])
   browser('persistence')
   example='examples/minimal.json'
   queued=json.loads(ctl('design',example))
   key_id=queued['id']
   assert queued['queued'] and not queued['directEligible']
   wait(lambda:any(t['id']==key_id and t['state']=='pending' for t in request('/state')['designs']))
   wait(lambda:json.loads(ctl('status'))['data']['designWaiting']==0)
   replay=json.loads(ctl('design',example))
   assert replay['duplicate'] and replay['delivered']
   print('PASS CLI example queued, delivered, still pending and deduplicated')
   request('/quit');app.wait(4)
   print('PASS TLS and automatic configuration, upgrade backup, restart')
  finally:
   stop(mcp);stop(app);ctl('revoke');time.sleep(.3)
test()
