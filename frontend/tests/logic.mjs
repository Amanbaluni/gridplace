import * as Ltrees from "../src/board/model/layout/trees.js";
import * as Lmove from "../src/board/model/layout/moveResize.js";
import * as Lrefit from "../src/board/model/layout/refit.js";
import { reconcile } from "../src/board/model/layout/reconcile.js";
import * as A from "../src/board/model/layout/arrangements.js";
const L = { ...Ltrees, ...Lmove, ...Lrefit, reconcile };
import { readFileSync } from "node:fs";
import { planTiles } from "../src/utils/tileDrawing.js";
import { locateArt } from "../src/board/model/location.js";
import { isValidArt, sanitizeArt, splitByRoom } from "../src/utils/artValidation.js";
import { MAX_BOARD_ARTS, MAX_BOARD_PIXELS, MAX_FILE_ARTS, MAX_ID_LENGTH, MAX_NAME_LENGTH } from "../src/board/model/limits.js";
import { pickTracked } from "../src/utils/changeTracker.js";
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
      check(`${mode} r=${ratio.toFixed(2)}`,r,arts,ratio);
      if(dt>150) console.log(`   slow: ${mode} n=${n} ${dt.toFixed(0)}ms`);
    }
  }
}

console.log("== free layout reconcile (add one by one) ==");
for (const ratio of [16/9, 9/19.5]) {
  const arts=mkArts(60,7); let tree=null; let t0=performance.now(); let worst=0;
  for(let i=0;i<arts.length;i++){ const s=performance.now(); tree=L.reconcile(tree,arts.slice(0,i+1),ratio); worst=Math.max(worst,performance.now()-s);
    const rects=L.computeRects(tree); if(rects.size!==i+1){ ok(false,"reconcile lost art at "+i); break; } }
  console.log(`one-by-one total ${(performance.now()-t0).toFixed(0)}ms worst add ${worst.toFixed(0)}ms`);
  // fitRect inside cells -> verify no overlaps of real art rectangles
  const cells=L.computeRects(tree); const out=new Map();
  for(const a of arts){ const r=L.fitRect(cells.get(a._id),a.width/a.height,ratio); out.set(a._id,r); }
  check(`free(add one-by-one) r=${ratio.toFixed(2)}`,out,arts,ratio);
}
console.log("== free layout bulk add of 150 ==");
{ const arts=mkArts(150,11); const s=performance.now(); const tree=L.reconcile(null,arts,16/9); console.log(`bulk 150: ${(performance.now()-s).toFixed(0)}ms`);
  const cells=L.computeRects(tree); const out=new Map(); for(const a of arts){const c=cells.get(a._id); if(c) out.set(a._id,L.fitRect(c,a.width/a.height,16/9));}
  check("free bulk",out,arts,16/9); }

console.log("== drag / resize fuzz ==");
{ const arts=mkArts(40,5); let tree=L.reconcile(null,arts,16/9); const r=rng(99); let bad=0, nulls=0, slow=0, worst=0;
  for(let k=0;k<300;k++){
    const a=arts[Math.floor(r()*arts.length)];
    const s=performance.now();
    let res;
    if(r()<0.6) res=L.moveLeafSmart(tree,a._id,{u:r(),v:r()},0.02,16/9); else { const cell=L.computeRects(tree).get(a._id); res=L.resizeLeafSmart(tree,a._id,cell.w*(0.5+r()*1.5),cell.h*(0.5+r()*1.5),0.02,"br",16/9); }
    const dt=performance.now()-s; worst=Math.max(worst,dt); if(dt>16) slow++;
    if(res.tree===tree) nulls++;
    tree=res.tree;
    const cells=L.computeRects(tree); const boxes=[...cells.values()].map(c=>({x:c.x*16/9,y:c.y,w:c.w*16/9,h:c.h}));
    let ov=0; for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++){const p=boxes[i],q=boxes[j]; if(p.x<q.x+q.w-EPS&&q.x<p.x+p.w-EPS&&p.y<q.y+q.h-EPS&&q.y<p.y+p.h-EPS)ov++;}
    if(ov||cells.size!==arts.length) bad++;
  }
  console.log(`fuzz 300 ops: broken states=${bad}, no-op results=${nulls}, ops slower than 16ms=${slow}, worst=${worst.toFixed(1)}ms`);
  ok(bad===0,"fuzz broken states"); ok(nulls===0,"fuzz has no no-op results"); }

