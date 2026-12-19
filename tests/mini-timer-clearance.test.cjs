// The floating mini timer (shown on other tabs while a timer runs) is fixed just above
// the signed-in app's mobile bottom bar. On iPhone the bar pads env(safe-area-inset-bottom)
// for the home indicator and grows by 34 px, so a timer at a flat bottom-20 (80 px) had
// 26 of its 58.5 px under the bar. Its mobile offset must grow by the same inset; with
// no inset, and on desktop, it stays where it was.
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const assert=require('node:assert/strict'),test=require('node:test');
const src=readFileSync(resolve(__dirname,'../account.html'),'utf8');

function classesOf(re,what){
 const m=src.match(re);
 assert.ok(m,what+' is found');
 return m[1].split(/\s+/);
}

// px of a Tailwind bottom class for a given bottom inset: bottom-20, or bottom-[calc(5rem+env(safe-area-inset-bottom,0px))]
function bottomPx(cls,inset){
 let m=cls.match(/^bottom-(\d+(?:\.\d+)?)$/);
 if(m)return Number(m[1])*4;
 m=cls.match(/^bottom-\[calc\(([\d.]+)(rem|px)\+env\(safe-area-inset-bottom(?:,0px)?\)\)\]$/);
 if(m)return Number(m[1])*(m[2]==='rem'?16:1)+inset;
 assert.fail('unexpected mobile offset '+cls);
}

test('the floating mini timer moves up by the home indicator inset, as the mobile bottom bar grows by it',()=>{
 assert.match(src,/\.safe-area-bottom\s*\{\s*padding-bottom:\s*env\(safe-area-inset-bottom/,'.safe-area-bottom pads the inset');
 const bar=classesOf(/<div className="([^"]*\bfixed\b[^"]*\bbottom-0\b[^"]*\bsafe-area-bottom\b[^"]*)"/,'the mobile bottom bar');
 assert.ok(bar.includes('md:hidden'),'the bar is mobile only');
 const timer=classesOf(/<div onClick=\{\(\)=>setTab\('timer'\)\} className="([^"]*\bfixed\b[^"]*)"/,'the floating mini timer');
 const mobile=timer.filter(c=>c.startsWith('bottom-'));
 assert.equal(mobile.length,1,'the timer has one mobile bottom offset');
 assert.equal(bottomPx(mobile[0],0),80,'with no inset the timer stays 80 px up, as before');
 assert.equal(bottomPx(mobile[0],34)-bottomPx(mobile[0],0),34,'with a 34 px inset the timer moves up 34 px, as much as the bar grows');
 assert.ok(timer.includes('md:bottom-6'),'on desktop (no bar) it stays at md:bottom-6');
});

// transition-all also animates the bottom offset, so when the inset changes the bar resizes at once
// while the timer glides for 150 ms and sits under it on the way. Only the hover scale needs a transition.
test('the floating mini timer only animates its hover scale, so it does not glide under the bar when the inset changes',()=>{
 const timer=classesOf(/<div onClick=\{\(\)=>setTab\('timer'\)\} className="([^"]*\bfixed\b[^"]*)"/,'the floating mini timer');
 assert.ok(timer.includes('hover:scale-105'),'the timer still grows a little on hover');
 assert.deepEqual(timer.filter(c=>/^transition(-|$)/.test(c)),['transition-transform'],'the only transition is on transform');
});
