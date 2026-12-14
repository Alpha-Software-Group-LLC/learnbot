const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const assert=require('node:assert/strict'),test=require('node:test');
const src=readFileSync(resolve(__dirname,'../account.html'),'utf8');
// Tailwind v3 cyan shades, as served by cdn.tailwindcss.com on /account.
const CYAN={500:'#06b6d4',600:'#0891b2',700:'#0e7490',800:'#155e75',900:'#164e63'};
function luminance(hex){return [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(c=>c<=0.03928?c/12.92:((c+0.055)/1.055)**2.4).reduce((sum,c,i)=>sum+c*[0.2126,0.7152,0.0722][i],0)}
function ratio(a,b){const [hi,lo]=[luminance(a),luminance(b)].sort((x,y)=>y-x);return (hi+0.05)/(lo+0.05)}
function view(name){const start=src.indexOf(`if(view==='${name}'){return(`);assert.ok(start>=0,`${name} view exists`);return src.slice(start,src.indexOf('\n</div>)}',start))}

for(const name of ['terms','privacy'])test(`the ${name} page's Back button text meets WCAG 1.4.3 on its white card`,()=>{
 const page=view(name);
 assert.match(page,/<div className="max-w-4xl mx-auto bg-white rounded-2xl/,'the button sits on a white card');
 const button=page.match(/<button onClick=\{\(\)=>setView\(user\?'app':'landing'\)\} className="([^"]+)">\s*← Back to/);
 assert.ok(button,'the Back button is found');
 const classes=button[1].split(/\s+/);
 const rest=classes.find(c=>/^text-cyan-\d+$/.test(c)),hover=classes.find(c=>/^hover:text-cyan-\d+$/.test(c));
 assert.ok(rest&&hover,'the button keeps a resting and a hover colour');
 for(const c of [rest,hover]){const hex=CYAN[c.split('-').pop()];assert.ok(hex,c);
  // 16px semibold is normal size text, so it needs 4.5:1.
  assert.ok(ratio(hex,'#ffffff')>=4.5,`${c} (${hex}) on white is ${ratio(hex,'#ffffff').toFixed(2)}:1, below 4.5:1`)}
});
