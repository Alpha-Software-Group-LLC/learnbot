// Signed in /account controls must have an accessible name (WCAG 4.1.2 and 1.3.1).
// axe (button-name, select-name, label) found these unnamed on main: the header gear
// button, the Courses add and remove icon buttons, the Timer course select, the account
// menu's close button, its five switches and its weekly goal slider, and the Add Deadline
// sheet's close button, date, time and course fields. With Lofi on, the menu's volume
// slider and stream select and the Timer tab's Lofi close button and stream select had
// no name either. Where a control has visible text next to it, its name must contain
// that text (WCAG 2.5.3), so the Add Deadline title and notes fields and the menu's main
// goal field are tied to their labels instead of being named by their placeholders.
// The five menu switches also say whether they are on (aria-pressed, WCAG 4.1.2).
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const assert = require('node:assert/strict');
const test = require('node:test');
const src = readFileSync(resolve(__dirname, '../account.html'), 'utf8');

// The JSX opening tag that starts at index i, read with braces and quotes in mind
// (so the ">" of an arrow function inside onClick={...} does not end it).
function tagAt(i) {
  let depth = 0;
  let quote = null;
  for (let j = i + 1; j < src.length; j++) {
    const c = src[j];
    if (quote) { if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === '>' && depth === 0) return { start: i, end: j + 1, text: src.slice(i, j + 1) };
  }
  assert.fail('unclosed tag at ' + i);
}

function between(startMark, endMark) {
  const a = src.indexOf(startMark);
  assert.ok(a >= 0, startMark + ' is found');
  const b = src.indexOf(endMark, a + startMark.length);
  assert.ok(b > a, endMark + ' is found after ' + startMark);
  return [a, b];
}

// Every <name ...> opening tag inside [a, b).
function tagsIn(name, [a, b]) {
  const out = [];
  const re = new RegExp('<' + name + '[\\s>]', 'g');
  re.lastIndex = a;
  for (let m; (m = re.exec(src)) && m.index < b;) out.push(tagAt(m.index));
  return out;
}

function only(name, range, needle) {
  const found = tagsIn(name, range).filter(t => t.text.includes(needle));
  assert.equal(found.length, 1, 'one <' + name + '> with ' + needle);
  return found[0];
}

function ariaLabel(tag) {
  const m = tag.text.match(/\saria-label=(?:"([^"]*)"|\{`([^`]*)`\})/);
  return m ? (m[1] ?? m[2]) : null;
}

// Text a button shows: its children with tags and comments removed.
function buttonText(tag) {
  const close = src.indexOf('</button>', tag.end);
  let inner = src.slice(tag.end, close).replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
  for (let i = inner.indexOf('<'); i >= 0; i = inner.indexOf('<')) {
    const t = tagAtIn(inner, i);
    inner = inner.slice(0, i) + inner.slice(t);
  }
  return inner.trim();
}
function tagAtIn(s, i) {
  let depth = 0;
  let quote = null;
  for (let j = i + 1; j < s.length; j++) {
    const c = s[j];
    if (quote) { if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === '>' && depth === 0) return j + 1;
  }
  return s.length;
}

// The label element tied to a field by htmlFor, and that the id is used once.
function labelFor(tag) {
  const id = (tag.text.match(/\sid="([^"]+)"/) || [])[1];
  assert.ok(id, 'has an id for its label: ' + tag.text.slice(0, 90));
  assert.equal(src.split('id="' + id + '"').length - 1, 1, 'id ' + id + ' is used once');
  const m = src.match(new RegExp('<label htmlFor="' + id + '"[^>]*>([^<]*)</label>'));
  assert.ok(m, 'a <label htmlFor="' + id + '"> with plain text exists');
  return m[1];
}

const header = only('button', [0, src.length], 'onClick={()=>setShowMenu(true)}');
const courses = between("{tab==='courses'&&(", "{tab==='deadlines'&&(");
const menu = between('{showMenu&&<div', '{/* Add Deadline Modal */}');
const sheet = between('{showAddDeadline&&<div', '\n    </div>}');
const lofiPlayer = between('{/* Lofi Music Player */}', '{/* Timer */}');

test('the header gear button and every button in the Courses tab, the account menu and the Add Deadline sheet have a name', () => {
  const buttons = [header, ...tagsIn('button', courses), ...tagsIn('button', menu), ...tagsIn('button', sheet)];
  assert.ok(buttons.length >= 15, 'found the buttons (' + buttons.length + ')');
  const unnamed = buttons.filter(t => !ariaLabel(t) && !buttonText(t)).map(t => t.text.slice(0, 80));
  assert.deepEqual(unnamed, [], 'buttons with no text and no aria-label');
});

