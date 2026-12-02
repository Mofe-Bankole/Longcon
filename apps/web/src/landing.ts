import { redact, scoreContact, TACTICS, verdictFor, type ContactRisk, type TacticId, type TaggedMessage } from '@longcon/core';
import { renderArc } from '@longcon/ui';
import { CONVERSATIONS, type DemoConversation } from './corpus';
import { esc } from './panel';
import './landing.css';

/**
 * The front door: Margaret's three weeks, told one scroll at a time.
 * Every message is a real line from the demo conversation, and every verdict and Arc on this page
 * is computed by Longcon's real risk engine and redaction code, not drawn by hand.
 */
const REPO = 'https://github.com/Mofe-Bankole/Longcon';
const DAY = 86_400_000;

interface Step { title: string; body: string; lines: string[] }

/** The story. `lines` are prefixes of real messages from contracts/corpus/romance_oil_rig.json. */
const STEPS: Step[] = [
  {
    title: 'A kind stranger.',
    body: 'Mark says he is an engineer on an oil rig: romantic, far away, and impossible to check. By that evening he calls her his destiny.',
    lines: ['You came up in my suggestions', 'Nice to meet you, Mark', 'Good morning my queen. God brought', 'That is very fast, Mark'],
  },
  {
    title: 'Somewhere quieter.',
    body: 'He moves her from email to Telegram, away from the inbox that filters scams, and away from anyone else who might see.',
    lines: ['This email is slow', 'All right. I will add you on Telegram'],
  },
  {
    title: 'Just between us.',
    body: 'He asks her not to tell her children: the people most likely to recognise what is happening.',
    lines: ['My love, I have something to ask', 'Why not? They are my family'],
  },
  {
    title: 'The story.',
    body: 'An uncle with a trading platform that pays 30% a week. Margaret has her doubts, and she is right to.',
    lines: ['My love, my uncle is a trader', 'Thirty percent a week'],
  },
  {
    title: 'The crisis.',
    body: 'His account is frozen. There is a fee. It has to be paid today. Urgency leaves no time to ask anyone.',
    lines: ['Margaret, my account is frozen', 'They want $1,500'],
  },
  {
    title: 'The ask.',
    body: 'Sixteen days in, he asks for the money. Every message on its own looked harmless. The pattern never did.',
    lines: ['I am sorry to ask you, Margaret', 'I need to think about this'],
  },
];

/** Real lines (and Mark's real sender address) that the privacy section redacts live, in one pass, like the app. */
const PRIVATE_LINES = ['From: mark.engineer@example.com', 'You came up in my suggestions', 'Margaret, my account is frozen'];

interface Built {
  conv: DemoConversation;
  steps: { step: Step; day: number; msgs: DemoConversation['messages']; risk: ContactRisk }[];
}

function build(): Built {
  const conv = CONVERSATIONS.find((c) => c.id === 'romance_oil_rig')!;
  const first = conv.messages[0]!;
  const tagged = (upTo: number): TaggedMessage[] =>
    conv.messages
      .filter((m) => m.sentAt <= upTo)
      .map((m) => ({
        messageId: m.id,
        contactId: conv.id,
        sentAt: m.sentAt,
        hits: m.fromUser ? [] : (conv.expected.get(m.id) ?? []).map((tactic: TacticId) => ({ tactic, evidence: m.text })),
        route: 'on_device' as const,
        latencyMs: 0,
      }));
  const steps = STEPS.map((step) => {
    const msgs = step.lines.map((p) => {
      const m = conv.messages.find((x) => x.text.startsWith(p));
      if (!m) throw new Error(`landing: no message starts with "${p}"`);
      return m;
    });
    const last = Math.max(...msgs.map((m) => m.sentAt));
    return { step, day: Math.floor((msgs[0]!.sentAt - first.sentAt) / DAY) + 1, msgs, risk: scoreContact(conv.id, tagged(last)) };
  });
  return { conv, steps };
}

const LOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 11V8a5 5 0 0 1 10 0v3M5 11h14v10H5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';
const CLOUD = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 18a4 4 0 0 1-.5-8A6 6 0 0 1 18 9.5a4.3 4.3 0 0 1-.5 8.5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';
const SPEAKER = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9zM16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const chips = (m: DemoConversation['messages'][number], conv: DemoConversation) =>
  (conv.expected.get(m.id) ?? [])
    .map((t: TacticId) => `<span class="sign-chip stage-${TACTICS[t].stage}">${esc(TACTICS[t].plain)}</span>`)
    .join('');

