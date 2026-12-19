// The Add Deadline sheet on the signed in Deadlines tab is 584 px tall on a phone.
// Its overlay centres it and does not scroll, so when less than 616 px is visible
// (the sheet plus the overlay's 16 px padding above and below), as with the phone
// keyboard up, the sheet ran past both edges: at 393x516 from 34 px above the top
// to 550 px, with its heading, close button and Add Deadline button out of reach.
// It must now be capped at the overlay's height and scroll inside itself, and
// still sit exactly where it did when it fits.
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const assert=require('node:assert/strict'),test=require('node:test');
const src=readFileSync(resolve(__dirname,'../account.html'),'utf8');

// the overlay and panel class lists of the sheet that holds the "Add Deadline" heading
function sheetClasses(){
 const m=src.match(/\{showAddDeadline&&<div className="([^"]*)"[^\n]*\n\s*<div className="([^"]*)"[^\n]*\n\s*<div[^\n]*\n\s*<h2[^\n]*<span>📅<\/span> Add Deadline<\/h2>/);
 assert.ok(m,'the Add Deadline sheet is found');
 return {overlay:m[1].split(/\s+/),panel:m[2].split(/\s+/)};
}

// Where the panel's box sits in an overlay of the given height, for a panel whose
// content is `content` px tall, following the Tailwind classes it has (16 px
// overlay padding from p-4, vertical centring from items-center).
function place({overlay,panel},height,content){
 assert.ok(overlay.includes('fixed')&&overlay.includes('inset-0')&&overlay.includes('p-4'),'the overlay covers the screen with 16 px padding');
 assert.ok(overlay.includes('items-center'),'the overlay centres the sheet vertically');
 const room=height-32;
 const capped=panel.includes('max-h-full');
 const scrolls=/^overflow(-y)?-(auto|scroll)$/;
 const box=capped?Math.min(content,room):content;
 const top=16+(room-box)/2;
 return {top,bottom:top+box,scrollsInside:capped&&content>room&&panel.some(c=>scrolls.test(c))};
}

test('with the phone keyboard up, the Add Deadline sheet stays on screen and scrolls inside itself',()=>{
 const s=sheetClasses();
 for(const visible of [516,450]){ // 393x852 less a 336 px keyboard, and a shorter screen
  const p=place(s,visible,584);
  assert.ok(p.top>=0,`at ${visible} px visible the sheet starts on screen (top ${p.top})`);
  assert.ok(p.bottom<=visible,`at ${visible} px visible the sheet ends on screen (bottom ${p.bottom})`);
  assert.equal(p.scrollsInside,true,`at ${visible} px visible the rest of the sheet can be scrolled to`);
 }
});

test('when the Add Deadline sheet fits, it sits where it did before',()=>{
 const s=sheetClasses();
 assert.deepEqual(place(s,667,584),{top:41.5,bottom:625.5,scrollsInside:false},'375x667: centred, as on main');
 assert.deepEqual(place(s,852,584),{top:134,bottom:718,scrollsInside:false},'393x852: centred, as on main');
 assert.ok(s.panel.includes('max-w-md')&&s.panel.includes('w-full'),'the panel keeps its width');
 assert.ok(!s.panel.some(c=>/^(m|my|mt|mb)-/.test(c)),'the panel has no vertical margin, so centring is unchanged');
});
