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
const routes=['poker','blackjack','ludo','megaludo','business','catan','tambola','rummy','carrom','sequence','airhockey','foosball','lastcard','pool','mafia','mp'];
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
 assert.equal(dock.length,3);
 const vertical=width>=760 && width>height;
 assert.ok(dock.every(r=>r.w>=40 && r.h>=40 && (vertical?Math.abs(r.x-dock[0].x)<3:Math.abs(r.y-dock[0].y)<3)),'dock wraps or clips');
 await page.locator('#open-settings').click();await page.locator('#settings[open]').waitFor();
 await page.locator('#settings').evaluate(d=>d.close());
 // our own computer player icon must be the one drawn, not the phone's emoji: the font alone has glyphs 1.1em wide with nothing else
 const icon=await page.evaluate(async()=>{const out={};for(const f of ['Nunito','Inter','Cinzel']){await document.fonts.load('700 100px '+f,'\u{1F916}');const c=document.createElement('canvas');c.width=c.height=140;const x=c.getContext('2d');x.font='700 100px '+f+', sans-serif';x.fillText('\u{1F916}',10,110);const at=(a,b)=>Array.from(x.getImageData(a,b,1,1).data.slice(0,3));out[f]=[Math.round(x.measureText('\u{1F916}').width),at(65,53),at(22,55)];}return out;});
 for(const f in icon)assert.deepEqual(icon[f],[110,[248,239,221],[31,26,23]],'computer icon in '+f);
 for(const route of routes){
 await page.evaluate(r=>location.hash=r,route);
 await page.waitForFunction(()=>!document.querySelector('#view').classList.contains('menu'));
 await page.waitForTimeout(150);
 assert.ok(await page.locator('#view').evaluate(e=>e.childElementCount>0),'empty route '+route);
 if(route==='ludo'){
 await page.locator('[data-l="start"]').click();
 await page.locator('.ludo-grid').waitFor();
 const alignment=await page.evaluate(async()=>{
 const root=document.querySelector('#view');
 const seats=LUDO.COLORS.map(c=>({kind:'human',name:c.name}));
 const g=new LudoGame({seats,killRule:false},{update(){},fx(){}});
 const st=g.st;
 const max={x:0,y:0,count:0};
 const measure=(pi,ti,r,c)=>{
 const node=root.querySelector('.token[data-p="'+pi+'"][data-t="'+ti+'"]');
 const cell=root.querySelector('.ludo-grid .lc[style="grid-area:'+(r+1)+'/'+(c+1)+'"]');
 if(!cell)throw Error('Missing square '+r+','+c);
 const a=node.getBoundingClientRect(),b=cell.getBoundingClientRect();
 const dx=Math.abs(a.x+a.width/2-b.x-b.width/2),dy=Math.abs(a.y+a.height/2-b.y-b.height/2);if((dx>1||dy>1)&&(max.bad=max.bad||[]).length<8)max.bad.push({p:pi,r,c,dx:+dx.toFixed(1),dy:+dy.toFixed(1),cell:[+b.x.toFixed(1),+b.y.toFixed(1),+b.width.toFixed(1),+b.height.toFixed(1)],tok:[+a.x.toFixed(1),+a.y.toFixed(1),+a.width.toFixed(1)]});max.x=Math.max(max.x,dx);
 max.y=Math.max(max.y,dy);
 max.count++;
 };
 // Disable transitions only for deterministic geometry measurement.
 root.querySelectorAll('.token').forEach(n=>{n.style.transition='none';});
 for(let pi=0;pi<4;pi++){
 for(let t=0;t<52;t++){
 st.players.forEach(p=>p.tokens.forEach(tk=>{tk.t=-1;tk.h=-1;}));
 st.players[pi].tokens[0]={t,h:-1};
 LudoView.update(root,st,{me:-1});
 const [r,c]=LUDO.TRACK[LUDO.trackCell(pi,t)];
 measure(pi,0,r,c);
 }
 for(let h=0;h<5;h++){
 st.players[pi].tokens[0]={t:50,h};
 LudoView.update(root,st,{me:-1});
 const [r,c]=LUDO.COLORS[pi].home(h);
 measure(pi,0,r,c);
 }
 }
 return max;
 });
 assert.equal(alignment.count,228);
 assert.ok(alignment.x<=1.5&&alignment.y<=1.5,'Ludo token alignment error '+JSON.stringify(alignment));
 console.log('LUDO ALIGNMENT',engine,width,height,JSON.stringify(alignment));
 }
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
