import { readdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
const paths = (await readdir("dist", { recursive: true, withFileTypes: true }))
  .filter((p) => p.isFile() && p.name !== "sw.js")
  .map((p) => p.parentPath.replace(/^dist/, "") + "/" + p.name);
await writeFile(
  "dist/sw.js",
  `
const cacheName='tsuzuri-${randomUUID()}';
self.addEventListener('install', e=>e.waitUntil(caches.open(cacheName).then(c=>c.addAll(${JSON.stringify(paths)}))));
self.addEventListener('activate', e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('tsuzuri-')&&k!==cacheName).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch', e=>{
 if(e.request.method!=='GET'||new URL(e.request.url).origin!==self.location.origin)return;
 e.respondWith(caches.open(cacheName).then(async c=>(await c.match(e.request,{ignoreVary:true})) || (e.request.mode==='navigate' && await c.match('/index.html')) || fetch(e.request)));
});`,
);
