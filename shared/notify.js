import { db } from "./firebase.js";
import { collection, query, where, onSnapshot, getDocs, doc, getDoc, updateDoc } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

const T = (s) => (window.fcTx ? window.fcTx(s) : s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const muted = () => { try { return localStorage.getItem("fc_mute") === "1"; } catch (e) { return false; } };
let ctx, started = false, selfCancel = 0;

const audio = () => { if (!ctx) { try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} } return ctx; };
["pointerdown", "keydown", "touchstart"].forEach((ev) => document.addEventListener(ev, () => { const c = audio(); if (c && c.state === "suspended") c.resume(); }, { passive: true }));
document.addEventListener("click", (e) => { if (e.target.closest && e.target.closest('[data-s="cancelled"]')) selfCancel = Date.now(); }, true);

function tone(f, t, d, v, ty) {
  const c = ctx, o = c.createOscillator(), g = c.createGain(), t0 = c.currentTime + t;
  o.type = ty || "sine"; o.frequency.value = f;
  g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(v || 0.25, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
  o.connect(g); g.connect(c.destination); o.start(t0); o.stop(t0 + d + 0.05);
}
const SND = {
  info: () => { tone(880, 0, 0.25); tone(1175, 0.18, 0.4); },
  order: () => { for (let i = 0; i < 3; i++) { tone(784, i * 0.9, 0.25, 0.3, "triangle"); tone(1047, i * 0.9 + 0.22, 0.25, 0.3, "triangle"); tone(1319, i * 0.9 + 0.44, 0.4, 0.3, "triangle"); } },
  alert: () => { for (let i = 0; i < 2; i++) { tone(660, i * 0.6, 0.2, 0.25, "square"); tone(880, i * 0.6 + 0.2, 0.3, 0.25, "square"); } }
};
function play(k) {
  if (muted()) return;
  const c = audio(); if (!c) return;
  const go = () => SND[k]();
  if (c.state === "suspended") c.resume().then(go).catch(() => {}); else go();
  try { navigator.vibrate && navigator.vibrate(k === "order" ? [300, 150, 300, 150, 300] : [200, 100, 200]); } catch (e) {}
}

async function sys(title, body) {
  if (!("Notification" in window) || Notification.permission !== "granted" || !document.hidden || !("serviceWorker" in navigator)) return;
  try {
    await navigator.serviceWorker.register(new URL("../sw.js", import.meta.url));
    const r = await navigator.serviceWorker.ready;
    r.showNotification(title, { body, icon: new URL("icon-192.png", import.meta.url).href, vibrate: [200, 100, 200], tag: "fc" + Date.now() });
  } catch (e) {}
}
function banner(t, b) {
  const d = document.createElement("div");
  d.style.cssText = "position:fixed;top:10px;left:10px;right:10px;z-index:100;background:#14201a;color:#fff;border-radius:14px;padding:12px 16px;font:600 14px system-ui,sans-serif;box-shadow:0 6px 24px #0006;cursor:pointer;max-width:520px;margin:0 auto";
  d.innerHTML = `<b>🔔 ${esc(t)}</b>${b ? `<div style="font-weight:400;font-size:13px;margin-top:2px">${esc(b)}</div>` : ""}`;
  d.onclick = () => d.remove(); document.body.append(d); setTimeout(() => d.remove(), 6500);
}
function ping(title, body, kind) { const t = T(title); play(kind || "info"); banner(t, body); sys(t, body); }
window.fcPing = ping;

window.fcMuteToggle = () => {
  const m = !muted();
  try { localStorage.setItem("fc_mute", m ? "1" : "0"); } catch (e) {}
  banner(T(m ? "Sound turned off" : "Sound turned on"), "");
  if (!m) play("info");
};

function ask() {
  if (!("Notification" in window) || Notification.permission !== "default") return;
  const b = document.createElement("button");
  b.textContent = "🔔 Turn on notifications";
  b.style.cssText = "position:fixed;left:50%;transform:translateX(-50%);bottom:150px;z-index:99;background:#fff;color:#14201a;border:0;border-radius:99px;padding:10px 18px;font:700 13px system-ui,sans-serif;box-shadow:0 4px 18px #0005";
  b.onclick = async () => { b.remove(); try { await Notification.requestPermission(); } catch (e) {} audio(); play("info"); };
  document.body.append(b);
}

function watch(q, fn) {
  let first = true; const last = new Map();
  onSnapshot(q, (s) => {
    s.docChanges().forEach((c) => {
      const d = { id: c.doc.id, ...c.doc.data() }, p = last.get(d.id);
      last.set(d.id, d);
      if (!first) fn(c.type, d, p);
    });
    first = false;
    window.dispatchEvent(new Event("fc:orders"));
  }, (e) => console.warn("notify", e.code));
}
const O = (...w) => query(collection(db, "orders"), ...w);

export function initNotify({ role, uid }) {
  if (started) return; started = true;
  ask();
  if (role === "seller") {
    watch(O(where("shopId", "==", uid)), (t, d, p) => {
      if (t === "added" && d.status === "placed") ping("New order received!", (d.customerName || "") + " • ₹" + d.itemsTotal, "order");
      else if (t === "modified" && p) {
        if (d.status === "cancelled" && p.status === "placed" && Date.now() - selfCancel > 6000) ping("Customer cancelled the order", d.customerName || "", "alert");
        else if (d.payStatus === "claimed" && p.payStatus !== "claimed") ping("Customer paid online", (d.customerName || "") + " • ₹" + d.total, "info");
      }
    });
    let sp = 0;
    onSnapshot(O(where("shopId", "==", uid), where("status", "==", "placed")), (s) => { sp = s.size; }, () => {});
    setInterval(() => { if (sp > 0) ping("Order waiting to be accepted", sp + " order", "order"); }, 120000);
  } else if (role === "customer") {
    const CM = { accepted: ["The shop accepted your order", "info"], ready: ["Your order is packed", "info"], picked: ["Delivery boy is on the way", "order"], delivered: ["Your order has been delivered", "info"] };
    watch(O(where("customerId", "==", uid)), (t, d, p) => {
      if (t !== "modified" || !p) return;
      if (d.status !== p.status && CM[d.status]) ping(CM[d.status][0], d.shopName || "", CM[d.status][1]);
      if (d.payStatus !== p.payStatus && d.payStatus === "paid") ping("Payment received", "₹" + d.total, "info");
      if (d.payStatus !== p.payStatus && d.payStatus === "failed") ping("Payment not received, contact customer care", d.shopName || "", "alert");
    });
  } else if (role === "admin") {
    watch(query(collection(db, "shops"), where("status", "==", "pending")), (t, d) => { if (t === "added") ping("New shop awaiting approval", d.shopName || "", "alert"); });
    watch(query(collection(db, "salaryRequests"), where("status", "==", "pending")), (t, d) => { if (t === "added") ping("Salary request received", (d.name || "") + " • ₹" + d.amount, "alert"); });
    watch(O(where("payStatus", "==", "claimed")), (t, d) => { if (t === "added") ping("Verify online payment", "₹" + d.total + " • UTR " + (d.utr || ""), "alert"); });
    watch(O(where("status", "==", "placed")), (t, d) => { if (t === "added") ping("New order received!", (d.shopName || "") + " • ₹" + d.total, "info"); });
    // watchdog: auto-cancel orders the shop does not accept, and alert when no rider picks up
    const tms = (t) => (t && t.toMillis ? t.toMillis() : t ? +new Date(t) : 0);
    let placedL = [], readyL = [], ridersL = [], mins = 10; const warned = new Set();
    getDoc(doc(db, "settings", "config")).then((s) => { if (s.exists() && s.data().autoCancelMin != null) mins = +s.data().autoCancelMin; }).catch(() => {});
    onSnapshot(O(where("status", "==", "placed")), (s) => { placedL = s.docs.map((d) => ({ id: d.id, ...d.data() })); }, () => {});
    onSnapshot(O(where("status", "==", "ready")), (s) => { readyL = s.docs.map((d) => ({ id: d.id, ...d.data() })); }, () => {});
    onSnapshot(collection(db, "riders"), (s) => { ridersL = s.docs.map((d) => d.data()); }, () => {});
    setInterval(async () => {
      const now = Date.now();
      for (const o of placedL) {
        const t = tms(o.createdAt); if (!t) continue;
        if (mins && now - t > mins * 60000 && ["none", "pending"].includes(o.payStatus || "none")) {
          try { await updateDoc(doc(db, "orders", o.id), { status: "cancelled" }); ping("Shop did not accept, order cancelled", o.shopName || "", "alert"); } catch (e) {}
        } else if (now - t > 4 * 60000 && !warned.has("p" + o.id)) { warned.add("p" + o.id); ping("Shop is not accepting the order", (o.shopName || "") + " • " + Math.round((now - t) / 60000) + " min", "alert"); }
      }
      const alive = ridersL.filter((r) => r.online !== false && now - tms(r.lastSeen) < 480000).length;
      for (const o of readyL) {
        const t = tms(o.readyAt) || tms(o.createdAt);
        if (!o.deliveryId && now - t > 3 * 60000 && !warned.has("r" + o.id)) { warned.add("r" + o.id); ping(alive ? "No delivery boy is picking up the order" : "No delivery boy is online", (o.shopName || "") + " • " + Math.round((now - t) / 60000) + " min", "alert"); }
      }
    }, 60000);
    const k = "fc_exp_" + new Date().toISOString().slice(0, 10);
    let done = false; try { done = !!localStorage.getItem(k); } catch (e) {}
    if (!done) getDocs(query(collection(db, "shops"), where("status", "==", "approved"))).then((s) => {
      const n = s.docs.filter((x) => { const e = x.data().planEnds; return e && (e.toDate ? e.toDate() : new Date(e)) < Date.now() + 3 * 864e5; }).length;
      if (n) { ping("Shop plans have expired or are about to", n + " shops", "alert"); try { localStorage.setItem(k, "1"); } catch (e) {} }
    }).catch(() => {});
  }
}
