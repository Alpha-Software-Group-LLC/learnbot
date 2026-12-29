// The Add Deadline sheet on the signed in Deadlines tab is 584 px tall (measured at
// 375, 393, 852 and 1280 px wide). Its overlay centres it and does not scroll, so on
// a screen shorter than 616 px (the sheet plus the overlay's 16 px padding above and
// below) it ran past both edges, and below 534 px its heading, close button or Add
// Deadline button were cut off with no way to scroll to them: at 393x516 it ran from
// 34 px above the top to 550 px, and on a landscape phone (852x393) from 95.5 px
// above the top to 488.5 px. It must now be capped at the overlay's padded height
// and scroll inside itself.
// The cap follows the overlay, which is as tall as the page's own viewport. So it
// helps on landscape phones, in short windows, and in browsers that make the page
// shorter when the keyboard opens (the phone test's keyboard was simulated that way,
// with a 393x516 window). iOS Safari, and Chrome on Android since version 108, keep
// the page at full height under the keyboard, so there the sheet is laid out as before.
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

test('when the screen is shorter than the Add Deadline sheet, the sheet stays on screen and scrolls inside itself',()=>{
 const s=sheetClasses();
 for(const visible of [516,500,450,393]){ // the 393x516 window, a 1280x500 window, a 393x450 window, a landscape phone
  const p=place(s,visible,584);
  assert.ok(p.top>=0,`at ${visible} px visible the sheet starts on screen (top ${p.top})`);
  assert.ok(p.bottom<=visible,`at ${visible} px visible the sheet ends on screen (bottom ${p.bottom})`);
  assert.equal(p.scrollsInside,true,`at ${visible} px visible the rest of the sheet can be scrolled to`);
 }
});

test('when the Add Deadline sheet fits, the overlay still centres it at full width',()=>{
 const s=sheetClasses();
 assert.deepEqual(place(s,667,584),{top:41.5,bottom:625.5,scrollsInside:false},'375x667: centred, as on main');
 assert.deepEqual(place(s,852,584),{top:134,bottom:718,scrollsInside:false},'393x852: centred, as on main');
 assert.ok(s.panel.includes('max-w-md')&&s.panel.includes('w-full'),'the panel keeps its width');
});