console.log("== make room keeps arts that are not in the way ==");
{ const arts=mkArts(20,13); const W=16/9; const tree=L.reconcile(null,arts,W);
  const before=L.computeRects(tree); const mover=arts[0]._id;
  const onto=before.get(arts[1]._id);
  const res=L.moveLeafSmart(tree,mover,{u:onto.x+onto.w/2,v:onto.y+onto.h/2},0,W);
  const after=L.computeRects(res.tree); const drop=after.get(mover);
  const box=(r)=>({x:r.x*W,y:r.y,w:r.w*W,h:r.h});
  const dropBox=box(drop);
  let untouched=0, resized=0;
  for(const [id,r] of before){ if(id===mover) continue;
    const now=after.get(id); if(!now) continue;
    const b=box(now);
    const inTheWay = dropBox.x < b.x+b.w+EPS && b.x < dropBox.x+dropBox.w+EPS && dropBox.y < b.y+b.h+EPS && b.y < dropBox.y+dropBox.h+EPS;
    if(!inTheWay){ untouched++; if(Math.abs(r.w*r.h-now.w*now.h) > 1e-9) resized++; }
  }
  const start=before.get(mover);
  console.log(`dropped art ${mover} on a neighbour: ${untouched} arts untouched, ${resized} wrongfully resized`);
  ok(after.get(mover).x!==start.x || after.get(mover).y!==start.y, "the drag actually happened");
  ok(untouched>0, "some arts were not in the way");
  ok(resized===0, "arts not in the way keep their size"); }

console.log("== drag perf with 150 arts ==");
{ const arts=mkArts(150,3); let tree=L.reconcile(null,arts,16/9); const r=rng(5); let worst=0,sum=0,N=60;
  for(let k=0;k<N;k++){const a=arts[Math.floor(r()*arts.length)]; const s=performance.now(); tree=L.moveLeafSmart(tree,a._id,{u:r(),v:r()},0.02,16/9).tree; const d=performance.now()-s; worst=Math.max(worst,d); sum+=d;}
  console.log(`avg ${(sum/N).toFixed(1)}ms worst ${worst.toFixed(1)}ms per move step`); }

console.log("== refit on ratio change ==");
{ const arts=mkArts(30,2); let tree=L.reconcile(null,arts,16/9); const before=L.computeRects(tree);
  const t2=L.refitTree(tree,16/9,9/19.5); const cells=L.computeRects(t2); 
  // check cell aspect preserved
  let drift=0; for(const [id,c] of cells){ const b=before.get(id); const arB=(b.w*16/9)/b.h, arA=(c.w*9/19.5)/c.h; if(Math.abs(arA-arB)/arB>1e-3) drift++; }
  console.log("aspect drift cells:",drift); ok(drift===0,"refit aspect drift");
  const covB=[...before.values()].reduce((s,c)=>s+c.w*16/9*c.h,0)/(16/9); const covA=[...cells.values()].reduce((s,c)=>s+c.w*9/19.5*c.h,0)/(9/19.5);
  console.log(`cell area coverage before ${(covB*100).toFixed(0)}% -> after portrait ${(covA*100).toFixed(0)}%`); }

console.log("== real board fixture ==");
{
  const raw = readFileSync(new URL("./fixtures/board-2026-12-11.json", import.meta.url), "utf8");
  const saved = parseBoardFile(raw);
  ok(saved.arts.length === 32, "fixture keeps all 32 arts");
  ok(saved.arts.every(isValidArt), "every fixture art is valid");
  ok(pickTracked(saved.arts).ids.size === 32, "the canvas budget tracks every fixture art");

  const ratio = saved.ratio ?? 16 / 9;
  const tree = L.reconcile(L.parseTree(saved.layout), saved.arts, ratio);
  const rectsOf = (t, w) => {
    const cells = L.computeRects(t);
    const out = new Map();
    for (const art of saved.arts) {
      const cell = cells.get(art._id);
      if (cell) out.set(art._id, L.fitRect(cell, art.width / art.height, w));
    }
    return out;
  };
  check("fixture at its own window shape", rectsOf(tree, ratio), saved.arts, ratio);
  // The saved layout must stay usable when the page is opened on a very different screen.
  for (const other of [16 / 9, 1, 9 / 19.5]) {
    check(`fixture refit ${other.toFixed(2)}`, rectsOf(L.refitTree(tree, ratio, other), other), saved.arts, other);
  }
}

