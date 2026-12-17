import * as Ltrees from "../src/board/model/layout/trees.js";
import * as Lmove from "../src/board/model/layout/moveResize.js";
import * as Lrefit from "../src/board/model/layout/refit.js";
import { reconcile } from "../src/board/model/layout/reconcile.js";
const L = { ...Ltrees, ...Lmove, ...Lrefit, reconcile };
function rng(seed){ let t=seed; return ()=>{ t=(t+0x6d2b79f5)>>>0; let r=Math.imul(t^(t>>>15),1|t); r=(r+Math.imul(r^(r>>>7),61|r))^r; return ((r^(r>>>14))>>>0)/4294967296; }; }
const r=rng(2); const arts=Array.from({length:30},(_,i)=>({_id:"a"+i,name:"A",tx:1,ty:1,px:0,py:0,width:20+Math.floor(r()*400),height:20+Math.floor(r()*400)}));
const cov=(tree,R)=>[...L.computeRects(tree).values()].reduce((s,c)=>s+c.w*R*c.h,0)/R;
const sig=(tree)=>JSON.stringify([...L.computeRects(tree)].map(([k,c])=>[k,+c.x.toFixed(6),+c.y.toFixed(6),+c.w.toFixed(6),+c.h.toFixed(6)]));
const R0=16/9; const home=L.reconcile(null,arts,R0);
const shown=(R)=>L.refitTree(home,R0,R);
console.log("home coverage",(cov(home,R0)*100).toFixed(0)+"%");
let allGood=true;
for (const R of [9/19.5,1,1.4,2.4,R0,0.5,R0]) { const t=shown(R); const c=cov(t,R); const boxes=[...L.computeRects(t).values()].map(c=>({x:c.x*R,y:c.y,w:c.w*R,h:c.h}));
  let ov=0,out=0; for(let i=0;i<boxes.length;i++){const b=boxes[i]; if(b.x<-1e-6||b.y<-1e-6||b.x+b.w>R+1e-6||b.y+b.h>1+1e-6) out++; for(let j=i+1;j<boxes.length;j++){const q=boxes[j]; if(b.x<q.x+q.w-1e-6&&q.x<b.x+b.w-1e-6&&b.y<q.y+q.h-1e-6&&q.y<b.y+b.h-1e-6) ov++;}}
  console.log(`window ${R.toFixed(2)}: coverage ${(c*100).toFixed(0)}%  overlaps ${ov} outside ${out}`); if(ov||out) allGood=false; }
const roundTrip=sig(shown(R0))===sig(home);
console.log("back to original window gives identical layout:", roundTrip && allGood);
allGood = allGood && roundTrip;

// --- Phase 4 (2.21): a drag after a window-shape change must not bake the shrunken view in ---
// Dragging happens on the refitted view. `useBoard` maps the result back with `unrefitTree` before it
// becomes the new home, and `refit(unrefit(x))` must be the identity on what is shown.
const ROT = 9/19.5;
let inverse = true;
for (const R of [ROT, 0.5, 1, 1.4, 2.4]) {
  const shownTree = shown(R);
  const back = L.refitTree(L.unrefitTree(shownTree, R0, R), R0, R);
  if (sig(back) !== sig(shownTree)) inverse = false;
}
console.log("refit(unrefit(x)) is the identity:", inverse);
allGood = allGood && inverse;

const portrait = shown(ROT);
const dragged = arts[0]._id;
const onto = L.computeRects(portrait).get(arts[1]._id);
// Board.jsx passes the refit band when the shown tree is a refit of a differently-shaped home, so
// the preview and the commit agree even for arts the cascade pushes around during the drag.
const moved = L.moveLeafSmart(portrait, dragged, { u: onto.x + onto.w / 2, v: onto.y + onto.h / 2 }, 0, ROT, L.refitBand(R0, ROT));
// This is exactly what useBoard.updateLayout commits.
const committed = L.unrefitTree(moved.tree, R0, ROT);
const shownAgain = L.refitTree(committed, R0, ROT);
const dragRoundTrip = sig(shownAgain) === sig(moved.tree);
const homeCoverage = cov(home, R0), committedCoverage = cov(committed, R0);
const notShrunk = committedCoverage > homeCoverage * 0.9;
console.log(`rotate ${R0.toFixed(2)} -> ${ROT.toFixed(2)}, drag, back: coverage ${(homeCoverage*100).toFixed(0)}% -> ${(committedCoverage*100).toFixed(0)}%, view restored: ${dragRoundTrip}`);
allGood = allGood && dragRoundTrip && notShrunk;