const bubble = (m: DemoConversation['messages'][number], conv: DemoConversation, i: number) =>
  `<li class="pb ${m.fromUser ? 'pb--out' : 'pb--in'}" data-step="${i}">
     <p>${esc(m.text)}</p>${m.fromUser ? '' : `<div class="pb__signs">${chips(m, conv)}</div>`}
   </li>`;

/**
 * The privacy demo: real lines, redacted in ONE pass by Longcon's own `redact()` (as the judge summary is).
 * Only what the code actually replaced is highlighted, so the page can't overclaim.
 */
function redactionPairs(conv: DemoConversation): { before: string; after: string }[] {
  const lines = PRIVATE_LINES.map((p) => (p.startsWith('From: ') ? p : conv.messages.find((m) => m.text.startsWith(p))!.text));
  const r = redact(lines.join('\n'), ['Margaret', 'Mark']);
  const originals = [...new Set(Object.values(r.map))].sort((a, b) => b.length - a.length);
  const hit = originals.length ? new RegExp(originals.map((o) => esc(o).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g') : null;
  const after = r.text.split('\n');
  return lines.map((l, i) => ({
    before: hit ? esc(l).replace(hit, (m) => `<mark class="pv__hit">${m}</mark>`) : esc(l),
    after: esc(after[i] ?? '').replace(/(\[[A-Z_]+\d*\])/g, '<mark class="pv__ph">$1</mark>'),
  }));
}

export function mountLanding(root: HTMLElement): void {
  const { conv, steps } = build();
  const pairs = redactionPairs(conv);
  const final = steps.at(-1)!.risk;
  const v = verdictFor(final, 'Mark');

  root.innerHTML = `
  <div class="lp">
    <header class="lp-nav">
      <a class="brand" href="#/"><span class="brand__mark"></span>Longcon</a>
      <nav aria-label="Main"><a href="#/about">How it works</a><a href="${REPO}">GitHub</a><a class="btn btn--primary btn--small" href="#/demo">Try the demo</a></nav>
    </header>

    <section class="lp-hero">
      <p class="lp-eyebrow"><span class="lp-eyebrow__dot"></span>Private scam protection, on your own device</p>
      <h1>One message looks harmless.<br><em>Three weeks</em> tell the truth.</h1>
      <p class="lp-sub">Romance, crypto and fake-job scams are built slowly, one kind message at a time.
        Longcon reads the whole conversation, on your own device, and tells you in plain words when it is turning into a scam.</p>
      <div class="lp-ctas">
        <a class="btn btn--primary btn--lg" href="#/demo">Try the demo</a>
        <a class="btn btn--lg" href="#/demo/own">Check your own conversation</a>
      </div>
      <div class="lp-arcbar" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
      <a class="lp-cue" href="#story">Follow Margaret's three weeks <span aria-hidden="true">↓</span></a>
    </section>

    <section class="st" id="story" aria-label="Margaret's three weeks with Mark">
      <div class="st__intro">
        <p class="lp-kicker">A true-to-life story, from our demo</p>
        <h2 class="lp-h2">Margaret is 71. Mark is kind, attentive, and not who he says he is.</h2>
      </div>
      <div class="st__grid">
        <div class="st__sticky">
          <div class="ph" aria-hidden="true">
            <div class="ph__top"><span class="ph__av">M</span><span class="ph__who"><b>Mark</b><span class="ph__ch">Email</span></span><span class="ph__day">Day 1</span></div>
            <ol class="ph__msgs">${steps.map((s, i) => s.msgs.map((m) => bubble(m, conv, i)).join('')).join('')}</ol>
            <div class="ph__lc">
              <div class="ph__lc-head"><span class="brand__mark"></span><span class="ph__lc-title"></span></div>
              <div class="ph__arc"></div>
            </div>
          </div>
        </div>
        <div class="st__steps">
          ${steps
            .map(
              (s, i) => `
            <article class="st-step" data-i="${i}">
              <p class="st-step__day">Day ${s.day}</p>
              <h3>${esc(s.step.title)}</h3>
              <p class="st-step__body">${esc(s.step.body)}</p>
              <div class="st-step__inline" aria-hidden="true">
                <ol>${s.msgs.filter((m) => !m.fromUser).map((m) => bubble(m, conv, i)).join('')}</ol>
              </div>
              <p class="st-step__lc level-${s.risk.level}"><span class="brand__mark"></span>Longcon: <b>${esc(verdictFor(s.risk, 'Mark').title)}</b></p>
            </article>`,
            )
            .join('')}
        </div>
      </div>
      <div class="st__end">
        <p class="lp-kicker">What Margaret sees</p>
        <div class="vc level-${v.level}">
          <p class="vc__title">${esc(v.title)}</p>
          <p class="vc__sentence">${esc(v.sentence)}</p>
          <p class="vc__action">${esc(v.action)}</p>
        </div>
        <p class="st__note">Longcon was warning her long before the money came up. A spam filter, reading one message at a time, would have passed every one.</p>
      </div>
    </section>

    <section class="pv reveal" aria-labelledby="pv-h">
      <p class="lp-kicker">Privacy-preserving by design</p>
      <h2 class="lp-h2" id="pv-h">Her messages stay with her.</h2>
      <p class="lp-lead">Gemini Nano reads the conversation on Margaret's own device. If she asks Google for a second opinion,
        Longcon sends only the warning signs, with a short quote each, after removing names, email addresses, and phone and account numbers.</p>
      <div class="pv__grid">
        <div class="pv__panel pv__panel--device">
          <p class="pv__label">${LOCK} On her device: the whole conversation</p>
          <ul>${pairs.map((p) => `<li>${p.before}</li>`).join('')}</ul>
        </div>
        <div class="pv__arrow" aria-hidden="true"><span>only if she asks</span></div>
        <div class="pv__panel pv__panel--cloud">
          <p class="pv__label">${CLOUD} What Google would see</p>
          <ul>${pairs.map((p, i) => `<li style="--d:${i * 450}ms">${p.after}</li>`).join('')}</ul>
        </div>
      </div>
      <p class="pv__foot">Redacted live on this page by Longcon's own code. In the app, the card shows <b>exactly</b> what was sent, every time.</p>
    </section>

    <section class="hy2 reveal" aria-labelledby="hy-h">
      <p class="lp-kicker">Hybrid AI with Firebase AI Logic</p>
      <h2 class="lp-h2" id="hy-h">The private part first. The cloud only when asked.</h2>
      <ol class="hy2__row">
        <li class="hy2__step"><span class="hy2__n">1</span><b>Quick check</b><p>Every message, instantly. Never enough on its own to say "scam".</p></li>
        <li class="hy2__step hy2__step--nano"><span class="hy2__n">2</span><b>Gemini Nano</b><p>Labels 12 warning signs, on the device. Nothing leaves.</p></li>
        <li class="hy2__step"><span class="hy2__n">3</span><b>The Arc</b><p>A tested engine scores the pattern across weeks.</p></li>
        <li class="hy2__step hy2__step--cloud"><span class="hy2__n">4</span><b>Second opinion</b><p>Gemini in the cloud, only if you ask, only on the redacted signs.</p></li>
      </ol>
      <div class="hy2__zones" aria-hidden="true"><span class="hy2__zone hy2__zone--device">${LOCK} On your device</span><span class="hy2__zone hy2__zone--cloud">${CLOUD} Cloud</span></div>
      <p class="lp-center"><a class="lp-link" href="#/about">Exactly what leaves the device, the limits, and the evidence →</a></p>
    </section>

    <section class="lp-band reveal">
      <p class="lp-num" data-to="4.885">$0.000 billion</p>
      <p class="lp-band__lead">lost to fraud by people aged 60 and over in 2024, up 43% in one year, in reports to the FBI alone.</p>
      <p class="lp-band__src">Source: <a href="https://www.ic3.gov/AnnualReport/Reports/2024_IC3Report.pdf">FBI IC3, 2024 Internet Crime Report</a></p>
    </section>

    <section class="rd reveal" aria-labelledby="rd-h">
      <div class="rd__copy">
        <p class="lp-kicker">Readable by anyone</p>
        <h2 class="lp-h2" id="rd-h">Written for the people scammers target.</h2>
        <ul class="rd__list">
          <li><b>Big, clear type.</b> Atkinson Hyperlegible, designed for low-vision readers.</li>
          <li><b>Plain words.</b> "Asked you to keep it secret", never "isolation tactic".</li>
          <li><b>One clear next step.</b> And never blaming: "these are signs scammers use".</li>
        </ul>
      </div>
      <div class="rd__try">
        <div class="vc vc--try level-${v.level}" style="--vc-scale:1">
          <p class="vc__title">${esc(v.title)}</p>
          <p class="vc__sentence">${esc(v.sentence)}</p>
          <p class="vc__action">${esc(v.action)}</p>
        </div>
        <div class="rd__controls">
          <button class="btn btn--primary rd__speak">${SPEAKER} Read this to me</button>
          <div class="rd__size" role="group" aria-label="Text size">
            <button class="btn" data-size="-1" aria-label="Smaller text">A−</button>
            <button class="btn" data-size="1" aria-label="Larger text">A+</button>
          </div>
        </div>
        <p class="rd__hint">Try it. This is the real card Longcon shows.</p>
      </div>
    </section>

    <section class="lp-final reveal">
      <span class="lp-final__mark" aria-hidden="true"></span>
      <h2 class="lp-h2">See the long view for yourself.</h2>
      <p class="lp-lead">Replay six conversations, three scams and three genuine ones, or check one of your own. Nothing is uploaded unless you allow it.</p>
      <div class="lp-ctas">
        <a class="btn btn--primary btn--lg" href="#/demo">Try the demo</a>
        <a class="btn btn--lg" href="#/demo/own">Check your own conversation</a>
      </div>
    </section>

    <footer class="lp-foot">
      <span><span class="brand__mark"></span> Longcon · Firebase AI Logic + Gemini Nano · #BuildHybridAI 2026</span>
      <span><a href="#/about">How it works &amp; limits</a> · <a href="#/bench">Benchmark</a> · <a href="${REPO}">GitHub</a> · Apache-2.0</span>
    </footer>
  </div>`;

  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  wireStory(root, steps);
  wireReadable(root, v);

  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        e.target.classList.add('in');
        if (e.target.classList.contains('lp-band')) countUp(e.target.querySelector('.lp-num')!, reduced);
        io.unobserve(e.target);
      }
    },
    { threshold: 0.2 },
  );
  root.querySelectorAll('.reveal').forEach((el) => io.observe(el));
}

