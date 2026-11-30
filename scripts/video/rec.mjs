// Headless recorder: drives the real Longcon app via CDP and screencasts each scene to frames.
// Usage: node rec.mjs <outDir> <durations.json> [scene ...]
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';

const OUT = process.argv[2];
const DUR = JSON.parse(readFileSync(process.argv[3], 'utf8')); // seconds of narration per scene
const ONLY = process.argv.slice(4);
const BASE = 'http://localhost:5173/';
const W = 1440, H = 810, DSF = 4 / 3;
const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const prof = `${OUT}/profile`;
rmSync(prof, { recursive: true, force: true });
const chrome = spawn(CHROME, [
  '--headless=new', `--window-size=${W},${H}`, '--remote-debugging-port=9333', `--user-data-dir=${prof}`,
  '--hide-scrollbars', '--force-device-scale-factor=1', '--no-first-run', '--mute-audio', '--lang=en-GB', 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });
let wsUrl;
for (let i = 0; i < 50 && !wsUrl; i++) {
  await sleep(200);
  try {
    const list = await (await fetch('http://127.0.0.1:9333/json/list')).json();
    wsUrl = list.find((t) => t.type === 'page')?.webSocketDebuggerUrl;
  } catch {}
}
const ws = new WebSocket(wsUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
const listeners = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    const { res, rej } = pending.get(m.id);
    pending.delete(m.id);
    m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
  } else listeners.forEach((f) => f(m));
};
const cdp = (method, params = {}) =>
  new Promise((res, rej) => {
    const i = ++id;
    pending.set(i, { res, rej });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
const js = async (expr) => {
  const r = await cdp('Runtime.evaluate', { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval failed');
  return r.result.value;
};
listeners.push((m) => {
  if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type))
    console.log('[page]', m.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 300));
});
await cdp('Page.enable');
await cdp('Runtime.enable');
await cdp('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: DSF, mobile: false });
await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });

