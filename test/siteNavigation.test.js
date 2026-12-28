"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const root=path.join(__dirname,"../publico");
const origin="https://criptopro.example";
const pages=fs.readdirSync(root).filter(f=>f.endsWith(".html"));
function markup(html){return html.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi,"").replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi,"").replace(/<!--[\s\S]*?-->/g,"");}
function ids(html){return [...markup(html).matchAll(/\bid\s*=\s*["']([^"']+)["']/gi)].map(m=>m[1]);}
const source=Object.fromEntries(pages.map(f=>[f,fs.readFileSync(path.join(root,f),"utf8")]));
test("every public HTML page has unique static IDs and existing internal links, labels and fragments",()=>{
 assert.ok(pages.length>=19);
 for(const file of pages){
  const html=source[file],clean=markup(html),keys=ids(html);
  assert.equal(new Set(keys).size,keys.length,file+" duplicate ID");
  for(const m of clean.matchAll(/<label\b[^>]*\bfor\s*=\s*["']([^"']+)["']/gi))assert.ok(keys.includes(m[1]),file+" missing label target "+m[1]);
  const refs=[...clean.matchAll(/<(?:a|link|img|iframe)\b[^>]*?\b(?:href|src)\s*=\s*["']([^"']+)["']/gi),...html.matchAll(/<script\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/gi)];
  for(const m of refs){
   const value=m[1],url=new URL(value,origin+"/"+file);if(url.origin!==origin||url.pathname.startsWith("/api/"))continue;
   const rel=decodeURIComponent(url.pathname.slice(1))||"index.html",target=path.join(root,rel);
   assert.ok(fs.existsSync(target),file+" missing "+value);
   if(url.hash.length>1&&source[rel])assert.ok(ids(source[rel]).includes(decodeURIComponent(url.hash.slice(1))),file+" broken fragment "+value);
  }
 }
});
test("all classic inline and local frontend scripts parse, including the isolated account settings module",()=>{
 for(const file of pages){
  for(const m of source[file].matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)){
   if(/\bsrc\s*=|\btype\s*=\s*["'](?:module|application\/ld\+json|application\/json)["']/i.test(m[1]))continue;
   assert.doesNotThrow(()=>new vm.Script(m[2],{filename:file}));
  }
 }
 for(const js of fs.readdirSync(path.join(root,"js")).filter(f=>f.endsWith(".js"))){
  assert.doesNotThrow(()=>new vm.Script(fs.readFileSync(path.join(root,"js",js),"utf8"),{filename:js}));
 }
});
test("registration and successful payment link to the gated current dashboard, no fabricated testimonials, no HTML cache exceptions",()=>{
 assert.match(source["cadastro.html"],/data\.token\s*\? "\/index\.html"/);
 assert.match(source["pagamento-sucesso.html"],/href="\/index\.html"/);
 assert.doesNotMatch(source["login.html"],/Depoimento de demonstração|substitua por um depoimento real/i);
 const server=fs.readFileSync(path.join(root,"../backend/server.js"),"utf8");
 assert.ok(server.includes('|| /\\.html$/i.test(req.path)'));
});
