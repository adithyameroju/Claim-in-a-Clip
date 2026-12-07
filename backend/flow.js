// Claim decision engine. All business rules live here, on the backend, never in the prompt alone.
// The model calls tools; each tool returns the NEXT step and a plain instruction the model must follow.
//
// Accident = the "Quick settlement flow" from the Figma file (Claims Updates 2026), run as a conversation:
//   confirm the car (saved in the Acko app) -> incident details (what happened and what was damaged, injuries, when,
//   who was driving, where the car is, drivable or towing) -> self-survey video -> if only surface damage: airbags? fluid leak?
//   -> quick settlement offer (No to both) or standard claim (Yes to either, structural, or customer declines)
//   -> summary -> register -> "under review".
// Theft (not in that Figma): FIR filed? -> FIR document + owner licence -> raise. No FIR -> blocked until filed.
// The steps are NOT a linear script: every fact the customer volunteers is stored and never asked again.

const clip = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').slice(0, n).trim();
const oneOf = (v, ok, d) => (ok.includes(v) ? v : d);

// The customer's car as saved in the Acko app (demo data for this prototype).
const DEMO_VEHICLE = { reg: 'MH02 DO 1017', model: 'Maruti Swift Dzire', variant: 'LXI', ncb: '35%' };

const FACT_ENUMS = {
  driver: ['customer', 'someone_else', 'not_applicable'],
  injuries: ['none', 'yes'],
  car_where: ['with_me', 'garage', 'site', 'other'],
  drivable: ['yes', 'no'],
};

function freshState() {
  return {
    incident: null, story_clear: false, what_happened: '', damage_desc: '', when: '', driver: 'unknown', driver_name: '',
    injuries: 'unknown', car_where: 'unknown', drivable: 'unknown', language: 'unknown',
    vehicle_status: 'unconfirmed', vehicle: { ...DEMO_VEHICLE },
    car: null, survey_started: false, survey_done: false, shots: {}, damage: null, damage_seen: '',
    airbags: 'unknown', fluid: 'unknown', settlement: null,
    fir: null, reviewed: false, docs_later: false, docs: { rc: false, dl_owner: false, fir: false }, pending: { dl_owner: false, fir: false },
    raised: false, claim_id: null,
  };
}

// Never trust client-sent state blindly: copy only known fields with known types.
function sanitize(s) {
  s = s && typeof s === 'object' ? s : {};
  const d = s.docs && typeof s.docs === 'object' ? s.docs : {}, p = s.pending && typeof s.pending === 'object' ? s.pending : {};
  const v = s.vehicle && typeof s.vehicle === 'object' ? s.vehicle : {};
  return {
    incident: oneOf(s.incident, ['accident', 'theft'], null), story_clear: !!s.story_clear,
    what_happened: clip(s.what_happened, 240), damage_desc: clip(s.damage_desc, 200), when: clip(s.when, 80),
    driver: oneOf(s.driver, FACT_ENUMS.driver, 'unknown'), driver_name: clip(s.driver_name, 60),
    injuries: oneOf(s.injuries, FACT_ENUMS.injuries, 'unknown'), car_where: oneOf(s.car_where, FACT_ENUMS.car_where, 'unknown'),
    drivable: oneOf(s.drivable, FACT_ENUMS.drivable, 'unknown'), language: clip(s.language, 30) || 'unknown',
    vehicle_status: oneOf(s.vehicle_status, ['unconfirmed', 'confirmed', 'adding'], 'unconfirmed'),
    vehicle: { reg: clip(v.reg, 20) || DEMO_VEHICLE.reg, model: clip(v.model, 40) || DEMO_VEHICLE.model, variant: clip(v.variant, 20), ncb: clip(v.ncb, 8), added: !!v.added },
    car: oneOf(s.car, ['yes', 'no'], null), survey_started: !!s.survey_started, survey_done: !!s.survey_done,
    shots: Object.fromEntries([1, 2, 3, 4].filter(n => s.shots && s.shots[n]).map(n => [n, clip(s.shots[n], 200)])),
    damage: oneOf(s.damage, ['surface', 'structural', 'unclear'], null), damage_seen: clip(s.damage_seen, 200),
    airbags: oneOf(s.airbags, ['yes', 'no'], 'unknown'), fluid: oneOf(s.fluid, ['yes', 'no'], 'unknown'),
    settlement: oneOf(s.settlement, ['quick', 'standard'], null),
    fir: oneOf(s.fir, ['yes', 'no'], null),
    reviewed: !!s.reviewed, docs_later: !!s.docs_later,
    docs: { rc: !!d.rc, dl_owner: !!d.dl_owner, fir: !!d.fir }, pending: { dl_owner: !!p.dl_owner, fir: !!p.fir },
    raised: !!s.raised, claim_id: s.claim_id ? clip(s.claim_id, 30) : null,
  };
}

