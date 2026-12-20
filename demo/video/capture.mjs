// Records anim.html frame by frame through the Chrome DevTools protocol and muxes it with the narration.
// Usage: node demo/video/capture.mjs [fps] [fromSecond] [toSecond]
// Scene lengths = narration length (audio/NN.wav) + a pause. Output: demo/video/repo-to-readers.mp4
// (or preview.mp4 when a time range is given). Needs Google Chrome, ffmpeg and ffprobe; no npm packages.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const fps = Number(process.argv[2] || 30);
const from = Number(process.argv[3] || 0);
const PAUSE = 0.9;
const n = 9;
const len = (f) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString());
const audio = Array.from({ length: n }, (_, i) => path.join(here, 'audio', String(i + 1).padStart(2, '0') + '.wav'));
const DUR = audio.map((f, i) => +(len(f) + PAUSE + (i === n - 1 ? 1.5 : 0)).toFixed(3));
const total = DUR.reduce((a, b) => a + b, 0);
const to = Math.min(Number(process.argv[4] || total), total);
const preview = process.argv[3] !== undefined;
const out = path.join(here, preview ? 'preview.mp4' : 'repo-to-readers.mp4');
const tmpOut = out.replace(/\.mp4$/, '.part.mp4'); // written aside, renamed at the end, so an open player never sees a half-written file
console.log('scenes', DUR.join(' '), 'total', total.toFixed(1));

const work = mkdtempSync(path.join(tmpdir(), 'r2r-'));
// narration track: each scene's audio padded to its scene length
const list = DUR.map((d, i) => {
  const f = path.join(work, `a${i}.wav`);
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', audio[i], '-af', `apad=whole_dur=${d}`, '-ar', '48000', '-ac', '1', f]);
  return `file '${f}'`;
}).join('\n');
writeFileSync(path.join(work, 'alist.txt'), list);
const track = path.join(work, 'narration.wav');
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', path.join(work, 'alist.txt'), track]);

const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--remote-debugging-port=9333',
  `--user-data-dir=${path.join(work, 'profile')}`, '--window-size=1920,1080', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets;
for (let i = 0; i < 50; i++) { try { targets = await (await fetch('http://127.0.0.1:9333/json')).json(); break; } catch { await sleep(200); } }
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const waiting = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });

await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.CAPTURE=true;window.DUR=${JSON.stringify(DUR)};` });
await send('Page.navigate', { url: 'file://' + path.join(here, 'anim.html') });
await sleep(2500);
await send('Runtime.evaluate', { expression: 'document.fonts.ready.then(()=>Promise.all(["shots/tree.png","shots/diagram.png","shots/jira.png"].map(s=>new Promise(r=>{const i=new Image();i.onload=r;i.src=s;}))))', awaitPromise: true });

const ff = spawn('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', String(fps), '-i', '-',
  '-ss', String(from), '-t', String(to - from), '-i', track,
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-shortest', tmpOut], { stdio: ['pipe', 'inherit', 'inherit'] });
const frames = Math.round((to - from) * fps);
for (let f = 0; f < frames; f++) {
  const t = from + f / fps;
  await send('Runtime.evaluate', { expression: `window.render(${t})` });
  // the screenshot of the shots scene must wait for a new image to decode
  const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 92 });
  if (!ff.stdin.write(Buffer.from(shot.result.data, 'base64'))) await new Promise((r) => ff.stdin.once('drain', r));
  if (f % (fps * 10) === 0) console.log('t', t.toFixed(1));
}
ff.stdin.end();
await new Promise((r) => ff.on('close', r));
renameSync(tmpOut, out);
ws.close(); chrome.kill(); await new Promise((r) => chrome.on('exit', r));
rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
console.log('wrote', out);
