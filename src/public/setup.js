const $ = (s) => document.querySelector(s);
const h = (tag, props = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) k === "class" ? (e.className = v) : k.startsWith("on") ? e.addEventListener(k.slice(2), v) : e.setAttribute(k, v); for (const c of kids.flat()) if (c != null) e.append(c.nodeType ? c : document.createTextNode(c)); return e; };
const app = (location.pathname.match(/^\/setup\/([a-z0-9-]+)/) || [])[1] || "family-photos";
const api = async (path, body) => {
  const r = await fetch(path, body ? { method: "POST", headers: { "content-type": "application/json", "x-dash": "1" }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `Error ${r.status}`); return j;
};
const toast = (m, err) => { const t = $("#toast"); t.textContent = m; t.className = "toast" + (err ? " err" : ""); t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 4500); };
const copy = async (id) => { try { await navigator.clipboard.writeText($("#" + id).textContent); toast("Copied"); } catch { toast("Press and hold the text to copy it", true); } };
document.addEventListener("click", (e) => { const b = e.target.closest("[data-copy]"); if (b && !b.disabled) copy(b.dataset.copy); });
const ago = (iso) => { const d = Math.round((Date.now() - new Date(iso)) / 864e5); return d < 1 ? "today" : d + " day" + (d > 1 ? "s" : "") + " ago"; };

async function load() {
  let d;
  const st = $("#state");
  try { d = await api(`/api/setup/${app}`); }
  catch (e) { st.replaceChildren(h("h2", {}, "Please sign in first"), h("p", {}, e.message), h("p", { class: "hint" }, "Open vedas-family.com, sign in with your email code, then come back to this page.")); $("#guide").hidden = true; return; }
  st.hidden = true; $("#guide").hidden = false;
  $("#serverUrl").textContent = d.url ? d.url.replace(/\/$/, "") : "https://" + d.host;
  $("#max").textContent = d.max; $("#openApp").href = d.url || "https://" + d.host;
  const mk = $("#makeBox"); mk.replaceChildren();
  if (!d.token) mk.append(h("div", { class: "warn" }, "Keys cannot be created from this page yet. Ask the owner to send you your two keys."));
  else {
    const inp = h("input", { id: "phoneName", placeholder: "Phone name, e.g. my-phone", maxlength: "24", autocomplete: "off" });
    const btn = h("button", { class: "btn primary", onclick: async () => {
      btn.disabled = true; btn.textContent = "Creating… (about 10 seconds)";
      try {
        const r = await api(`/api/setup/${app}/token`, { phone: inp.value || "phone" });
        $("#v1").textContent = r.client_id; $("#v2").textContent = r.client_secret;
        document.querySelectorAll('[data-copy="v1"],[data-copy="v2"]').forEach((b) => (b.disabled = false));
        mk.replaceChildren(h("div", { class: "ok" }, `Phone "${r.label}" created. Your two keys are shown in step 4 below. They are shown only this one time, so copy them now.${r.ready ? "" : " (Access is still updating, wait a minute before signing in.)"}`));
        location.hash = "#v1"; load2(d);
      } catch (e) { toast(e.message, true); btn.disabled = false; btn.textContent = "Create my phone keys"; }
    } }, "Create my phone keys");
    mk.append(h("div", { class: "mk" }, inp, btn));
  }
  renderPhones(d);
}
function renderPhones(d) {
  const box = $("#phones"); box.replaceChildren();
  if (d.note) box.append(h("p", { class: "hint" }, d.note));
  if (!d.phones.length) box.append(h("p", { class: "hint" }, "No phones yet."));
  for (const p of d.phones) box.append(h("div", { class: "ph" }, h("div", { class: "grow" }, h("b", {}, p.label), h("br"), h("small", {}, `Created ${ago(p.created)}${p.expires ? " · valid until " + new Date(p.expires).toLocaleDateString() : ""}`)),
    h("button", { class: "btn danger", onclick: async () => { if (!confirm(`Remove ${p.label}? Its keys stop working.`)) return; try { await api(`/api/setup/${app}/revoke`, { label: p.label }); toast("Removed"); load2(); } catch (e) { toast(e.message, true); } } }, "Remove")));
}
async function load2() { try { renderPhones(await api(`/api/setup/${app}`)); } catch {} }
load();
