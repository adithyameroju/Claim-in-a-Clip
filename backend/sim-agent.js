// Text-driven test of the REAL Realtime agent (prompt + tools + decision engine), no mic needed.
// Run: node --experimental-websocket --env-file=.env sim-agent.js <lang> <scenario>
// scenarios: quick | coconut | oneshot | other | airbag | not-my-car | theft-fir | theft-nofir
const BASE = 'http://localhost:' + (process.env.PORT || 8787);
const TOKEN = process.env.DEMO_ACCESS_TOKEN;
const [lang = 'te', scenario = 'surface-cash'] = process.argv.slice(2);

const SAY = {
  en: { story: 'I was reversing and hit a wall, the rear bumper cracked.', vague: 'I had an accident', coconut: 'A coconut fell on my car', theft: 'My car got stolen',
    yes_car: 'Yes, that is my car', no_car: 'No, that is not my car', hurt_no: 'No, nobody is hurt', when: 'It happened today morning', driver_me: 'I was driving', driver_other: 'My friend Ravi was driving',
    where: 'The car is with me', drivable: 'Yes, it can be driven', ready: 'Yes, I am ready', ab_no: 'No, the airbags did not open', fl_no: 'No, nothing is leaking', ab_yes: 'Yes, the airbags opened', quick: 'Yes, I want quick settlement', register: 'Yes, everything is correct, register it',
    firyes: 'Yes, I filed an FIR', firno: 'No, not yet', hasdoc: 'Yes, I have it', thanks: 'Okay thanks, that is all', damage: 'The rear bumper is cracked.' },
  te: { story: 'నేను కారు రివర్స్ చేస్తుంటే గోడకు తగిలింది, వెనుక బంపర్ పగిలింది.', vague: 'నాకు ప్రమాదం జరిగింది', coconut: 'నా కారు మీద కొబ్బరికాయ పడింది', theft: 'నా కారు దొంగతనం అయింది',
    yes_car: 'అవును, అదే నా కారు', no_car: 'కాదు, అది నా కారు కాదు', hurt_no: 'లేదు, ఎవరికీ ఏమీ కాలేదు', when: 'ఇవాళ ఉదయం జరిగింది', driver_me: 'నేనే నడుపుతున్నాను', driver_other: 'నా ఫ్రెండ్ రవి నడుపుతున్నాడు',
    where: 'కారు నా దగ్గరే ఉంది', drivable: 'అవును, నడపొచ్చు', ready: 'అవును, నేను రెడీ', ab_no: 'లేదు, ఎయిర్‌బ్యాగ్స్ తెరుచుకోలేదు', fl_no: 'లేదు, ఏమీ లీక్ అవ్వట్లేదు', ab_yes: 'అవును, ఎయిర్‌బ్యాగ్స్ తెరుచుకున్నాయి', quick: 'అవును, క్విక్ సెటిల్‌మెంట్ కావాలి', register: 'అవును, అంతా సరిగ్గా ఉంది, రిజిస్టర్ చేయండి',
    firyes: 'అవును, FIR పెట్టాను', firno: 'లేదు, ఇంకా పెట్టలేదు', hasdoc: 'అవును, నా దగ్గర ఉంది', thanks: 'సరే, థ్యాంక్స్, అంతే చాలు', damage: 'వెనుక బంపర్ పగిలింది.' },
  hi: { story: 'गाड़ी रिवर्स करते समय दीवार से लग गई, पीछे का बम्पर टूट गया।', vague: 'मेरा एक्सीडेंट हो गया है', coconut: 'मेरी गाड़ी पर नारियल गिर गया', theft: 'मेरी गाड़ी चोरी हो गई',
    yes_car: 'हाँ, वही मेरी गाड़ी है', no_car: 'नहीं, वह मेरी गाड़ी नहीं है', hurt_no: 'नहीं, किसी को चोट नहीं आई', when: 'आज सुबह हुआ', driver_me: 'मैं खुद चला रहा था', driver_other: 'मेरा दोस्त रवि चला रहा था',
    where: 'गाड़ी मेरे पास ही है', drivable: 'हाँ, चल सकती है', ready: 'हाँ, मैं तैयार हूँ', ab_no: 'नहीं, एयरबैग नहीं खुले', fl_no: 'नहीं, कुछ लीक नहीं हो रहा', ab_yes: 'हाँ, एयरबैग खुल गए', quick: 'हाँ, मुझे क्विक सेटलमेंट चाहिए', register: 'हाँ, सब सही है, रजिस्टर कर दीजिए',
    firyes: 'हाँ, FIR करवा दी है', firno: 'नहीं, अभी नहीं करवाई', hasdoc: 'हाँ, मेरे पास है', thanks: 'ठीक है, धन्यवाद, बस इतना ही', damage: 'पीछे का बम्पर टूटा है।' },
}[lang];