const have = (s, d) => s.docs[d] || s.pending[d];
const docsDone = (s) => s.docs.rc && s.docs.dl_owner;
const canVideo = (s) => s.car === 'yes' || s.car_where === 'with_me';

// Quick settlement is offered only when the video shows surface damage only, no airbags, no fluid leak, and the car is drivable.
function quickEligible(s) {
  return s.damage === 'surface' && s.airbags === 'no' && s.fluid === 'no' && s.drivable !== 'no';
}
// null while undecided; 'standard' when quick settlement does not apply.
function settlementOutcome(s) {
  if (s.settlement) return s.settlement;
  if (!s.damage) return null;
  if (s.damage !== 'surface') return 'standard';
  if (s.airbags === 'yes' || s.fluid === 'yes') return 'standard';
  if (s.airbags === 'no' && s.fluid === 'no') return quickEligible(s) ? null : 'standard';
  return null;
}

function knownText(s) {
  const k = [];
  if (s.incident) k.push('type: ' + s.incident);
  if (s.what_happened) k.push('story: ' + s.what_happened);
  if (s.damage_desc) k.push('damage: ' + s.damage_desc);
  if (s.vehicle_status === 'confirmed') k.push('car confirmed: ' + s.vehicle.model + ' ' + s.vehicle.reg);
  if (s.when) k.push('when: ' + s.when);
  if (s.driver !== 'unknown') k.push('driver: ' + (s.driver === 'not_applicable' ? 'nobody was driving' : s.driver + (s.driver_name ? ' (' + s.driver_name + ')' : '')));
  if (s.injuries !== 'unknown') k.push('death or serious injury: ' + (s.injuries === 'yes' ? 'YES' : 'no'));
  if (s.car_where !== 'unknown') k.push('car is: ' + s.car_where.replace('_', ' '));
  if (s.drivable !== 'unknown') k.push('drivable: ' + s.drivable);
  return k.length ? 'ALREADY KNOWN, never ask these again: ' + k.join('; ') + '. ' : '';
}

const ASK_DOC = (label, doc) => `Ask in one short sentence whether they have ${label} with them right now. Do NOT open anything yet. If yes: say they can take a photo or upload one, then call request_document with document "${doc}", and after it say only a few words like "I will wait, take your time", then stay quiet until they speak or the app tells you it was added. If they do not have it handy: say that is okay, then call skip_document with document "${doc}".`;
const ONE = 'Your reply must END with exactly ONE short question and nothing after it. ';

