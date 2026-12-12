import assert from "node:assert/strict";
class Store { getItem(k){return Object.hasOwn(this,k)?this[k]:null} setItem(k,v){this[k]=String(v)} removeItem(k){delete this[k]} }
const listeners=[]; let reloads=0;
globalThis.window={localStorage:new Store(),sessionStorage:new Store(),location:{reload(){reloads++}}};
globalThis.document={hidden:false,addEventListener:(e,f)=>listeners.push([e,f]),removeEventListener(){}};
globalThis.localStorage=window.localStorage; globalThis.sessionStorage=window.sessionStorage;
const S=await import("../src/services/boardStorage.js");
const art={_id:"a",name:"x",tx:5,ty:5,px:0,py:0,width:10,height:10};
const DAY=864e5; let ok=0; const t=(n,f)=>{f();ok++;console.log("ok -",n)};
const real=Date.now; let now=real(); Date.now=()=>now;

t("first visit creates a one-week deadline",()=>{S.startSession(); assert.equal(Number(localStorage.getItem("gridplace-expires")),now+7*DAY)});
t("saving a board renews the deadline",()=>{now+=2*DAY; S.saveBoard({arts:[art],layout:null,ratio:1.7}); assert.equal(Number(localStorage.getItem("gridplace-expires")),now+7*DAY); assert.equal(S.loadBoard().arts.length,1)});
t("returning within a week keeps data and renews",()=>{now+=6*DAY; S.startSession(); assert.equal(S.loadBoard().arts.length,1); assert.equal(Number(localStorage.getItem("gridplace-expires")),now+7*DAY)});
t("mode and sort are saved and loaded",()=>{S.saveMode("grid"); S.saveSort("size"); assert.equal(S.loadMode(),"grid"); assert.equal(S.loadSort(),"size")});
t("a visit after more than a week wipes everything first",()=>{now+=7*DAY+1000; S.startSession(); assert.equal(S.loadBoard().arts.length,0); assert.equal(S.loadMode(),"free"); assert.equal(S.loadSort(),"name")});
t("exactly at the deadline counts as expired",()=>{S.saveBoard({arts:[art],layout:null,ratio:null}); now+=7*DAY; assert.ok(S.isExpired()); S.startSession(); assert.equal(S.loadBoard().arts.length,0)});
t("keep-alive tick renews while the page stays open",()=>{S.saveBoard({arts:[art],layout:null,ratio:null}); const stop=S.keepAlive(); now+=5*DAY; const vis=listeners.find(l=>l[0]==="visibilitychange")[1]; vis(); assert.equal(Number(localStorage.getItem("gridplace-expires")),now+7*DAY); assert.equal(S.loadBoard().arts.length,1); stop()});
t("a device that slept past the deadline wipes and reloads instead of reviving old data",()=>{S.saveBoard({arts:[art],layout:null,ratio:null}); const stop=S.keepAlive(); now+=8*DAY; listeners.filter(l=>l[0]==="visibilitychange").at(-1)[1](); assert.equal(reloads,1); assert.equal(S.loadBoard().arts.length,0); stop()});
t("garbage in storage does not crash",()=>{localStorage.setItem("gridplace-board","{not json"); assert.equal(S.loadBoard().arts.length,0); localStorage.setItem("gridplace-expires","abc"); assert.equal(S.isExpired(),false)});
t("old sessionStorage board is adopted once",()=>{S.wipeSaved(); sessionStorage.setItem("gridplace-board",JSON.stringify({arts:[art],layout:null,ratio:2})); S.startSession(); assert.equal(S.loadBoard().arts.length,1); assert.equal(sessionStorage.getItem("gridplace-board"),null)});
t("only this app's keys are wiped",()=>{localStorage.setItem("other-app","keep"); S.wipeSaved(); assert.equal(localStorage.getItem("other-app"),"keep"); assert.equal(localStorage.getItem("gridplace-board"),null)});
console.log(ok,"storage tests passed");