console.log("== helpers ==");
{ const jobs=planTiles({tx:5,ty:5,px:900,py:900,width:300,height:300}); ok(jobs.length===4,"planTiles 4 tiles"); ok(jobs.reduce((s,j)=>s+j.w*j.h,0)===90000,"planTiles area");
  ok(isValidArt({_id:"x",name:"n",tx:1,ty:1,px:0,py:0,width:10,height:10}),"valid art"); ok(!isValidArt({_id:"x",name:"n",tx:2047,ty:1,px:999,py:0,width:10,height:10}),"art off canvas rejected");
  const loc=locateArt({name:"t",bounds:{north:28.6,south:28.59,west:77.4,east:77.41}}); console.log("locateArt sample:",loc);
  const pl=planAdditions([{name:"A",tx:1,ty:1,px:0,py:0,width:5,height:5}],[{name:"A",tx:1,ty:1,px:0,py:0,width:5,height:5},{name:"A",tx:2,ty:1,px:0,py:0,width:5,height:5}]); ok(pl[0].duplicateOf==="A"&&pl[1].finalName==="A (2)","planAdditions");
  const arts=mkArts(3); const f=createBoardFile({arts,layout:null,ratio:1.7}); const p=parseBoardFile(f); ok(p.arts.length===3,"board file round trip");
  try{parseBoardFile('{"type":"x"}');ok(false,"bad file accepted")}catch{ok(true)} 
  // prototype pollution / huge sizes
  try{ parseBoardFile(JSON.stringify({type:"gridplace-board",arts:[{_id:"a",name:"n",tx:1,ty:1,px:0,py:0,width:9e9,height:1}]})); ok(false,"huge art accepted"); }catch{ ok(true); } }
console.log("== limits and validation ==");
{ const base={_id:"x",name:"n",tx:1,ty:1,px:0,py:0,width:10,height:10};
  ok(!isValidArt({...base,width:10.5}),"fractional size rejected"); ok(!isValidArt({...base,tx:1.5}),"fractional tile rejected");
  ok(!isValidArt({...base,_id:"i".repeat(MAX_ID_LENGTH + 1)}),"huge id rejected"); ok(!isValidArt(null),"null rejected");
  const clean=sanitizeArt({...base,name:"n".repeat(500),extra:"junk"}); ok(clean.name.length===MAX_NAME_LENGTH&&!("extra" in clean),"sanitizeArt cuts the name and drops unknown fields"); ok(sanitizeArt({...base,width:-1})===null,"sanitizeArt rejects a bad art");
  const big=(i)=>({_id:"b"+i,name:"b",tx:1,ty:1,px:0,py:0,width:2000,height:2000});   // 4M pixels each
  const r=splitByRoom([],Array.from({length:11},(_,i)=>big(i))); ok(r.fits.length===10&&r.overflow.join()==="10","pixel cap: 10 of 11 four-megapixel arts fit");
  const small={_id:"s",name:"s",tx:1,ty:1,px:0,py:0,width:10,height:10};
  const r2=splitByRoom(Array.from({length:10},(_,i)=>big(i)),[small]); ok(r2.fits.length===0&&r2.overflow.join()==="0","a full-pixel board refuses even a small art");
  const many=Array.from({length:MAX_BOARD_ARTS},(_,i)=>({...small,_id:"m"+i})); ok(splitByRoom(many,[small]).fits.length===0,"art-count cap");
  ok(MAX_BOARD_PIXELS>=11_200_000,"the shipped sample board (11.1M px) fits");
  const mk=(n,w,h)=>Array.from({length:n},(_,i)=>({...small,_id:"t"+i,width:w,height:h}));
  ok(pickTracked(mk(3,2000,1000)).ids.size===3,"small arts are all tracked"); ok(pickTracked(mk(1,2500,2000)).ids.size===1,"an art over 4M px IS tracked now: the per-art cap is replaced by the whole-app memory model (tests/memory.mjs, tests/tracker.mjs)");
  const t=pickTracked([...mk(3,2000,1900)]); ok(t.ids.size===3,"three 3.8M-px arts fit in the canvas budget"); ok(pickTracked(mk(4,2000,1900)).ids.size===3,"four 3.8M-px arts on the PC base tier (320 MB): honest pricing (120 MB PC fixed incl. the 96 MB tile reserve, R-05) tracks three exactly, the fourth is left out — see tests/tracker.mjs");
  ok([...pickTracked(mk(5,2000,1900)).ids].join()===[...pickTracked(mk(5,2000,1900)).ids].join(),"tracking choice is deterministic");
  for(const bad of [{type:"gridplace-board",arts:Array.from({length:MAX_FILE_ARTS+1},(_,i)=>({...small,_id:"z"+i}))},{type:"gridplace-board",arts:[{...small,width:1.5}]}]){ try{parseBoardFile(JSON.stringify(bad));ok(false,"bad file accepted")}catch{ok(true)} }
  const named=parseBoardFile(JSON.stringify({type:"gridplace-board",arts:[{...small,name:"q".repeat(900),extra:1}]})); ok(named.arts[0].name.length===MAX_NAME_LENGTH&&!("extra" in named.arts[0]),"file arts are sanitised"); }
