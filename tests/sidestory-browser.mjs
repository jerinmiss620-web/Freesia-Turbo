import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve, join } from "node:path";
import { tmpdir } from "node:os";

const root=resolve(dirname(fileURLToPath(import.meta.url)),".."),bin=process.env.CHROME_BIN;
assert.ok(bin,"Set CHROME_BIN to the installed Chromium/Chrome executable");
const server=createServer(async(req,res)=>{
  const routes={"/modules/sidestory-deletion.js":"modules/sidestory-deletion.js","/":"tests/fixtures/sidestory-browser.html","/modules/sidestory-reader.js":"modules/sidestory-reader.js","/modules/sidestory-parser.js":"modules/sidestory-parser.js","/modules/sidestory-isolation.js":"modules/sidestory-isolation.js","/style.css":"style.css"};
  const path=routes[req.url];
  if(!path){res.writeHead(404);res.end();return;}
  res.writeHead(200,{"Content-Type":path.endsWith(".js")?"text/javascript":path.endsWith(".css")?"text/css":"text/html"});
  res.end(await readFile(resolve(root,path)));
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const profile=await mkdtemp(join(tmpdir(),"ft-sidestory-chrome-"));
const delay=ms=>new Promise(r=>setTimeout(r,ms));
let browser,ws,stderr="",browserError;
try{
  const url="http://127.0.0.1:"+server.address().port+"/",mobile=process.env.CHROME_MOBILE==="1";
  // Real elapsed time: virtual time + dump-dom may stop a page with sandboxed
  // subframes before its asynchronous, time-sliced index has finished.
  browser=spawn(bin,["--headless=new","--no-sandbox","--disable-dev-shm-usage","--disable-gpu","--remote-debugging-port=0","--user-data-dir="+profile,mobile?"about:blank":url],{stdio:["ignore","ignore","pipe"]});
  browser.stderr.on("data",d=>stderr+=d);
  browser.once("error",e=>browserError=e);
  let port;
  for(let i=0;i<150&&!port;i++){if(browserError)throw browserError;try{port=Number((await readFile(join(profile,"DevToolsActivePort"),"utf8")).split("\n")[0]);}catch{}if(!port)await delay(100);}
  assert.ok(port,"Chrome did not start CDP: "+stderr.slice(-1000));
  let target;
  for(let i=0;i<100&&!target;i++){try{const targets=await (await fetch("http://127.0.0.1:"+port+"/json/list")).json();target=targets.find(t=>t.type==="page"&&t.url===(mobile?"about:blank":url));}catch{}if(!target)await delay(100);}
  assert.ok(target?.webSocketDebuggerUrl,"No fixture target");
  ws=new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r,j)=>{ws.addEventListener("open",r,{once:true});ws.addEventListener("error",j,{once:true});});
  let id=0;const waits=new Map(),errors=[];
  ws.addEventListener("message",e=>{const m=JSON.parse(e.data);if(m.id&&waits.has(m.id)){const cb=waits.get(m.id);waits.delete(m.id);m.error?cb.reject(Error(JSON.stringify(m.error))):cb.resolve(m.result);}else if(m.method==="Runtime.exceptionThrown")errors.push(m.params?.exceptionDetails?.exception?.description||m.params?.exceptionDetails?.text);});
  const send=(method,params={})=>new Promise((resolve,reject)=>{const key=++id;waits.set(key,{resolve,reject});ws.send(JSON.stringify({id:key,method,params}));});
  await send("Runtime.enable");
  if(mobile){
    await send("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await send("Page.navigate",{url});
  }
  let result=null;
  for(let i=0;i<300;i++){
    const r=await send("Runtime.evaluate",{expression:"(() => ({state:document.getElementById('result')?.dataset.ftResult,text:document.getElementById('result')?.textContent,progress:document.querySelector('[data-sr=progress]')?.textContent,ready:document.readyState,width:innerWidth}))()",returnByValue:true});
    result=r.result?.value;
    if(result?.state&&result.state!=="WAIT")break;
    await delay(100);
  }
  assert.equal(result?.state,"PASS",JSON.stringify({result,errors,stderr:stderr.slice(-600)}));
  if(mobile)assert.equal(result.width,390,"mobile fixture did not use the requested viewport");
  console.log(result.text);
}finally{
  try{ws?.close();}catch{}
  if(browser&&!browser.killed){browser.kill("SIGTERM");await Promise.race([new Promise(r=>browser.once("close",r)),delay(1500)]);}
  server.close();await rm(profile,{recursive:true,force:true}).catch(()=>{});
}