// tidy
const t=L.tidyTree(arts,9/19.5); console.log("tidy on portrait: coverage",(cov(t,9/19.5)*100).toFixed(0)+"% (was",(cov(shown(9/19.5),9/19.5)*100).toFixed(0)+"% scaled-down)");

// --- H-01: a drag into the letterbox margin must never commit out-of-board home rects ---
const inBoard=(tree)=>{ for(const c of L.computeRects(tree).values()){ if(!(c.x>=-1e-9&&c.y>=-1e-9&&c.x+c.w<=1+1e-9&&c.y+c.h<=1+1e-9)) return false; } return true; };
// (A) commit clamp: even a margin drag committed without a band lands inside the home board.
const marginDrag = L.moveLeafSmart(portrait, dragged, { u: 0.5, v: 0.02 }, 0, ROT);
const marginCommitted = L.unrefitTree(marginDrag.tree, R0, ROT);
const commitClamped = inBoard(marginCommitted);
console.log("margin drag (portrait, above band) commits in-board home rects:", commitClamped);
allGood = allGood && commitClamped;
// (B) live band clamp: with the band, the dragged art itself never leaves the refit band.
const bandP = L.refitBand(R0, ROT);
const banded = L.moveLeafSmart(portrait, dragged, { u: 0.5, v: 0.02 }, 0, ROT, bandP);
const bc = L.computeRects(banded.tree).get(dragged);
const bandKept = !!bc && bc.y >= bandP.offY - 1e-9 && bc.y + bc.h <= bandP.offY + bandP.scale + 1e-9 && inBoard(L.unrefitTree(banded.tree, R0, ROT));
console.log("band-clamped drag stays in band (portrait):", bandKept);
allGood = allGood && bandKept;
// Wide-window variant: band is horizontal (offX), drag to the far-left margin.
const WIDE = 2.4, wideShown = shown(WIDE), bandW = L.refitBand(R0, WIDE);
const wideBanded = L.moveLeafSmart(wideShown, dragged, { u: 0.02, v: 0.5 }, 0, WIDE, bandW);
const wc = L.computeRects(wideBanded.tree).get(dragged);
const wideKept = !!wc && wc.x >= bandW.offX - 1e-9 && wc.x + wc.w <= bandW.offX + bandW.scaleX + 1e-9 && inBoard(L.unrefitTree(wideBanded.tree, R0, WIDE));
console.log("band-clamped drag stays in band (wide):", wideKept);
allGood = allGood && wideKept;
// reconcile sanitises a saved leaf that sits (partly) outside the board instead of preserving it.
const corrupt = JSON.parse(JSON.stringify(home));
(function walk(n){ if(!n) return; if(n.id===arts[0]._id){ n.r=[0.9,0.9,0.5,0.5]; return; } walk(n.a); walk(n.b); })(corrupt);
const reconciled = L.reconcile(corrupt, arts, R0);
const recKept = !!reconciled && inBoard(reconciled) && L.computeRects(reconciled).size === arts.length;
console.log("reconcile clamps an out-of-board saved leaf, keeps every art:", recKept);
allGood = allGood && recKept;

// --- H-03 Phase 2: a spent preview budget abandons the search (base tree, no throw); an ample
// budget changes nothing. The drop commit always runs unbounded (Board.jsx step(true)).
const ontoC = { u: onto.x + onto.w / 2, v: onto.y + onto.h / 2 };
const spent = L.moveLeafSmart(portrait, dragged, ontoC, 0.02, ROT, L.refitBand(R0, ROT), { ms: 0 });
const spentOk = spent.tree === portrait;
console.log("spent preview budget leaves the tree untouched:", spentOk);
allGood = allGood && spentOk;
const exactMove = L.moveLeafSmart(portrait, dragged, ontoC, 0.02, ROT, L.refitBand(R0, ROT));
const ampleMove = L.moveLeafSmart(portrait, dragged, ontoC, 0.02, ROT, L.refitBand(R0, ROT), { ms: 10000 });
const ampleOk = sig(ampleMove.tree) === sig(exactMove.tree);
console.log("ample preview budget matches the unbounded result:", ampleOk);
allGood = allGood && ampleOk;
// A check that fails must fail the process: `npm test` and CI rely on the exit code.
if (!allGood) process.exitCode = 1;
