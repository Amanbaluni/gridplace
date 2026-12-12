import * as L from "../src/utils/layout.js";
import * as A from "../src/utils/arrangements.js";
import { planTiles } from "../src/utils/tileDrawing.js";
import { locateArt } from "../src/utils/artLocation.js";
import { isValidArt } from "../src/utils/artValidation.js";
import { planAdditions } from "../src/utils/artDuplicates.js";
import { parseBoardFile, createBoardFile } from "../src/services/boardFile.js";

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("  FAIL:", m); } };
function rng(seed){ let t=seed; return ()=>{ t=(t+0x6d2b79f5)>>>0; let r=Math.imul(t^(t>>>15),1|t); r=(r+Math.imul(r^(r>>>7),61|r))^r; return ((r^(r>>>14))>>>0)/4294967296; }; }
const mkArts = (n, seed=1) => { const r = rng(seed); return Array.from({length:n},(_,i)=>({_id:"a"+i,name:"Art "+i,tx:100+i,ty:100,px:0,py:0,width:20+Math.floor(r()*400),height:20+Math.floor(r()*400)})); };
const EPS=1e-6;
function check(label, rects, arts, W){
  // rects: Map id -> fractions of board (x,y,w,h), x,w fractions of W
  let overlaps=0, outside=0, aspectBad=0, used=0;
  const list=[...rects.entries()].map(([id,r])=>({id,x:r.x*W,y:r.y,w:r.w*W,h:r.h}));
  for(const b of list){
    if(b.x<-EPS||b.y<-EPS||b.x+b.w>W+EPS||b.y+b.h>1+EPS) outside++;
    used+=b.w*b.h;
    const a=arts.find(x=>x._id===b.id); if(a && Math.abs(b.w/b.h-a.width/a.height)/(a.width/a.height)>0.02) aspectBad++;
  }
  for(let i=0;i<list.length;i++)for(let j=i+1;j<list.length;j++){const p=list[i],q=list[j]; if(p.x<q.x+q.w-EPS&&q.x<p.x+p.w-EPS&&p.y<q.y+q.h-EPS&&q.y<p.y+p.h-EPS)overlaps++;}
  const missing=arts.filter(a=>!rects.has(a._id)).length;
  const cover=used/(W*1);
  console.log(`${label}: n=${arts.length} overlaps=${overlaps} outside=${outside} aspectBad=${aspectBad} missing=${missing} coverage=${(cover*100).toFixed(1)}%`);
  ok(overlaps===0,label+" overlaps"); ok(outside===0,label+" outside"); ok(aspectBad===0,label+" aspect"); ok(missing===0,label+" missing");
  return cover;
}

console.log("== arrangements ==");
for (const ratio of [16/9, 9/19.5, 1, 4/3]) {
  for (const n of [1,2,3,7,25,100,300]) {
    const arts=mkArts(n,n);
    for (const mode of ["grid","sorted","collage"]) {
      const t0=performance.now();
      const r=A.arrange(mode,arts,ratio,3,"name");
      const dt=performance.now()-t0;
      const c=check(`${mode} r=${ratio.toFixed(2)}`,r,arts,ratio);
      if(dt>150) console.log(`   slow: ${mode} n=${n} ${dt.toFixed(0)}ms`);
    }
  }
}

console.log("== free layout reconcile (add one by one) ==");
for (const ratio of [16/9, 9/19.5]) {
  L.setBoardRatio(ratio);
  const arts=mkArts(60,7); let tree=null; let t0=performance.now(); let worst=0;
  for(let i=0;i<arts.length;i++){ const s=performance.now(); tree=L.reconcile(tree,arts.slice(0,i+1)); worst=Math.max(worst,performance.now()-s);
    const rects=L.computeRects(tree); if(rects.size!==i+1){ ok(false,"reconcile lost art at "+i); break; } }
  console.log(`one-by-one total ${(performance.now()-t0).toFixed(0)}ms worst add ${worst.toFixed(0)}ms`);
  // fitRect inside cells -> verify no overlaps of real art rectangles
  const cells=L.computeRects(tree); const out=new Map();
  for(const a of arts){ const r=L.fitRect(cells.get(a._id),a.width/a.height); out.set(a._id,r); }
  const cov=check(`free(add one-by-one) r=${ratio.toFixed(2)}`,out,arts,ratio);
}
console.log("== free layout bulk add of 150 ==");
{ L.setBoardRatio(16/9); const arts=mkArts(150,11); const s=performance.now(); const tree=L.reconcile(null,arts); console.log(`bulk 150: ${(performance.now()-s).toFixed(0)}ms`);
  const cells=L.computeRects(tree); const out=new Map(); for(const a of arts){const c=cells.get(a._id); if(c) out.set(a._id,L.fitRect(c,a.width/a.height));}
  check("free bulk",out,arts,16/9); }

