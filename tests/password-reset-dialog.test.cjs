const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const assert=require('node:assert/strict'),test=require('node:test');
const src=readFileSync(resolve(__dirname,'../account.html'),'utf8');
// The signed-out screen (view==='landing') and the reset dialog it opens.
const landing=src.slice(src.indexOf("if(view==='landing'){return("));
const dialog=landing.split('\n').find(line=>line.includes('{showPasswordReset&&'));

test('the reset dialog is exposed as a modal dialog named by its heading',()=>{
 assert.ok(dialog,'the signed-out screen renders the reset dialog');
 assert.match(dialog,/<div role="dialog" aria-modal="true" aria-labelledby="lb-reset-title"/);
 assert.match(dialog,/<h2 id="lb-reset-title"[^>]*>Reset Your Password<\/h2>/);
});

test('opening the dialog moves focus into it and the email field has a label',()=>{
 assert.match(dialog,/<input type="email" autoFocus aria-label="Email address"/);
 assert.match(dialog,/<button autoFocus onClick=\{closePasswordReset\}[^>]*>Got It!<\/button>/,'the sent state focuses its close button');
});

test('the page behind is inert while the dialog is open',()=>{
 assert.match(landing,/<header className="lb-top" inert=\{showPasswordReset\?'':undefined\}>/);
 assert.match(landing,/<main className="lb-auth-content" id="signup-section" inert=\{showPasswordReset\?'':undefined\}>/);
});

test('Escape, Cancel and Got It! close the dialog and return focus to Forgot password?',()=>{
 assert.match(dialog,/onKeyDown=\{e=>\{if\(e\.key==='Escape'\)closePasswordReset\(\)\}\}/);
 assert.equal((dialog.match(/onClick=\{closePasswordReset\}/g)||[]).length,2,'Cancel and Got It! both use closePasswordReset');
 const close=src.match(/function closePasswordReset\(\) \{([\s\S]*?)\n\}/);
 assert.ok(close,'closePasswordReset exists');
 for(const step of ['setShowPasswordReset(false)','setResetSent(false)',"setResetEmail('')","setResetError('')"])assert.ok(close[1].includes(step),step);
 assert.match(close[1],/getElementById\('lb-forgot-password'\)\?\.focus\(\)/);
 assert.match(landing,/<button type="button" id="lb-forgot-password" onClick=\{\(\)=>\{setResetEmail\(email\|\|''\);setShowPasswordReset\(true\)\}\}>Forgot password\?<\/button>/);
});