// What should happen next. `ui` tells the app which screen to show.
function nextStep(s) {
  if (s.raised) return { step: 'closing', ui: { mode: 'done' }, instruct: closing(s) };
  const known = knownText(s);
  if (!s.incident) return { step: 'collect_facts', ui: { mode: 'talk' },
    instruct: 'Nothing is known yet. Ask ONE open, warm question: what happened? Do not ask anything else.' };
  if (!s.story_clear) return { step: 'collect_facts', ui: { mode: 'talk' },
    instruct: `${known}They have only said it was ${s.incident === 'theft' ? 'a theft' : 'an accident'}, or told you too little. Briefly show you care, then ask ONE open question to understand what exactly happened (for example "what exactly happened?"). Do NOT ask anything else yet. When they explain, call save_claim_facts with story_clear "yes".` };

  // The car: usually saved in the Acko app, so CONFIRM it rather than ask for it.
  if (s.vehicle_status === 'unconfirmed') return { step: 'confirm_vehicle', ui: { mode: 'vehicle', vehicle: s.vehicle },
    instruct: `${known}The customer's car is saved in the Acko app: ${s.vehicle.model} ${s.vehicle.variant}, number ${s.vehicle.reg}. React to their story in one short empathetic sentence, then CONFIRM the car, do not ask for it: say you can see their ${s.vehicle.model} ending ${s.vehicle.reg.slice(-4)} and ask whether this is the car. A card with the car and two buttons is on screen. Do not read the full number. After their answer call confirm_vehicle.` };
  if (s.vehicle_status === 'adding') return { step: 'add_vehicle', ui: { mode: 'add_vehicle' },
    instruct: 'It is a different car. Say that is no problem and ask them to add the car on screen (registration number and model). Then wait quietly until the app tells you it was added.' };

  if (s.incident === 'accident') {
    const ask = (q, extra = '') => ({ step: 'collect_facts', ui: { mode: 'talk' }, instruct: `${known}${extra}${ONE}${q}` });
    if (!s.damage_desc) return ask('Ask what was damaged: which part of the car got damaged?', 'React warmly to their story first. ');
    if (s.injuries === 'unknown') return ask('Ask gently whether the accident caused any deaths or serious injuries, is everyone okay?', 'Show real care first. ');
    if (!s.when) return ask('Ask when it happened: today, yesterday, or which day?');
    if (s.driver === 'unknown') return ask('Ask whether someone was driving the car when it happened (if the story shows it was parked or stationary, do NOT ask: silently call save_claim_facts with driver "not_applicable").');
    if (s.driver === 'someone_else' && !s.driver_name) return ask('Ask the name of the person who was driving.');
    if (s.car_where === 'unknown') return ask('Ask where the car is right now: with them, at a garage, or elsewhere? Add one tip in a few words: it helps to keep the car with them until the survey is done.');
    if (s.drivable === 'unknown') return ask('Ask whether the car can be driven safely, or whether they would like a towing service arranged.');
    if (s.car === 'no' && !canVideo(s) && !s.survey_started) return { step: 'car_missing', ui: { mode: 'later' },
      instruct: 'The car is not with them, so the video cannot happen now. Say kindly that is completely fine, and ask whether they can take the video once they have access to the car; tell them to tap Talk to Asha again then and you will do the video together. Do not rush. The moment they say the car is with them now, call set_car_available with available "yes".' };
    if (!canVideo(s) && s.car === null) return ask('Ask whether they can be with the car right now for a short video, or if they need to get to it first. After their answer call set_car_available.');
    if (!s.survey_done) return { step: 'video', ui: { mode: s.survey_started ? 'survey' : 'talk' },
      instruct: s.survey_started ? videoInstruct(s)
        : `${known}${s.injuries === 'yes' ? 'They mentioned serious injury: first check how they are and remind them to call 112 if needed. ' : ''}${s.drivable === 'no' ? 'They need a tow: say Acko will arrange free towing, in a few words. ' : ''}Thank them for the details. Then EXPLAIN the video survey in two short sentences, in your own words: to process the claim we need a short self-survey video of the car (about a minute, you will guide them live, like a video call: number plate, front of the car, the damage, then the whole car), and it lets the experts assess the damage quickly without a garage visit. Do not call any tool in this turn. ${ONE}End by asking whether they are ready to start the video now. Only after they say yes, call start_video_survey.` };
    if (!s.damage) return { step: 'assess_damage', ui: { mode: 'talk' },
      instruct: 'Call record_damage_assessment right now, with NO words before it (the result tells you what to say next). Based ONLY on what you actually saw: "surface" (scratches, paint, small dents, cracked bumper or plastic, minor cracked glass), "structural" (bent or deeply dented frame, a part hanging loose or fallen off, airbags deployed, fluid leaking, car not drivable) or "unclear". Never mention a repair cost.' };
    if (s.damage === 'surface' && s.airbags === 'unknown') return { step: 'check_airbags', ui: { mode: 'talk' },
      instruct: `Say in one short line the video shows only surface damage, then ${ONE}ask whether the airbags deployed in the accident (the video cannot show that). Then call save_safety_checks.` };
    if (s.damage === 'surface' && s.airbags === 'no' && s.fluid === 'unknown') return { step: 'check_fluid', ui: { mode: 'talk' },
      instruct: `${ONE}Ask whether any fluid is leaking from the car, for example oil, coolant or water. Then call save_safety_checks.` };
    const outcome = settlementOutcome(s);
    if (outcome === null) return { step: 'offer_quick', ui: { mode: 'offer' },
      instruct: 'Good news: the claim qualifies for Quick settlement, because the car is drivable they need not spend 10 to 15 days without it. Say it in 2 short sentences in your own words (experts check the damage, the approved amount goes to their bank account, no garage visit, repair whenever convenient). Do not read a list and never state an amount. An offer card with two buttons is on screen. ' + ONE + 'Ask whether they would like quick settlement. Then call choose_settlement.' };
    return reviewStep(s, outcome);
  }

  // theft
  if (!s.fir) return { step: 'ask_fir', ui: { mode: 'talk' }, instruct: `${known}Say you are sorry in a few words, then ${ONE}ask: have they already filed an FIR with the police? When they answer, call set_fir_status.` };
  if (s.fir === 'no') return { step: 'fir_missing', ui: { mode: 'blocked' }, instruct: 'Kindly say an FIR is needed before a theft claim can be raised. Ask them to file it at the nearest police station or online and come straight back. Reassure them in one line, then a warm goodbye.' };
  if (!have(s, 'fir')) return { step: 'doc_fir', ui: { mode: 'talk' }, instruct: ASK_DOC('the FIR copy', 'fir') };
  if (!have(s, 'dl_owner')) return { step: 'doc_dl_owner', ui: { mode: 'talk' }, instruct: 'Say in one short line that their driving licence is not on file. ' + ASK_DOC('their driving licence', 'dl_owner') };
  return reviewStep(s, 'standard');
}

