/* Vini floating chat bubble. One file for every app: <script src="/__vini/vini.js" defer></script>
   Stays invisible unless /__vini/me says the signed-in person may use Vini on this host. */
(() => {
  if (window.__vini || window.top !== window) return;
  window.__vini = true;
  const BASE = "/__vini/";
  const KEY = "vini:" + location.host;
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const ICON = {
    chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-11.7 7L4 20l1.1-4.6A8 8 0 1 1 21 12z"/><circle cx="9" cy="12" r=".6" fill="currentColor"/><circle cx="13" cy="12" r=".6" fill="currentColor"/><circle cx="17" cy="12" r=".6" fill="currentColor"/></svg>',
    mic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
    send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2 11 13M22 2l-7 20-4-9-9-4z"/></svg>',
    stop: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>',
  };
  const el = (tag, attrs = {}, html) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (html != null) e.innerHTML = html; return e; };

  fetch(BASE + "me", { credentials: "same-origin", cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((me) => { if (me) start(me); }).catch(() => {});

  function start(me) {
    const host = el("div", { id: "vini-root" });
    const root = host.attachShadow({ mode: "open" });
    root.append(el("link", { rel: "stylesheet", href: BASE + "vini.css" }));
    const wrap = el("div", { class: "wrap" });
    wrap.innerHTML = `
      <div class="panel" role="dialog" aria-label="Chat with Vini">
        <div class="head"><div class="t"><b>Vini</b><small></small></div><button class="clr" title="Start over" aria-label="Start a new chat">&#8635;</button><button class="x" title="Close" aria-label="Close chat">&#10005;</button></div>
        <div class="msgs" role="log" aria-live="polite"></div>
        <div class="chips"></div>
        <label class="ctx"><input type="checkbox" class="pg" checked><span>Let Vini read this page</span></label>
        <div class="row"><textarea rows="1" maxlength="1000" placeholder="Ask Vini…" aria-label="Message to Vini"></textarea>
          <button class="ic mic" type="button" aria-label="Speak your question"></button><button class="ic go" type="button" aria-label="Send"></button></div>
        <div class="foot">Answers come from a model running on Vi's Mac, not the cloud. Voice uses your browser's speech service. Vini can make mistakes.</div>
      </div>
      <button class="bubble" type="button" aria-label="Chat with Vini" aria-expanded="false"></button>`;
    root.append(wrap);
    document.documentElement.append(host);

    const $ = (s) => wrap.querySelector(s);
    const msgs = $(".msgs"), ta = $("textarea"), go = $(".go"), mic = $(".mic"), bubble = $(".bubble"), chips = $(".chips"), pg = $(".pg");
    bubble.innerHTML = ICON.chat; go.innerHTML = ICON.send; mic.innerHTML = ICON.mic;
    $(".head small").textContent = me.app + (me.mode === "guide" ? " · guide only" : "");
    let hist = [], busy = false, ctl = null;
    try { const s = JSON.parse(sessionStorage.getItem(KEY) || "null"); if (s && s.name === me.name) hist = s.hist || []; } catch {}
    let pending = null, wasOpen = false;
    try { const s = JSON.parse(sessionStorage.getItem(KEY) || "null"); if (s && s.name === me.name) { pending = s.pending || null; wasOpen = !!s.open; } } catch {}
    const save = () => { try { sessionStorage.setItem(KEY, JSON.stringify({ name: me.name, hist: hist.slice(-20), pending, open: wrap.classList.contains("open") })); } catch {} };
    const add = (cls, text) => { const m = el("div", { class: "m " + cls }); m.textContent = text; msgs.append(m); msgs.scrollTop = msgs.scrollHeight; return m; };
    const hello = () => {
      const h = new Date().getHours(), part = h < 5 ? "Hello" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : h < 22 ? "Good evening" : "Hello";
      add("", `${part}, ${me.name}! I'm Vini. I can help you use ${me.app}${me.mode === "guide" ? "" : " and explain what is on this page"}. What would you like to know?`);
      if (me.note) add("note", me.note);
      chips.replaceChildren(...(me.starters || []).slice(0, 4).map((s) => { const c = el("button", { class: "chip", type: "button" }); c.textContent = s; c.onclick = () => { ta.value = s; send(); }; return c; }));
    };
    const render = () => { msgs.replaceChildren(); hello(); for (const m of hist) add(m.role === "user" ? "me" : "", m.content); };
    render();
    if (me.mode === "guide") $(".ctx").hidden = true;

    const open = (v) => { wrap.classList.toggle("open", v); save(); bubble.setAttribute("aria-expanded", String(v)); if (v) { ta.focus(); msgs.scrollTop = msgs.scrollHeight; } };
    bubble.onclick = () => open(!wrap.classList.contains("open"));
    $(".x").onclick = () => { open(false); bubble.focus(); };
    $(".clr").onclick = () => { if (ctl) stop(); pending = null; hist = []; save(); render(); };
    wrap.addEventListener("keydown", (e) => { if (e.key === "Escape") { open(false); bubble.focus(); } });
    ta.addEventListener("input", () => { ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight, 110) + "px"; });
    ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
    const stop = () => { if (pending) fetch(BASE + "cancel?id=" + pending.id, { method: "POST", credentials: "same-origin", headers: { "x-vini": "1" }, keepalive: true }).catch(() => {}); if (ctl) ctl.abort(); };
    go.onclick = () => (busy ? stop() : send());

    const pageText = () => (document.body ? document.body.innerText : "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, 3500);

    async function send() {
      const text = ta.value.trim(); if (!text || busy) return;
      if (rec) rec.stop();
      ta.value = ""; ta.style.height = "auto"; chips.replaceChildren();
      add("me", text);
      const id = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2)).toLowerCase().replace(/[^a-z0-9-]/g, "");
      const body = { id, message: text, history: hist.slice(-6) };
      if (me.mode !== "guide" && pg.checked) body.page = { title: document.title.slice(0, 120), text: pageText() };
      hist.push({ role: "user", content: text }); pending = { id }; save();
      const out = add("", ""); out.classList.add("dots");
      const slow = setTimeout(() => { if (!out.textContent) out.dataset.wait = "1"; if (!out.textContent) out.textContent = "Waking up my local brain, one moment"; }, 8000);
      busy = true; go.innerHTML = ICON.stop; go.setAttribute("aria-label", "Stop"); ctl = new AbortController();
      let got = "";
      try {
        const r = await fetch(BASE + "ask", { method: "POST", credentials: "same-origin", signal: ctl.signal, headers: { "content-type": "application/json", "x-vini": "1" }, body: JSON.stringify(body) });
        if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || "Something went wrong (" + r.status + ")."); }
        const rd = r.body.getReader(), dec = new TextDecoder(); let buf = "";
        for (;;) {
          const { value, done } = await rd.read(); if (done) break;
          buf += dec.decode(value, { stream: true });
          let i; while ((i = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue;
            const j = JSON.parse(line);
            if (j.t) { got += j.t; clearTimeout(slow); out.classList.remove("dots"); out.textContent = got; msgs.scrollTop = msgs.scrollHeight; }
            if (j.error) throw new Error(j.error);
          }
        }
        if (!got) out.textContent = "(no answer)";
        pending = null;
      } catch (e) {
        if (e.name !== "AbortError") pending = null;
        out.classList.remove("dots");
        if (e.name === "AbortError") { pending = null; if (!got) out.remove(); else out.textContent = got + " …"; }
        else { out.classList.add("err"); out.textContent = got ? got + "\n\n" + e.message : e.message; }
      } finally {
        clearTimeout(slow); out.classList.remove("dots"); busy = false; go.innerHTML = ICON.send; go.setAttribute("aria-label", "Send"); ctl = null;
        if (got) hist.push({ role: "assistant", content: got });
        save();
      }
    }

    // ---- the page was reloaded (or navigated) while Vini was still answering: pick the answer up from the server ----
    if (wasOpen) open(true);
    if (pending) (async () => {
      open(true);
      const out = add("", "Picking up my answer from before"); out.classList.add("dots");
      busy = true; go.innerHTML = ICON.stop; const id = pending.id; let tries = 0;
      const stopPoll = () => { busy = false; go.innerHTML = ICON.send; };
      for (;;) {
        await new Promise((r) => setTimeout(r, 1500));
        if (!pending || pending.id !== id) { out.remove(); return stopPoll(); }
        let j = null; try { const r = await fetch(BASE + "result?id=" + id, { credentials: "same-origin", cache: "no-store" }); j = r.ok ? await r.json() : null; } catch {}
        if (!j) { if (++tries > 3) { out.classList.remove("dots"); out.classList.add("err"); out.textContent = "I lost that answer when the page reloaded. Please ask again."; pending = null; save(); return stopPoll(); } continue; }
        if (j.text) { out.classList.remove("dots"); out.textContent = j.text; msgs.scrollTop = msgs.scrollHeight; }
        if (j.done) {
          out.classList.remove("dots");
          if (j.error) { out.classList.add("err"); out.textContent = (j.text ? j.text + "\n\n" : "") + j.error; }
          else if (j.text) hist.push({ role: "assistant", content: j.text });
          pending = null; save(); return stopPoll();
        }
      }
    })();

    // ---- voice input (browser Web Speech API) ----
    let rec = null, base = "";
    if (!SR) { mic.classList.add("off"); mic.title = "Voice input is not supported in this browser. Typing works."; }
    else mic.title = "Speak your question";
    mic.onclick = () => {
      if (!SR) { add("note", "Voice input is not supported in this browser (Chrome, Edge and Safari have it). You can type instead."); return; }
      if (rec) { rec.stop(); return; }
      rec = new SR(); rec.lang = (navigator.language || "en-IN"); rec.interimResults = true; rec.continuous = false;
      base = ta.value ? ta.value.trimEnd() + " " : "";
      rec.onstart = () => { mic.classList.add("listen"); mic.setAttribute("aria-label", "Stop listening"); };
      rec.onresult = (ev) => { let t = ""; for (const r of ev.results) t += r[0].transcript; ta.value = base + t; ta.dispatchEvent(new Event("input")); };
      rec.onerror = (ev) => {
        const m = { "not-allowed": "Microphone permission was blocked. Allow it for this site in the browser's address bar.", "service-not-allowed": "Voice input is blocked in this browser.", "no-speech": "I didn't hear anything. Tap the mic and try again.", "audio-capture": "No microphone was found.", network: "Voice input needs the internet (the browser's speech service)." }[ev.error];
        if (m) add("note", m);
      };
      rec.onend = () => { mic.classList.remove("listen"); mic.setAttribute("aria-label", "Speak your question"); rec = null; ta.focus(); };
      try { rec.start(); } catch { rec = null; }
    };
  }
})();
