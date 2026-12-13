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
    let hist = [], busy = false, ctl = null, pending = null, wasOpen = false, leaving = false;
    addEventListener("pagehide", () => { leaving = true; });   // page is going away: keep the pending question so the next page can pick the answer up
    try { const s = JSON.parse(sessionStorage.getItem(KEY) || "null"); if (s && s.name === me.name) { hist = s.hist || []; pending = s.pending || null; wasOpen = !!s.open; } } catch {}
    const save = () => { try { sessionStorage.setItem(KEY, JSON.stringify({ name: me.name, hist: hist.slice(-20), pending, open: wrap.classList.contains("open") })); } catch {} };
    const add = (cls, text) => { const m = el("div", { class: "m " + cls }); m.textContent = text; msgs.append(m); msgs.scrollTop = msgs.scrollHeight; return m; };
    const hello = () => {
      const h = new Date().getHours(), part = h < 5 ? "Hello" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : h < 22 ? "Good evening" : "Hello";
      add("", `${part}, ${me.name}! I'm Vini. I can help you use ${me.app}${me.mode === "guide" ? "" : " and explain what is on this page"}. What would you like to know?`);
      if (me.note) add("note", me.note);
      chips.replaceChildren(...(me.starters || []).slice(0, 4).map((s) => { const c = el("button", { class: "chip", type: "button" }); c.textContent = s; c.onclick = () => { ta.value = s; send(); }; return c; }));
    };
    const render = () => { msgs.replaceChildren(); hello(); for (const m of hist) add(m.role === "user" ? "me" : "", m.content); if (pending) { add("me", pending.q); chips.replaceChildren(); } };
    render();
    if (me.mode === "guide") $(".ctx").hidden = true;

    const open = (v) => { wrap.classList.toggle("open", v); save(); bubble.setAttribute("aria-expanded", String(v)); if (v) { ta.focus(); msgs.scrollTop = msgs.scrollHeight; } };
    bubble.onclick = () => open(!wrap.classList.contains("open"));
    $(".x").onclick = () => { open(false); bubble.focus(); };
    $(".clr").onclick = () => { stop(); pending = null; hist = []; save(); render(); };
    wrap.addEventListener("keydown", (e) => { if (e.key === "Escape") { open(false); bubble.focus(); } });
    ta.addEventListener("input", () => { ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight, 110) + "px"; });
    ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
    const setBusy = (v) => { busy = v; go.innerHTML = v ? ICON.stop : ICON.send; go.setAttribute("aria-label", v ? "Stop" : "Send"); };
    const stop = () => { stopped = true; if (pending) fetch(BASE + "cancel?id=" + pending.id, { method: "POST", credentials: "same-origin", headers: { "x-vini": "1" }, keepalive: true }).catch(() => {}); if (ctl) ctl.abort(); };
    let stopped = false;
    go.onclick = () => (busy ? stop() : send());

    const pageText = () => (document.body ? document.body.innerText : "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, 3500);
    // Pages with a date range (the expense tracker Overview): what period is on screen? -> [from, to] as shown in the inputs
    const pageRange = () => { const d = [...document.querySelectorAll('input[type="date"]')].map((i) => i.value).filter(Boolean); return d.length >= 2 ? [d[0], d[1]] : null; };
    const WIDE = /\b(since|till|until|so far|ever|all time|overall|year|ytd|annual|months?|jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|jun(e)?|jul(y)?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?|20\d\d)\b/i;

    // Visible failure with a Retry button. The unanswered question is dropped from history so Retry asks it fresh.
    function fail(out, msg, q) {
      pending = null; save();
      out.classList.remove("dots"); out.classList.add("err"); out.textContent = msg;
      const b = el("button", { class: "retry", type: "button" }); b.textContent = "Retry";
      b.onclick = () => { out.remove(); b.remove(); ta.value = q; send(true); };
      out.append(document.createElement("br"), b); msgs.scrollTop = msgs.scrollHeight;
    }
    // "Thinking" state; after 8 s say the local model may be warming up, after 40 s that it is slow
    function thinking(out) {
      out.classList.add("dots"); out.textContent = "Thinking";
      const t0 = Date.now();
      const iv = setInterval(() => { if (out.classList.contains("dots")) { const s = (Date.now() - t0) / 1000; out.textContent = s > 40 ? "Still working. My local model on Vi's Mac is slow right now" : s > 8 ? "Looking up your data and waking up my local brain" : "Thinking"; } }, 1000);
      return () => clearInterval(iv);
    }
    // Poll the server for an answer started on this or a previous page load (the page may have reloaded mid-answer)
    async function waitFor(out, id, q) {
      const stopHint = thinking(out); setBusy(true);
      const t0 = Date.now(); let miss = 0;
      try {
        for (;;) {
          await new Promise((r) => setTimeout(r, 1500));
          if (!pending || pending.id !== id) { out.remove(); return; }
          let j = null; try { const r = await fetch(BASE + "result?id=" + id, { credentials: "same-origin", cache: "no-store" }); j = r.ok ? await r.json() : null; } catch {}
          if (!j) { if (++miss > 3) return fail(out, "I lost that answer when the page changed. Please try again.", q); continue; }
          miss = 0;
          if (j.text) { out.classList.remove("dots"); out.textContent = j.text; msgs.scrollTop = msgs.scrollHeight; }
          if (j.done) { if (j.error) return fail(out, (j.text ? j.text + "\n\n" : "") + j.error, q); hist.push({ role: "user", content: q }, { role: "assistant", content: j.text || "(no answer)" }); pending = null; save(); out.classList.remove("dots"); return; }
          if (Date.now() - t0 > 400e3) return fail(out, "That is taking far too long, so I stopped. Please try again.", q);
        }
      } finally { stopHint(); setBusy(false); }
    }

    async function send(isRetry) {
      const text = ta.value.trim(); if (!text || busy) return;
      if (rec) rec.stop();
      ta.value = ""; ta.style.height = "auto"; chips.replaceChildren(); stopped = false;
      add("me", text);
      const id = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2)).toLowerCase().replace(/[^a-z0-9-]/g, "");
      const body = { id, message: text, history: hist.slice(-6) };
      if (me.mode !== "guide" && pg.checked) {
        body.page = { title: document.title.slice(0, 120), text: pageText() };
        const rg = pageRange(); if (rg) body.page.range = rg.join(" to ");
        if (rg && !me.data && WIDE.test(text)) add("note", `Heads up: this page only shows ${rg[0]} to ${rg[1]}. For a different or longer period, change the range above, or use the Vini tab, which can look at all your data.`);
      }
      pending = { id, q: text }; save();
      const out = add("", ""); const stopHint = thinking(out);
      setBusy(true); ctl = new AbortController();
      let got = "", lastTok = Date.now(), handed = false;
      const watchdog = setInterval(() => { if (!got && Date.now() - lastTok > 170e3) { clearInterval(watchdog); stop(); } }, 5000);
      try {
        const r = await fetch(BASE + "ask", { method: "POST", credentials: "same-origin", signal: ctl.signal, headers: { "content-type": "application/json", "x-vini": "1" }, body: JSON.stringify(body) });
        if (!r.ok) { const j = await r.json().catch(() => ({})); throw Object.assign(new Error(j.error || "Something went wrong (" + r.status + ")."), { hard: true }); }
        const rd = r.body.getReader(), dec = new TextDecoder(); let buf = "";
        for (;;) {
          const { value, done } = await rd.read(); if (done) break;
          buf += dec.decode(value, { stream: true });
          let i; while ((i = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue;
            const j = JSON.parse(line);
            if (j.t) { got += j.t; out.classList.remove("dots"); out.textContent = got; msgs.scrollTop = msgs.scrollHeight; }
            if (j.error) throw Object.assign(new Error(j.error), { hard: true });
          }
        }
        if (!got) return fail(out, "I got no answer from my local model. Please try again.", text);
        hist.push({ role: "user", content: text }, { role: "assistant", content: got }); pending = null; save();
      } catch (e) {
        if (leaving) return;                                    // navigation killed the request: the server keeps going, the next page resumes
        if (stopped) { pending = null; save(); if (got) { out.classList.remove("dots"); out.textContent = got + " …"; } else out.remove(); if (Date.now() - lastTok > 170e3 && !got) add("err", "That took too long and I stopped it. Please try again."); return; }
        if (e.hard) return fail(out, got ? got + "\n\n" + e.message : e.message, text);
        clearInterval(watchdog); stopHint(); setBusy(false); out.remove();   // connection dropped, not a real failure: wait for the saved answer
        handed = true; const o2 = add("", ""); return waitFor(o2, id, text);
      } finally { clearInterval(watchdog); stopHint(); if (!leaving && !handed) { setBusy(false); ctl = null; } }
    }

    // page was reloaded/navigated while Vini was answering: pick the answer up from the server, never leave a dead question
    if (wasOpen) open(true);
    if (pending) { open(true); waitFor(add("", ""), pending.id, pending.q); }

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