function reviewStep(s, outcome) {
  const theft = s.incident === 'theft';
  const note = theft ? 'Our team will verify the FIR and licence.'
    : outcome === 'quick' ? 'It is a quick settlement claim.'
    : 'Gently mention in one short sentence that the claim continues the standard way, with a survey and garage repair, and that they can get the car repaired at any garage they choose after approval.';
  if (theft || (s.reviewed && docsDone(s))) return { step: theft ? 'review' : 'register', ui: { mode: 'summary', outcome },
    instruct: theft
      ? `A summary of everything they shared is on screen. Do NOT read it out. ${note} ${ONE}Ask whether everything looks right and if you should register the claim. If they want to change something, ask what, save the correction with save_claim_facts, and ask again. When they say yes (or tap Register), call raise_claim.`
      : `Both documents are in. ${ONE}Ask whether you should register the claim now. When they say yes (or tap Register), call raise_claim.` };
  if (!s.reviewed) return { step: 'review', ui: { mode: 'summary', outcome },
    instruct: `A summary of everything they shared is on screen. Do NOT read it out. ${note} ${ONE}Ask whether everything looks right. If they want to change something, ask what, save the correction with save_claim_facts, and ask again. When they confirm (or tap the button), call confirm_summary.` };
  if (s.docs_later) return { step: 'draft', ui: { mode: 'draft' },
    instruct: 'Say kindly that is completely okay: their claim is saved as a draft, and it will be filed only after they upload the RC and the driving licence. They can come back any time. If they say they have the documents now, call docs_available. Otherwise give a warm short goodbye.' };
  const missing = [!s.docs.rc && 'the RC (registration certificate)', !s.docs.dl_owner && 'the driving licence of the person who was driving'].filter(Boolean).join(' and ');
  const got = [s.docs.rc && 'The RC', s.docs.dl_owner && 'The driving licence'].filter(Boolean)[0];
  if (got) return { step: 'docs', ui: { mode: 'docs' }, instruct: `${got} is added. Say "thank you, got it" in a few words, mention the other one is still needed (${missing}), then stay quiet and wait for them to add it. Ask no question. If they say they do not have it handy, call docs_not_handy.` };
  return { step: 'docs', ui: { mode: 'docs' },
    instruct: `To file the claim two documents are needed: the RC and the driving licence. Still missing: ${missing}. ${ONE}Ask whether they have ${missing} handy to upload. An upload screen with a button for each is on screen. If yes: say a few words like "take your time, I will wait", then stay quiet until they speak or the app says it was added. If they do not have them handy: call docs_not_handy. Do not call request_document or docs_available at this step.` };
}

const SHOT_NAMES = ['', 'number plate', 'front of the car, including the windscreen and headlights', 'close-up of the damage', 'whole car, walking slowly around it'];
function nextShot(s) { for (let n = 1; n <= 4; n++) if (!s.shots[n]) return n; return 5; }
function videoInstruct(s) {
  const n = nextShot(s);
  if (n > 4) return 'All four shots are confirmed. Call finish_survey now.';
  const done = n === 1 ? 'The camera is now open.' : `Shot ${n - 1} is confirmed: praise very briefly.`;
  return `${done} Now guide shot ${n} of 4: ${SHOT_NAMES[n]}. One short instruction at a time (under 10 words), like a friend on a video call. Use only what is visible in the camera image. Call confirm_shot with shot ${n} only when it is clearly and readably visible.`;
}

