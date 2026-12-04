const { chromium, webkit } = require('playwright');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname,'..');
const mime = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
const server = http.createServer((req,res)=>{
 const f=path.resolve(root,'.'+new URL(req.url,'http://localhost').pathname.replace(/\/$/,'/index.html'));
 if(!f.startsWith(root+path.sep)){res.writeHead(403).end();return;}
 fs.readFile(f,(err,data)=>{if(err){res.writeHead(404).end();return;}res.writeHead(200,{'Content-Type':mime[path.extname(f)]||'application/octet-stream'}).end(data);});
});
const routes=['poker','blackjack','ludo','business','catan','tambola','rummy','carrom','sequence','mp'];
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const url='http://127.0.0.1:'+server.address().port+'/';
 const failures=[];
 for(const [engine,launcher] of [['chromium',chromium],['webkit',webkit]]){
 const browser=await launcher.launch({headless:true});
 try{
 for(const [width,height] of [[390,844],[844,390],[768,1024],[1024,768],[1440,900]]){
 const page=await browser.newPage({viewport:{width,height}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 try{
 await page.goto(url);await page.locator('.arcade-dock').waitFor();
 const dock=await page.locator('.arcade-dock').evaluate(el=>Array.from(el.children).map(e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height};}));
 assert.equal(dock.length,4);
 const vertical=width>=760 && width>height;
 assert.ok(dock.every(r=>r.w>=40 && r.h>=40 && (vertical?Math.abs(r.x-dock[0].x)<3:Math.abs(r.y-dock[0].y)<3)),'dock wraps or clips');
 const cards=await page.evaluate(async()=>{
 const ranks=[14,2,3,4,5,6,7,8,9,10,11,12,13], suits=['♠','♥','♣','♦'];
 const holder=document.createElement('div');
 holder.innerHTML=suits.flatMap(s=>ranks.map(r=>UI.card({r,s},null,'md'))).join('')+UI.card(null,null,'md');
 const imgs=[...holder.querySelectorAll('img.traditional-card')];
 await Promise.all(imgs.map(i=>i.decode()));
 return imgs.map(i=>({src:i.getAttribute('src'),width:i.naturalWidth}));
 });
 assert.equal(cards.length,53);
 assert.equal(new Set(cards.map(c=>c.src)).size,53);
 assert.ok(cards.every(c=>c.width>0));
 for(const suit of ['S','H','C','D'])assert.ok(cards.some(c=>c.src==='cards/'+suit+'-J.svg'));
 await page.locator('#open-settings').click();await page.locator('#settings[open]').waitFor();
 await page.locator('#settings').evaluate(d=>d.close());
 await page.locator('.arcade-search').fill('Ludo');
 assert.equal(await page.locator('.arcade-game-card:visible').count(),1);
 await page.locator('.arcade-search').fill('');
 for(const route of routes){
 await page.evaluate(r=>location.hash=r,route);
 await page.waitForFunction(()=>!document.querySelector('#view').classList.contains('menu'));
 await page.waitForTimeout(150);
 assert.ok(await page.locator('#view').evaluate(e=>e.childElementCount>0),'empty route '+route);
 await page.evaluate(()=>location.hash='');
 await page.locator('.arcade-dock').waitFor();
 }
 assert.deepEqual(errors,[]);
 console.log('PASS',engine,width,height);
 }catch(e){failures.push(engine+' '+width+'x'+height+': '+e.message+'; runtime errors: '+errors.join('; '));}
 finally{await page.close();}
 }
 }finally{await browser.close();}
 }
 if(failures.length)throw Error(failures.join('\n'));
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.close());
