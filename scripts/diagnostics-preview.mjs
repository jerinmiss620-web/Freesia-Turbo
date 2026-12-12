import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
const root=new URL("../",import.meta.url);
const server=createServer(async(req,res)=>{
  const path=new URL(req.url,"http://localhost").pathname;
  if(!/^\/(?:modules\/tle-[\w-]+\.js|tests\/preview\.html)$/.test(path)){res.writeHead(404);res.end();return;}
  try {res.setHeader("Content-Type",path.endsWith(".html")?"text/html; charset=utf-8":"text/javascript; charset=utf-8");res.end(await readFile(new URL(path.slice(1),root)));}
  catch {res.writeHead(404);res.end();}
});
server.listen(0,"127.0.0.1",()=>console.log(`http://127.0.0.1:${server.address().port}/tests/preview.html`));
