// tools/e2e.mjs only: a pretend Sign-Speak inside the page. It answers the real
// call client over a real WebRTC connection, event by event, as the docs say.
(() => {
  if (location.hostname !== 'localhost') return;
  const real = window.fetch.bind(window);
  const S = (window.S = { http: [], got: [], signed: [], queue: [], now: null, n: 0, wait: 0, finalMs: 300, renderMs: 900, said: [] });
  S.send = (e) => S.channel?.readyState === 'open' && S.channel.send(JSON.stringify({ event_id: `evt_${Math.random()}`, client_event_id: null, ...e }));
  const pump = () => {
    if (S.now || !S.queue.length) return;
    const next = (S.now = S.queue.shift());
    S.signed.push(next.text);
    S.send({ type: 'slg.render.started', client_event_id: next.from, item_id: next.id, text: next.text });
    S.timer = setTimeout(() => { S.send({ type: 'slg.render.done', client_event_id: next.from, item_id: next.id, status: 'completed' }); S.now = null; pump(); }, S.renderMs);
  };
  const on = (m) => {
    S.got.push(m);
    if (m.type === 'slr.start') { S.item = `item_${++S.n}`; S.send({ type: 'slr.started', client_event_id: m.event_id }); }
    if (m.type === 'slr.stop') {
      const item_id = S.item;
      S.send({ type: 'slr.stopped', client_event_id: m.event_id });
      setTimeout(() => S.send({ type: 'slr.transcript.done', item_id, model: 'iris.5.view', text: S.said.shift() ?? 'Yes.', segments: [{ id: `seg_${item_id}` }], confidence: 0.6 }), S.finalMs);
    }
    if (m.type === 'slg.render') {
      for (const text of m.text.match(/[^.!?]+[.!?]*/g) ?? []) S.queue.push({ id: `r_${Math.random()}`, from: m.event_id, text: text.trim() });
      pump();
    }
    if (m.type === 'slg.cancel') {
      S.queue = []; clearTimeout(S.timer);
      if (S.now) S.send({ type: 'slg.render.done', client_event_id: S.now.from, item_id: S.now.id, status: 'canceled' });
      S.now = null;
      S.send({ type: 'slg.canceled', client_event_id: m.event_id });
    }
  };
  async function answer(offer) {
    const pc = (S.pc = new RTCPeerConnection());
    S.kinds = [];
    pc.ontrack = (e) => S.kinds.push(e.track.kind);
    pc.ondatachannel = (e) => {
      S.channel = e.channel;
      S.channel.onmessage = (m) => on(JSON.parse(m.data));
      const go = () => {
        S.send({ type: 'session.created', session: { id: 'call_1' } });
        if (S.wait) S.send({ type: 'session.waiting', queue_position: S.place ?? 1 });
        setTimeout(() => S.send({ type: 'session.admitted', session: { id: 'call_1' } }), S.wait);
      };
      if (S.channel.readyState === 'open') go(); else S.channel.onopen = go;
    };
    await pc.setRemoteDescription({ type: 'offer', sdp: offer });
    const c = Object.assign(document.createElement('canvas'), { width: 320, height: 240 });
    const x = c.getContext('2d');
    let k = 0;
    setInterval(() => { x.fillStyle = `hsl(${k++ * 9},80%,50%)`; x.fillRect(0, 0, 320, 240); }, 50);
    const video = pc.getTransceivers()[1];
    await video.sender.replaceTrack(c.captureStream(20).getVideoTracks()[0]);
    video.direction = 'sendrecv';
    await pc.setLocalDescription(await pc.createAnswer());
    await new Promise((r) => { if (pc.iceGatheringState === 'complete') r(); pc.onicegatheringstatechange = () => pc.iceGatheringState === 'complete' && r(); setTimeout(r, 2000); });
    return new Response(pc.localDescription.sdp, { status: 201, headers: { 'content-type': 'application/sdp' } });
  }
  window.fetch = async (url, init = {}) => {
    const path = String(url);
    if (!path.startsWith('/api/call')) return real(url, init);
    S.http.push([init.method, path, String(init.body ?? '')]);
    if (path === '/api/call') return Response.json({ call: 'ticket-ticket-ticket', ice_servers: [] });
    if (init.method === 'POST') return answer(init.body);
    if (init.method === 'PATCH') {
      let mid;
      for (const l of init.body.split('\r\n')) {
        if (l.startsWith('a=mid:')) mid = l.slice(6);
        if (l.startsWith('a=candidate')) await S.pc.addIceCandidate({ candidate: l.slice(2), sdpMid: mid }).catch((e) => { S.error = e.message; });
      }
    }
    if (init.method === 'DELETE') S.pc?.close();
    return new Response(null, { status: 204 });
  };
})();
