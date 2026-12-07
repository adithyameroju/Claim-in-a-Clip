// Browser side of the Realtime voice connection (WebRTC). ONE session runs for the whole claim.
// The browser only ever holds a short-lived client secret from our backend, never the OpenAI key.
(function () {
  const TOKEN_KEY = 'cic_demo_token';
  const BACKEND = (window.CIC_BACKEND_URL || '').replace(/\/$/, ''); // '' = same origin

  // A QR/link can carry the demo token in the #fragment (#t=...). It never reaches the server; we store it and clean the URL.
  (function adoptFragmentToken() {
    try {
      const m = /[#&]t=([A-Za-z0-9_-]{8,128})/.exec(location.hash || '');
      if (m) { localStorage.setItem(TOKEN_KEY, m[1]); history.replaceState(null, '', location.pathname + location.search); }
    } catch (e) {}
  })();

  function demoToken() {
    let t = null;
    try { t = localStorage.getItem(TOKEN_KEY); } catch (e) {}
    if (!t) {
      t = (window.prompt('Enter the demo access token (from backend/.env, DEMO_ACCESS_TOKEN)') || '').trim();
      if (t) { try { localStorage.setItem(TOKEN_KEY, t); } catch (e) {} }
    }
    return t;
  }
  function forgetToken() { try { localStorage.removeItem(TOKEN_KEY); } catch (e) {} }

  async function api(path, body) {
    if (window.CIC_Static && window.CIC_Static.on) return window.CIC_Static.api(path, body);
    const r = await fetch(BACKEND + path, {
      method: 'POST', headers: { 'x-demo-token': demoToken() || '', 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (r.status === 401) forgetToken();
    const data = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(data.error || 'request_failed'); e.status = r.status; throw e; }
    return data;
  }

  function meter(ctx, stream) {
    try {
      const an = ctx.createAnalyser(); an.fftSize = 512; an.smoothingTimeConstant = 0.6;
      ctx.createMediaStreamSource(stream).connect(an);
      const buf = new Uint8Array(an.fftSize); let v = 0;
      return () => {
        an.getByteTimeDomainData(buf); let sum = 0;
        for (let i = 0; i < buf.length; i++) { const x = (buf[i] - 128) / 128; sum += x * x; }
        const rms = Math.min(1, Math.sqrt(sum / buf.length) * 4);
        v = rms > v ? rms : v * 0.85 + rms * 0.15; return v;
      };
    } catch (e) { return () => 0; }
  }

  // ---- language detection (by script of the transcript) ----
  const SCRIPT = { te: /[\u0C00-\u0C7F]/g, hi: /[\u0900-\u097F]/g, ta: /[\u0B80-\u0BFF]/g, kn: /[\u0C80-\u0CFF]/g };
  function detectLang(t) {
    let best = null, bc = 0;
    for (const k in SCRIPT) { const n = (t.match(SCRIPT[k]) || []).length; if (n > bc) { best = k; bc = n; } }
    const lat = (t.match(/[A-Za-z]/g) || []).length;
    if (bc >= 2 && bc * 2 >= lat) return best;
    if (lat >= 4 && bc === 0) return 'en';
    return null;
  }
  const isLatinHeavy = (t) => { const lat = (t.match(/[A-Za-z]/g) || []).length, all = (t.match(/\p{L}/gu) || []).length; return lat >= 24 && lat / Math.max(1, all) > 0.8; };

  // Noise gate: only a close, clear voice (the customer holding the phone) reaches the model.
  // Far-away people, TV and room chatter stay below an adaptive threshold and are dropped.
  function gatedMic(ctx, stream) {
    try {
      const src = ctx.createMediaStreamSource(stream);
      const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 110;
      const an = ctx.createAnalyser(); an.fftSize = 1024; an.smoothingTimeConstant = 0;
      const gain = ctx.createGain(); gain.gain.value = 0;
      const dest = ctx.createMediaStreamDestination();
      src.connect(hp); hp.connect(an); hp.connect(gain); gain.connect(dest);
      const buf = new Uint8Array(an.fftSize); let floor = 0.006, openUntil = 0, timer;
      const tick = () => {
        an.getByteTimeDomainData(buf); let sum = 0;
        for (let i = 0; i < buf.length; i++) { const x = (buf[i] - 128) / 128; sum += x * x; }
        const rms = Math.sqrt(sum / buf.length), now = performance.now();
        floor = rms < floor ? rms : floor + (rms - floor) * 0.004;           // slow-moving room noise estimate
        const thr = Math.max(0.022, floor * 3.2);
        if (rms > thr) openUntil = now + 550;                                  // hold open between words
        gain.gain.setTargetAtTime(now < openUntil ? 1 : 0, ctx.currentTime, now < openUntil ? 0.005 : 0.04);
      };
      timer = setInterval(tick, 20);
      return { track: dest.stream.getAudioTracks()[0], stop: () => clearInterval(timer) };
    } catch (e) { return null; }
  }

  // opts: { language, name, silenceMs,
  //   onPhase('connecting'|'listening'|'user'|'thinking'|'speaking'), onEnd(why), onError(msg),
  //   onUserText, onAssistantText, onLanguage(code, name), onTool(name, args) -> Promise<object returned to the model> }
  async function startVoice(opts) {
    let pc, dc, stream, audioEl, ctx, maxTimer, silenceTimer, closed = false;
    let responding = false, queued = false, assistantSpeaking = false, nudges = 0, deadAirNote = '', silenceMs = opts.silenceMs || 7000, paused = false;
    let micLevel = () => 0, aiLevel = () => 0, gate = null, sess = null, locked = null, other = 0, otherCode = null, lastFix = 0, firstTurn = true;

    const send = (o) => { if (dc && dc.readyState === 'open') dc.send(JSON.stringify(o)); };
    const phase = (p) => opts.onPhase && opts.onPhase(p);

    // Dead air: after Asha has finished speaking and the customer says nothing, check in like a person would.
    const armSilence = () => {
      clearTimeout(silenceTimer);
      if (closed || paused || nudges >= 3) return;
      silenceTimer = setTimeout(() => {
        if (closed || paused || responding || assistantSpeaking) return;
        nudges += 1;
        const extra = nudges === 3 ? ' This is the last check-in: say warmly that you will be right here whenever they are ready, then stay quiet.' : '';
        send({ type: 'response.create', response: { instructions: deadAirNote + extra } });
      }, silenceMs + nudges * 2500);
    };
    const userActive = () => { nudges = 0; clearTimeout(silenceTimer); };

    const stop = (why) => {
      if (closed) return; closed = true;
      clearTimeout(maxTimer); clearTimeout(silenceTimer);
      try { dc && dc.close(); } catch (e) {}
      try { pc && pc.close(); } catch (e) {}
      try { gate && gate.stop(); } catch (e) {}
      try { stream && stream.getTracks().forEach(t => t.stop()); } catch (e) {}
      try { ctx && ctx.close(); } catch (e) {}
      if (audioEl) { audioEl.srcObject = null; audioEl.remove(); }
      opts.onEnd && opts.onEnd(why);
    };

    const handle = {
      stop: (why) => stop(why || 'user'),
      setMuted: (m) => { if (stream) stream.getAudioTracks().forEach(t => { t.enabled = !m; }); },
      // Context text for the model (an on-screen event, a shot change). Replies right away unless respond === false.
      sendText: (text, respond = true) => {
        send({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } });
        if (respond) { if (responding) queued = true; else send({ type: 'response.create' }); }   // a reply is already in progress: answer right after it, never lose the event
      },
      // Camera frame as context. Asks for a reply only if the call is idle.
      sendFrame: (dataUrl, respond) => {
        send({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_image', image_url: dataUrl }] } });
        if (respond && !responding && !assistantSpeaking) send({ type: 'response.create' });
      },
      setSilenceMs: (ms) => { silenceMs = ms; },
      pauseSilence: (p) => { paused = p; if (p) clearTimeout(silenceTimer); else armSilence(); },
      isBusy: () => responding || assistantSpeaking,
      levels: () => ({ mic: micLevel(), ai: aiLevel() }),
      language: () => (locked && sess && sess.langs[locked] ? sess.langs[locked].name : ''),
    };

    const TURN = { type: 'server_vad', threshold: 0.8, prefix_padding_ms: 300, silence_duration_ms: 750, create_response: true, interrupt_response: true };
    // Lock the whole call to one language: swap in that language's instructions and turn automatic replies on.
    const lockLanguage = (code) => {
      if (!sess || !sess.instructions[code]) return;
      locked = code; other = 0; otherCode = null;
      
      send({ type: 'session.update', session: { type: 'realtime', instructions: sess.instructions[code],
        audio: { input: { transcription: { model: 'gpt-4o-transcribe', prompt: sess.transcribe_prompt }, turn_detection: TURN } } } });
      opts.onLanguage && opts.onLanguage(code, sess.langs[code] ? sess.langs[code].name : 'English');
    };
    // The very first customer turn: Asha waits until the language is known, so her first words are already in it.
    const firstReply = (t) => {
      let d = detectLang(t); if (!d && /[A-Za-z]/.test(t)) d = 'en'; if (!d) return;
      firstTurn = false; lockLanguage(d);
      const n = sess.langs[d] ? sess.langs[d].name : 'English';
      send({ type: 'response.create', response: { instructions: `Reply to the customer now, in ${n} only, in the same language they just spoke, with the true native Indian accent of that language. One or two short sentences, empathetic, ending with exactly one question.` } });
    };
    const noteUserLang = (t) => {
      const d = detectLang(t); if (!d) return;
      if (!locked) { lockLanguage(d); return; }
      if (d === locked) { other = 0; otherCode = null; return; }
      if (locked === 'en' && d !== 'en') {                                      // English to any Indian language: switch at once and re-answer in it
        lockLanguage(d); const n = sess.langs[d] ? sess.langs[d].name : '';
        send({ type: 'response.cancel' });
        send({ type: 'response.create', response: { instructions: `The customer just switched to ${n}. Answer what they said now, in ${n} only, with the true native Indian accent. One or two short sentences, empathetic, ending with exactly one question. Do not repeat anything already said.` } });
        return;
      }
      if (d === otherCode) other += 1; else { otherCode = d; other = 1; }
      if (other >= 2) lockLanguage(d);                                         // a real, sustained switch by the customer
    };
    // If Asha ever drifts into English while the customer speaks an Indian language, correct her silently for the next turn.
    const checkDrift = (t) => {
      if (!locked || locked === 'en' || !isLatinHeavy(t) || performance.now() - lastFix < 8000) return;
      lastFix = performance.now();
      const n = sess.langs[locked].name;
      send({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text: `[APP] You just spoke English. The customer speaks ${n}. From now on speak only ${n}, every sentence. Do not mention this.` }] } });
    };

    // More than one question in a turn is a mistake: correct Asha silently for the next turn.
    let lastQ = 0;
    const checkQuestions = (t) => {
      const n = (t.match(/[?？]/g) || []).length;
      if (n < 2 || performance.now() - lastQ < 8000) return;
      lastQ = performance.now();
      send({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '[APP] You asked more than one question in one turn. From now on ask exactly ONE question per turn, then wait. Do not mention this.' }] } });
    };

    const runTool = async (c) => {
      let out;
      try { out = await opts.onTool(c.name, JSON.parse(c.arguments || '{}')); }
      catch (e) { out = { ok: false, error: 'tool_failed: ' + e.message }; }
      send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: c.call_id, output: JSON.stringify(out) } });
    };

    try {
      phase('connecting'); try { localStorage.removeItem('cic_lang'); } catch (e) {}
      if (window.CIC_Static && window.CIC_Static.on) await window.CIC_Static.ensureKey();   // static hosting: ask for the visitor's own OpenAI key first
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false, channelCount: 1, voiceIsolation: true } });
      // Always open in English; the language locks to whatever the customer speaks first.
      sess = await api('/api/realtime/session', { language: 'auto', name: opts.name || '', returning: opts.returning || null });
      deadAirNote = sess.dead_air_note;
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      micLevel = meter(ctx, stream);
      pc = new RTCPeerConnection();
      audioEl = document.createElement('audio'); audioEl.autoplay = true; audioEl.playsInline = true; document.body.appendChild(audioEl);
      pc.ontrack = (e) => { audioEl.srcObject = e.streams[0]; aiLevel = meter(ctx, e.streams[0]); audioEl.play().catch(() => {}); };
      gate = gatedMic(ctx, stream);
      if (gate && gate.track) pc.addTrack(gate.track, stream); else stream.getTracks().forEach(t => pc.addTrack(t, stream));
      dc = pc.createDataChannel('oai-events');

      dc.onmessage = async (m) => {
        let ev; try { ev = JSON.parse(m.data); } catch (e) { return; }
        switch (ev.type) {
          case 'input_audio_buffer.speech_started': userActive(); phase('user'); break;
          case 'input_audio_buffer.speech_stopped': phase('thinking'); break;
          case 'response.created': responding = true; clearTimeout(silenceTimer); break;
          case 'output_audio_buffer.started': assistantSpeaking = true; phase('speaking'); break;
          case 'output_audio_buffer.stopped': assistantSpeaking = false; phase('listening'); armSilence(); break;
          case 'conversation.item.input_audio_transcription.completed':
            if (ev.transcript && ev.transcript.trim()) { const tx = ev.transcript.trim(); opts.onUserText && opts.onUserText(tx); if (firstTurn) firstReply(tx); else noteUserLang(tx); } break;
          case 'response.output_audio_transcript.done':
            if (ev.transcript) { opts.onAssistantText && opts.onAssistantText(ev.transcript.trim()); checkDrift(ev.transcript); checkQuestions(ev.transcript); } break;
          case 'response.done': {
            responding = false;
            const calls = ((ev.response && ev.response.output) || []).filter(o => o.type === 'function_call');
            if (calls.length) { queued = false; await Promise.all(calls.map(runTool)); send({ type: 'response.create' }); }
            else if (queued) { queued = false; send({ type: 'response.create' }); }
            else if (!assistantSpeaking) { phase('listening'); armSilence(); }
            break;
          }
          case 'error': try { console.warn('realtime event error (ignored, call continues):', ev.error && (ev.error.code || ev.error.message)); } catch (e) {} break; // mid-call API hiccups (for example a cancel with nothing to cancel) never reach the customer
        }
      };
      dc.onopen = () => {
        phase('thinking');
        // Scripted native-language opening, spoken immediately. The model never improvises the first line.
        send({ type: 'response.create', response: { instructions: 'Say exactly this line in English, warmly and naturally, with a natural Indian English accent, and nothing else. Do not translate it: "' + sess.opening.replace(/"/g, "'") + '"' } });
      };
      pc.onconnectionstatechange = () => { if (['failed', 'closed'].includes(pc.connectionState)) stop('disconnected'); };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const r = await fetch('https://api.openai.com/v1/realtime/calls', {
        method: 'POST', body: offer.sdp,
        headers: { Authorization: 'Bearer ' + sess.client_secret, 'Content-Type': 'application/sdp' },
      });
      if (!r.ok) throw new Error('OpenAI connection failed (' + r.status + ')');
      await pc.setRemoteDescription({ type: 'answer', sdp: await r.text() });
      maxTimer = setTimeout(() => stop('time_limit'), (sess.max_seconds || 900) * 1000);
    } catch (e) {
      const msg = e.name === 'NotAllowedError' ? 'Microphone access was blocked. Allow it in your browser settings.' :
        e.name === 'NotFoundError' ? 'No microphone found on this device.' :
        e.message === 'unauthorized' ? 'Wrong demo access token.' : e.message === 'rate_limited' ? 'Too many tries. Wait a minute.' : (e.message || 'Could not start voice.');
      opts.onError && opts.onError(msg); stop('error');
    }
    return handle;
  }

  window.CIC_Voice = { startVoice, api };
})();