function closing(s) {
  const spoken = 'Acko demo, ' + String(s.claim_id || '').replace(/\D/g, '').split('').join(' ');
  const how = s.incident === 'theft'
    ? 'Our team will verify the FIR and licence and update you.'
    : 'A claims expert reviews all the details and approves the claim, the cost breakdown is shared and it is settled within a few days after approval, and they can get the car repaired at any garage of their choice.';
  return `The claim is registered and under review. In the customer's language, warmly tell them the claim is reported, say the claim number slowly once, spoken as: ${spoken} (the word Acko, then the digits one by one), and say in one or two short sentences what happens next: ${how} Reassure them they do not need to worry, Acko is with them. Mention they can track the claim or chat with the claim handler on screen. Then ask if there is anything else. If no, a kind short goodbye. Do not invent amounts or dates.`;
}

// Apply one tool call. Returns { ok, state, next, error? }.
function applyTool(stateIn, name, a = {}) {
  const s = sanitize(stateIn);
  const fail = (error) => ({ ok: false, state: s, error, next: nextStep(s) });
  switch (name) {
    case 'save_claim_facts': {
      // Incremental memory: merge only what the customer actually revealed; never erase what is known.
      const inc = oneOf(a.incident_type, ['accident', 'theft'], null) || s.incident;
      if (!inc) return fail('incident_type is unknown: ask one open question about what happened, then call again.');
      s.incident = inc;
      const wh = clip(a.what_happened, 240); if (wh) s.what_happened = wh;
      const dd = clip(a.damage_described, 200); if (dd && dd.toLowerCase() !== 'unknown') s.damage_desc = dd;
      const when = clip(a.when, 80); if (when && when.toLowerCase() !== 'unknown') s.when = when;
      const d = oneOf(a.driver, FACT_ENUMS.driver, null); if (d) s.driver = d;
      const dn = clip(a.driver_name, 60); if (dn && dn.toLowerCase() !== 'unknown') s.driver_name = dn;
      const inj = oneOf(a.injuries, FACT_ENUMS.injuries, null); if (inj) s.injuries = inj;
      const cw = oneOf(a.car_where, FACT_ENUMS.car_where, null); if (cw) s.car_where = cw;
      const dr = oneOf(a.drivable, FACT_ENUMS.drivable, null); if (dr) s.drivable = dr;
      const lang = clip(a.language, 30); if (lang && lang.toLowerCase() !== 'unknown') s.language = lang;
      if (a.story_clear === 'yes') { if (!s.what_happened) return fail('what_happened is required when story_clear is yes'); s.story_clear = true; }
      break;
    }
    case 'confirm_vehicle': {
      const c = oneOf(a.confirmed, ['yes', 'no'], null); if (!c) return fail('confirmed must be yes or no');
      if (s.vehicle_status === 'confirmed' && c === 'yes') break;
      s.vehicle_status = c === 'yes' ? 'confirmed' : 'adding'; break;
    }
    case 'set_fir_status': {
      if (s.incident !== 'theft') return fail('FIR only applies to theft');
      s.fir = oneOf(a.filed, ['yes', 'no'], null); if (!s.fir) return fail('filed must be yes or no'); break;
    }
    case 'set_car_available': {
      if (s.incident !== 'accident') return fail('only for accidents');
      const v = oneOf(a.available, ['yes', 'no'], null); if (!v) return fail('available must be yes or no');
      if (s.survey_started) return fail('video already started');
      s.car = v; if (v === 'yes' && s.car_where === 'unknown') s.car_where = 'with_me'; break;
    }
    case 'skip_document': {
      const doc = oneOf(a.document, ['dl_owner', 'fir'], null); if (!doc) return fail('unknown document');
      const want = nextStep(s).step; if ('doc_' + doc !== want) return fail(`not the right time for ${doc}; current step is ${want}`);
      s.pending[doc] = true; break;
    }
    case 'start_video_survey': {
      if (s.incident !== 'accident') return fail('video survey is for accidents');
      if (nextStep(s).step !== 'video') return fail(`not yet: the current step is ${nextStep(s).step}. Finish it first.`);
      if (!canVideo(s)) return fail('Ask whether they can be with the car for the video, then call set_car_available first.');
      s.survey_started = true; break;
    }
    case 'confirm_shot': {
      const n = Number(a.shot); if (!s.survey_started || !(n >= 1 && n <= 4)) return fail('invalid shot');
      if (n !== nextShot(s)) return fail(`shots go in order; the next shot is ${nextShot(s)}`);
      s.shots[n] = clip(a.seen, 200) || 'clearly visible'; break;
    }
    case 'finish_survey': {
      if (!s.survey_started) return fail('survey not started');
      s.survey_done = true; break;
    }
    case 'record_damage_assessment': {
      if (!s.survey_done) return fail('finish the video survey first');
      s.damage = oneOf(a.level, ['surface', 'structural', 'unclear'], null); if (!s.damage) return fail('level must be surface, structural or unclear');
      s.damage_seen = clip(a.seen, 200);
      if (s.damage !== 'surface') s.settlement = 'standard';
      break;
    }
    case 'save_safety_checks': {
      if (!s.damage) return fail('assess the damage first');
      const ab = oneOf(a.airbags, ['yes', 'no'], null), fl = oneOf(a.fluid_leak, ['yes', 'no'], null);
      if (!ab && !fl) return fail('give airbags and/or fluid_leak as yes or no');
      if (ab) s.airbags = ab; if (fl) s.fluid = fl;
      if (s.airbags === 'yes' || s.fluid === 'yes') s.settlement = 'standard';
      break;
    }
    case 'choose_settlement': {
      const c = oneOf(a.choice, ['quick', 'standard'], null); if (!c) return fail('choice must be quick or standard');
      if (nextStep(s).step !== 'offer_quick') return fail(`no quick settlement offer is open; current step is ${nextStep(s).step}`);
      s.settlement = c; break;
    }
    case 'confirm_summary': {
      if (s.incident !== 'accident' || nextStep(s).step !== 'review') return fail(`nothing to confirm now; current step is ${nextStep(s).step}`);
      s.reviewed = true; break;
    }
    case 'docs_not_handy': {
      const st = nextStep(s).step; if (s.incident !== 'accident' || (st !== 'docs' && st !== 'review')) return fail(`not the right time; current step is ${st}`);
      s.reviewed = true; s.docs_later = true; break;
    }
    case 'docs_available': {
      if (nextStep(s).step === 'docs') break;   // already open: harmless no-op
      if (nextStep(s).step !== 'draft') return fail(`no draft is open; current step is ${nextStep(s).step}`);
      s.docs_later = false; break;
    }
    case 'request_document': {
      const doc = oneOf(a.document, ['rc', 'dl_owner', 'fir'], null); if (!doc) return fail('unknown document');
      const want = nextStep(s).step;
      if (want === 'docs' && doc !== 'fir') return { ok: true, state: s, next: { step: 'docs', ui: { mode: 'docs' }, instruct: 'The upload screen is already open. Say only a few words like "take your time, I will wait", ask NO question, then stay quiet until they speak or the app says a document was added.' } };
      if ('doc_' + doc !== want) return fail(`not the right time for ${doc}; current step is ${want}`);
      return { ok: true, state: s, next: { step: 'awaiting_upload', ui: { mode: 'upload', doc }, instruct: 'The upload screen is open. Say only a few words like "I will wait, take your time", then stay completely quiet until they speak or the app tells you something.' } };
    }
    case 'raise_claim': {
      const step = nextStep(s).step; if (step !== 'review' && step !== 'register') return fail(`cannot register yet; current step is ${step}`);
      if (s.incident === 'accident' && step !== 'register') return fail(`cannot register yet; current step is ${step}`);
      s.raised = true; s.claim_id = 'ACKO-DEMO-' + String(Math.floor(100000 + Math.random() * 900000)); break;
    }
    default: return fail('unknown tool');
  }
  return { ok: true, state: s, next: nextStep(s) };
}

// Not model tools: the app reports something the customer did on screen.
function documentUploaded(stateIn, doc) {
  const s = sanitize(stateIn);
  if (!['rc', 'dl_owner', 'fir'].includes(doc)) return { ok: false, state: s, next: nextStep(s), error: 'unknown document' };
  s.docs[doc] = true; if (doc !== 'rc') s.pending[doc] = false;
  return { ok: true, state: s, next: nextStep(s) };
}
function vehicleAdded(stateIn, v = {}) {
  const s = sanitize(stateIn);
  const reg = clip(v.reg, 20).toUpperCase(); if (reg.length < 4) return { ok: false, state: s, next: nextStep(s), error: 'registration number is too short' };
  s.vehicle = { reg, model: clip(v.model, 40) || 'your car', variant: '', ncb: '', added: true };
  s.vehicle_status = 'confirmed';
  return { ok: true, state: s, next: nextStep(s) };
}

module.exports = { nextShot, freshState, sanitize, nextStep, applyTool, documentUploaded, vehicleAdded, quickEligible, settlementOutcome, DEMO_VEHICLE };