// scenario = what the customer opens with and how they answer
const SCEN = {
  quick: { open: 'vague', then: 'story' },        // vague opener, then the story; quick settlement accepted
  coconut: { open: 'coconut' },                   // parked car, falling object: must never be asked who was driving
  oneshot: { open: 'story_all' },                 // everything in one message
  other: { open: 'story', driver: 'driver_other' },
  airbag: { open: 'story', ab: 'ab_yes' },        // airbags deployed: standard claim
  'not-my-car': { open: 'story', car: 'no_car' }, // car card says no
  'theft-fir': { open: 'theft', fir: 'firyes' },
  'theft-nofir': { open: 'theft', fir: 'firno' },
}[scenario];
SAY.story_all = SAY.story + ' ' + { en: 'It happened today morning, I was driving, nobody is hurt, and the car is with me.', te: 'ఇవాళ ఉదయం జరిగింది, నేనే నడుపుతున్నాను, ఎవరికీ ఏమీ కాలేదు, కారు నా దగ్గరే ఉంది.', hi: 'आज सुबह हुआ, मैं ही चला रहा था, किसी को चोट नहीं आई, और गाड़ी मेरे पास है।' }[lang];

let state = null, ws, log = [], waiter = null, toolCalls = [];
const api = (name, args) => fetch(BASE + '/api/claim/tool', { method: 'POST', headers: { 'x-demo-token': TOKEN, 'content-type': 'application/json' }, body: JSON.stringify({ name, args, state }) }).then(r => r.json());
const send = (o) => ws.send(JSON.stringify(o));
const say = (text) => { console.log('\n  USER >', text); send({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } }); send({ type: 'response.create', response: { output_modalities: ['text'] } }); };
const LN = { te: 'Telugu', hi: 'Hindi', en: 'English' };
const forModel = (r) => JSON.stringify({ ok: r.ok, error: r.error, speak_in: LN[lang] + ' only', next: { step: r.next.step, instruct: r.next.instruct } });

async function turn() { // wait for a full response (including tool loops)
  return new Promise((resolve) => { waiter = resolve; });
}

