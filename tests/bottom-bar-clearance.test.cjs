// The signed-in app's mobile bottom bar is fixed and pads env(safe-area-inset-bottom)
// for the iPhone home indicator, which makes it 34 px taller there. The page under it
// must leave the same inset below its content, or the end of each long tab hides
// under the bar (the Ask LearnBot button by 13 px, the last Skills line by 10 px).
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const assert=require('node:assert/strict'),test=require('node:test');
const src=readFileSync(resolve(__dirname,'../account.html'),'utf8');

function appView(){
 const start=src.indexOf('return(\n<div className={`min-h-screen');
 assert.ok(start>=0,'the signed-in app view is found');
 const end=src.indexOf('\n)}\n\nReactDOM.render',start);
 assert.ok(end>start,'the end of the signed-in app view is found');
 return src.slice(start,end);
}

test('the page leaves the home indicator inset under its content, as the mobile bottom bar does',()=>{
 assert.match(src,/\.safe-area-bottom\s*\{\s*padding-bottom:\s*env\(safe-area-inset-bottom/,'.safe-area-bottom pads the inset');
 const view=appView();
 const padded=[...view.matchAll(/<div className="([^"]*\bsafe-area-bottom\b[^"]*)"[^>]*>/g)].map(m=>({index:m.index,classes:m[1].split(/\s+/)}));
 const bar=padded.find(t=>t.classes.includes('fixed')&&t.classes.includes('bottom-0'));
 assert.ok(bar&&bar.classes.includes('md:hidden'),'the mobile bottom bar is fixed, mobile only and pads the inset');
 const lastTab=Math.max(...[...view.matchAll(/\{tab==='[a-z]+'&&\(/g)].map(m=>m.index));
 assert.ok(lastTab>bar.index,'the tab panels follow the bar');
 const spacer=padded.find(t=>t.index>lastTab&&!t.classes.includes('fixed')&&!t.classes.includes('absolute'));
 assert.ok(spacer,'an element in the page flow after the last tab pads the same inset, so the end of every tab clears the bar');
 assert.ok(spacer.classes.includes('md:hidden'),'it is mobile only like the bar, so the desktop layout is unchanged');
});