// --- screencast ---
let frames = null, frameDir = '', t0 = 0;
listeners.push(async (m) => {
  if (m.method !== 'Page.screencastFrame') return;
  const { data, metadata, sessionId } = m.params;
  cdp('Page.screencastFrameAck', { sessionId }).catch(() => {});
  if (!frames) return;
  const n = frames.length;
  writeFileSync(`${frameDir}/${String(n).padStart(5, '0')}.jpg`, Buffer.from(data, 'base64'));
  frames.push({ f: `${String(n).padStart(5, '0')}.jpg`, t: metadata.timestamp });
});
async function start(name) {
  frameDir = `${OUT}/${name}`;
  rmSync(frameDir, { recursive: true, force: true });
  mkdirSync(frameDir, { recursive: true });
  frames = [];
  t0 = Date.now() / 1000;
  await cdp('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
  // force a first frame
  await js(`document.body.style.outline='0px solid transparent'; await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))); document.body.style.outline='';`);
}
async function stop(name) {
  const end = Date.now() / 1000;
  await cdp('Page.stopScreencast');
  const fr = frames;
  frames = null;
  if (!fr.length) throw new Error(`no frames in ${name}`);
  // ffconcat with real durations
  let s = 'ffconcat version 1.0\n';
  for (let i = 0; i < fr.length; i++) {
    const d = (i + 1 < fr.length ? fr[i + 1].t : end) - fr[i].t;
    s += `file '${fr[i].f}'\nduration ${Math.max(0.001, d).toFixed(4)}\n`;
  }
  s += `file '${fr[fr.length - 1].f}'\n`;
  writeFileSync(`${frameDir}/list.txt`, s);
  console.log(`${name}: ${fr.length} frames, ${(end - fr[0].t).toFixed(1)}s`);
}

// --- page helpers ---
async function goto(url) {
  await cdp('Page.navigate', { url });
  await sleep(1500);
  await js(INJECT);
}
const INJECT = `
if (!document.getElementById('__cur')) {
  const c = document.createElement('div'); c.id='__cur';
  c.style.cssText='position:fixed;left:960px;top:700px;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:50%;background:rgba(30,30,30,.55);border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.35);z-index:99999;pointer-events:none;transition:left .7s cubic-bezier(.3,.7,.3,1),top .7s cubic-bezier(.3,.7,.3,1),transform .15s';
  document.body.append(c);
}
window.__smooth = (el, to, ms) => new Promise(r => { const from = el === window ? scrollY : el.scrollTop; const t0 = performance.now();
  const f = now => { const p = Math.min(1,(now-t0)/ms); const e = p<.5?2*p*p:1-Math.pow(-2*p+2,2)/2; const y = from+(to-from)*e; el===window?scrollTo(0,y):el.scrollTop=y; p<1?requestAnimationFrame(f):r(); }; requestAnimationFrame(f); });
`;
async function click(sel, { text, wait = 900 } = {}) {
  const ok = await js(`
    const els=[...document.querySelectorAll(${JSON.stringify(sel)})];
    const el = ${text ? `els.find(e=>e.textContent.includes(${JSON.stringify(text)}))` : 'els[0]'};
    if(!el) return false;
    el.scrollIntoView({block:'nearest'});
    const r=el.getBoundingClientRect(); const c=document.getElementById('__cur');
    c.style.left=(r.left+Math.min(r.width/2,60))+'px'; c.style.top=(r.top+r.height/2)+'px';
    await new Promise(r=>setTimeout(r,800)); c.style.transform='scale(.7)';
    await new Promise(r=>setTimeout(r,150)); c.style.transform=''; el.click(); return true;`);
  if (!ok) throw new Error(`click: not found ${sel} ${text ?? ''}`);
  await sleep(wait);
}
const scrollTo = (y, ms = 1500) => js(`await __smooth(window, ${y}, ${ms});`);
const scrollToSel = (sel, offset = 80, ms = 1500) =>
  js(`const el=document.querySelector(${JSON.stringify(sel)}); const y=el.getBoundingClientRect().top+scrollY-${offset}; await __smooth(window, y, ${ms});`);
const hideCursor = () => js(`document.getElementById('__cur').style.left='-60px';`);

// hold until the scene has lasted at least its narration (+pad)
async function hold(name, pad = 0.6) {
  const need = (DUR[name] ?? 0) + pad;
  const el = Date.now() / 1000 - t0;
  if (el < need) await sleep((need - el) * 1000);
}

const log = {};
const scenes = {
  async s1() {
    await goto(BASE);
    await start('s1');
    await sleep(2500);
    await scrollToSel('.ld-long', 40, 1800);
    await sleep(300);
    await js(`document.querySelector('.lv__replay')?.click()`);
    await hold('s1', 1.2);
    await stop('s1');
  },
  async s2() {
    await start('s2');
    await scrollToSel('.vs', 140, 1600);
    await sleep(Math.max(1000, (DUR.s2 * 0.55 - 1.6) * 1000));
    await scrollToSel('.ld-dark', 0, 1500);
    await hold('s2');
    await stop('s2');
  },
  async s3() {
    await start('s3');
    await scrollToSel('.hy', 160, 1600);
    await hold('s3');
    await stop('s3');
  },
  async warm() {
    await goto(`${BASE}#/demo`);
    await sleep(2500);
    await js(`document.querySelector('.model .consent input').click()`);
    const res = {};
    for (const who of ['Margaret & James', 'Daniel & Northwind', 'Daniel & Amaka', 'Margaret & Mark']) {
      await js(`[...document.querySelectorAll('.conv')].find(b=>b.textContent.includes(${JSON.stringify(who)})).click()`);
      await sleep(700);
      await js(`[...document.querySelectorAll('.bar__controls .btn')].find(b=>b.textContent.includes('Show all'))?.click()`);
      const t = Date.now();
      while (Date.now() - t < 300000) {
        await sleep(2000);
        const st = await js(`return {p: document.querySelectorAll('.sign-chip--provisional').length, n: document.querySelectorAll('.sign-chip').length, err: document.querySelector('.model__err')?.textContent, title: document.querySelector('.panel__title')?.textContent, pend: /checking/i.test(document.getElementById('panel').innerText)}`);
        if (st.p === 0 && !st.pend) { res[who] = st; break; }
        res[who] = st;
      }
      console.log(who, JSON.stringify(res[who]), Math.round((Date.now() - t) / 1000) + 's');
    }
    log.warm = res;
    await js(`[...document.querySelectorAll('.bar__controls .btn')].find(b=>b.textContent.includes('Reset')).click()`);
    await sleep(500);
    await js(`document.querySelector('.model .consent input').click()`);
    await sleep(800);
  },
  async s4() {
    await start('s4');
    await sleep(1500);
    await click('.model .consent input', { wait: 1200 });
    log.consent = await js(`return document.querySelector('.model').textContent`);
    await hold('s4');
    await stop('s4');
  },
  async s5() {
    await start('s5');
    await click('.bar__controls .btn--primary', { text: 'Play', wait: 300 });
    await hideCursor();
    const firstWarn = { at: null };
    // watch panel; stop when finished replay
    const begin = Date.now();
    for (;;) {
      await sleep(400);
      const st = await js(`return {bar: document.querySelector('.bar__title .muted')?.textContent, title: document.querySelector('.panel__title')?.textContent, done: !document.querySelector('.bar__controls .btn--primary')}`);
      if (!firstWarn.at && /warning signs|scam/i.test(st.title ?? '')) { firstWarn.at = st.bar; firstWarn.title = st.title; }
      if (st.done || Date.now() - begin > 120000) break;
    }
    log.firstWarning = firstWarn;
    await sleep(2500);
    log.final = await js(`return {bar: document.querySelector('.bar__title .muted')?.textContent, title: document.querySelector('.panel__title')?.textContent, chips: [...document.querySelectorAll('.sign-chip')].map(c=>c.className.includes('provisional')?'P':'C').join('')}`);
    await stop('s5');
  },
  async s6() {
    await start('s6');
    await js(`const p=document.getElementById('panel'); await __smooth(p.closest('aside')||p, 0, 600);`);
    await sleep(1500);
    await click('[data-act=speak]', { wait: 800 });
    await hideCursor();
    await hold('s6');
    await stop('s6');
  },
  async s7() {
    await start('s7');
    await click('[data-act=judge]', { wait: 500 });
    for (let i = 0; i < 60; i++) {
      await sleep(500);
      if (await js(`return !!document.querySelector('details.sent')`)) break;
    }
    log.judge = await js(`return (document.querySelector('details.sent pre')?.textContent?.slice(0,160) ?? '') + ' || ' + document.querySelector('.opinion')?.innerText?.slice(0,200) ?? document.getElementById('panel').innerText.slice(-400)`);
    await sleep(800);
    await js(`const s=document.querySelector('details.sent'); s?.scrollIntoView({block:'center', behavior:'smooth'});`);
    await sleep(2500);
    await click('details.sent summary', { wait: 600 });
    await js(`document.querySelector('details.sent')?.scrollIntoView({block:'center', behavior:'smooth'});`);
    await hold('s7');
    await stop('s7');
  },
  async s8() {
    await goto(`${BASE}?c=benign_long_distance`);
    await sleep(2000);
    await js(`document.querySelector('.model .consent input')?.click()`);
    await sleep(500);
    await start('s8');
    await sleep(1200);
    await click('.bar__controls .btn', { text: 'Show all', wait: 1500 });
    await hideCursor();
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      if (await js(`return !document.querySelector('.sign-chip--provisional') && !/checking/i.test(document.getElementById('panel').innerText)`)) break;
    }
    log.benign = await js(`return document.querySelector('.panel__title')?.textContent`);
    await hold('s8');
    await stop('s8');
  },
  async s9() {
    await start('s9');
    await click('.conv--own', { wait: 1000 });
    const chat = `[03/10/2026, 09:12] Daniel: Hello Grace, I saw your profile and felt I had to write. You have a kind face.
[03/10/2026, 09:40] Grace: Thank you, that is very sweet.
[05/10/2026, 20:02] Daniel: I am a surgeon with the UN in Yemen, my love. I think about you every day.
[07/10/2026, 21:15] Daniel: Let's move to Telegram, this app is not safe for my work.
[12/10/2026, 22:30] Daniel: Please don't tell your children about us yet, they will not understand.
[18/10/2026, 19:05] Daniel: My account is frozen and customs are holding my bags. Can you send $800 in iTunes gift cards? I will pay you back next week.`;
    await js(`const ta=document.querySelector('.import__text'); const t=${JSON.stringify(chat)}; ta.focus();
      for (let i=0;i<t.length;i+=9){ ta.value=t.slice(0,i+9); ta.dispatchEvent(new Event('input')); await new Promise(r=>setTimeout(r,14)); }`);
    await sleep(800);
    await click('[data-act=next]', { wait: 1200 });
    log.ownStep = await js(`return document.querySelector('.import')?.innerText?.slice(0,400) ?? 'no import'`);
    // pick the other person if asked
    const picked = await js(`const b=[...document.querySelectorAll('.import__who button, .import__who label')].find(e=>/Grace/.test(e.textContent)); if(b){b.click();return true} return false`);
    await sleep(800);
    await js(`const b=[...document.querySelectorAll('.import button')].find(e=>/check|next/i.test(e.textContent)); b?.click();`);
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      if (await js(`return !document.querySelector('.sign-chip--provisional') && !!document.querySelector('.sign-chip')`)) break;
    }
    log.own = { picked, title: await js(`return document.querySelector('.panel__title')?.textContent`) };
    await hold('s9');
    await stop('s9');
  },
  async s10() {
    await goto(`${BASE}#/about`);
    await sleep(1500);
    await start('s10');
    await scrollToSel('section:nth-of-type(2)', 60, 1800);
    await sleep(Math.max(500, (DUR.s10 * 0.45 - 1.8) * 1000));
    await goto(BASE);
    await js(`await __smooth(window, document.body.scrollHeight, 1);`);
    await sleep(200);
    await scrollToSel('.ld-final', 120, 10);
    await hold('s10', 2.0);
    await stop('s10');
  },
};

try {
  for (const [n, f] of Object.entries(scenes)) {
    if (ONLY.length && !ONLY.includes(n)) continue;
    // scenes that depend on previous page state run in sequence; s5-s7 need s4 first
    await f();
  }
} catch (e) {
  console.error('FAILED', e.message);
  process.exitCode = 1;
} finally {
  console.log(JSON.stringify(log, null, 1));
  writeFileSync(`${OUT}/log.json`, JSON.stringify(log, null, 1));
  ws.close();
  chrome.kill();
}