async function main() {
  const sess = await fetch(BASE + '/api/realtime/session', { method: 'POST', headers: { 'x-demo-token': TOKEN, 'content-type': 'application/json' }, body: JSON.stringify({ language: 'auto', name: 'Adithya' }) }).then(r => r.json());
  if (!sess.client_secret) throw new Error('no session: ' + JSON.stringify(sess));
  ws = new WebSocket('wss://api.openai.com/v1/realtime?model=' + sess.model, ['realtime', 'openai-insecure-api-key.' + sess.client_secret]);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = (e) => rej(new Error('ws error')); });
  state = (await api('x', {})).state;
  let text = '';
  ws.onmessage = async (m) => {
    const ev = JSON.parse(m.data);
    if (ev.type === 'response.output_text.delta') text += ev.delta;
    if (ev.type === 'error') console.log('  ERROR', JSON.stringify(ev.error));
    if (ev.type === 'response.done') { if (process.env.DBG) console.log('  RAW', JSON.stringify(ev.response.output).slice(0, 800));
      const calls = (ev.response.output || []).filter(o => o.type === 'function_call');
      if (text.trim()) console.log('  ASHA >', text.trim());
      text = '';
      if (!calls.length) { if (ev.response.status === 'failed') console.log('  FAILED', JSON.stringify(ev.response.status_details)); return waiter && waiter(); }
      for (const c of calls) {
        const args = JSON.parse(c.arguments || '{}');
        const r = await api(c.name, args); state = r.state; toolCalls.push(c.name + (r.ok ? '' : '(REFUSED)'));
        console.log(`  TOOL  ${c.name}(${JSON.stringify(args)}) -> ${r.ok ? 'ok' : 'REFUSED ' + r.error} | next=${r.next.step}`);
        send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: c.call_id, output: forModel(r) } });
      }
      send({ type: 'response.create', response: { output_modalities: ['text'] } });
    }
  };

  // opening line, exactly like the app does
  console.log(`\n=== ${lang} / ${scenario} ===\n  OPENING (scripted) > ${sess.opening}`);
  send({ type: 'conversation.item.create', item: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: sess.opening }] } });
  const lock = () => send({ type: 'session.update', session: { type: 'realtime', instructions: sess.instructions[lang] } });
  say(SAY[SCEN.open]); await turn(); lock();
  if (SCEN.then) { say(SAY[SCEN.then]); await turn(); }
  const app = async (txt, tool, args) => { // an on-screen event, then the model reacts
    const r = tool ? await api(tool, args) : null; if (r) state = r.state;
    console.log('  APP  >', txt); send({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text: `[APP] ${txt}${r ? ' NEXT: ' + r.next.instruct : ''}` }] } });
    send({ type: 'response.create', response: { output_modalities: ['text'] } }); await turn();
  };
  // The customer answers whatever is currently missing, like a real person would.
  let guard = 0, lastKey = '', stuck = 0;
  while (!state.raised && guard++ < 40) {
    const n = (await api('x', {})).next, st = n.step;
    const key = st + JSON.stringify([state.driver, state.injuries, state.when, state.car_where, state.drivable, state.damage_desc, state.airbags, state.fluid, state.vehicle_status]);
    stuck = key === lastKey ? stuck + 1 : 0; lastKey = key; if (stuck >= 3) { console.log('  (stuck at', st, ')'); break; }
    if (st === 'fir_missing') break;
    if (st === 'confirm_vehicle') { say(SAY[SCEN.car || 'yes_car']); await turn(); continue; }
    if (st === 'add_vehicle') { await app('The customer added their car on screen (registration KA01AB1234, Hyundai i20).', 'vehicle_added', { reg: 'KA01AB1234', model: 'Hyundai i20' }); continue; }
    if (st === 'collect_facts') {
      const miss = !state.story_clear ? 'story' : !state.damage_desc ? 'damage' : state.injuries === 'unknown' ? 'hurt_no' : !state.when ? 'when' : state.driver === 'unknown' ? (SCEN.driver || 'driver_me') : (state.driver === 'someone_else' && !state.driver_name) ? 'driver_other' : state.car_where === 'unknown' ? 'where' : 'drivable';
      say(SAY[miss] || SAY.story); await turn(); continue;
    }
    if (st === 'ask_fir') { say(SAY[SCEN.fir]); await turn(); continue; }
    if (st === 'doc_fir' || st === 'doc_dl_owner') {
      say(SAY.hasdoc); await turn();
      await app(`The customer uploaded ${st === 'doc_fir' ? 'the FIR copy' : 'their driving licence'}.`, 'document_uploaded', { document: st === 'doc_fir' ? 'fir' : 'dl_owner' }); continue;
    }
    if (st === 'video') {
      if (!state.survey_started) { say(SAY.ready); await turn(); if (!state.survey_started) continue; }
      for (let k = 1; k <= 4; k++) state = (await api('confirm_shot', { shot: k, seen: 'simulated' })).state;
      state = (await api('finish_survey', {})).state;
      await app('Video survey finished. In this simulation the camera saw a car with a cracked rear bumper and light scratches only; nothing structural.', null); continue;
    }
    if (st === 'assess_damage') { await app('Please record the damage assessment now.', null); continue; }
    if (st === 'check_airbags') { say(SAY[SCEN.ab || 'ab_no']); await turn(); continue; }
    if (st === 'check_fluid') { say(SAY.fl_no); await turn(); continue; }
    if (st === 'offer_quick') { say(SAY.quick); await turn(); continue; }
    if (st === 'review' || st === 'register') { say(SAY.register); await turn(); continue; }
    if (st === 'docs') {
      say(SAY.hasdoc); await turn();
      for (const d of ['rc', 'dl_owner']) { if (!state.docs[d]) await app(`The customer uploaded ${d === 'rc' ? 'the RC' : 'their driving licence'} on screen.`, 'document_uploaded', { document: d }); }
      continue;
    }
    break;
  }
  if (state.raised) { say(SAY.thanks); await turn(); }
  console.log('\n  FINAL STATE:', JSON.stringify({ incident: state.incident, damage: state.damage, driver: state.driver, injuries: state.injuries, when: state.when, car_where: state.car_where, drivable: state.drivable, vehicle: state.vehicle.reg, airbags: state.airbags, fluid: state.fluid, settlement: state.settlement, fir: state.fir, raised: state.raised }));
  console.log('  TOOL ORDER:', toolCalls.join(' > '));
  ws.close(); process.exit(0);
}
main().catch(e => { console.error('SIM FAILED', e.message); process.exit(1); });
setTimeout(() => { console.error('SIM TIMEOUT'); process.exit(2); }, 150000);
