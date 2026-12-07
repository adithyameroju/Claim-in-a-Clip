// Deterministic checks of every claim journey. Run: node backend/test-flow.js
const F = require('./flow');
const assert = require('node:assert/strict');
let s = F.freshState(), fails = 0;
const run = (name, calls) => {
  s = F.freshState(); const trail = [];
  try {
    for (const [tool, args, expectStep, expectOk = true] of calls) {
      const r = tool === 'UPLOAD' ? F.documentUploaded(s, args) : tool === 'VEHICLE' ? F.vehicleAdded(s, args) : F.applyTool(s, tool, args);
      s = r.state; trail.push(r.next.step);
      assert.equal(r.ok, expectOk, `${tool} ok=${r.ok} err=${r.error}`);
      if (expectStep) assert.equal(r.next.step, expectStep, `${tool} -> ${r.next.step}, wanted ${expectStep}`);
    }
    console.log('PASS', name, '\n     ', trail.join(' > '));
  } catch (e) { fails++; console.log('FAIL', name, '\n     ', e.message); }
};
// Everything a customer can say in one breath. Override fields per test.
const full = (o = {}) => ({ incident_type: 'accident', what_happened: 'Reversed into a wall', story_clear: 'yes', damage_described: 'rear bumper cracked', when: 'today', driver: 'customer', driver_name: '', injuries: 'none', car_where: 'with_me', drivable: 'yes', language: 'Telugu', ...o });
const story = (o = {}) => ['save_claim_facts', { incident_type: 'accident', what_happened: 'Reversed into a wall', story_clear: 'yes', damage_described: '', when: '', driver: 'unknown', injuries: 'unknown', car_where: 'unknown', drivable: 'unknown', ...o }];
const facts = (o = {}) => ['save_claim_facts', full(o)];
const car = ['confirm_vehicle', { confirmed: 'yes' }];
const survey = [['start_video_survey', {}, 'video'], ['confirm_shot', { shot: 1, seen: 'plate' }], ['confirm_shot', { shot: 2, seen: 'chassis' }], ['confirm_shot', { shot: 3, seen: 'bumper dent' }], ['confirm_shot', { shot: 4, seen: 'whole car' }], ['finish_survey', {}, 'assess_damage']];
const fin = [['raise_claim', {}, 'review', false], ['confirm_summary', {}, 'docs'], ['raise_claim', {}, 'docs', false], ['UPLOAD', 'rc', 'docs'], ['UPLOAD', 'dl_owner', 'register'], ['raise_claim', {}, 'closing']];
const toVideo = (o) => [[...facts(o), 'confirm_vehicle'], [...car, 'video']];