// Degenerate inputs at the pure-function boundary fail consistently, never creatively (L-01):
{ const one = [{ _id: "x", name: "x", tx: 1, ty: 1, px: 0, py: 0, width: 10, height: 10 }];
  try { A.arrange("bogus", one, 1.6); ok(false, "arrange with an unknown mode throws"); }
  catch (e) { ok(e instanceof RangeError, "arrange with an unknown mode throws RangeError"); }
  const tree = L.reconcile(null, one, 1.6);
  const nullPoint = L.moveLeafSmart(tree, "x", null, 0.02, 1.6);
  ok(nullPoint.tree === tree && !nullPoint.guides.length, "moveLeafSmart with a null point returns the tree unchanged");
  const fr = L.fitRect({ x: 0, y: 0, w: 1, h: 1 }, 0);
  ok([fr.x, fr.y, fr.w, fr.h].every(Number.isFinite) && fr.w > 0 && fr.h > 0, "fitRect with aspect 0 stays finite");
  const sigOf = (t) => JSON.stringify([...L.computeRects(t)].map(([k, c]) => [k, c.x, c.y, c.w, c.h]));
  const few = mkArts(6);
  ok(sigOf(L.reconcile(null, few, 0)) === sigOf(L.reconcile(null, few, L.DEFAULT_BOARD_RATIO)), "reconcile with ratio 0 falls back to the default ratio");
  ok(sigOf(L.tidyTree(few, NaN)) === sigOf(L.tidyTree(few)), "tidyTree with a NaN ratio falls back to the default ratio"); }
// L-12: the collage seed contract must not depend on input order.
{ const arts12 = mkArts(12);
  const sigC = (m) => [...m.entries()].sort().map(([k, v]) => `${k}:${v.x.toFixed(9)},${v.y.toFixed(9)},${v.w.toFixed(9)},${v.h.toFixed(9)}`).join("|");
  const forward = sigC(A.arrange("collage", arts12, 1.6, 42));
  const shuffled = sigC(A.arrange("collage", [...arts12].reverse(), 1.6, 42));
  ok(forward === shuffled, "collageLayout gives the same layout for the same seed regardless of item order");
  ok(sigC(A.arrange("collage", arts12, 1.6, NaN)) === sigC(A.arrange("collage", arts12, 1.6, 0)), "a NaN collage seed normalises to 0"); }
console.log(`\n${pass} passed, ${fail} failed`);
// CI and `npm test` must see a broken layout as a failure, not just a line in the log.
if (fail > 0) process.exitCode = 1;