function wireStory(root: HTMLElement, steps: Built['steps']): void {
  const ph = root.querySelector<HTMLElement>('.ph')!;
  const list = ph.querySelector<HTMLElement>('.ph__msgs')!;
  const arc = ph.querySelector<HTMLElement>('.ph__arc')!;
  const title = ph.querySelector<HTMLElement>('.ph__lc-title')!;
  const lc = ph.querySelector<HTMLElement>('.ph__lc')!;
  let active = -1;

  const show = (i: number) => {
    if (i === active) return;
    active = i;
    const s = steps[i]!;
    ph.querySelectorAll<HTMLElement>('.pb').forEach((b) => b.classList.toggle('on', Number(b.dataset.step) <= i));
    ph.querySelector('.ph__day')!.textContent = `Day ${s.day}`;
    ph.querySelector('.ph__ch')!.textContent = i === 0 ? 'Email' : 'Telegram';
    renderArc(s.risk, arc);
    const verdict = verdictFor(s.risk, 'Mark');
    title.textContent = verdict.title;
    lc.className = `ph__lc level-${verdict.level}`;
    root.querySelectorAll('.st-step').forEach((el, k) => el.classList.toggle('on', k === i));
    // Keep the newest message in view inside the phone.
    const last = [...list.querySelectorAll<HTMLElement>('.pb.on')].at(-1);
    if (last) list.scrollTo({ top: last.offsetTop + last.offsetHeight - list.clientHeight + 16, behavior: 'smooth' });
  };

  show(0);
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) if (e.isIntersecting) show(Number((e.target as HTMLElement).dataset.i));
    },
    { rootMargin: '-45% 0px -45% 0px' },
  );
  root.querySelectorAll('.st-step').forEach((el) => io.observe(el));
}

function wireReadable(root: HTMLElement, v: ReturnType<typeof verdictFor>): void {
  const card = root.querySelector<HTMLElement>('.vc--try')!;
  let scale = 1;
  root.querySelectorAll<HTMLButtonElement>('.rd__size button').forEach((b) => {
    b.onclick = () => {
      scale = Math.min(1.6, Math.max(0.85, scale + Number(b.dataset.size) * 0.15));
      card.style.setProperty('--vc-scale', String(scale));
    };
  });
  const speak = root.querySelector<HTMLButtonElement>('.rd__speak')!;
  if (!('speechSynthesis' in window)) {
    speak.hidden = true;
    return;
  }
  speak.onclick = () => {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(`${v.title}. ${v.sentence} ${v.action}`);
    u.rate = 0.92;
    speechSynthesis.speak(u);
  };
}

function countUp(el: HTMLElement, reduced: boolean): void {
  const to = Number(el.dataset.to);
  const t0 = performance.now();
  const dur = reduced ? 0 : 1600;
  const tick = (now: number) => {
    const p = dur ? Math.min(1, (now - t0) / dur) : 1;
    el.textContent = `$${(to * (1 - Math.pow(1 - p, 3))).toFixed(3)} billion`;
    if (p < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
