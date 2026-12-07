// Claim in a Clip: ACKO home -> Claims tab -> talk to Asha (voice) -> live video survey -> review -> done.
// Voice call and survey guidance are live (OpenAI Realtime). Policy car is demo data; no AI damage or price estimate is shown.
(function () {
  const { createElement: h, useState } = React;
  const { Home, Claims, NameScreen } = window.CIC_Home;
  const { Session } = window.CIC_Session;
  const { History } = window.CIC_Hist;
  const { Track } = window.CIC_ClaimView;

  function App() {
    const stored = (() => { try { return localStorage.getItem('cic_name') || ''; } catch (e) { return ''; } })();
    const [name, setName] = useState(stored);
    const [screen, setScreen] = useState(stored ? 'home' : 'name');
    const saveName = (n) => { setName(n); try { localStorage.setItem('cic_name', n); } catch (e) {} setScreen('home'); };
    const [run, setRun] = useState(0); // remount key for a fresh call
    const [returning, setReturning] = useState(null), [view, setView] = useState({ from: 'claims' });
    const act = (a, from) => {
      const v = a === 'track' ? {} : a === 'details' ? { section: 'details' } : a === 'survey' ? { section: 'survey' } : a.startsWith('doc:') ? { section: 'docs', doc: a.slice(4) } : {};
      setView({ ...v, from, k: Date.now() }); setScreen('track');
    };
    const tab = (k) => { if (k === 'home' || k === 'claims') setScreen(k); };
    const preview = (m) => { window.CIC_Hist.preview(m); setScreen('claims'); setView(v => ({ ...v, k: Date.now() })); };
    const startVoice = (again) => {
      const c = again === true ? window.CIC_Hist.claim() : null;
      setReturning(c ? { claim_id: c.claim_id, incident: c.incident, vehicle: c.vehicle, settlement: c.settlement } : null);
      setRun(r => r + 1); setScreen('session');
    };
    return h('div', { style: { width: '100%', height: '100%', overflow: 'hidden', position: 'relative', fontFamily: 'var(--font-sans)', color: 'var(--textPrimary)', background: 'var(--surfacePagePrimary)' } },
      screen === 'name' && h(NameScreen, { key: 'name', initial: name, onSave: saveName, onBack: name ? () => setScreen('home') : null }),
      screen === 'home' && h(Home, { key: 'home', onPreview: preview, onTab: tab, name, onEditName: () => setScreen('name') }),
      screen === 'claims' && h(Claims, { key: 'claims', onPreview: preview, onTab: tab, onStartVoice: () => startVoice(false), onHistory: () => setScreen('history'), onTrack: () => act('track', 'claims'), name }),
      screen === 'history' && h(History, { key: 'hist', onBack: () => setScreen('claims'), onTalk: () => startVoice(true), onAction: (a) => act(a, 'history') }),
      screen === 'track' && h(Track, { key: 'track' + view.k, section: view.section, doc: view.doc, onBack: () => setScreen(view.from), onTalk: () => startVoice(true) }),
      screen === 'session' && h(Session, { key: run, language: 'auto', name, returning, onExit: (why) => { if (why === 'retry') startVoice(false); else if (why === 'again') startVoice(true); else if (why === 'track') act('track', 'claims'); else setScreen(why === 'home' ? 'home' : why === 'history' ? 'history' : 'claims'); } }));
  }

  ReactDOM.createRoot(document.getElementById('root')).render(h(App));
})();