console.log("== drag / resize fuzz ==");
{ L.setBoardRatio(16/9); const arts=mkArts(40,5); let tree=L.reconcile(null,arts); const r=rng(99); let bad=0, nulls=0, slow=0, worst=0;
  for(let k=0;k<300;k++){
    const a=arts[Math.floor(r()*arts.length)];
    const s=performance.now();
    let res;
    if(r()<0.6) res=L.moveLeafSmart(tree,a._id,{u:r(),v:r()},0.02); else { const cell=L.computeRects(tree).get(a._id); res=L.resizeLeafSmart(tree,a._id,cell.w*(0.5+r()*1.5),cell.h*(0.5+r()*1.5),0.02); }
    const dt=performance.now()-s; worst=Math.max(worst,dt); if(dt>16) slow++;
    if(res.tree===tree) nulls++;
    tree=res.tree;
    const cells=L.computeRects(tree); const boxes=[...cells.values()].map(c=>({x:c.x*16/9,y:c.y,w:c.w*16/9,h:c.h}));
    let ov=0; for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++){const p=boxes[i],q=boxes[j]; if(p.x<q.x+q.w-EPS&&q.x<p.x+p.w-EPS&&p.y<q.y+q.h-EPS&&q.y<p.y+p.h-EPS)ov++;}
    if(ov||cells.size!==arts.length) bad++;
  }
  console.log(`fuzz 300 ops: broken states=${bad}, no-op results=${nulls}, ops slower than 16ms=${slow}, worst=${worst.toFixed(1)}ms`);
  ok(bad===0,"fuzz broken states"); }

console.log("== drag perf with 150 arts ==");
{ L.setBoardRatio(16/9); const arts=mkArts(150,3); let tree=L.reconcile(null,arts); const r=rng(5); let worst=0,sum=0,N=60;
  for(let k=0;k<N;k++){const a=arts[Math.floor(r()*arts.length)]; const s=performance.now(); tree=L.moveLeafSmart(tree,a._id,{u:r(),v:r()},0.02).tree; const d=performance.now()-s; worst=Math.max(worst,d); sum+=d;}
  console.log(`avg ${(sum/N).toFixed(1)}ms worst ${worst.toFixed(1)}ms per move step`); }

console.log("== refit on ratio change ==");
{ L.setBoardRatio(16/9); const arts=mkArts(30,2); let tree=L.reconcile(null,arts); const before=L.computeRects(tree);
  const t2=L.refitTree(tree,16/9,9/19.5); L.setBoardRatio(9/19.5); const cells=L.computeRects(t2); const out=new Map(); 
  // check cell aspect preserved
  let drift=0; for(const [id,c] of cells){ const b=before.get(id); const arB=(b.w*16/9)/b.h, arA=(c.w*9/19.5)/c.h; if(Math.abs(arA-arB)/arB>1e-3) drift++; }
  console.log("aspect drift cells:",drift); ok(drift===0,"refit aspect drift");
  const covB=[...before.values()].reduce((s,c)=>s+c.w*16/9*c.h,0)/(16/9); const covA=[...cells.values()].reduce((s,c)=>s+c.w*9/19.5*c.h,0)/(9/19.5);
  console.log(`cell area coverage before ${(covB*100).toFixed(0)}% -> after portrait ${(covA*100).toFixed(0)}%`); }

console.log("== helpers ==");
{ const jobs=planTiles({tx:5,ty:5,px:900,py:900,width:300,height:300}); ok(jobs.length===4,"planTiles 4 tiles"); ok(jobs.reduce((s,j)=>s+j.w*j.h,0)===90000,"planTiles area");
  ok(isValidArt({_id:"x",name:"n",tx:1,ty:1,px:0,py:0,width:10,height:10}),"valid art"); ok(!isValidArt({_id:"x",name:"n",tx:2047,ty:1,px:999,py:0,width:10,height:10}),"art off canvas rejected");
  const loc=locateArt({name:"t",bounds:{north:28.6,south:28.59,west:77.4,east:77.41}}); console.log("locateArt sample:",loc);
  const pl=planAdditions([{name:"A",tx:1,ty:1,px:0,py:0,width:5,height:5}],[{name:"A",tx:1,ty:1,px:0,py:0,width:5,height:5},{name:"A",tx:2,ty:1,px:0,py:0,width:5,height:5}]); ok(pl[0].duplicateOf==="A"&&pl[1].finalName==="A (2)","planAdditions");
  const arts=mkArts(3); const f=createBoardFile({arts,layout:null,ratio:1.7}); const p=parseBoardFile(f); ok(p.arts.length===3,"board file round trip");
  try{parseBoardFile('{"type":"x"}');ok(false,"bad file accepted")}catch{ok(true)} 
  // prototype pollution / huge sizes
  try{ parseBoardFile(JSON.stringify({type:"gridplace-board",arts:[{_id:"a",name:"n",tx:1,ty:1,px:0,py:0,width:9e9,height:1}]})); ok(false,"huge art accepted"); }catch{ ok(true); } }
console.log(`\n${pass} passed, ${fail} failed`);
