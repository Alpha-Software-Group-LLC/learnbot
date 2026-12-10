const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {createContext,runInContext}=require('node:vm');
const E=require('../study/engine.js'),assert=require('node:assert/strict'),test=require('node:test');
const html=readFileSync(resolve(__dirname,'../study/index.html'),'utf8'), js=readFileSync(resolve(__dirname,'../study/app.js'),'utf8');
const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
function makeUI(shared=new Map(),now=0,hash=''){
 const listeners={};const els={};
 class Element{constructor(){this.attrs={};this.children=[];this.style={};this.dataset={};this.value='';this.listeners={};} setAttribute(k,v){this.attrs[k]=v;}removeAttribute(k){delete this.attrs[k]}append(...children){this.children.push(...children)}replaceChildren(...children){this.children=children}focus(){}addEventListener(k,fn){this.listeners[k]=fn}dispatchEvent(e){return this.listeners[e.type]?.(e)}click(){return this.onclick?.()}}
 for(const id of ids)els[id]=new Element();
 els.prompt.value='Explain the idea in your own words.';
 const tabs=['focus','learn','progress'].map(tab=>Object.assign(new Element(),{dataset:{tab}}));
 const screens=['focus','learn','progress'].map(id=>Object.assign(els[id],{id}));
 const minutes=E.MINUTES.map(min=>Object.assign(new Element(),{dataset:{min:String(min)}}));
 const goals=[Object.assign(new Element(),{dataset:{goal:'Explain active recall'}})];
 let timer,seq=0;
 const location={get hash(){return hash},set hash(value){hash=value.startsWith('#')?value:'#'+value;listeners.hashchange?.()},protocol:'file:'};
 const win={addEventListener(k,fn){listeners[k]=fn},scrollTo(){},isSecureContext:false};
 const ctx=createContext({LearnBotEngine:E,document:{getElementById(id){assert.ok(els[id],id+' should exist in index.html');return els[id]},querySelectorAll(q){return {'.screen':screens,'[data-tab]':tabs,'[data-min]':minutes,'[data-goal]':goals}[q]??[]},createElement(){return new Element()},addEventListener(){}},window:win,location,navigator:{},localStorage:{getItem:k=>shared.get(k)||null,setItem:(k,v)=>shared.set(k,v),removeItem:k=>shared.delete(k)},Date:class extends Date{static now(){return now}},Event: class{constructor(type){this.type=type}},crypto:{randomUUID:()=>String(++seq)},confirm:()=>true,setInterval(fn){timer=fn},setTimeout(fn){fn()}});
 runInContext(js,ctx);
 return {els,minutes,goals,location,advance(dt){now+=dt;timer()},shared};
}
test('wired entry rejects empty goal, completes quick demo and leaves 0 XP',()=>{
 const ui=makeUI();assert.equal(ui.els.time.textContent,'25:00');ui.els.start.click();assert.match(ui.els['focus-message'].textContent,/Enter a study goal/);
 ui.els.demo.click();assert.equal(ui.els.time.textContent,'00:15');ui.advance(15000);
 assert.equal(ui.location.hash,'#learn');assert.equal(ui.els['recall-panel'].hidden,false);ui.els.save.click();assert.match(ui.els['learn-message'].textContent,/four words/);
 ui.els.reflection.value='Active recall retrieves ideas from memory.';ui.els.save.click();assert.equal(ui.location.hash,'#focus');assert.match(ui.els.receipt.textContent,/Demo complete/);
 ui.location.hash='progress';assert.equal(ui.els['xp-total'].textContent,'0 XP')
});
test('four short words are rejected with a message that names the character minimum too',()=>{
 assert.equal(E.validReflection('I get it now'),false);
 const ui=makeUI();ui.els.demo.click();ui.advance(15000);ui.els.reflection.value='I get it now';ui.els.save.click();
 assert.equal(ui.location.hash,'#learn');assert.match(ui.els['learn-message'].textContent,/four words and 18 characters/);
 ui.els.reflection.value='I get it now, recall works';ui.els.save.click();assert.equal(ui.location.hash,'#focus');
 assert.match(html,/id="reflection"[^>]*placeholder="[^"]*four words and 18 characters/,'placeholder states the same rule');
});
test('pause state, draft, one paid-in-time session and persisted progress wire together',()=>{
 let ui=makeUI();ui.goals[0].click();ui.minutes[0].click();ui.els.start.click();ui.advance(10000);ui.els.start.click();assert.equal(ui.els.time.textContent,'04:50');
 ui=makeUI(ui.shared,40000);assert.equal(ui.els.start.textContent,'Resume focus');assert.equal(ui.els.time.textContent,'04:50');ui.els.start.click();
 ui.advance(290000);assert.equal(ui.location.hash,'#learn');ui.els.reflection.value='Retrieve the answer before reading it.';ui.els.reflection.dispatchEvent({type:'input'});
 ui=makeUI(ui.shared,330000,'#learn');assert.equal(ui.els.reflection.value,'Retrieve the answer before reading it.');ui.els.save.click();assert.match(ui.els.receipt.textContent,/\+10 XP/);
 assert.equal(ui.els['xp-total'].textContent,'10 XP');assert.equal(ui.els.history.children.length,1);
 ui=makeUI(ui.shared,330000,'#progress');assert.equal(ui.els['xp-total'].textContent,'10 XP');assert.equal(ui.els.history.children.length,1);
});
test('deck buttons hide and reveal answers on a real navigation path',()=>{
 const ui=makeUI(undefined,0,'#learn');assert.equal(ui.els['deck-answer'].hidden,true);const first=ui.els['deck-question'].textContent;ui.els.reveal.click();assert.equal(ui.els['deck-answer'].hidden,false);ui.els['deck-next'].click();assert.notEqual(ui.els['deck-question'].textContent,first);assert.equal(ui.els['deck-answer'].hidden,true);
});
test('skip link to #main keeps the current section instead of jumping back to Focus',()=>{
 for(const tab of ['learn','progress']){const ui=makeUI(undefined,0,'#'+tab);assert.equal(ui.els[tab].hidden,false);ui.location.hash='main';
 assert.equal(ui.els[tab].hidden,false,tab+' should stay visible after the skip link');assert.equal(ui.els.focus.hidden,true,'Focus should stay hidden');}
 const ui=makeUI(undefined,0,'#progress');ui.location.hash='learn';assert.equal(ui.els.learn.hidden,false);assert.equal(ui.els.progress.hidden,true);
});