test('icon only buttons are named for what they do', () => {
  assert.equal(ariaLabel(header), 'Account menu', 'header gear button');
  assert.equal(ariaLabel(only('button', courses, 'onClick={addCourse}')), 'Add course', 'Courses plus button (next to the "Add course" field)');
  assert.equal(ariaLabel(only('button', courses, 'setCourses(courses.filter(')), 'Remove ${c.name}', 'Courses x button names its course');
  assert.equal(ariaLabel(only('button', menu, 'onClick={()=>setShowMenu(false)}')), 'Close', 'account menu x button');
  const sheetClose = tagsIn('button', sheet).filter(t => t.text.includes('onClick={()=>setShowAddDeadline(false)}') && !buttonText(t));
  assert.equal(sheetClose.length, 1, 'one icon only close button in the Add Deadline sheet');
  assert.equal(ariaLabel(sheetClose[0]), 'Close', 'Add Deadline x button');
});

test('the account menu switches are named with the words shown next to them (WCAG 2.5.3)', () => {
  const switches = tagsIn('button', menu).filter(t => /className=\{?[`"][^`"]*\bw-12 h-6\b/.test(t.text));
  assert.equal(switches.length, 5, 'five switches: email, SMS, timer end sound, tick sound, lofi');
  const seen = [];
  for (const t of switches) {
    const before = src.slice(menu[0], t.start);
    const spans = [...before.matchAll(/<span className="text-white text-sm font-semibold">([^<]+)<\/span>/g)];
    const visible = spans[spans.length - 1][1].replace(/^[^\p{L}\p{N}]+/u, '').trim();
    const name = ariaLabel(t);
    assert.ok(name && name.toLowerCase().includes(visible.toLowerCase()), 'switch next to "' + visible + '" is named "' + name + '"');
    seen.push(visible);
  }
  assert.deepEqual(seen, ['Email Reminders', 'SMS Reminders', 'Timer End Sound', 'Tick Sound', 'Enable Lofi']);
});

test('the Timer course select, the Add Deadline date, time and course fields and the weekly goal slider have names', () => {
  assert.equal(ariaLabel(only('select', [0, src.length], 'onChange={e=>setSelectedCourse(e.target.value)}')), 'Course', 'Timer course select');
  assert.equal(labelFor(only('input', sheet, 'date:e.target.value')), 'Date *', 'Add Deadline date field');
  assert.equal(labelFor(only('input', sheet, 'time:e.target.value')), 'Time', 'Add Deadline time field');
  assert.equal(labelFor(only('select', sheet, 'course:e.target.value')), 'Course', 'Add Deadline course select');
  assert.equal(labelFor(only('input', menu, 'setWeeklyTarget(')), 'Weekly Study Goal:', 'account menu weekly goal slider');
});

test('the account menu switches say whether they are on, using the same state as their colour', () => {
  const switches = tagsIn('button', menu).filter(t => /className=\{?[`"][^`"]*\bw-12 h-6\b/.test(t.text));
  assert.equal(switches.length, 5, 'five switches');
  const states = switches.map(t => {
    const pressed = (t.text.match(/\saria-pressed=(?:\{(\w+)\}|"(false)")/) || []);
    const colour = (t.text.match(/\$\{(\w+)\?'bg-green-400'/) || [])[1] || 'false';
    assert.ok(pressed[0], 'switch "' + ariaLabel(t) + '" has aria-pressed');
    assert.equal(pressed[1] || pressed[2], colour, 'switch "' + ariaLabel(t) + '" is pressed when it shows green');
    return colour;
  });
  assert.deepEqual(states, ['emailReminders', 'false', 'endSound', 'timerSound', 'lofiEnabled']);
});

test('the Lofi controls in the account menu and the Timer tab have names', () => {
  assert.equal(labelFor(only('input', menu, 'setLofiVolume(')), 'Volume:', 'account menu Lofi volume slider');
  assert.equal(labelFor(only('select', menu, 'setLofiStream(')), 'Stream:', 'account menu Lofi stream select');
  assert.equal(ariaLabel(only('button', lofiPlayer, 'onClick={()=>setLofiEnabled(false)}')), 'Turn off Lofi Music', 'Timer tab Lofi x button (panel heading "Lofi Music")');
  assert.equal(ariaLabel(only('select', lofiPlayer, 'setLofiStream(')), 'Lofi stream', 'Timer tab Lofi stream select');
});

test('fields with a visible label are named by it, not by their placeholder (WCAG 2.5.3)', () => {
  assert.equal(labelFor(only('input', sheet, 'title:e.target.value')), 'Title *', 'Add Deadline title field');
  assert.equal(labelFor(only('input', sheet, 'notes:e.target.value')), 'Notes', 'Add Deadline notes field');
  assert.equal(labelFor(only('input', menu, 'setGoal(')), 'Main Goal:', 'account menu main goal field');
});
