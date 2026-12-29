import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const bin = process.env.CHROME_BIN;
assert.ok(bin, "Set CHROME_BIN to the installed Chromium/Chrome executable");
const server = createServer(async (req,res) => {
  const routes = {"/":"tests/fixtures/thirdparty-panel-effects-browser.html","/modules/thirdparty-panel-effects.js":"modules/thirdparty-panel-effects.js","/modules/theme-effects.js":"modules/theme-effects.js"};
  const path = routes[req.url];
  if (!path) { res.writeHead(404);res.end();return; }
  res.writeHead(200,{"Content-Type":path.endsWith(".js")?"text/javascript":"text/html"});
  res.end(await readFile(resolve(root,path)));
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
try {
  const url="http://127.0.0.1:"+server.address().port+"/";
  const browser=spawn(bin,["--headless=new","--no-sandbox","--disable-dev-shm-usage","--disable-gpu","--dump-dom","--virtual-time-budget=5000",url],{stdio:["ignore","pipe","pipe"]});
  let stdout="",stderr="";
  browser.stdout.on("data",d=>stdout+=d);browser.stderr.on("data",d=>stderr+=d);
  const timeout=setTimeout(()=>browser.kill("SIGKILL"),90000);
  const status=await new Promise((r,j)=>{browser.once("error",j);browser.once("close",r);});
  clearTimeout(timeout);
  const result=stdout.match(/<div id="result" data-ft-result="([^"]+)">([^<]*)/);
  assert.equal(status,0,stderr.slice(-1500));
  assert.ok(result, "Chromium did not report fixture result");
  assert.equal(result[1],"PASS",result[2]);
  console.log(result[2]);
} finally { server.close(); }
