(()=>{'use strict';
const E=LearnBotEngine,$=id=>document.getElementById(id), KEY='learnbot-preview-v1',DRAFT='learnbot-preview-draft-v1';
let data,storageOK=true;try{data=E.restore(localStorage.getItem(KEY))}catch{data=E.state();storageOK=false}let deck=0,view="focus";
const cards=[
["What makes active recall different from rereading?","You pull the idea from memory before checking your notes. The retrieval, not just recognizing a sentence, is the practice."],
["How can you tell whether you actually understand an idea?","Explain it simply, give a fresh example, and notice which step you cannot justify yet."],
["What does spaced repetition change about review?","You spread review across intervals and practice recalling an idea after a gap instead of repeatedly rereading it in one sitting."],
["What should a good focus goal sound like?","Name an observable outcome: solve two problems without notes, explain one concept, or recall the key terms from memory."],
];
function commit(next){data=next;try{localStorage.setItem(KEY,JSON.stringify(data))}catch{storageOK=false;$('storage-note').textContent="Storage unavailable · progress won’t survive reload"}}
function draft(){try{return JSON.parse(localStorage.getItem(DRAFT)||"null")}catch{return null}}
function putDraft(){try{localStorage.setItem(DRAFT,JSON.stringify({id:data.active?.id,prompt:$('prompt').value,reflection:$('reflection').value}))}catch{}}
function clearDraft(){try{localStorage.removeItem(DRAFT)}catch{}$('reflection').value="";$('prompt').selectedIndex=0}
function change(next){if(!['focus','learn','progress'].includes(next))next='focus';if(location.hash!=='#'+next)location.hash=next;else show(next);}
function show(next){view=next;for(const s of document.querySelectorAll(".screen"))s.hidden=s.id!==next;for(const a of document.querySelectorAll("[data-tab]"))a.dataset.tab===next?a.setAttribute('aria-current','page'):a.removeAttribute('aria-current');render();}
window.addEventListener('hashchange',()=>{const next=location.hash.slice(1);if(next&&!['focus','learn','progress'].includes(next))return;show(next||'focus');window.scrollTo(0,0)});
function format(ms){let t=Math.ceil(ms/1000);return String(Math.floor(t/60)).padStart(2,"0")+":"+String(t%60).padStart(2,"0")}
function refreshTimer(){const a=data.active, now=Date.now(),left=E.remaining(data,now),duration=a?(a.demo?15000:a.minutes*60000):data.minutes*60000;$('time').textContent=format(left);const fill=Math.max(0,100*left/duration);$('ring-fill').style.strokeDasharray=fill+' 100';
const label=!a?'● READY':a.phase==='running'?'● RUNNING':a.phase==='paused'?'● PAUSED':'● RECALL';$('timer-badge').textContent=label;$('timer-caption').textContent=a?.demo?'QUICK DEMO':a?.phase==='recall'?'READY FOR RECALL':'MINUTES OF FOCUS';}
function node(tag,t,cls){const a=document.createElement(tag);a.textContent=t;if(cls)a.className=cls;return a}
function renderProgress(){const s=E.stats(data);$('header-level').textContent='LEVEL '+String(s.level).padStart(2,'0');$('level-display').textContent='Level '+s.level;$('xp-total').textContent=s.xp+' XP';$('level-bar').value=s.next;$('next-level').textContent=(100-s.next)+' XP until Level '+(s.level+1);
$('stats').replaceChildren(...[[s.minutes,'Focused min'],[s.count,'Saved sessions'],[s.streak,'Day streak']].map(([n,l])=>{const box=node('div','');box.append(node('strong',n),node('span',l));return box}));
const list=$('history');list.replaceChildren();if(!data.history.length){list.append(node('p','No saved sessions yet. Finish a focus block and recall one thing you learned.'));return}
for(const r of data.history){const row=node('article','','history-row');row.append(node('strong',r.goal),node('span','+'+r.xp+' XP','reward'),node('small',new Date(r.finishedAt).toLocaleDateString('en-US',{month:'short',day:'numeric'})+' · '+r.minutes+' min'),node('p',r.reflection||''));list.append(row)}}
function render(){const a=data.active;
for(const b of document.querySelectorAll('[data-min]')){b.setAttribute('aria-pressed',String(+b.dataset.min===data.minutes));b.disabled=!!a}for(const b of document.querySelectorAll('[data-goal]'))b.disabled=!!a;
$('goal').disabled=!!a;if(a&&!a.demo&&$('goal').value!==a.goal)$('goal').value=a.goal;
$('start').textContent=!a?'Start focus':a.phase==='running'?'Pause focus':a.phase==='paused'?'Resume focus':'Go to recall';$('demo').hidden=!!a;$('cancel').hidden=!a;
$('recall-panel').hidden=a?.phase!=='recall';$('learn-empty').hidden=a?.phase==='recall';$('recall-goal').textContent=a?.phase==='recall'?(a.demo?'Practice only: this demo won’t add XP.':'Your goal: '+a.goal):'';
refreshTimer();if(view==='progress')renderProgress();else $('header-level').textContent='LEVEL '+String(E.stats(data).level).padStart(2,'0');
}
function unique(){return globalThis.crypto?.randomUUID?.()??Date.now()+"-"+Math.random().toString(36).slice(2)}
function start(demo){const next=E.begin(data,$('goal').value,data.minutes,Date.now(),unique(),demo);if(next===data){$('focus-message').textContent='Enter a study goal of at least three characters.';$('goal').focus();return}
$('focus-message').textContent='';$('receipt').hidden=true;clearDraft();commit(next);render();}
$('goal').value=data.goal;$('goal').addEventListener('input',()=>{if(!data.active)commit({...data,goal:$('goal').value});$('focus-message').textContent=''});
for(const b of document.querySelectorAll('[data-goal]'))b.onclick=()=>{$('goal').value=b.dataset.goal;$('goal').dispatchEvent(new Event('input'));$('goal').focus()};
for(const b of document.querySelectorAll('[data-min]'))b.onclick=()=>{commit({...data,minutes:+b.dataset.min});render()};
$('start').onclick=()=>{if(!data.active)return start(false);if(data.active.phase==='recall')return change('learn');commit(E.toggle(data,Date.now()));render()};
$('demo').onclick=()=>start(true);$('cancel').onclick=()=>{if(data.active&&(data.active.demo||confirm('Discard this session? It will not earn XP.'))){commit({...data,active:null});clearDraft();show('focus');change('focus')}};
$('reflection').addEventListener('input',()=>{putDraft();$('learn-message').textContent=''});$('prompt').addEventListener('change',putDraft);
$('save').onclick=()=>{const out=E.save(data,$('prompt').value,$('reflection').value,Date.now());if(!out.result){$('learn-message').textContent='Add a specific takeaway using at least four words and 18 characters.';$('reflection').focus();return}commit(out.state);clearDraft();$('learn-message').textContent='';$('receipt').hidden=false;$('receipt').textContent=out.result.demo?'Demo complete. Real focus sessions earn XP and appear in Progress.':'Session saved. +'+out.result.xp+' XP earned.';change(out.result.demo?'focus':'progress')};
function showCard(){const c=cards[deck];$('deck-question').textContent=c[0];$('deck-answer').textContent=c[1];$('deck-answer').hidden=true;$('reveal').textContent='Reveal answer';$('reveal').setAttribute('aria-expanded','false');}
$('reveal').onclick=()=>{const visible=$('deck-answer').hidden;$('deck-answer').hidden=!visible;$('reveal').textContent=visible?'Hide answer':'Reveal answer';$('reveal').setAttribute('aria-expanded',String(visible))};$('deck-next').onclick=()=>{deck=(deck+1)%cards.length;showCard()};
function loop(){const now=Date.now(),next=E.tick(data,now);if(next!==data){commit(next);if(view==='focus'){change('learn');setTimeout(()=>$('prompt').focus({preventScroll:true}),0)}else render()}else refreshTimer();}
document.addEventListener('visibilitychange',loop);
window.addEventListener('storage',e=>{if(e.key===KEY&&e.newValue){data=E.restore(e.newValue);render()}});
const recovered=E.tick(data,Date.now());if(recovered!==data)commit(recovered);const d=draft();if(d&&d.id===data.active?.id){$('prompt').value=d.prompt;$('reflection').value=d.reflection}if(!storageOK)$('storage-note').textContent="Storage unavailable · progress won’t survive reload";showCard();
const initial=location.hash.slice(1);show(initial&&['focus','learn','progress'].includes(initial)?initial:data.active?.phase==='recall'?'learn':'focus');setInterval(loop,250);
if('serviceWorker' in navigator&&window.isSecureContext&&['http:','https:'].includes(location.protocol))window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(()=>{}));
})();
