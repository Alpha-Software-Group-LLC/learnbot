const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {createContext,runInContext}=require('node:vm');
const assert=require('node:assert/strict'),test=require('node:test');
const src=readFileSync(resolve(__dirname,'../account.html'),'utf8');
// The dashboard's M..S strip: the statements its map callback runs for each day, before the JSX.
const open="{['M','T','W','T','F','S','S'].map((day,i)=>{";
const start=src.indexOf(open);
const body=start<0?'':src.slice(start+open.length,src.indexOf('return(',start));
const getMonday=(src.match(/function getMonday\([\s\S]*?\n\}/)||[''])[0];

// Run the strip at a fixed moment in a given time zone; returns what each day shows.
function strip(tz,nowLocal,sessionTimesLocal){
 process.env.TZ=tz;
 const now=new Date(nowLocal).getTime();
 class FixedDate extends Date{constructor(...a){a.length?super(...a):super(now)}static now(){return now}}
 const sessions=sessionTimesLocal.map((t,n)=>({id:n,course:'Biology',duration:25,xp:35,time:new Date(t).getTime()}));
 const ctx=createContext({sessions,Date:FixedDate});
 runInContext(getMonday,ctx);
 return runInContext(`['M','T','W','T','F','S','S'].map((day,i)=>{${body};return {hasSession,isToday}})`,ctx);
}
const marked=days=>days.map((d,i)=>d.hasSession?'MTWTFSS'[i]:'.').join('');
const today=days=>days.findIndex(d=>d.isToday);
test.after(()=>{delete process.env.TZ});

test('the strip marks the days this week that have a saved session',()=>{
 assert.ok(body.includes('hasSession')&&body.includes('isToday'),'found the strip in account.html');
 // Wednesday 16 Dec 2026, 9pm in New York; sessions Monday morning and Wednesday evening, one last Friday.
 const days=strip('America/New_York','2026-12-16T21:00:00',['2026-12-11T10:00:00','2026-12-14T09:00:00','2026-12-16T20:30:00']);
 assert.equal(marked(days),'M.W....');
 assert.equal(today(days),2,'Wednesday is today');
});

test('east of UTC the strip still starts on Monday and today is Monday',()=>{
 // Monday 14 Dec 2026, 8am in Karachi (UTC+5): local midnight is still Sunday in UTC.
 const days=strip('Asia/Karachi','2026-12-14T08:00:00',['2026-12-14T07:30:00','2026-12-13T22:00:00']);
 assert.equal(marked(days),'M......','Sunday night belongs to last week');
 assert.equal(today(days),0);
});

test('a late evening session counts for that evening, not the next UTC day',()=>{
 // Sunday 20 Dec 2026, 11pm in Los Angeles is already Monday in UTC.
 const days=strip('America/Los_Angeles','2026-12-20T23:30:00',['2026-12-20T23:00:00','2026-12-15T19:45:00']);
 assert.equal(marked(days),'.T....S');
 assert.equal(today(days),6,'Sunday is today');
});
