// Conversation history with Asha, shown like a chat thread. Stored only on this device (localStorage).
(function () {
  const { createElement: h, useEffect, useRef, useState } = React;
  const KEY = 'cic_thread';
  const load = () => { try { const t = JSON.parse(localStorage.getItem(KEY)); if (t && Array.isArray(t.msgs)) return t; } catch (e) {} return { msgs: [], claim: null }; };
  const save = (t) => { try { t.msgs = t.msgs.slice(-500); localStorage.setItem(KEY, JSON.stringify(t)); } catch (e) {} };
  const add = (k, text, extra) => { const t = load(); t.msgs.push({ k, text: String(text || '').slice(0, 800), ts: Date.now(), ...(extra || {}) }); save(t); };
  const setClaim = (c) => { const t = load(); t.claim = c; save(t); };
  const claim = () => load().claim;

  const pad = (n) => String(n).padStart(2, '0');
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const hm = (ts) => { const d = new Date(ts), h12 = d.getHours() % 12 || 12; return `${h12}:${pad(d.getMinutes())} ${d.getHours() < 12 ? 'am' : 'pm'}`; };
  const dayKey = (ts) => { const d = new Date(ts); return d.getFullYear() * 10000 + d.getMonth() * 100 + d.getDate(); };
  const dayLabel = (ts) => { const n = Date.now(), k = dayKey(ts); if (k === dayKey(n)) return 'Today'; if (k === dayKey(n - 864e5)) return 'Yesterday'; const d = new Date(ts); return `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}`; };
  const Svg = (d, s = 22, sw = 1.8) => h('svg', { width: s, height: s, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: sw, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d }));
  const MIC = 'M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zM6 11a6 6 0 0 0 12 0M12 17v4';

  function History({ onBack, onTalk }) {
    const [t] = useState(load), end = useRef(null);
    useEffect(() => { end.current && end.current.scrollIntoView({ block: 'end' }); }, []);
    let last = 0;
    const items = [];
    t.msgs.forEach((m, i) => {
      const dk = dayKey(m.ts);
      if (dk !== last) { items.push(h('div', { key: 'd' + i, className: 'ch-day' }, h('span', null, dayLabel(m.ts)))); last = dk; }
      if (m.k === 'sys') items.push(h('div', { key: i, className: 'ch-sys' }, h('span', null, m.text)));
      else if (m.k === 'claim') items.push(h('div', { key: i, className: 'ch-msg ai' }, h('div', { className: 'ch-claim' }, h('small', null, 'Claim registered'), h('b', null, m.claim_id), h('span', null, m.vehicle), h('em', null, h('i'), 'Under review'), h('time', null, hm(m.ts)))));
      else items.push(h('div', { key: i, className: 'ch-msg ' + (m.k === 'me' ? 'me' : 'ai') }, h('div', { className: 'ch-b' }, h('p', null, m.text), h('time', null, hm(m.ts)))));
    });
    return h('div', { className: 'cic-chat', style: { width: '100%', height: '100%', display: 'flex', flexDirection: 'column' } },
      h('header', { className: 'ch-top' },
        h('button', { className: 'ch-back', onClick: onBack, 'aria-label': 'Back' }, Svg('M15 5l-7 7 7 7', 22, 2.2)),
        h('div', { className: 'ch-av' }, 'A'), h('div', { className: 'ch-who' }, h('b', null, 'Asha'), h('small', null, 'ACKO claims assistant'))),
      h('div', { className: 'ch-body' },
        items.length ? items : h('div', { className: 'ch-empty' }, h('i', null, Svg(MIC, 26)), h('b', null, 'No conversations yet'), h('span', null, 'Talk to Asha and everything you discuss will be kept here.')),
        h('div', { ref: end })),
      h('footer', { className: 'ch-foot' },
        h('button', { className: 'ch-talk', onClick: onTalk }, Svg(MIC, 20, 2), t.claim ? 'Talk to Asha again' : 'Talk to Asha'),
        h('small', null, 'Your conversation is saved on this device only.')));
  }
  window.CIC_Hist = { load, add, setClaim, claim, History };
})();
