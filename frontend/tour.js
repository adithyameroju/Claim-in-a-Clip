// Screen preview (GitHub Pages only): explore every screen of the claim without an OpenAI key.
// It stands in for the voice call. There is no AI, no voice and no microphone: Asha's lines are fixed sample text,
// the customer's answers are fixed sample answers (one "Next" tap each), and the real claim engine moves the steps on.
// The video is never assessed here: the claim records it as "saved for the claims expert", never a damage verdict.
(function () {
  const S = window.CIC_Static || { on: false }, V = window.CIC_Voice;
  const T = { on: /[?&]tour=1/.test(location.search) };
  window.CIC_Tour = T;
  if (!V) return;

  const css = document.createElement('style');
  css.textContent = `.tour-tag,.tour-next{position:absolute;z-index:70;left:50%;transform:translateX(-50%);font-family:var(--font-sans,system-ui)}
  .is-phone .tour-tag,.is-phone .tour-next{position:fixed}
  .tour-tag{top:0;padding:5px 12px;border-radius:14px;background:rgba(255,255,255,.92);color:#3a1b9c;font-size:11.5px;font-weight:600;letter-spacing:.2px;box-shadow:0 2px 10px rgba(30,16,90,.14);white-space:nowrap;pointer-events:none}
  .tour-next{bottom:36px;display:flex;flex-direction:column;align-items:center;gap:6px;width:max-content;max-width:86%}
  .tour-next button{height:50px;padding:0 24px;border-radius:25px;border:0;background:#fff;color:#3a1b9c;font:600 15px var(--font-sans,system-ui);box-shadow:0 8px 24px rgba(30,16,90,.28);cursor:pointer;display:flex;align-items:center;gap:8px}
  .tour-next button:disabled{opacity:.55}
  .tour-next small{font-size:11.5px;color:rgba(255,255,255,.85);text-align:center;line-height:15px}
  .is-phone .tour-next{bottom:calc(22px + env(safe-area-inset-bottom,0px))}
  html.tour-cta .call .ctrls{padding-bottom:112px} html.tour-cta .call .capt{min-height:96px}`;
  document.head.appendChild(css);

  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const SHOTS = ['plate', 'chassis', 'damage', 'surround'];
  const SHOT_LINE = { plate: 'Show me the number plate first.', chassis: 'Now the chassis number. It is on the windscreen or the door frame.', damage: 'Now point the camera at the damage.', surround: 'Last one: walk slowly all around the car.' };
  // One sample line per step. Plain wording, English only.
  const LINE = {
    ncb: 'I am sorry that happened. Before we go ahead: a claim can affect your No Claim Bonus. It is on your screen. Shall we go ahead?',
    vehicle: 'Is this the car that was damaged?',
    describe: 'Thanks. How did it happen, and what got damaged?',
    follow_up: 'Was anyone hurt, and can the car be driven?',
    video_offer: 'Let us do a short video of your car. It takes about two minutes.',
    assess_damage: 'Thank you. Your video is saved for the claims expert.',
    offer_quick: 'You can take a quick money settlement, or get it repaired at a network garage. Which do you prefer?',
    location: 'Where is the car right now? Share your location or type the address.',
    garage_reco: 'Here is a recommended ACKO network garage near you. Shall we go with it?',
    garage_list: 'Here are a few more garages near you. Pick the one you like.',
    pickup_offer: 'We can pick up your car for free, or you can drop it yourself.',
    pickup_slot: 'Pick a day and a time for the pickup.',
    review: 'Please check your claim details. Shall I file your claim?',
    filed: 'Your claim is filed. Is there anything else I can help with?',
    draft: 'Your claim is saved as a draft. You can finish it any time from Claims.',
  };
  // Sample customer answers for the steps that are spoken in the real call. Screens with buttons are tapped as usual.
  const STORY = { incident_type: 'accident', what_happened: 'Reversing out of parking, hit a pillar', story_clear: 'yes' };
  const DETAILS = { incident_type: 'accident', how: 'reversing out of the parking spot', other_vehicle: 'no', damage_described: 'rear bumper cracked', injuries: 'no', when: 'today', driver: 'yes', drivable: 'yes' };
  const NEXT = {
    story: { label: 'Tell Asha what happened', said: 'I was reversing out of the parking and hit a pillar. The back bumper is cracked.', tool: ['save_claim_facts', STORY] },
    describe: { label: 'Answer Asha', said: 'I was reversing slowly. No other car. The rear bumper is cracked. Nobody is hurt, it happened today, I was driving and it can be driven.', tool: ['save_claim_facts', DETAILS] },
    follow_up: { label: 'Answer Asha', said: 'Nobody is hurt. It happened today, I was driving, and the car can be driven.', tool: ['save_claim_facts', DETAILS] },
    video_offer: { label: 'Start the video survey', said: 'Okay, let us do it.', tool: ['start_video_survey', {}] },
    filed: { label: 'End the call', said: 'No, that is all. Thank you.', bye: true },
    draft: { label: 'End the call', said: 'That is all, thanks.', bye: true },
  };

  function tourVoice(opts) {
    let closed = false, last = null, speaking = false, busy = false, waiters = [], tagEl = null, nextEl = null, rT = null;
    const host = () => document.querySelector('.phone') || document.body;
    const phase = (p) => opts.onPhase && opts.onPhase(p);
    const step = () => (opts.step ? opts.step() : '');
    const claim = () => (opts.claim ? opts.claim() : null);
    const first = String(opts.name || '').trim().split(/\s+/)[0];
    const say = async (text) => {
      if (closed || !text) return;
      speaking = true; phase('speaking'); opts.onAssistantText && opts.onAssistantText(text);
      const w = waiters; waiters = []; w.forEach(f => { try { f(); } catch (e) {} });
      await sleep(Math.min(2600, 900 + text.length * 18));
      speaking = false; if (!closed) phase('listening');
    };
    const tag = () => { if (tagEl) return; tagEl = document.createElement('div'); tagEl.className = 'tour-tag'; tagEl.setAttribute('role', 'status'); tagEl.textContent = 'Screen preview · sample answers, no AI or voice'; host().appendChild(tagEl); };
    // The tag sits just under the progress bar (the phone frame on desktop is scaled, so measure and divide).
    const place = () => {
      const j = document.querySelector('.call .journey'); if (!tagEl || !j) return;
      const phone = document.documentElement.classList.contains('is-phone'), ps = phone ? 1 : (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ps')) || 1);
      tagEl.style.top = ((j.getBoundingClientRect().bottom - (phone ? 0 : host().getBoundingClientRect().top)) / ps + 12) + 'px';
      tagEl.style.display = step() === 'video' ? 'none' : '';
    };
    const draw = () => {
      if (nextEl) { nextEl.remove(); nextEl = null; }
      place(); const n = NEXT[step()]; document.documentElement.classList.toggle('tour-cta', !closed && !!n); if (closed || !n) return;
      nextEl = document.createElement('div'); nextEl.className = 'tour-next';
      const b = document.createElement('button'); b.type = 'button'; b.textContent = n.label + '  →'; b.disabled = busy;
      const sm = document.createElement('small'); sm.textContent = 'Sample answer: "' + n.said + '"';
      b.onclick = () => go(n); nextEl.append(b, sm); host().appendChild(nextEl);
    };
    const go = async (n) => {
      if (busy || closed) return; busy = true; draw();
      opts.onUserText && opts.onUserText(n.said);
      try { if (n.bye) { await api.sayBye('preview'); return; } await opts.onTool(n.tool[0], n.tool[1]); }
      finally { busy = false; react(); }
    };
    const react = () => { clearTimeout(rT); rT = setTimeout(async () => {
      if (closed) return;
      const s = step();
      if (s !== last) {
        last = s; draw();
        if (s === 'video') { const c = claim(), k = SHOTS.find(x => !(c && c.shots && c.shots[x])); await say(k ? SHOT_LINE[k] : ''); }
        else await say(LINE[s]);
        if (s === 'assess_damage' && !closed) {   // no AI here: the video is only saved for the claims expert, never judged
          await opts.onTool('record_damage_assessment', { level: 'unclear', parts: [], seen: '', airbags: 'not_visible', leak: 'not_visible', frame_bent: 'no', loose_part: 'no' });
          react();
        }
      }
      draw();
    }, 180); };
    const api = {
      interrupt() {}, deferReply() {}, newStep() {}, setPace() {}, setFinal() {}, pauseSilence() {}, hold() {}, setMuted() {}, sendFrame() {},
      onNextSpeech(cb) { waiters.push(cb); },
      settle() { return Promise.resolve(); }, heard() { return null; }, isBusy() { return busy; }, language() { return ''; },
      levels() { return { mic: 0, ai: speaking ? .25 + Math.random() * .35 : 0 }; },
      // A tap on a screen arrives as an app note. A video step tapped (Capture or Skip) is confirmed as captured.
      sendText(t) {
        if (closed) return;
        if (step() === 'video' && /captured/i.test(String(t))) { const c = claim(), k = SHOTS.find(x => !(c && c.shots && c.shots[x])); say('Got it, captured. ' + (k ? SHOT_LINE[k] : '')); return; }
        react();
      },
      async sayBye() { if (closed) return; const b = (opts.byeText && opts.byeText()) || ('Thank you' + (first ? ', ' + first : '') + '. Take care.'); await say(b); api.stop('complete'); },
      stop(why) { if (closed) return; closed = true; clearTimeout(rT); window.removeEventListener('resize', place); document.documentElement.classList.remove('tour-cta'); nextEl && nextEl.remove(); tagEl && tagEl.remove(); opts.onEnd && opts.onEnd(why); },
    };
    (async () => {
      tag(); window.addEventListener('resize', place); phase('speaking'); await sleep(400); place();
      const s = step(); last = s;
      await say(s === 'video' ? 'Let us do a short video of your car. ' + SHOT_LINE.plate : 'Hi' + (first ? ' ' + first : '') + ', I am Asha from ACKO. I am sorry to hear about your car. Tell me what happened.');
      draw();
    })();
    return api;
  }

  // Before the call, Pages visitors without a saved key choose: add their own key, or explore the screens without one.
  const real = V.startVoice;
  V.startVoice = async (opts) => {
    if (!T.on && S.on && !S.hasKey()) {
      const c = await S.ask(null, true);
      if (c === 'tour') T.on = true;
      else if (!c) { const v = tourVoice({ ...opts, onPhase() {}, onAssistantText() {} }); v.stop('error'); opts.onError && opts.onError('An OpenAI API key is needed to talk to Asha. You can also explore the screens without one.'); return v; }
    }
    return T.on ? tourVoice(opts) : real(opts);
  };
})();
