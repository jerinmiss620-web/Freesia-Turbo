// Bounded static previews: no cloning active markup, canvas loops, GIFs or
// external SVG references. Copy only the small icon's visual primitives.
const NS="http://www.w3.org/2000/svg";
const TAGS=new Set(["g","path","circle","ellipse","rect","line","polygon","polyline"]);
const ATTRS=new Set(["d","points","x","y","x1","y1","x2","y2","cx","cy","r","rx","ry","width","height","transform","fill","stroke","fill-rule","clip-rule","fill-opacity","stroke-opacity","stroke-width","stroke-linecap","stroke-linejoin","stroke-dasharray","opacity","vector-effect"]);
const noMotion=/^fa-(?:spin(?:-pulse|-reverse)?|pulse|beat(?:-fade)?|bounce|fade|flip|shake|rotate(?:-\d+)?|inverse|stack(?:-\dx)?|fw|\dx)$/;
const color=value=>{
  const s=String(value||"").trim();
  if(s==="none"||s==="currentcolor"||s==="currentColor"||/^#[\da-f]{3,8}$/i.test(s)||/^(?:rgba?\(|color\(srgb\s)[\d.,%/\s]+\)$/i.test(s))return s;
  return "";
};
function rgb(value){
  const s=String(value||"").trim();
  let m=s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i);
  let scale=1;
  if(!m){m=s.match(/^color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/i);scale=255;}
  if(m)return {r:Math.round(Math.min(255,+m[1]*scale)),g:Math.round(Math.min(255,+m[2]*scale)),b:Math.round(Math.min(255,+m[3]*scale)),a:m[4]===undefined?1:Math.min(1,Math.max(0,parseFloat(m[4])/(m[4].endsWith("%")?100:1)))};
  m=s.match(/^#([\da-f]{3,8})$/i);if(!m)return null;
  let h=m[1];if(h.length===3||h.length===4)h=[...h].map(c=>c+c).join("");
  if(h.length!==6&&h.length!==8)return null;
  return {r:parseInt(h.slice(0,2),16),g:parseInt(h.slice(2,4),16),b:parseInt(h.slice(4,6),16),a:h.length===8?parseInt(h.slice(6,8),16)/255:1};
}
const opaque=c=>"rgb("+c.r+", "+c.g+", "+c.b+")";
const lum=c=>.299*c.r+.587*c.g+.114*c.b;
const mix=(a,b,w)=>({r:Math.round(a.r*(1-w)+b.r*w),g:Math.round(a.g*(1-w)+b.g*w),b:Math.round(a.b*(1-w)+b.b*w)});
export function syncDockTheme(root,win){
  if(!root)return;
  // Like the standalone 悬浮寮: use the RGB channels of the current theme,
  // never inherit the tint's translucency. A single short-lived colour probe
  // handles var()/color-mix() and old WebKit without a theme observer.
  const probe=root.ownerDocument.createElement("span");probe.style.cssText="position:absolute;visibility:hidden;pointer-events:none;width:0;height:0";
  root.append(probe);
  const read=name=>{probe.style.color="";probe.style.color="var("+name+", transparent)";return rgb(win.getComputedStyle(probe).color);};
  let fg=read("--SmartThemeBodyColor")||{r:235,g:235,b:235,a:1};
  if(fg.a<.05)fg={r:235,g:235,b:235,a:1};
  let bg=["--SmartThemeBlurTintColor","--SmartThemeChatTintColor","--SmartThemeBotMesBlurTintColor"].map(read).find(c=>c&&c.a>.02);
  if(!bg)bg=lum(fg)>140?{r:30,g:30,b:34}:{r:248,g:248,b:250};
  if(Math.abs(lum(bg)-lum(fg))<60)fg=lum(bg)>150?{r:28,g:28,b:30}:{r:242,g:242,b:247};
  const border=read("--SmartThemeBorderColor"),accent=read("--SmartThemeQuoteColor");
  probe.remove();
  const b=border&&border.a>.05&&Math.abs(lum(mix(bg,border,border.a))-lum(bg))>=14?mix(bg,border,border.a):mix(bg,fg,.22);
  const ac=accent&&accent.a>.05?mix(bg,accent,accent.a):mix(bg,fg,.72);
  for(const [name,value] of Object.entries({"--ft-od-bg":opaque(bg),"--ft-od-fg":opaque(fg),"--ft-od-border":opaque(b),"--ft-od-accent":opaque(ac),"--ft-od-surface":opaque(mix(bg,fg,.07))})){
    if(root.style.getPropertyValue(name)!==value)root.style.setProperty(name,value);
  }
}
const safeGradient=s=>typeof s==="string"&&s.length<=600&&/^(?:linear|radial|conic)-gradient\(/i.test(s)&&!/(?:url|image|var|javascript|attr)\s*\(/i.test(s)?s:"";
const allowedValue=(name,value)=>{
  const s=String(value??"");if(s.length>2200||/[<>]/.test(s)||/url\s*\(/i.test(s))return "";
  if(name==="fill"||name==="stroke")return color(s);
  return /^[\w\d.,\s%+()\-]*$/.test(s)?s:"";
};
function cleanNode(raw,budget,depth=0){
  if(!raw||depth>5||budget.n++>=32||!TAGS.has(raw.tag))return null;
  const attrs={};for(const [name,val] of Object.entries(raw.attrs||{})){
    if(!ATTRS.has(name))continue;const s=allowedValue(name,val);if(!s||budget.bytes+s.length>5500)continue;
    attrs[name]=s;budget.bytes+=s.length;
  }
  const children=[];
  if(raw.tag==="g")for(const ch of Array.isArray(raw.children)?raw.children:[]){const n=cleanNode(ch,budget,depth+1);if(n)children.push(n);if(budget.n>=32)break;}
  return {tag:raw.tag,attrs,children};
}
const safeViewBox=s=>typeof s==="string"&&s.length<=100&&/^[-\d.]+(?:[ ,]+[-\d.]+){3}$/.test(s.trim())?s.trim():"0 0 24 24";
const safeFA=classes=>Array.isArray(classes)?classes.filter(c=>typeof c==="string"&&/^(?:fa[bsrltd]?|fa-[a-z0-9-]+)$/.test(c)&&!noMotion.test(c)).slice(0,5):[];
export function normalizeSkin(raw,{image=false}={}){
  if(!raw||typeof raw!=="object")return null;
  const skin={bg:color(raw.bg)||"",gradient:safeGradient(raw.gradient),fg:color(raw.fg)||"",round:!!raw.round};
  if(raw.kind==="svg"&&Array.isArray(raw.nodes)){
    const budget={n:0,bytes:0},nodes=[];
    for(const v of raw.nodes){const n=cleanNode(v,budget);if(n)nodes.push(n);if(budget.n>=32)break;}
    if(nodes.length)return {...skin,kind:"svg",viewBox:safeViewBox(raw.viewBox),nodes};
  }
  if(raw.kind==="fa"){const classes=safeFA(raw.classes);if(classes.length)return {...skin,kind:"fa",classes};}
  if(image&&raw.kind==="image"&&typeof raw.src==="string"&&raw.src.length<=18000&&/^data:image\/png;base64,[a-zA-Z0-9+/=]+$/.test(raw.src))return {...skin,kind:"image",src:raw.src};
  if(raw.kind==="glyph"&&typeof raw.glyph==="string"&&Array.from(raw.glyph).length<=4)return {...skin,kind:"glyph",glyph:raw.glyph};
  return {...skin,kind:"fallback"};
}
function svgNode(node,win,depth,budget){
  const tag=node.localName;if(depth>5||!TAGS.has(tag)||budget.n++>=32)return null;
  const attrs={};for(const a of node.attributes)if(ATTRS.has(a.name))attrs[a.name]=a.value;
  const cs=win.getComputedStyle(node);
  for(const key of ["fill","stroke","fill-opacity","stroke-opacity","stroke-width","stroke-linecap","stroke-linejoin","fill-rule","stroke-dasharray","opacity"]){
    const v=cs.getPropertyValue(key);if(v)attrs[key]=v;
  }
  const children=[];
  if(tag==="g")for(const child of node.children){const v=svgNode(child,win,depth+1,budget);if(v)children.push(v);if(budget.n>=32)break;}
  return {tag,attrs,children};
}
export function captureOrbSkin(node,win){
  if(!node)return null;
  const cs=win.getComputedStyle(node),rect=node.getBoundingClientRect(),min=Math.min(rect.width||44,rect.height||44);
  const tint=rgb(cs.backgroundColor);
  const base={bg:tint&&tint.a>.02?opaque(tint):"",gradient:safeGradient(cs.backgroundImage),fg:color(cs.color),round:cs.borderTopLeftRadius.includes("%")||parseFloat(cs.borderTopLeftRadius)>=min*.4};
  const svg=node.querySelector("svg");
  if(svg){
    const budget={n:0},nodes=[];
    for(const child of svg.children){const n=svgNode(child,win,0,budget);if(n)nodes.push(n);if(budget.n>=32)break;}
    if(nodes.length)return normalizeSkin({...base,kind:"svg",viewBox:svg.getAttribute("viewBox")||"0 0 24 24",nodes});
  }
  const font=node.matches("i[class*='fa-'],span[class*='fa-']")?node:node.querySelector("i[class*='fa-'],span[class*='fa-']");
  if(font){const classes=safeFA(Array.from(font.classList));if(classes.length)return normalizeSkin({...base,fg:win.getComputedStyle(font).color,kind:"fa",classes});}
  // Capture one tiny local still from an already-loaded image, not the live
  // GIF/video/Canvas or a remote URL. Tainted images fall back gracefully.
  const img=node.tagName==="IMG"?node:node.querySelector("img");
  if(img?.complete&&img.naturalWidth&&img.naturalHeight){
    try{const canvas=node.ownerDocument.createElement("canvas");canvas.width=canvas.height=36;const ctx=canvas.getContext("2d"),ratio=Math.min(36/img.naturalWidth,36/img.naturalHeight),w=img.naturalWidth*ratio,h=img.naturalHeight*ratio;ctx.drawImage(img,(36-w)/2,(36-h)/2,w,h);const skin=normalizeSkin({...base,kind:"image",src:canvas.toDataURL("image/png")},{image:true});if(skin?.kind==="image")return skin;}catch{}
  }
  const glyph=Array.from(Array.from(node.childNodes).filter(n=>n.nodeType===3).map(n=>n.nodeValue).join("").trim());
  if(glyph.length>0&&glyph.length<=4)return normalizeSkin({...base,kind:"glyph",glyph:glyph.join("")});
  return normalizeSkin({...base,kind:"fallback"});
}
export function renderOrbSkin(doc,raw){
  const skin=normalizeSkin(raw,{image:true})||{kind:"fallback"},box=doc.createElement("span");
  box.className="ft-od-skin";box.dataset.round=String(!!skin.round);box.setAttribute("aria-hidden","true");
  if(skin.bg)box.style.backgroundColor=skin.bg;if(skin.gradient)box.style.backgroundImage=skin.gradient;if(skin.fg)box.style.color=skin.fg;
  if(skin.kind==="svg"){
    const svg=doc.createElementNS(NS,"svg");svg.setAttribute("viewBox",skin.viewBox);
    const append=(p,entry)=>{const n=doc.createElementNS(NS,entry.tag);for(const [k,v] of Object.entries(entry.attrs))n.setAttribute(k,v);for(const ch of entry.children)append(n,ch);p.append(n);};
    for(const n of skin.nodes)append(svg,n);box.append(svg);
  }else if(skin.kind==="fa"){const i=doc.createElement("i");i.className=skin.classes.join(" ");box.append(i);}
  else if(skin.kind==="image"){const img=doc.createElement("img");img.src=skin.src;img.alt="";box.append(img);}
  else if(skin.kind==="glyph")box.textContent=skin.glyph;
  else {const i=doc.createElement("i");i.className="fa-solid fa-circle-dot";box.append(i);}
  return box;
}
