// The claim session: ONE continuous voice call with Asha. The agent's tool calls drive what is on screen:
// orb (talking) -> live camera (video survey) -> upload sheet (licence / FIR) -> settlement choice -> done.
(function () {
  const { createElement: h, useState, useRef, useEffect, useLayoutEffect, Fragment } = React;
  const Orb = window.CIC_Orb, Track = window.CIC_Track;
  const fmt = (s) => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  const api = (path, body) => window.CIC_Voice.api(path, body);

  const PHASE_LABEL = { connecting: '', listening: 'Listening', user: 'I am listening', thinking: 'One moment', speaking: 'Asha is speaking' };
  const JOIN = ['Calling Asha', 'Asha is getting ready', 'Setting up a secure line', 'Asha is joining you'];
  const BACK = h('svg', { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: 'M15 5l-7 7 7 7' }));
  window.CIC_BackIcon = BACK;
  const SHOTS = ['Number plate', 'Front of the car', 'Damage close-up', 'Whole car'];
  const SHORT = ['Plate', 'Front', 'Damage', 'Whole'];
  const SHOT_ICON = ['M3 8h18v8H3zM7 12h2M12 12h5', 'M4 16l1.5-5h13L20 16M4 16h16v3H4zM7 19v1.5M17 19v1.5', 'M12 3l1.8 5.2L19 9l-4 3.5 1 5.5-4-2.8L8 18l1-5.5L5 9l5.2-.8z', 'M3 13l2-5h14l2 5M3 13v4h18v-4M3 13h18M7 17v2M17 17v2'];
  const HINTS = ['Fit the number plate in the frame', 'Show the front of the car', 'Get close to the damage', 'Step back, walk slowly around'];
  const DOC_TITLE = { rc: 'Registration Certificate (RC)', dl_owner: 'Driving licence', fir: 'FIR copy' };
  const DOC_HELP = { rc: 'A clear photo of the RC of your car, front side.', dl_owner: 'A clear photo of the licence of the person who was driving.', fir: 'A clear photo or PDF of the FIR copy from the police.' };
  const DOC_SHORT = { rc: 'the RC', dl_owner: 'their driving licence', fir: 'the FIR copy' };
  const WHERE = { with_me: 'With me', garage: 'At a garage', site: 'At the accident site', other: 'Somewhere else' };

  const MinCtx = React.createContext(null);
  // Every sheet starts with this handle: tap it to minimise the sheet and keep talking to Asha.
  function Grab() { const f = React.useContext(MinCtx); return h('button', { className: 'grab', type: 'button', onClick: f || undefined, 'aria-label': 'Minimise and keep talking' }, h('svg', { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: 'M6 10l6 6 6-6' }))); }
  const PILL = { upload: 'Upload document', vehicle: 'Confirm your car', add_vehicle: 'Add your car', offer: 'Quick settlement', summary: 'Review claim details', docs: 'Upload documents', draft: 'Claim draft', done: 'Claim reported', later: 'Video later', blocked: 'FIR needed' };
  const Svg = (d, s = 22, sw = 1.8) => h('svg', { width: s, height: s, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: sw, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d }));
  const MIC = window.CIC_MicIcon;
  const MUTE = (off) => h('svg', { width: 26, height: 26, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('rect', { x: 9, y: 3, width: 6, height: 12, rx: 3 }), h('path', { d: 'M5 11a7 7 0 0 0 14 0M12 18v3' }), off && h('path', { d: 'M3 3l18 18' }));
  const HANGUP = h('svg', { width: 26, height: 26, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: 'M4 14c4-4 12-4 16 0l-2 3-3-1.5V13c-2-.7-4-.7-6 0v2.5L6 17z' }));

  function useSize(ref) {
    const [s, setS] = useState({ w: 390, h: 844 });
    useLayoutEffect(() => {
      const el = ref.current; if (!el) return;
      const m = () => setS({ w: el.clientWidth || 390, h: el.clientHeight || 844 }); m();
      const ro = new ResizeObserver(m); ro.observe(el); return () => ro.disconnect();
    }, []);
    return s;
  }

  /* ---------- journey tracker ---------- */
  function Journey({ claim, mode }) {
    const theft = claim && claim.incident === 'theft';
    const steps = theft ? ['Incident', 'FIR', 'Licence', 'Review', 'Done'] : ['Details', 'Video', 'Settlement', 'Review', 'Done'];
    let idx = 0;
    if (claim) {
      if (claim.raised) idx = 4;
      else if (mode === 'summary' || mode === 'docs' || mode === 'draft') idx = 3;
      else if (theft) idx = claim.fir !== 'yes' ? 1 : 2;
      else if (claim.survey_done) idx = 2;
      else if (claim.survey_started) idx = 1;
    }
    return h('ol', { className: 'journey', 'aria-label': 'Claim progress' }, steps.map((s, i) =>
      h('li', { key: s, className: i < idx ? 'done' : i === idx ? 'now' : '', 'aria-current': i === idx ? 'step' : undefined },
        h('i', null), h('span', null, s))));
  }

  /* ---------- video survey layer ---------- */
  function Survey({ claim, voice, caption, phase, onSkip, onStopSurvey, onCamError, onVideo, onBack }) {
    const root = useRef(null), vid = useRef(null), cam = useRef(null), rec = useRef(null), chunks = useRef([]);
    const { w, h: hh } = useSize(root);
    const [secs, setSecs] = useState(0), [toast, setToast] = useState(''), [flash, setFlash] = useState(false), [err, setErr] = useState('');
    const done = [1, 2, 3, 4].filter(n => claim && claim.shots[n]).length;
    const shot = Math.min(done, 3), allDone = done >= 4;
    const prev = useRef(0);

    useEffect(() => {
      if (done > prev.current && done >= 1) { setToast(SHOTS[done - 1] + ' captured'); setFlash(true); setTimeout(() => setToast(''), 1700); setTimeout(() => setFlash(false), 1300); }
      prev.current = done;
    }, [done]);

    useEffect(() => {
      let dead = false, tm, frame, noCam;
      (async () => {
        try { cam.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false }); }
        catch (e) { if (!dead) { setErr(e.name === 'NotAllowedError' ? 'The camera is not allowed on this page right now.' : 'The camera is not available on this device.'); onCamError(); noCam = setTimeout(() => onStopSurvey(), 4200); } return; }
        if (dead) { cam.current.getTracks().forEach(t => t.stop()); return; }
        vid.current.srcObject = cam.current; vid.current.play().catch(() => {});
        try {
          const mt = ['video/webm;codecs=vp8', 'video/webm', 'video/mp4'].find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t));
          if (mt) { rec.current = new MediaRecorder(cam.current, { mimeType: mt, videoBitsPerSecond: 1500000 }); rec.current.ondataavailable = e => e.data.size && chunks.current.push(e.data); rec.current.start(1000); }
        } catch (e) {}
        tm = setInterval(() => setSecs(s => s + 1), 1000);
        // Show Asha what the camera sees, so she can guide like on a video call.
        const cv = document.createElement('canvas');
        frame = setInterval(() => {
          const v = vid.current; if (!v || !v.videoWidth || !voice.current || voice.current.isBusy()) return;
          const W = 640, H = Math.round(W * v.videoHeight / v.videoWidth); cv.width = W; cv.height = H;
          cv.getContext('2d').drawImage(v, 0, 0, W, H);
          voice.current.sendFrame(cv.toDataURL('image/jpeg', 0.6), true);
        }, 5500);
      })();
      return () => {
        dead = true; clearInterval(tm); clearInterval(frame); clearTimeout(noCam);
        const finish = (url) => onVideo(url);
        if (rec.current && rec.current.state !== 'inactive') {
          const r = rec.current; r.onstop = () => { cam.current && cam.current.getTracks().forEach(t => t.stop()); finish(chunks.current.length ? URL.createObjectURL(new Blob(chunks.current, { type: r.mimeType || 'video/webm' })) : null); };
          r.stop();
        } else cam.current && cam.current.getTracks().forEach(t => t.stop());
      };
    }, []);

    const boxTop = Math.round(hh * .27), boxH = Math.round(hh * .4), boxW = Math.round(w * .9);
    return h('div', { ref: root, className: 'survey layer' },
      h('video', { ref: vid, playsInline: true, muted: true, 'aria-label': 'Live camera' }),
      h('div', { className: 'vignette' }),
      !err && h('div', { className: 'hud' + (flash ? ' ok' : '') },
        h('div', { className: 'hudbox', style: { top: boxTop, height: boxH, left: (w - boxW) / 2, width: boxW } },
          ['tl', 'tr', 'bl', 'br'].map(c => h('i', { key: c, className: 'corner ' + c, style: { [c[0] === 't' ? 'top' : 'bottom']: 0, [c[1] === 'l' ? 'left' : 'right']: 0 } })),
          h('div', { className: 'scan' }),
          h(Track, { video: vid, shot: allDone ? 3 : shot, ok: flash, width: boxW, height: boxH })),
        h('div', { className: 'guide-lbl', style: { top: boxTop - 50 } }, h('em', null, allDone ? '✓' : shot + 1), h('span', { key: shot }, allDone ? 'All shots captured' : HINTS[shot]))),
      h('div', { className: 'hud-top' },
        h('button', { className: 'back-btn', onClick: onBack, 'aria-label': 'Back' }, BACK),
        h('span', { className: 'rec' }, h('i'), 'REC ' + fmt(secs)),
        h('span', { className: 'svy-count', 'aria-label': `${done} of 4 shots captured` }, h('b', null, allDone ? 4 : shot + 1), ' / 4')),
      h('ol', { className: 'svy-rail', 'aria-label': 'Shots' }, SHOTS.map((sn, i) => h('li', { key: sn, className: i < done ? 'done' : i === shot && !allDone ? 'on' : '' },
        h('i', null, i < done ? Svg('M5 12.5l4.5 4.5L19 7.5', 16) : Svg(SHOT_ICON[i], 16)), h('span', null, SHORT[i])))),
      toast && h('div', { className: 'toast', role: 'status' }, '✓ ' + toast),
      err && h('div', { className: 'cam-soft', role: 'status' }, h('i', null, Svg('M4 8h3l2-3h6l2 3h3v11H4zM12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z', 26)), h('b', null, 'No problem, we will carry on'), h('span', null, err + ' A surveyor will check the car in person.'), h('button', { className: 'solid', onClick: onStopSurvey }, 'Continue')),
      h('div', { className: 'dock' },
        h('div', { className: 'bubble' },
          h('div', { className: 'orbwrap' }, h(Orb, { phase, getLevels: () => (voice.current ? voice.current.levels() : { mic: 0, ai: 0 }), size: 120 })),
          h('div', { className: 'bub-t' }, h('small', null, phase === 'user' ? 'Listening to you' : phase === 'speaking' ? 'Asha is guiding you' : 'Asha'), h('p', { 'aria-live': 'polite' }, caption || 'Shot ' + (shot + 1) + ' of 4: ' + SHOTS[shot]))),
        h('div', { className: 'dock-btns' },
          h('button', { className: 'ghost', onClick: onSkip, disabled: allDone }, 'Skip this shot'),
          h('button', { className: 'prim', onClick: onStopSurvey }, h('i', null), allDone ? 'Continue' : 'Finish video'))));
  }

  /* ---------- upload sheet ---------- */
  function UploadSheet({ doc, onDone, onLater }) {
    const [file, setFile] = useState(null), [url, setUrl] = useState(''), [busy, setBusy] = useState(false), [ok, setOk] = useState(false);
    const cam = useRef(null), pick = useRef(null);
    const choose = (f) => { if (!f) return; if (f.size > 15 * 1024 * 1024) { alert('That file is too large. Please choose one under 15 MB.'); return; } setFile(f); setUrl(f.type.startsWith('image/') ? URL.createObjectURL(f) : ''); };
    const upload = () => { setBusy(true); setOk(true); onDone(file); };
    return h('div', { className: 'sheet light', role: 'dialog', 'aria-label': 'Upload ' + DOC_TITLE[doc] },
      h(Grab),
      h('h2', null, DOC_TITLE[doc]), h('p', { className: 'sub' }, DOC_HELP[doc]),
      h('div', { className: 'drop' + (file ? ' has' : '') },
        ok ? h('div', { className: 'okmark' }, Svg('M5 12l5 5 9-10', 30, 2.6)) :
        url ? h('img', { src: url, alt: 'Selected document' }) :
        file ? h('div', { className: 'fname' }, Svg('M7 3h8l4 4v14H7zM15 3v4h4', 28), h('span', null, file.name)) :
        h('div', { className: 'ph' }, Svg('M12 16V4M7 9l5-5 5 5M4 20h16', 30), h('span', null, 'No file yet'))),
      h('input', { ref: cam, type: 'file', accept: 'image/*', capture: 'environment', hidden: true, onChange: e => choose(e.target.files[0]) }),
      h('input', { ref: pick, type: 'file', accept: 'image/*,application/pdf', hidden: true, onChange: e => choose(e.target.files[0]) }),
      !ok && h('div', { className: 'two' },
        h('button', { className: 'ghost', onClick: () => cam.current.click(), disabled: busy }, 'Take photo'),
        h('button', { className: 'ghost', onClick: () => pick.current.click(), disabled: busy }, 'Choose file')),
      !ok && h('button', { className: 'solid', disabled: !file || busy, onClick: upload }, busy ? 'Adding...' : 'Add document'),
      ok && h('p', { className: 'sub', style: { textAlign: 'center', margin: 0 } }, 'Added'),
      !ok && h('button', { className: 'link', onClick: onLater, disabled: busy }, "I do not have it right now"),
      );
  }

  /* ---------- car card (the car saved in the Acko app) ---------- */
  function CarCard({ vehicle, badge }) {
    const chips = [vehicle.added ? null : 'Petrol', vehicle.added ? null : 'Comprehensive', vehicle.ncb ? 'NCB ' + vehicle.ncb : null].filter(Boolean);
    return h('div', { className: 'carx' },
      h('div', { className: 'carx-top' }, badge && h('span', { className: 'carx-badge' }, h('i', null), badge), h('img', { src: 'assets/img-car.png', alt: '' }), h('i', { className: 'carx-shadow' })),
      h('div', { className: 'carx-bot' },
        h('div', { className: 'carx-name' }, h('b', null, vehicle.model), vehicle.variant && h('span', null, vehicle.variant)),
        h('div', { className: 'plate-in', 'aria-label': 'Registration ' + vehicle.reg }, h('em', null, h('u', null), 'IND'), h('b', null, vehicle.reg)),
        chips.length > 0 && h('div', { className: 'carx-chips' }, chips.map(c => h('span', { key: c }, c)))));
  }
  function VehicleSheet({ vehicle, onYes, onNo }) {
    const [busy, setBusy] = useState(false);
    const pick = (f) => { if (busy) return; setBusy(true); f(); };
    return h('div', { className: 'sheet light', role: 'dialog', 'aria-label': 'Confirm your car' },
      h(Grab), h('h2', null, 'Is this your car?'),
      h('p', { className: 'sub' }, 'This is the car saved in your Acko app.'),
      h(CarCard, { vehicle, badge: 'Saved in your Acko app' }),
      h('button', { className: 'solid', disabled: busy, onClick: () => pick(onYes) }, 'Yes, this is my car'),
      h('button', { className: 'ghost', disabled: busy, onClick: () => pick(onNo) }, 'No, add another car'),
      );
  }
  function AddVehicleSheet({ onAdd, onUseSaved }) {
    const [reg, setReg] = useState(''), [model, setModel] = useState(''), ok = reg.replace(/\s/g, '').length >= 6;
    return h('div', { className: 'sheet light', role: 'dialog', 'aria-label': 'Add your car' },
      h(Grab), h('h2', null, 'Add your car'),
      h('p', { className: 'sub' }, 'Enter the car involved in this claim.'),
      h('label', { className: 'fld' }, h('small', null, 'Registration number'), h('input', { value: reg, onChange: e => setReg(e.target.value.toUpperCase().slice(0, 13)), placeholder: 'e.g. KA01 AB 1234', autoCapitalize: 'characters', autoComplete: 'off', 'aria-label': 'Registration number' })),
      h('label', { className: 'fld' }, h('small', null, 'Car model (optional)'), h('input', { value: model, onChange: e => setModel(e.target.value.slice(0, 40)), placeholder: 'e.g. Hyundai i20', autoComplete: 'off', 'aria-label': 'Car model' })),
      h('button', { className: 'solid', disabled: !ok, onClick: () => onAdd(reg.trim(), model.trim()) }, 'Add car'),
      h('button', { className: 'link', onClick: onUseSaved }, 'Use my saved car instead'),
      );
  }

  /* ---------- quick settlement offer ---------- */
  function OfferSheet({ onQuick, onStandard }) {
    const [busy, setBusy] = useState(false);
    const pick = (f) => { if (busy) return; setBusy(true); f(); };
    const pts = [['Repair when it suits you', 'The car is drivable, so you need not spend 10 to 15 days without it.'], ['Experts check the damage', 'We inspect your car\'s damage and give a fair repair estimate.'], ['Money to your account', 'The approved amount is transferred to your bank account. No garage visit.']];
    return h('div', { className: 'sheet light tall', role: 'dialog', 'aria-label': 'Quick settlement offer' },
      h(Grab), h('span', { className: 'chip' }, 'You are qualified for'), h('h2', null, 'Quick settlement'),
      h('div', { className: 'pts' }, pts.map(([t, d], i) => h('div', { key: t, className: 'pt', style: { animationDelay: 0.15 + i * 0.12 + 's' } }, h('i', null, Svg('M5 12l5 5 9-10', 16, 2.6)), h('div', null, h('b', null, t), h('small', null, d))))),
      h('button', { className: 'solid', disabled: busy, onClick: () => pick(onQuick) }, 'Choose quick settlement'),
      h('button', { className: 'ghost', disabled: busy, onClick: () => pick(onStandard) }, 'I do not want quick settlement'),
      h('p', { className: 'fine' }, 'A surveyor confirms everything from your video. You can also just tell Asha.'));
  }

  // Small preview of an uploaded image, kept with the chat history so the customer can view it later.
  const makeThumb = (file) => new Promise((res) => {
    if (!file || !file.type || !file.type.startsWith('image/')) return res('');
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => { try { const k = Math.min(1, 520 / Math.max(img.width, img.height)), cv = document.createElement('canvas'); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k); cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height); res(cv.toDataURL('image/jpeg', 0.6)); } catch (e) { res(''); } URL.revokeObjectURL(url); };
    img.onerror = () => { URL.revokeObjectURL(url); res(''); }; img.src = url;
  });

  /* ---------- helpers ---------- */
  const pad = (n) => String(n).padStart(2, '0');
  const toLocalInput = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const fmtDT = (v) => { const d = new Date(v); if (isNaN(d)) return ''; const h12 = d.getHours() % 12 || 12; return `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}, ${h12}:${pad(d.getMinutes())} ${d.getHours() < 12 ? 'AM' : 'PM'}`; };
  // Best guess of when it happened from what the customer said ("today", "yesterday", "10 Feb"); they can edit it.
  const guessWhen = (when) => {
    const now = new Date(), w = String(when || '').toLowerCase();
    if (/day before|2 days/.test(w)) now.setDate(now.getDate() - 2);
    else if (/yesterday|last night/.test(w)) now.setDate(now.getDate() - 1);
    else if (w && !/now|today|just|few minutes|this morning|tonight|an hour/.test(w)) { const d = new Date(w + (/\d{4}/.test(w) ? '' : ' ' + now.getFullYear())); if (!isNaN(d) && d <= now) { d.setHours(now.getHours(), now.getMinutes()); return toLocalInput(d); } }
    now.setMinutes(now.getMinutes() - (/just|now|few minutes/.test(w) ? 5 : 0));
    return toLocalInput(now);
  };
  const IC = {
    doc: 'M7 3h8l4 4v14H7zM15 3v4h4', car: 'M5 16l1.5-5h11L19 16M5 16v3h2v-2h10v2h2v-3M5 16h14', pin: 'M12 21s7-6 7-11a7 7 0 1 0-14 0c0 5 7 11 7 11zM12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
    user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c1-4 4-6 8-6s7 2 8 6', cal: 'M5 5h14v15H5zM5 10h14M9 3v4M15 3v4', heart: 'M12 20s-7-4.5-7-10a4 4 0 0 1 7-2 4 4 0 0 1 7 2c0 5.500-7 10-7 10z', bolt: 'M13 3L5 13h6l-1 8 8-10h-6z', edit: 'M4 20l4-1 11-11-3-3L5 16z',
    tick: 'M5 12l5 5 9-10', up: 'M12 16V4M7 9l5-5 5 5M4 20h16', shield: 'M12 3l7 3v6c0 4.500-3 8-7 9-4-1-7-4.500-7-9V6z',
  };

  /* ---------- review the claim (the Figma "Review your claim details" screen) ---------- */
  function SummarySheet({ claim, outcome, name, when, onWhen, onPrimary, onNotHandy, onEdit }) {
    const [busy, setBusy] = useState(false), dt = useRef(null);
    const v = claim.vehicle, theft = claim.incident === 'theft';
    const driver = claim.driver === 'not_applicable' ? 'Nobody (car was parked)' : claim.driver === 'someone_else' ? (claim.driver_name || 'Someone else') : 'Myself';
    const docsOk = claim.docs.rc && claim.docs.dl_owner;
    const needDocs = !theft && !(claim.reviewed && docsOk);
    const Row = (icon, k, val, extra) => val ? h('div', { className: 'srow', key: k }, h('i', null, Svg(IC[icon], 18, 1.8)), h('div', null, h('small', null, k), h('span', null, val)), extra || null) : null;
    const Sec = (title, section, kids) => h('section', { className: 'ssec', key: title }, h('header', null, h('h3', null, title), h('button', { className: 'edit', onClick: () => onEdit(section), 'aria-label': 'Edit ' + title }, Svg(IC.edit, 14, 2), 'Edit')), kids);
    const dtRow = h('div', { className: 'srow', key: 'when' }, h('i', null, Svg(IC.cal, 18, 1.8)), h('div', null, h('small', null, 'Date and time of incident'), h('span', null, fmtDT(when))),
      h('label', { className: 'dtedit' }, 'Change', h('input', { ref: dt, type: 'datetime-local', value: when, max: toLocalInput(new Date()), onChange: e => e.target.value && onWhen(e.target.value), 'aria-label': 'Date and time of the incident' })));
    const chip = (ok, t) => h('span', { className: 'dchip ' + (ok ? 'ok' : '') }, ok ? 'Added' : t);
    const go = () => { if (busy) return; setBusy(true); onPrimary(); };
    return h('div', { className: 'sheet light pg', role: 'dialog', 'aria-label': 'Review your claim details' },
      h('div', { className: 'pg-h' }, h(Grab), h('h2', null, 'Review your claim details'), h('p', { className: 'sub' }, 'Please check everything is right before we file it.')),
      h('div', { className: 'pg-b' },
        h(CarCard, { vehicle: v }),
        theft
          ? Sec('Incident summary', 'incident', [Row('doc', 'What happened', claim.what_happened), dtRow])
          : [Sec('Incident summary', 'incident', [Row('doc', 'What happened', claim.what_happened), Row('bolt', 'Damage', claim.damage_desc || 'To be checked on video'), dtRow]),
             Sec('Accident details', 'details', [Row('heart', 'Deaths or serious injuries', claim.injuries === 'yes' ? 'Yes' : 'No'), Row('user', 'Who was driving', driver), Row('pin', 'Car right now', (WHERE[claim.car_where] || '') + (claim.drivable === 'no' ? ' · towing requested' : claim.drivable === 'yes' ? ' · drivable' : ''))])],
        !theft && h('section', { className: 'ssec out' }, h('header', null, h('h3', null, 'Claim type')),
          h('div', { className: 'outcome ' + outcome }, h('i', null, Svg(outcome === 'quick' ? IC.bolt : IC.shield, 20, 1.8)), h('div', null, h('b', null, outcome === 'quick' ? 'Quick settlement' : 'Standard claim'), h('small', null, outcome === 'quick' ? 'Repair whenever you like. The approved amount comes to your account.' : 'Survey and garage repair. Get it repaired at any garage you choose.')))),
        h('section', { className: 'ssec' }, h('header', null, h('h3', null, 'Documents')),
          h('div', { className: 'docrow' }, (theft ? [['fir', 'FIR copy'], ['dl_owner', 'Driving licence']] : [['rc', 'RC'], ['dl_owner', 'Driving licence']]).map(([d, t]) => h('div', { key: d, className: 'srow' }, h('i', null, Svg(IC.doc, 18, 1.8)), h('div', null, h('small', null, t), h('span', null, claim.docs[d] ? 'Uploaded' : theft ? 'To be shared later' : 'Needed to file the claim')), chip(claim.docs[d], 'Pending'))))),
        h('section', { className: 'ssec' }, h('header', null, h('h3', null, 'Contact details')), Row('user', name || 'You', '+91 98xxxxx210')),
        ),
      h('div', { className: 'pg-f' },
        h('button', { className: 'solid', disabled: busy, onClick: go }, needDocs ? 'Upload documents and file claim' : 'Register claim'),
        needDocs && h('button', { className: 'link', onClick: onNotHandy }, 'I do not have the documents handy')));
  }

  /* ---------- upload important documents (RC + DL) ---------- */
  function DocsSheet({ claim, onPick, onNotHandy }) {
    const rows = [['rc', 'Registration Certificate (RC)', 'Of your car'], ['dl_owner', 'Driving licence', 'Of the person who was driving']];
    return h('div', { className: 'sheet light', role: 'dialog', 'aria-label': 'Upload important documents' },
      h(Grab), h('h2', null, 'Upload important documents'),
      h('p', { className: 'sub' }, 'We need both to file your claim. Tap each one to add it.'),
      rows.map(([d, t, sub]) => h('button', { key: d, className: 'docbtn' + (claim.docs[d] ? ' ok' : ''), onClick: () => !claim.docs[d] && onPick(d), 'aria-label': t + (claim.docs[d] ? ', uploaded' : ', upload') },
        h('i', null, Svg(claim.docs[d] ? IC.tick : IC.doc, 20, 2)), h('div', null, h('b', null, t), h('small', null, claim.docs[d] ? 'Uploaded' : sub)), !claim.docs[d] && h('span', { className: 'upl' }, Svg(IC.up, 14, 2), 'Upload file'))),
      h('button', { className: 'link', onClick: onNotHandy }, 'I do not have the documents handy'));
  }
  function DraftPanel({ onNow, onHome }) {
    return h('div', { className: 'sheet light', role: 'dialog', 'aria-label': 'Claim saved as draft' },
      h(Grab), h('div', { className: 'draft-ic' }, Svg(IC.doc, 30, 1.8)),
      h('h2', { style: { textAlign: 'center' } }, 'Your claim is saved as a draft'),
      h('p', { className: 'sub', style: { textAlign: 'center' } }, 'It will be filed once you upload the RC and the driving licence. Come back any time to finish it.'),
      h('button', { className: 'solid', onClick: onNow }, 'Upload documents now'),
      h('button', { className: 'ghost', onClick: onHome }, 'Back to home'),
      );
  }

  /* ---------- registered ---------- */
  const SHIELD_DRAW = (size) => h('svg', { className: 'shield-draw', width: size, height: size, viewBox: '0 0 28 28', fill: 'none', 'aria-hidden': true },
    h('path', { className: 'sd-fill', d: 'M14 3.5L22 6.5V13C22 18 18.5 22 14 24.5C9.5 22 6 18 6 13V6.5Z' }),
    h('path', { className: 'sd-line', pathLength: 1, d: 'M14 3.5L22 6.5V13C22 18 18.5 22 14 24.5C9.5 22 6 18 6 13V6.5Z' }),
    h('path', { className: 'sd-tick', pathLength: 1, d: 'M10.2 13.8L13 16.6L18 10.8' }));
  window.CIC_ShieldDraw = SHIELD_DRAW;
  function DonePanel({ claim, when, videoUrl, onHome, onChat, onTrack }) {
    const [loading, setLoading] = useState(true), [copied, setCopied] = useState(false), [msg, setMsg] = useState('');
    useEffect(() => { const t = setTimeout(() => setLoading(false), 3200); return () => clearTimeout(t); }, []);
    const reported = useRef(fmtDT(new Date())).current, v = claim.vehicle;
    const copy = () => { try { navigator.clipboard.writeText(claim.claim_id); } catch (e) {} setCopied(true); setTimeout(() => setCopied(false), 1600); };
    const soon = (t) => { setMsg(t); setTimeout(() => setMsg(''), 2200); };
    if (loading) return h('div', { className: 'sheet light proc', role: 'dialog', 'aria-label': 'Registering your claim' },
      h('div', { className: 'regload' }, SHIELD_DRAW(96)),
      h('h2', { style: { textAlign: 'center', margin: 0 } }, 'Your claim is being processed'),
      h('p', { className: 'sub', style: { textAlign: 'center' } }, 'This may take some time. Do not press back or close the app.'));
    const steps = [['A claims expert reviews your details', 'They check everything and approve the claim.', 'Today'], ['Cost breakdown is shared', claim.settlement === 'quick' ? 'The quick settlement amount is shared and settled.' : 'The repair estimate is shared and settled.', 'Within a few days after claim approval'], ['Money reaches you', 'The amount is credited to your account and the claim is closed.', '']];
    return h('div', { className: 'sheet light pg done', role: 'dialog', 'aria-label': 'Claim reported' },
      h('div', { className: 'pg-h dn-h' }, h(Grab)),
      h('div', { className: 'pg-b dn' },
        h('div', { className: 'dn-hero' },
          h('div', { className: 'checkwrap' }, h('svg', { viewBox: '0 0 52 52', width: 72, height: 72, 'aria-hidden': true }, h('circle', { className: 'ck-c', cx: 26, cy: 26, r: 24 }), h('path', { className: 'ck-p', d: 'M15 27l8 8 15-17' }))),
          h('h2', null, 'Your claim has been reported'), h('span', { className: 'rev' }, h('i', null), 'Under review')),
        h('div', { className: 'idcard' },
          h('div', { className: 'idrow' }, h('div', null, h('small', null, 'Claim number'), h('b', null, claim.claim_id)), h('button', { className: 'copy', onClick: copy, 'aria-label': 'Copy claim number' }, copied ? 'Copied' : 'Copy')),
          h('div', { className: 'idgrid' }, h('div', null, h('small', null, 'Vehicle'), h('span', null, v.model + ' · ' + v.reg)), h('div', null, h('small', null, 'Reported on'), h('span', null, reported)), h('div', null, h('small', null, 'Claim type'), h('span', null, claim.incident === 'theft' ? 'Theft' : claim.settlement === 'quick' ? 'Quick settlement' : 'Standard claim')), h('div', null, h('small', null, 'Incident'), h('span', null, fmtDT(when) || '')))),
        h('div', { className: 'next' }, h('h3', null, 'What happens next?'),
          h('ol', null, steps.map(([t, d, tag], i) => h('li', { key: t, style: { animationDelay: .1 + i * .12 + 's' } }, h('i', null, i + 1), h('div', null, h('b', null, t), h('small', null, d), tag && h('em', null, tag)))))),
        h('div', { className: 'tip' }, h('i', null, Svg(IC.car, 18, 1.8)), h('span', null, 'You can get your car repaired at any garage of your choice.')),
        videoUrl && h('video', { className: 'vidprev', src: videoUrl, controls: true, playsInline: true, 'aria-label': 'Your video survey' }),
        ),
      h('div', { className: 'pg-f' },
        msg && h('div', { className: 'soon', role: 'status' }, msg),
        h('button', { className: 'solid', onClick: onTrack }, 'Track my claim'),
        h('button', { className: 'ghost', onClick: () => soon('Chat with the claim handler is coming soon.') }, 'Chat with Claim Handler'),
        h('div', { className: 'linkrow' }, h('button', { className: 'link', onClick: onChat }, 'View conversation'), h('button', { className: 'link', onClick: onHome }, 'Back to home'))));
  }

  function LaterPanel({ onNow, onHome }) {
    return h('div', { className: 'sheet light', role: 'dialog', 'aria-label': 'Video when the car is with you' },
      h(Grab), h('h2', null, 'No problem, do the video when the car is with you'),
      h('p', { className: 'sub' }, 'The video needs your car in front of you. Whenever you have access to it, tap Talk to Asha and we will do it together in a couple of minutes.'),
      h('button', { className: 'solid', onClick: onNow }, 'The car is with me now'),
      h('button', { className: 'ghost', onClick: onHome }, 'Back to home'),
      );
  }
  function BlockedPanel({ onHome }) {
    return h('div', { className: 'sheet light', role: 'dialog', 'aria-label': 'FIR needed first' },
      h(Grab), h('h2', null, 'An FIR is needed first'),
      h('p', { className: 'sub' }, 'For a theft claim we need the FIR copy. File it at your nearest police station or online, then come back here and we will continue right away. Your details are safe.'),
      h('button', { className: 'solid', onClick: onHome }, 'Back to home'));
  }

  /* ---------- the session ---------- */
  function Session({ language, name, returning, onExit }) {
    const [claim, setClaim] = useState(null), [ui, setUi] = useState({ mode: 'talk' }), [phase, setPhase] = useState('connecting'), [when, setWhen] = useState(''), [pickDoc, setPickDoc] = useState(null), [min, setMin] = useState(false);
    const [lines, setLines] = useState([]), [err, setErr] = useState(''), [ended, setEnded] = useState(false), [muted, setMuted] = useState(false), [secs, setSecs] = useState(0);
    const [videoUrl, setVideoUrl] = useState(null), [leave, setLeave] = useState(false), [joinI, setJoinI] = useState(0);
    // Calm phase changes: brief flickers (noise, quick listening/thinking flips) never reach the screen.
    const phaseT = useRef(null), phaseNow = useRef('connecting');
    const setPhaseCalm = (p) => {
      clearTimeout(phaseT.current);
      const fast = p === 'speaking' || p === 'connecting' || phaseNow.current === 'connecting';
      const commit = () => { phaseNow.current = p; setPhase(p); };
      if (fast) commit(); else phaseT.current = setTimeout(commit, 320);
    };
    const ui0 = useRef(ui); ui0.current = ui;
    const voice = useRef(null), claimRef = useRef(null), started = useRef(false), idleT = useRef(null);

    // A question screen (car card, offer, summary, documents) appears only after Asha has asked the question, never before.
    const GATED = ['vehicle', 'add_vehicle', 'offer', 'summary', 'docs'];
    const pend = useRef(null), seenBusy = useRef(false), pendT = useRef(null);
    const release = () => { clearTimeout(pendT.current); if (pend.current) { const u = pend.current; pend.current = null; setUi(u); } };
    const applyUi = (next) => {
      const u = next && next.ui; if (!u) return;
      const o = u.mode === 'upload' ? { mode: 'upload', doc: u.doc } : u.mode === 'vehicle' ? { mode: 'vehicle', vehicle: u.vehicle } : u.mode === 'summary' ? { mode: 'summary', outcome: u.outcome } : { mode: u.mode };
      if (GATED.includes(o.mode)) {
        if (ui0.current.mode === o.mode && !pend.current) return;                 // already showing it
        pend.current = o; seenBusy.current = phaseNow.current !== 'listening';
        setUi(cur => GATED.includes(cur.mode) ? { mode: 'talk' } : cur);
        clearTimeout(pendT.current); pendT.current = setTimeout(release, 16000);   // safety: never leave the customer without the screen
      } else { pend.current = null; clearTimeout(pendT.current); setUi(o); }
    };
    const callTool = async (name, args) => {
      const r = await api('/api/claim/tool', { name, args, state: claimRef.current });
      claimRef.current = r.state; setClaim(r.state); if (r.ok || name === 'document_uploaded' || name === 'vehicle_added') applyUi(r.next);
      if (r.ok) {
        const H = window.CIC_Hist;
        if (name === 'finish_survey' && Object.keys(r.state.shots || {}).length) H.add('card', '', { kind: 'survey', eyebrow: 'Video survey', title: 'Self-survey video submitted', sub: 'Plate, front, damage and the whole car were captured with Asha.', cta: [{ label: 'View survey', action: 'survey' }] });
        if (name === 'choose_settlement') H.add('card', '', { kind: 'settle', eyebrow: 'Claim type', title: r.state.settlement === 'quick' ? 'Quick settlement chosen' : 'Standard claim', sub: r.state.settlement === 'quick' ? 'Repair whenever you like. The approved amount goes to your account.' : 'Survey and garage repair. Repair at any garage you choose.' });
        if (name === 'confirm_summary') H.add('card', '', { kind: 'summary', eyebrow: 'Review', title: 'Claim details confirmed', sub: 'You reviewed the incident, car and settlement details.' });
      }
      return r;
    };
    const toModel = (r) => { const L = speakIn(); return { ok: r.ok, error: r.error, ...(L ? { speak_in: L + ' only' } : {}), next: { step: r.next.step, instruct: r.next.instruct } }; };
    const speakIn = () => (voice.current && voice.current.language && voice.current.language()) || '';
    const appEvent = (text, r) => { const L = speakIn(); voice.current && voice.current.sendText(`[APP] ${text} NEXT${L ? ' (say it in ' + L + ')' : ''}: ${r.next.instruct}`, true); };

    useEffect(() => { window.CIC_Hist.add('sys', returning ? 'Follow-up call with Asha' : 'Call with Asha'); }, []);
    useEffect(() => { setMin(false); }, [ui.mode, !!(claim && claim.raised)]);
    const logged = useRef(false);
    useEffect(() => {
      if (!claim || !claim.raised || logged.current) return; logged.current = true;
      const v = claim.vehicle.model + ' · ' + claim.vehicle.reg;
      const dr = claim.driver === 'not_applicable' ? 'Nobody (car was parked)' : claim.driver === 'someone_else' ? (claim.driver_name || 'Someone else') : 'Myself';
      const d = { what: claim.what_happened, damage: claim.damage_desc, when, driver: claim.incident === 'theft' ? '' : dr, injuries: claim.incident === 'theft' ? '' : (claim.injuries === 'yes' ? 'Yes' : 'No'),
        car_where: (WHERE[claim.car_where] || '') + (claim.drivable === 'no' ? ' · towing requested' : claim.drivable === 'yes' ? ' · drivable' : ''), survey: !!claim.survey_done && Object.keys(claim.shots || {}).length > 0, vehicle: { model: claim.vehicle.model, variant: claim.vehicle.variant, reg: claim.vehicle.reg, ncb: claim.vehicle.ncb } };
      window.CIC_Hist.add('claim', '', { claim_id: claim.claim_id, vehicle: v, title: claim.claim_id, sub: v });
      window.CIC_Hist.setClaim({ claim_id: claim.claim_id, incident: claim.incident, vehicle: v, settlement: claim.settlement, ts: Date.now(), d });
    }, [claim && claim.raised]);
    useEffect(() => {
      if (started.current) return; started.current = true; let tm;
      (async () => {
        voice.current = await window.CIC_Voice.startVoice({
          language, name, returning,
          onPhase: (p) => { setPhaseCalm(p); if (p !== 'connecting' && !tm) tm = setInterval(() => setSecs(s => s + 1), 1000); },
          onUserText: (t) => { window.CIC_Hist.add('me', t); setLines(l => [...l, { who: 'me', text: t }]); },
          onAssistantText: (t) => { window.CIC_Hist.add('ai', t); setLines(l => [...l, { who: 'ai', text: t }]); },
          onTool: async (name, args) => toModel(await callTool(name, args)),
          onError: setErr,
          onEnd: () => { clearInterval(tm); setEnded(true); },
        });
      })();
      return () => { clearInterval(tm); clearTimeout(idleT.current); clearTimeout(phaseT.current); voice.current && voice.current.stop('unmount'); };
    }, []);

    useEffect(() => { if (phase !== 'connecting' || err) return; const id = setInterval(() => setJoinI(i => (i + 1) % JOIN.length), 1500); return () => clearInterval(id); }, [phase, err]);
    // Pause dead-air check-ins while the customer is busy with a file or camera.
    useEffect(() => { voice.current && voice.current.pauseSilence(ui.mode === 'upload' || ui.mode === 'add_vehicle' || ui.mode === 'docs'); }, [ui.mode]);
    useEffect(() => { if (!pend.current) return; if (phase !== 'listening') seenBusy.current = true; else if (seenBusy.current) release(); }, [phase]);
    useEffect(() => { if (claim && claim.incident && !when) setWhen(guessWhen(claim.when)); }, [claim && claim.when, claim && claim.incident]);
    // After the claim is raised (or blocked) and Asha has said goodbye, end the call quietly after a calm pause.
    const finalMode = !!(claim && claim.raised) || ui.mode === 'blocked';
    useEffect(() => {
      clearTimeout(idleT.current);
      if (finalMode && phase === 'listening' && !ended) idleT.current = setTimeout(() => voice.current && voice.current.stop('complete'), 90000);
    }, [finalMode, phase, ended]);

    const lastAi = [...lines].reverse().find(l => l.who === 'ai'), lastMe = [...lines].reverse().find(l => l.who === 'me');
    const toggleMute = () => { const m = !muted; setMuted(m); voice.current && voice.current.setMuted(m); };
    const hangup = () => { voice.current && voice.current.stop('user'); if (!claimRef.current || !claimRef.current.incident) onExit(); };
    const goBack = () => { if (claimRef.current && claimRef.current.incident && !claimRef.current.raised && ui.mode !== 'blocked') setLeave(true); else { voice.current && voice.current.stop('user'); onExit(); } };

    const onUploaded = async (file) => { const doc = pickDoc || ui.doc; setPickDoc(null);
      makeThumb(file).then(th => { const H = window.CIC_Hist, t = { name: (file && file.name) || '', thumb: th, ts: Date.now() }; H.setDoc(doc, t); H.add('card', '', { kind: 'doc', eyebrow: 'Document added', title: DOC_TITLE[doc], sub: t.name, thumb: th, cta: [{ label: 'View document', action: 'doc:' + doc }] }); }); const r = await callTool('document_uploaded', { document: doc }); appEvent(`The customer added ${DOC_SHORT[doc]} on screen.`, r); };
    const onCarNow = async () => { const r = await callTool('set_car_available', { available: 'yes' }); if (r.ok) appEvent('The customer tapped that the car is with them now.', r); };
    const onLater = async () => { if (pickDoc) { setPickDoc(null); return; } const doc = ui.doc; const r = await callTool('skip_document', { document: doc }); if (r.ok) appEvent(`The customer closed the upload screen: they do not have ${DOC_SHORT[doc]} right now.`, r); };
    const onCar = async (yes) => { const r = await callTool('confirm_vehicle', { confirmed: yes ? 'yes' : 'no' }); if (r.ok) appEvent(yes ? 'The customer tapped "Yes, this is my car" on screen.' : 'The customer tapped "No, add another car" on screen.', r); };
    const onCarAdded = async (reg, model) => { const r = await callTool('vehicle_added', { reg, model }); if (r.ok) appEvent(`The customer added their car on screen: ${model || 'car'} with registration ${reg}.`, r); };
    const onUseSaved = async () => { const r = await callTool('vehicle_added', { reg: (claimRef.current && claimRef.current.vehicle.reg) || 'MH02 DO 1017', model: 'Maruti Swift Dzire' }); if (r.ok) appEvent('The customer went back to their saved car.', r); };
    const onQuick = async (quick) => { const r = await callTool('choose_settlement', { choice: quick ? 'quick' : 'standard' }); if (r.ok) appEvent(quick ? 'The customer tapped "Choose quick settlement" on screen.' : 'The customer tapped "I do not want quick settlement" on screen.', r); };
    const onPrimary = async () => {
      const c = claimRef.current, needDocs = c.incident === 'accident' && !(c.reviewed && c.docs.rc && c.docs.dl_owner);
      const r = await callTool(needDocs ? 'confirm_summary' : 'raise_claim', {});
      if (r.ok) appEvent(needDocs ? 'The customer confirmed the summary by tapping "Upload documents and file claim".' : 'The customer tapped "Register claim" on screen.', r);
    };
    const onNotHandy = async () => { const r = await callTool('docs_not_handy', {}); if (r.ok) appEvent('The customer tapped that they do not have the RC and licence handy.', r); };
    const onDocsNow = async () => { const r = await callTool('docs_available', {}); if (r.ok) appEvent('The customer tapped "Upload documents now".', r); };
    const SECT = { incident: 'the story or damage', details: 'the injuries, driver or car location' };
    const onEdit = (section) => voice.current && voice.current.sendText(`[APP] The customer tapped "Edit" on ${SECT[section] || 'a section'} in the summary. Ask what they want to change (one short question), save the correction with save_claim_facts, then ask again whether everything looks right.`, true);
    const onSkip = async () => { const n = [1, 2, 3, 4].find(i => !claimRef.current.shots[i]); if (!n) return; const r = await callTool('confirm_shot', { shot: n, seen: 'Skipped by the customer' }); if (r.ok) appEvent(`The customer skipped shot ${n}.`, r); };
    const onStopSurvey = async () => { const r = await callTool('finish_survey', {}); if (r.ok) appEvent('The customer finished the video survey' + (Object.values(claimRef.current.shots).length ? '.' : ' without any shots, because the camera was not available.'), r); };

    const surveying = ui.mode === 'survey';
    const lang = (claim && claim.language) || '';
    return h('div', { className: 'call', style: { height: '100%', position: 'relative', overflow: 'hidden' } },
      h('div', { className: 'call-top' }, h('button', { className: 'back-btn', onClick: goBack, 'aria-label': 'Back' }, BACK), h('span', { className: 'live' }, h('i'), 'ACKO claims · Asha'), h('span', { className: 'tm' }, fmt(secs))),
      h(Journey, { claim, mode: ui.mode }),
      h('div', { className: 'stage' },
        h(Orb, { phase: ended ? 'listening' : phase, getLevels: () => (voice.current ? voice.current.levels() : { mic: 0, ai: 0 }), size: 320 }),
        phase === 'connecting' && !err && !ended
          ? h('div', { className: 'joining', 'aria-live': 'polite' }, h('div', { className: 'jav' }, 'A'), h('b', null, 'Asha'), h('span', { key: joinI, className: 'jmsg' }, JOIN[joinI]), h('span', { className: 'dots' }, h('i'), h('i'), h('i')))
          : h('div', { className: 'state', 'aria-live': 'polite' }, err ? '' : (ended ? 'Call ended' : PHASE_LABEL[phase]))),
      h('div', { className: 'capt', 'aria-live': 'polite' },
        lastAi && h('div', { key: lastAi.text, className: 'ai' }, lastAi.text),
        lastMe && h('div', { className: 'me' }, lastMe.text)),
      h('div', { className: 'ctrls' },
        h('button', { className: 'round' + (muted ? ' on' : ''), onClick: toggleMute, 'aria-label': muted ? 'Unmute' : 'Mute', 'aria-pressed': muted }, MUTE(muted)),
        h('button', { className: 'round end', onClick: hangup, 'aria-label': 'End call' }, HANGUP)),

      surveying && h(Survey, { claim, voice, caption: lastAi && lastAi.text, phase, onSkip, onStopSurvey, onBack: goBack, onCamError: () => {}, onVideo: setVideoUrl }),
      h(MinCtx.Provider, { value: () => setMin(true) }, h('div', { className: 'sheets' + (min ? ' min' : '') },
      ui.mode === 'upload' && h(UploadSheet, { key: ui.doc, doc: ui.doc, onDone: onUploaded, onLater }),
      ui.mode === 'vehicle' && claim && h(VehicleSheet, { vehicle: ui.vehicle || claim.vehicle, onYes: () => onCar(true), onNo: () => onCar(false) }),
      ui.mode === 'add_vehicle' && h(AddVehicleSheet, { onAdd: onCarAdded, onUseSaved }),
      ui.mode === 'offer' && h(OfferSheet, { onQuick: () => onQuick(true), onStandard: () => onQuick(false) }),
      ui.mode === 'summary' && claim && h(SummarySheet, { claim, outcome: ui.outcome, name: name || 'You', when, onWhen: setWhen, onPrimary, onNotHandy, onEdit }),
      ui.mode === 'docs' && claim && !pickDoc && h(DocsSheet, { claim, onPick: setPickDoc, onNotHandy }),
      ui.mode === 'docs' && pickDoc && h(UploadSheet, { key: pickDoc, doc: pickDoc, onDone: onUploaded, onLater }),
      ui.mode === 'draft' && h(DraftPanel, { onNow: onDocsNow, onHome: () => { voice.current && voice.current.stop('user'); onExit(); } }),
      ui.mode === 'later' && h(LaterPanel, { onNow: onCarNow, onHome: () => { voice.current && voice.current.stop('user'); onExit(); } }),
      ui.mode === 'blocked' && h(BlockedPanel, { onHome: onExit }),
      ui.mode === 'done' && claim && claim.raised && h(DonePanel, { claim, when, videoUrl, onHome: onExit, onChat: () => { voice.current && voice.current.stop('user'); onExit('history'); }, onTrack: () => { voice.current && voice.current.stop('user'); onExit('track'); } })
      )),
      min && PILL[ui.mode] && !(ui.mode === 'done' && !(claim && claim.raised)) && h('button', { className: 'minpill', onClick: () => setMin(false), 'aria-label': 'Open ' + PILL[ui.mode] }, h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.4, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: 'M6 14l6-6 6 6' })), PILL[ui.mode]),
      ended && min && h('div', { className: 'again' }, h('button', { className: 'solid', onClick: () => onExit('again') }, 'Talk to Asha again'), h('button', { className: 'link', onClick: () => onExit('history') }, 'View conversation')),

      leave && h('div', { className: 'scrim', onClick: () => setLeave(false) }),
      leave && h('div', { className: 'sheet light', role: 'alertdialog', 'aria-label': 'Leave this claim' },
        h(Grab), h('h2', null, 'Leave this claim?'),
        h('p', { className: 'sub' }, 'Your claim is not raised yet. If you leave now, you will need to start again.'),
        h('button', { className: 'solid', onClick: () => setLeave(false) }, 'Stay with Asha'),
        h('button', { className: 'ghost', onClick: () => { voice.current && voice.current.stop('user'); onExit(); } }, 'Leave')),

      ended && !finalMode && ui.mode !== 'done' && h('div', { className: 'sheet light', role: 'dialog' },
        h(Grab), h('h2', null, err ? 'We could not start the call' : 'The call ended'),
        h('p', { className: 'sub' }, err || 'Your claim has not been raised yet. You can start again any time.'),
        h('button', { className: 'solid', onClick: () => onExit('retry') }, 'Start again'),
        h('button', { className: 'ghost', onClick: () => onExit() }, 'Back to claims')));
  }

  window.CIC_Session = { Session };
})();
