// Build-time only: vendor the pinned CC0 deck into the published site.
const fs=require('node:fs/promises');
const path=require('node:path');
const source='https://raw.githubusercontent.com/letele/playing-cards/865a78eb940c1232e4b21523577c8fca52f694fe/assets/';
const names=[...['S','H','C','D'].flatMap(s=>['A',2,3,4,5,6,7,8,9,10,'J','Q','K'].map(r=>s+'-'+r+'.svg')),'B-1.svg','J-1.svg','J-2.svg'];
(async()=>{
 await fs.mkdir('cards',{recursive:true});
 for(let i=0;i<names.length;i+=6)await Promise.all(names.slice(i,i+6).map(async n=>{
  const response=await fetch(source+n,{signal:AbortSignal.timeout(30000)});
  if(!response.ok)throw Error(n+' HTTP '+response.status);
  const svg=await response.text();
  if(!svg.includes('<svg')||!svg.includes('</svg>')||/<script\\b|<foreignObject\\b|\\bonload\\s*=|(?:href|xlink:href)\\s*=\\s*["'](?:https?:|\\/\\/|javascript:)/i.test(svg))throw Error('Invalid card '+n);
  await fs.writeFile(path.join('cards',n),svg);
 }));
 console.log('Prepared '+names.length+' local SVG cards');
})().catch(e=>{console.error(e);process.exitCode=1;});
