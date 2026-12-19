const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {Script,createContext,runInContext}=require('node:vm');
const assert=require('node:assert/strict'),test=require('node:test');
const html=readFileSync(resolve(__dirname,'../account.html'),'utf8');
// Classic inline scripts run before the Babel app; a syntax error drops the whole block.
const inline=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
const analytics=inline.find(s=>s.includes('POSTHOG_KEY'));
function run(source){
 const created=[];
 const document={createElement(tag){const el={tag};created.push(el);return el},getElementsByTagName(){return [{parentNode:{insertBefore(){}}}]}};
 const ctx=createContext({document});ctx.window=ctx;
 runInContext(source,ctx);
 return {window:ctx,created};
}
test('account page inline scripts parse',()=>{
 assert.ok(analytics,'the analytics block exists');
 for(const source of inline)assert.doesNotThrow(()=>new Script(source),SyntaxError);
});
test('with analytics off, track and identifyUser exist and do nothing',()=>{
 const {window,created}=run(analytics);
 assert.equal(typeof window.track,'function');
 assert.equal(typeof window.identifyUser,'function');
 assert.doesNotThrow(()=>{window.identifyUser('uid-1',{email:'a@example.org'});window.track('signup',{method:'email'})});
 assert.equal(created.length,0,'no PostHog script is loaded without a key');
});
test('with a key, the PostHog stub loads and queues events',()=>{
 const {window,created}=run(analytics.replace('window.POSTHOG_KEY = ""','window.POSTHOG_KEY = "phc_test"'));
 assert.equal(created.length,1);
 assert.equal(created[0].src,'https://us.i.posthog.com/static/array.js');
 window.track('ai_generate',{mode:'quiz'});
 assert.deepEqual(JSON.parse(JSON.stringify(window.posthog.slice(-1))),[['capture','ai_generate',{mode:'quiz'}]]);
});