run('A. quick settlement: surface, no airbags, no fluid, accepted', [...toVideo(), ...survey, ['record_damage_assessment', { level: 'surface', seen: 'bumper scratch' }, 'check_airbags'], ['save_safety_checks', { airbags: 'no', fluid_leak: 'unknown' }, 'check_fluid'], ['save_safety_checks', { fluid_leak: 'no' }, 'offer_quick'], ['choose_settlement', { choice: 'quick' }, 'review'], ...fin]);
run('B. surface but airbags deployed: standard claim, no offer', [...toVideo(), ...survey, ['record_damage_assessment', { level: 'surface' }, 'check_airbags'], ['save_safety_checks', { airbags: 'yes' }, 'review'], ...fin]);
run('C. surface but fluid leaking: standard claim', [...toVideo(), ...survey, ['record_damage_assessment', { level: 'surface' }], ['save_safety_checks', { airbags: 'no' }, 'check_fluid'], ['save_safety_checks', { fluid_leak: 'yes' }, 'review'], ...fin]);
run('D. structural damage: no questions, no offer, standard claim', [...toVideo(), ...survey, ['record_damage_assessment', { level: 'structural' }, 'review'], ...fin]);
run('E. quick offered but customer declines: standard claim', [...toVideo(), ...survey, ['record_damage_assessment', { level: 'surface' }], ['save_safety_checks', { airbags: 'no', fluid_leak: 'no' }, 'offer_quick'], ['choose_settlement', { choice: 'standard' }, 'review'], ...fin]);
run('F. car not drivable (towing): surface no/no still standard', [...toVideo({ drivable: 'no' }), ...survey, ['record_damage_assessment', { level: 'surface' }], ['save_safety_checks', { airbags: 'no', fluid_leak: 'no' }, 'review'], ...fin]);
run('G. unclear damage: standard claim', [...toVideo(), ...survey, ['record_damage_assessment', { level: 'unclear' }, 'review']]);
run('H. different car: customer says no, adds the car, flow continues', [[...facts(), 'confirm_vehicle'], ['confirm_vehicle', { confirmed: 'no' }, 'add_vehicle'], ['VEHICLE', { reg: 'ka01ab1234', model: 'Hyundai i20' }, 'video']]);
run('I. someone else driving: asks the driver name', [[...facts({ driver: 'someone_else' }), 'confirm_vehicle'], [...car, 'collect_facts'], ['save_claim_facts', { incident_type: 'accident', driver_name: 'Ravi' }, 'video']]);
run('J. parked car, falling object: nobody driving, no driver question', [[...facts({ driver: 'not_applicable', what_happened: 'coconut fell on parked car' }), 'confirm_vehicle'], [...car, 'video']]);
run('K. car is at the garage: asks if they can be with it; "no" -> later; "yes" -> video', [[...facts({ car_where: 'garage' }), 'confirm_vehicle'], [...car, 'collect_facts'], ['set_car_available', { available: 'no' }, 'car_missing'], ['start_video_survey', {}, 'car_missing', false], ['set_car_available', { available: 'yes' }, 'video'], ['start_video_survey', {}, 'video']]);
run('L. vague opener: story first, then details one at a time', [[...story({ story_clear: 'no', what_happened: '' }), 'collect_facts'], [...story({ what_happened: 'coconut fell on my car' }), 'confirm_vehicle'], [...car, 'collect_facts'], ['save_claim_facts', { incident_type: 'accident', damage_described: 'bonnet dented' }, 'collect_facts'], ['save_claim_facts', { incident_type: 'accident', injuries: 'none', when: 'today', driver: 'not_applicable', car_where: 'with_me' }, 'collect_facts'], ['save_claim_facts', { incident_type: 'accident', drivable: 'yes' }, 'video']]);
run('M. one message with every fact: nothing is asked twice', [[...facts({ driver: 'not_applicable' }), 'confirm_vehicle'], [...car, 'video']]);
run('N. later partial save never erases known facts', [[...facts(), 'confirm_vehicle'], [...story({ story_clear: 'no', what_happened: '' }), 'confirm_vehicle']]);
run('O. shots must go in order', [...toVideo(), ['start_video_survey', {}, 'video'], ['confirm_shot', { shot: 2, seen: 'x' }, 'video', false], ['confirm_shot', { shot: 1, seen: 'x' }, 'video']]);
run('P. cannot skip ahead', [[...facts(), 'confirm_vehicle'], ['start_video_survey', {}, 'confirm_vehicle', false], ['raise_claim', {}, 'confirm_vehicle', false], ['choose_settlement', { choice: 'quick' }, 'confirm_vehicle', false], ['record_damage_assessment', { level: 'surface' }, 'confirm_vehicle', false]]);
run('Q. safety checks and quick offer only when they apply', [...toVideo(), ...survey, ['record_damage_assessment', { level: 'structural' }], ['choose_settlement', { choice: 'quick' }, 'review', false]]);
run('R. theft with FIR: FIR + licence, summary, raise', [[...facts({ incident_type: 'theft', driver: 'unknown', injuries: 'unknown', car_where: 'unknown', drivable: 'unknown', damage_described: '' }), 'confirm_vehicle'], [...car, 'ask_fir'], ['set_fir_status', { filed: 'yes' }, 'doc_fir'], ['request_document', { document: 'fir' }], ['UPLOAD', 'fir', 'doc_dl_owner'], ['request_document', { document: 'dl_owner' }], ['UPLOAD', 'dl_owner', 'review'], ['raise_claim', {}, 'closing']]);
run('S. theft without FIR: blocked, cannot raise', [[...facts({ incident_type: 'theft', driver: 'unknown' }), 'confirm_vehicle'], [...car, 'ask_fir'], ['set_fir_status', { filed: 'no' }, 'fir_missing'], ['raise_claim', {}, 'fir_missing', false]]);
run('T. theft: licence not handy can be skipped, FIR cannot', [[...facts({ incident_type: 'theft', driver: 'unknown' }), 'confirm_vehicle'], [...car, 'ask_fir'], ['set_fir_status', { filed: 'yes' }, 'doc_fir'], ['skip_document', { document: 'dl_owner' }, 'doc_fir', false], ['UPLOAD', 'fir', 'doc_dl_owner'], ['skip_document', { document: 'dl_owner' }, 'review'], ['raise_claim', {}, 'closing']]);
run('U. vehicle registration too short is rejected', [[...facts(), 'confirm_vehicle'], ['confirm_vehicle', { confirmed: 'no' }, 'add_vehicle'], ['VEHICLE', { reg: 'A', model: 'x' }, 'add_vehicle', false]]);
run('X. documents not handy: claim kept as draft, cannot be filed, resumes later', [...toVideo(), ...survey, ['record_damage_assessment', { level: 'structural' }, 'review'], ['confirm_summary', {}, 'docs'], ['docs_not_handy', {}, 'draft'], ['raise_claim', {}, 'draft', false], ['docs_available', {}, 'docs'], ['UPLOAD', 'rc', 'docs'], ['UPLOAD', 'dl_owner', 'register'], ['raise_claim', {}, 'closing']]);
run('Y. only the RC uploaded: still not fileable', [...toVideo(), ...survey, ['record_damage_assessment', { level: 'structural' }, 'review'], ['confirm_summary', {}, 'docs'], ['UPLOAD', 'rc', 'docs'], ['raise_claim', {}, 'docs', false]]);
try { assert.ok(!require('./flow').nextStep(F.freshState()).instruct.toLowerCase().includes('chassis')); const sh = F.nextShot({ shots: {} }); const st = F.applyTool(F.sanitize({ ...full(), vehicle_status: 'confirmed', car: 'yes' }), 'start_video_survey', {}); assert.ok(!/chassis/i.test(st.next.instruct)); console.log('PASS Z. no chassis question'); } catch (e) { fails++; console.log('FAIL Z', e.message); }
for (const bad of [null, 'x', 5, [], { docs: null, vehicle: 7, shots: 3 }]) { try { F.applyTool(bad, 'save_claim_facts', {}); F.vehicleAdded(bad, {}); } catch (e) { fails++; console.log('FAIL V. crash on state', JSON.stringify(bad)); } }
const t = F.sanitize({ raised: true, claim_id: 'X', settlement: 'free_money', damage: 'weird', car_where: 'moon', docs: { dl_owner: 1 } });
try { assert.equal(t.settlement, null); assert.equal(t.damage, null); assert.equal(t.car_where, 'unknown'); console.log('PASS W. bad enum values dropped'); } catch (e) { fails++; console.log('FAIL W', e.message); }
console.log(fails ? `\n${fails} FAILED` : '\nALL JOURNEYS PASS'); process.exit(fails ? 1 : 0);
