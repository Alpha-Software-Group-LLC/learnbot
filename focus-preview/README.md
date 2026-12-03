# LearnBot Preview

An independent, browser-local prototype: Focus → recall → earned XP. It does not connect to learnbot.us, any existing data, Supabase, Firebase, billing, or AI.

## Preview
Serve this folder from a static origin (e.g. `python3 -m http.server 8000`, then visit localhost:8000) or open index.html for a basic offline file preview. The browser may restrict persistent storage when opening a file directly.

## Test
`node --test engine.test.cjs`. The timer stores its end time so reload/resume is deterministic; device-only progress is stored in localStorage. A 15-second demo tests the whole flow without polluting XP or history.

## Install
The manifest, 192/512 PNG icon, Apple touch icon and same-origin offline app shell are included. The worker installs on HTTPS and localhost, not file://. On supported Android/desktop browsers, install using the browser menu after the page is served; iPhone/iPad users can use Safari’s Add to Home Screen. There is no claim of app-store release, background alarms, cloud sync, or platform-device certification. Progress is local to each browser/origin. For offline use, first load the app shell online once. The worker does not cache API or private payloads.
