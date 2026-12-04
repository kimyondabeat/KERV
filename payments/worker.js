// KERV checkout with MonCash (Cloudflare Worker)
// Routes:
//   GET /pay                     -> creates a MonCash payment and sends the buyer to MonCash
//                                   (manual mode while MonCash live keys are missing: buyer pays MONCASH_NUMBER,
//                                    sends the transaction number, the owner approves from an email, buyer gets the link)
//   GET /api/moncash/return      -> MonCash sends the buyer back here; we verify the payment
//   GET /download?t=...          -> signed, time-limited download of KERV
//   GET /thank-you               -> simple thank-you page
//   GET /paypal                  -> creates a PayPal order (PayPal account or card) and sends the buyer to PayPal
//   GET /card, /stripe           -> card payment on Stripe Checkout (falls back to PayPal's card form if Stripe isn't set)
//   GET /stripe/return           -> Stripe sends the buyer back here; we verify the session is paid
//   GET /paypal/return           -> PayPal sends the buyer back here; we capture and verify the payment
// Secrets (wrangler secret put ...): MONCASH_CLIENT_ID, MONCASH_CLIENT_SECRET, PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, SIGNING_KEY
// Vars (wrangler.toml): MONCASH_MODE / PAYPAL_MODE ("sandbox" | "live"), PRICE_HTG, PRICE_USD, NEWERA_USD, NEWERA_HTG, DJAZZ_USD, DJAZZ_HTG, OBSESSION_USD, OBSESSION_HTG, INDUSTRY_USD, INDUSTRY_HTG (empty = not on sale), SITE_URL
// Cart: /paypal, /card, /pay take ?items=kerv,newera ; prices come from catalog() only
// Optional bindings: ORDERS (KV, limits re-use of a payment), FILES (R2 bucket holding the zip)

const HOSTS = {
  sandbox: { api: "https://sandbox.moncashbutton.digicelgroup.com/Api", gateway: "https://sandbox.moncashbutton.digicelgroup.com/Moncash-middleware" },
  live:    { api: "https://moncashbutton.digicelgroup.com/Api",         gateway: "https://moncashbutton.digicelgroup.com/Moncash-middleware" },
};
const LINK_HOURS = 24;     // a download link shown on the page works for 24 hours
// the download link sent by email never expires (exp "0"); it stays tied to one payment
const CLAIM_HOURS = 24;    // the buyer has 24 hours to enter an email after paying
const MAX_CLAIMS = 5;      // one payment can open the download page this many times (needs ORDERS KV)

// ---------------------------------------------------------------------------
// The shop. Prices live here (never trusted from the browser). on:false = shown as "coming soon", can't be bought.
// files = keys of DOWNLOADS that a buyer of this product gets.
function catalog(env) {
  return {
    kerv:   { name: "KERV - Kompa Drum Engine v1.0", short: "KERV", usd: Number(env.PRICE_USD), htg: Number(env.PRICE_HTG), on: true,
              desc: "Kompa drum plugin (VST3, AU, standalone) - Windows and Mac", files: ["win", "mac", "win2", "all"] },
    newera: { name: "NEW ERA - KERV Expansion", short: "NEW ERA", usd: Number(env.NEWERA_USD || 0), htg: Number(env.NEWERA_HTG || 0),
              on: !!(env.NEWERA_USD && env.NEWERA_HTG), desc: "50 sounds + 1 kit for KERV (.kervx)", files: ["newera"] },
    djazz:  { name: "DJAZZ - Kompa Drum Loop Kit", short: "DJAZZ", usd: Number(env.DJAZZ_USD || 0), htg: Number(env.DJAZZ_HTG || 0),
              on: !!(env.DJAZZ_USD && env.DJAZZ_HTG), desc: "15 Kompa drum loops + stems (WAV)", files: ["djazz"] },
    obsession: { name: "OBSESSION - Afropiano Drum Kit", short: "OBSESSION", usd: Number(env.OBSESSION_USD || 0), htg: Number(env.OBSESSION_HTG || 0),
              on: !!(env.OBSESSION_USD && env.OBSESSION_HTG), desc: "93 Afropiano / Amapiano drum sounds (WAV)", files: ["obsession"] },
    industry: { name: "INDUSTRY - Drum Kit", short: "INDUSTRY", usd: Number(env.INDUSTRY_USD || 0), htg: Number(env.INDUSTRY_HTG || 0),
              on: !!(env.INDUSTRY_USD && env.INDUSTRY_HTG), desc: "90 rap / trap / drill drum sounds (WAV)", files: ["industry"] },
  };
}
// "?items=kerv,newera" -> ["kerv","newera"] (only products on sale; KERV when nothing is given)
function cartItems(url, env) {
  const cat = catalog(env);
  const want = String(url.searchParams.get("items") || "kerv").toLowerCase().split(/[,+ _]/);
  const items = [...new Set(want)].filter(k => cat[k] && cat[k].on);
  return items.length ? items : null;
}
function cartTotal(env, items, cur) { const c = catalog(env); return items.reduce((t, k) => t + c[k][cur], 0); }
function cartNames(env, items) { const c = catalog(env); return items.map(k => (c[k] ? c[k].short : k)).join(" + "); }
const itemsCode = items => items.join("_");                       // goes into payment references and download links
const codeItems = code => String(code || "kerv").split("_").filter(Boolean);
const money = n => (Math.round(n * 100) / 100).toFixed(2);
function emptyCart(env) { return page("Nothing to buy", `<p>This product is not on sale yet.</p>${backLink(env)}`, 400); }

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    try {
      if (["/pay", "/paypal", "/card", "/stripe"].includes(url.pathname) && !cartItems(url, env)) return emptyCart(env);
      if (url.pathname === "/pay") return manualMode(env) ? manualStart(env, cartItems(url, env)) : await startPayment(env, cartItems(url, env));
      if (url.pathname === "/moncash/manual" && req.method === "POST") return await manualSubmit(req, env);
      if (url.pathname === "/contact" && (req.method === "POST" || url.searchParams.has("email"))) return await contact(req, env);
      if (url.pathname === "/moncash/approve") return await manualApprove(url, req, env);
      if (url.pathname === "/api/moncash/return") return await finishPayment(url, req, env);
      if (url.pathname === "/paypal") return await paypalStart(env, false, cartItems(url, env));
      if (url.pathname === "/card") return env.STRIPE_SECRET_KEY ? await stripeStart(env, cartItems(url, env)) : await paypalStart(env, true, cartItems(url, env));
      if (url.pathname === "/stripe") return await stripeStart(env, cartItems(url, env));
      if (url.pathname === "/stripe/return") return await stripeFinish(url, env);
      if (url.pathname === "/paypal/return") return await paypalFinish(url, env);
      if (url.pathname === "/send-link" && req.method === "POST") return await sendLink(req, env);
      if (url.pathname === "/download") return await download(url, env, req);
      if (url.pathname === "/") {
        const c = catalog(env);
        return page("KIMYONDABEAT", Object.entries(c).filter(([, p]) => p.on).map(([k, p]) => `<h2 style="margin:18px 0 6px;font-size:19px">${esc(p.name)}</h2>
          <p style="margin:8px 0"><a class="btn" href="/paypal?items=${k}">Pay with PayPal · $${money(p.usd)}</a></p>
          <p style="margin:8px 0"><a class="btn" href="/card?items=${k}">Pay with debit / credit card · $${money(p.usd)}</a></p>
          <p style="margin:8px 0"><a class="btn" href="/pay?items=${k}">Pay with MonCash · ${p.htg} HTG</a></p>`).join("") +
          `<p class="small" style="margin-top:18px">Already bought? Use the download link in your email.</p>`);
      }
      if (url.pathname === "/thank-you") return page("Thank you", `<p>Thank you for your order. If you paid, your download page opens right after the payment is confirmed.</p>${backLink(env)}`);
      return new Response("Not found", { status: 404 });
    } catch (e) {
      console.error(e);
      return page("Payment problem", `<p>Something went wrong with the payment check. If MonCash took the money, contact me on WhatsApp with your MonCash transaction number and I will send KERV.</p>${backLink(env)}`, 500);
    }
  },
};

function hosts(env) { return HOSTS[env.MONCASH_MODE === "live" ? "live" : "sandbox"]; }

async function getToken(env) {
  const res = await fetch(`${hosts(env).api}/oauth/token`, {
    method: "POST",
    headers: {
      Authorization: "Basic " + btoa(`${env.MONCASH_CLIENT_ID}:${env.MONCASH_CLIENT_SECRET}`),
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "scope=read,write&grant_type=client_credentials",
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new Error(`MonCash auth failed (${res.status})`);
  return j.access_token;
}

async function api(env, path, body) {
  const token = await getToken(env);
  const res = await fetch(`${hosts(env).api}/v1/${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = await res.json().catch(() => ({}));
  return { status: res.status, body: j };
}

async function startPayment(env, items) {
  // the order id carries what was bought: KB-<items>-<time>-<random>
  const orderId = "KB-" + itemsCode(items) + "-" + Date.now() + "-" + crypto.getRandomValues(new Uint32Array(1))[0].toString(36);
  const r = await api(env, "CreatePayment", { amount: cartTotal(env, items, "htg"), orderId });
  const token = r.body && r.body.payment_token && r.body.payment_token.token;
  if (!token) throw new Error(`CreatePayment failed (${r.status})`);
  const go = `${hosts(env).gateway}/Payment/Redirect?token=${encodeURIComponent(token)}`;
  return new Response(null, {
    status: 302,
    headers: {
      Location: go,
      // remembered so we can look the order up if MonCash returns without a transactionId
      "Set-Cookie": `kerv_order=${orderId}; Max-Age=3600; Path=/; Secure; HttpOnly; SameSite=Lax`,
    },
  });
}

async function finishPayment(url, req, env) {
  const tx = url.searchParams.get("transactionId") || url.searchParams.get("transaction_id");
  const cookieOrder = (req.headers.get("Cookie") || "").match(/kerv_order=([\w-]+)/);
  let r;
  if (tx) r = await api(env, "RetrieveTransactionPayment", { transactionId: tx });
  else if (cookieOrder) r = await api(env, "RetrieveOrderPayment", { orderId: cookieOrder[1] });
  else return page("Payment not found", `<p>MonCash did not send a transaction number back. If you paid, contact me on WhatsApp with your MonCash receipt.</p>${backLink(env)}`, 400);

  const p = (r.body && r.body.payment) || {};
  const ref = String(p.reference || (cookieOrder && cookieOrder[1]) || "");
  const items = /^KB-/.test(ref) ? codeItems(ref.split("-")[1]).filter(k => catalog(env)[k]) : ["kerv"];   // KERV-... = before the shop
  const paid = items.length && String(p.message || "").toLowerCase() === "successful" && Number(p.cost) >= cartTotal(env, items, "htg");
  if (!paid) {
    return page("Payment not completed", `<p>MonCash did not confirm this payment${p.message ? ` (status: ${esc(p.message)})` : ""}. Nothing was charged. You can try again.</p><p><a class="btn" href="/pay?items=${itemsCode(items.length ? items : ["kerv"])}">Try again</a></p>${backLink(env)}`, 402);
  }

  const txId = String(p.transaction_id || tx || p.reference);
  return await deliver(env, "mc-" + txId, "MonCash transaction", txId, "", items);
}

async function deliver(env, key, label, shownId, email = "", items = ["kerv"]) {
  const what = esc(cartNames(env, items));
  if (env.ORDERS) {
    const n = Number((await env.ORDERS.get(key)) || 0);
    if (n >= MAX_CLAIMS) return page("Link already used", `<p>This payment was already used to download KERV. Contact me on WhatsApp if you need a new link.</p>${backLink(env)}`, 403);
    await env.ORDERS.put(key, String(n + 1), { metadata: { at: new Date().toISOString() } });
  }
  // the download id = payment + "__" + what was bought, e.g. pp-8AB12__kerv_newera
  const id = key.replace(/[^\w-]/g, "").replace(/__+/g, "_") + "__" + itemsCode(items);
  if (env.RESEND_API_KEY) {
    // ask for the email; the download link is sent there
    const exp = Date.now() + CLAIM_HOURS * 3600 * 1000;
    const claim = `${id}.${exp}.${await sign(env, `claim.${id}.${exp}`)}`;
    return page("Payment confirmed – PAID", `
      <p><b>Thank you!</b> Your payment for <b>${what}</b> is confirmed.</p>
      <p>${label}: <b>${esc(shownId)}</b></p>
      <form method="post" action="/send-link" class="f">
        <label for="em">Enter your email to receive your download link</label>
        <input id="em" name="email" type="email" required autocomplete="email" placeholder="you@example.com" value="${esc(email)}">
        <input type="hidden" name="claim" value="${esc(claim)}">
        <input type="hidden" name="ref" value="${esc(label + ": " + shownId)}">
        <button class="btn" type="submit">Send my download link</button>
      </form>
      <p class="small">Check your spam folder if you don't see it within a few minutes. Keep your ${label.toLowerCase()} number in case you need help.</p>`);
  }
  const exp = Date.now() + LINK_HOURS * 3600 * 1000;
  const link = `/download?t=${encodeURIComponent(`${id}.${exp}.${await sign(env, `${id}.${exp}`)}`)}`;
  return page("Payment confirmed – PAID", `
    <p><b>Thank you!</b> Your payment for <b>${what}</b> is confirmed.</p>
    <p>${label}: <b>${esc(shownId)}</b></p>
    <p><a class="btn" href="${link}">Download</a></p>
    <p class="small">This link works for ${LINK_HOURS} hours. Keep your ${label.toLowerCase()} number in case you need help.</p>
    ${backLink(env)}`);
}

async function sendLink(req, env) {
  const f = await req.formData();
  const email = String(f.get("email") || "").trim().slice(0, 200);
  const ref = String(f.get("ref") || "").slice(0, 120);
  const [id, exp, sig] = String(f.get("claim") || "").split(".");
  if (!id || !exp || !sig || Date.now() > Number(exp) || sig !== (await sign(env, `claim.${id}.${exp}`))) {
    return page("Link expired", `<p>This page has expired. Reply to your receipt or contact me with your payment number and I will send your download.</p>${backLink(env)}`, 403);
  }
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) {
    return page("Check your email", `<p>That email address doesn't look right. Go back and try again.</p><p><a class="btn" href="javascript:history.back()">Go back</a></p>`, 400);
  }
  const r = await emailLink(env, id, email, ref);
  if (!r.ok) return page("Email not sent", `<p>We couldn't send the email right now. Use this link instead (save it, it works any time):</p><p><a class="btn" href="${r.link}">Download</a></p>${backLink(env)}`, 502);
  return page("Check your email", `<p>Your download link was sent to <b>${esc(email)}</b>.</p><p class="small">If you don't see it within a few minutes, check your spam or promotions folder.</p>${backLink(env)}`);
}

// emails a permanent download link for payment `id`; returns { ok, link }
async function emailLink(env, id, email, ref) {
  const dexp = "0";
  const self = env.WORKER_URL || "https://kerv-pay.kimyondabeat.workers.dev";
  const link = `${self}/download?t=${encodeURIComponent(`${id}.${dexp}.${await sign(env, `${id}.${dexp}`)}`)}`;
  const items = idItems(id), c = catalog(env);
  const list = items.map(k => `<li>${esc(c[k] ? c[k].name : k)}</li>`).join("");
  const html = `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;background:#15131D;color:#fff;border-radius:16px;padding:28px">
    <h1 style="color:#C4A5FF;margin:0 0 12px">Thank you for your order!</h1>
    <p>Your download is ready:</p><ul>${list}</ul>
    <p style="margin:24px 0"><a href="${link}" style="background:#8B5CF6;color:#fff;text-decoration:none;padding:14px 26px;border-radius:999px;font-weight:bold">Download</a></p>
    <p style="color:#A1A1AA;font-size:14px">Keep this email: you can use this link to download again any time. Please don't share it.</p>
    <p style="color:#A1A1AA;font-size:14px">${esc(ref)}</p>
    <p style="color:#A1A1AA;font-size:14px">Need help? Just reply to this email.<br>— KIMYONDABEAT</p></div>`;
  const text = `Thank you for your order: ${cartNames(env, items)}\n\nDownload (keep this email, the link works any time):\n${link}\n\n${ref}\n\nNeed help? Reply to this email.\n— KIMYONDABEAT`;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: env.EMAIL_FROM || "KIMYONDABEAT <no-reply@kimyondabeat.com>",
      to: [email],
      reply_to: env.OWNER_EMAIL || undefined,
      bcc: env.OWNER_EMAIL ? [env.OWNER_EMAIL] : undefined,
      subject: `Your download: ${cartNames(env, items)}`,
      html, text,
    }),
  });
  if (!res.ok) console.error("Resend error", res.status, (await res.text()).slice(0, 300));
  return { ok: res.ok, link };
}

/* ---------- MonCash manual (until Digicel gives live API keys) ---------- */
function manualMode(env) { return env.MONCASH_MODE !== "live" && !!env.MONCASH_NUMBER; }
function selfUrl(env) { return env.WORKER_URL || "https://kerv-pay.kimyondabeat.workers.dev"; }
const b64u = s => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = s => decodeURIComponent(escape(atob(s.replace(/-/g, "+").replace(/_/g, "/"))));
const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

function manualStart(env, items, err = "", v = {}) {
  const htg = cartTotal(env, items, "htg").toLocaleString("fr-FR").replace(/ | /g, " ");
  const name = env.MONCASH_NAME ? ` (${esc(env.MONCASH_NAME)})` : "";
  return page("Pay with MonCash", `
    ${err ? `<p style="color:#F87171"><b>${esc(err)}</b></p>` : ""}
    <p>Order: <b>${esc(cartNames(env, items))}</b></p>
    <p><b>1.</b> Send <b>${htg} HTG</b> to this MonCash number${name}:</p>
    <p style="font-size:28px;font-weight:700;letter-spacing:1px;margin:6px 0 14px">${esc(env.MONCASH_NUMBER)}</p>
    <p><b>2.</b> Add your MonCash receipt and your email.</p>
    <form method="post" action="/moncash/manual" enctype="multipart/form-data" class="f">
      <input type="hidden" name="items" value="${esc(itemsCode(items))}">
      <label for="rc">MonCash receipt (screenshot or PDF)</label>
      <input id="rc" name="receipt" type="file" required accept="image/*,application/pdf">
      <label for="em">Your email (to get the download link)</label>
      <input id="em" name="email" type="email" required autocomplete="email" placeholder="you@example.com" value="${esc(v.email || "")}">
      <button class="btn" type="submit">Send</button>
    </form>
    ${backLink(env)}`);
}

const MAX_RECEIPT = 10 * 1024 * 1024;
// what the uploaded receipt really is, from its first bytes (never trust the browser's type)
function receiptKind(b) {
  const h = (i, n) => [...b.slice(i, i + n)].map(x => x.toString(16).padStart(2, "0")).join("");
  const a = (i, n) => String.fromCharCode(...b.slice(i, i + n));
  if (h(0, 3) === "ffd8ff") return { ext: "jpg", type: "image/jpeg" };
  if (h(0, 4) === "89504e47") return { ext: "png", type: "image/png" };
  if (a(0, 4) === "%PDF") return { ext: "pdf", type: "application/pdf" };
  if (a(0, 4) === "RIFF" && a(8, 4) === "WEBP") return { ext: "webp", type: "image/webp" };
  if (a(4, 4) === "ftyp" && /^(heic|heix|hevc|mif1|msf1|heif)$/.test(a(8, 4))) return { ext: "heic", type: "image/heic" };
  return null;
}
function toB64(b) { let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); }

async function manualSubmit(req, env) {
  const f = await req.formData();
  const items = cartItems(new URL("https://x/?items=" + encodeURIComponent(String(f.get("items") || ""))), env);
  if (!items) return emptyCart(env);
  const v = { items: itemsCode(items), email: String(f.get("email") || "").trim().slice(0, 200) };
  const file = f.get("receipt");
  if (!file || typeof file === "string" || !file.size) return manualStart(env, items, "Please add your MonCash receipt.", v);
  if (file.size > MAX_RECEIPT) return manualStart(env, items, "The receipt file is too big (10 MB max).", v);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = receiptKind(bytes);
  if (!kind) return manualStart(env, items, "The receipt must be a picture (JPG, PNG, HEIC) or a PDF.", v);
  if (!EMAIL_RE.test(v.email)) return manualStart(env, items, "This email is not valid.", v);
  if (!env.RESEND_API_KEY || !env.OWNER_EMAIL) throw new Error("manual MonCash needs RESEND_API_KEY and OWNER_EMAIL");

  v.ref = Date.now().toString(36).toUpperCase() + crypto.getRandomValues(new Uint32Array(1))[0].toString(36).toUpperCase().slice(0, 4);
  const d = b64u(JSON.stringify({ ...v, at: Date.now() }));
  const approve = `${selfUrl(env)}/moncash/approve?d=${d}&s=${await sign(env, `approve.${d}`)}`;
  const htg = esc(cartTotal(env, items, "htg")), what = esc(cartNames(env, items));
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: env.EMAIL_FROM || "KIMYONDABEAT <no-reply@kimyondabeat.com>",
      to: [env.OWNER_EMAIL], reply_to: v.email,
      subject: `MonCash ${cartNames(env, items)}: ${v.ref} – verifye ${cartTotal(env, items, "htg")} HTG`,
      attachments: [{ filename: `moncash-${v.ref}.${kind.ext}`, content: toB64(bytes) }],
      html: `<div style="font-family:Arial,sans-serif;max-width:520px">
        <h2>Nouvo peman MonCash</h2>
        <p>Lòd: <b>${what}</b><br>Referans: <b>${esc(v.ref)}</b><br>Imèl: <b>${esc(v.email)}</b><br>Montan pou verifye: <b>${htg} HTG</b></p>
        <p>Resi moun nan voye a nan fichye ki atache ak imèl sa a.</p>
        <p>1. Gade resi a, epi verifye nan app MonCash ou ke ${htg} HTG rive vre.<br>2. Si l bon, klike bouton an pou voye lòd la bay moun nan.</p>
        <p style="margin:24px 0"><a href="${approve}" style="background:#16A34A;color:#fff;text-decoration:none;padding:14px 26px;border-radius:999px;font-weight:bold">Apwouve epi voye lòd la</a></p>
        <p style="color:#666;font-size:13px">Si peman an pa bon, pa klike. Ou ka reponn imèl sa a pou ekri moun nan dirèkteman.</p></div>`,
    }),
  });
  if (!res.ok) { console.error("Resend owner error", res.status, (await res.text()).slice(0, 300)); throw new Error("owner email failed"); }
  return page("Thank you!", `
    <p>We got your MonCash receipt (reference <b>${esc(v.ref)}</b>).</p>
    <p>Your download link will be sent to <b>${esc(v.email)}</b>. Check your spam folder too.</p>
    ${backLink(env)}`);
}

/* ---------- contact form on the site ---------- */
const SUBJECTS = ["Services", "Orders and payments", "Support", "Other"];
async function contact(req, env) {
  // POST from a form, or GET from the site (the site runs in a sandbox that blocks form posts, so it opens a link)
  const f = req.method === "POST" ? await req.formData() : new URL(req.url).searchParams;
  const v = {
    name: String(f.get("name") || "").trim().slice(0, 80), email: String(f.get("email") || "").trim().slice(0, 200),
    subject: String(f.get("subject") || ""), message: String(f.get("message") || "").trim().slice(0, 4000),
  };
  const back = `<p><a class="btn" href="${esc(env.SITE_URL || selfUrl(env))}">← Back to the site</a></p>`;
  if (String(f.get("website") || "")) return page("Message sent", `<p>Thank you! Your message was sent.</p>${back}`);   // bot trap
  if (!v.name || !EMAIL_RE.test(v.email) || !SUBJECTS.includes(v.subject) || v.message.length < 2)
    return page("Message not sent", `<p>Please fill in your name, a valid email, a subject and your message, then try again.</p>${back}`, 400);
  if (!env.RESEND_API_KEY || !env.OWNER_EMAIL) throw new Error("contact needs RESEND_API_KEY and OWNER_EMAIL");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: env.EMAIL_FROM || "KIMYONDABEAT <no-reply@kimyondabeat.com>",
      to: [env.OWNER_EMAIL], reply_to: v.email,
      subject: `[Contact] ${v.subject} – ${v.name}`,
      html: `<div style="font-family:Arial,sans-serif;max-width:560px"><h2>Nouvo mesaj sou sit la</h2>
        <p>Non: <b>${esc(v.name)}</b><br>Imèl: <b>${esc(v.email)}</b><br>Sijè: <b>${esc(v.subject)}</b></p>
        <p style="white-space:pre-wrap;background:#f4f4f6;padding:14px;border-radius:8px">${esc(v.message)}</p>
        <p style="color:#666;font-size:13px">Reponn imèl sa a pou w ekri moun nan dirèkteman.</p></div>`,
    }),
  });
  if (!res.ok) { console.error("Resend contact error", res.status, (await res.text()).slice(0, 300)); return page("Message not sent", `<p>Something went wrong. Please try again in a few minutes.</p>${back}`, 502); }
  return page("Message sent", `<p>Thank you, ${esc(v.name)}! Your message was sent. You will get an answer at <b>${esc(v.email)}</b>.</p>${back}`);
}

async function manualApprove(url, req, env) {
  const d = url.searchParams.get("d") || "", s = url.searchParams.get("s") || "";
  if (!d || s !== (await sign(env, `approve.${d}`))) return page("Lyen pa bon", "<p>Lyen apwobasyon sa a pa valid.</p>", 403);
  const v = JSON.parse(unb64u(d));
  const items = codeItems(v.items).filter(k => catalog(env)[k]);
  // GET only shows a confirm button, so an email scanner opening the link sends nothing
  if (req.method !== "POST") {
    return page("Apwouve peman MonCash", `
      <p>Lòd: <b>${esc(cartNames(env, items))}</b><br>${v.ref ? `Referans: <b>${esc(v.ref)}</b>` : `Tranzaksyon: <b>${esc(v.tx)}</b><br>Telefòn: <b>${esc(v.phone)}</b>`}<br>Imèl: <b>${esc(v.email)}</b><br>Montan: <b>${esc(cartTotal(env, items, "htg"))} HTG</b></p>
      <p>Èske w verifye nan app MonCash ou ke peman sa a rive?</p>
      <form method="post" class="f"><button class="btn" type="submit">Wi, voye lòd la ba li</button></form>`);
  }
  const id = "mc-" + String(v.ref || v.tx).replace(/[^\w-]/g, "").replace(/__+/g, "_") + "__" + itemsCode(items);
  const r = await emailLink(env, id, v.email, v.ref ? `MonCash payment: ${v.ref}` : `MonCash transaction: ${v.tx}`);
  if (!r.ok) return page("Imèl la pa ale", `<p>Imèl la pa t ka voye. Voye lyen sa a bay moun nan pa WhatsApp:</p><p style="word-break:break-all">${esc(r.link)}</p>`, 502);
  return page("Lòd la voye ✅", `<p>Lyen telechajman an voye bay <b>${esc(v.email)}</b>. Ou resevwa yon kopi tou.</p>`);
}

/* ---------- Stripe (debit / credit card) ---------- */
async function stripe(env, method, path, params) {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method,
    headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, ...(params ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
    body: params ? new URLSearchParams(params).toString() : undefined,
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Stripe ${path} failed (${res.status}) ${j.error && j.error.message ? j.error.message : ""}`);
  return j;
}
async function stripeStart(env, items) {
  const self = env.WORKER_URL || "https://kerv-pay.kimyondabeat.workers.dev";
  const c = catalog(env), lines = {};
  items.forEach((k, n) => {
    lines[`line_items[${n}][quantity]`] = "1";
    lines[`line_items[${n}][price_data][currency]`] = "usd";
    lines[`line_items[${n}][price_data][unit_amount]`] = String(Math.round(c[k].usd * 100));
    lines[`line_items[${n}][price_data][product_data][name]`] = c[k].name;
    lines[`line_items[${n}][price_data][product_data][description]`] = c[k].desc + " - digital download";
  });
  const s = await stripe(env, "POST", "checkout/sessions", {
    mode: "payment", ...lines,
    "metadata[items]": itemsCode(items),
    "payment_method_types[0]": "card",
    success_url: `${self}/stripe/return?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: env.SITE_URL || self,
  });
  return Response.redirect(s.url, 303);
}
async function stripeFinish(url, env) {
  const id = url.searchParams.get("session_id") || "";
  if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(id)) return page("Payment not found", `<p>Stripe did not send a payment number back.</p>${backLink(env)}`, 400);
  const s = await stripe(env, "GET", `checkout/sessions/${id}`);
  const items = codeItems(s.metadata && s.metadata.items).filter(k => catalog(env)[k]);
  const ok = items.length && s.payment_status === "paid" && s.currency === "usd" && Number(s.amount_total) >= Math.round(cartTotal(env, items, "usd") * 100);
  if (!ok) return page("Payment not completed", `<p>Stripe did not confirm this payment${s.payment_status ? ` (status: ${esc(s.payment_status)})` : ""}. You can try again.</p><p><a class="btn" href="/stripe?items=${itemsCode(items.length ? items : ["kerv"])}">Try again</a></p>${backLink(env)}`, 402);
  const ref = String(s.payment_intent || s.id);
  const email = (s.customer_details && s.customer_details.email) || "";
  return await deliver(env, "st-" + ref.replace(/^pi_/, ""), "Card payment", ref, email, items);
}

/* ---------- PayPal (PayPal balance or debit/credit card) ---------- */
function ppBase(env) { return env.PAYPAL_MODE === "live" ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com"; }
async function ppToken(env) {
  const res = await fetch(`${ppBase(env)}/v1/oauth2/token`, {
    method: "POST",
    headers: { Authorization: "Basic " + btoa(`${env.PAYPAL_CLIENT_ID}:${env.PAYPAL_CLIENT_SECRET}`), "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) {
    const id = env.PAYPAL_CLIENT_ID || "", sec = env.PAYPAL_CLIENT_SECRET || "";
    console.error(`PayPal auth ${res.status} ${j.error || ""} mode=${env.PAYPAL_MODE} idLen=${id.length} idStart=${id.slice(0, 4)} secLen=${sec.length} ws=${/\s/.test(id + sec)}`);
    throw new Error(`PayPal auth failed (${res.status})`);
  }
  return j.access_token;
}
async function paypalStart(env, card, items) {
  const c = catalog(env), total = money(cartTotal(env, items, "usd"));
  const tok = await ppToken(env);
  const self = env.WORKER_URL || "https://kerv-pay.kimyondabeat.workers.dev";
  const res = await fetch(`${ppBase(env)}/v2/checkout/orders`, {
    method: "POST",
    headers: { Authorization: `Bearer ${tok}`, "Content-Type": "application/json", "PayPal-Request-Id": crypto.randomUUID() },
    body: JSON.stringify({
      intent: "CAPTURE",
      purchase_units: [{
        reference_id: "KIMYONDABEAT", custom_id: itemsCode(items), description: cartNames(env, items) + " (digital download)",
        amount: { currency_code: "USD", value: total, breakdown: { item_total: { currency_code: "USD", value: total } } },
        items: items.map(k => ({ name: c[k].name, quantity: "1", category: "DIGITAL_GOODS", unit_amount: { currency_code: "USD", value: money(c[k].usd) } })),
      }],
      payment_source: { paypal: { experience_context: {
        brand_name: "KIMYONDABEAT", shipping_preference: "NO_SHIPPING", user_action: "PAY_NOW",
        landing_page: card ? "GUEST_CHECKOUT" : "LOGIN",
        return_url: `${self}/paypal/return`, cancel_url: env.SITE_URL || self,
      } } },
    }),
  });
  const j = await res.json().catch(() => ({}));
  const approve = (j.links || []).find(l => l.rel === "payer-action" || l.rel === "approve");
  if (!approve) throw new Error(`PayPal order failed (${res.status})`);
  return Response.redirect(approve.href, 302);
}
async function paypalFinish(url, env) {
  const orderId = url.searchParams.get("token");
  if (!orderId || !/^[A-Z0-9]+$/.test(orderId)) return page("Payment not found", `<p>PayPal did not send an order number back.</p>${backLink(env)}`, 400);
  const tok = await ppToken(env);
  let res = await fetch(`${ppBase(env)}/v2/checkout/orders/${orderId}/capture`, {
    method: "POST", headers: { Authorization: `Bearer ${tok}`, "Content-Type": "application/json", "PayPal-Request-Id": "cap-" + orderId },
  });
  let j = await res.json().catch(() => ({}));
  if (!res.ok && j.details && j.details.some(d => d.issue === "ORDER_ALREADY_CAPTURED")) {
    res = await fetch(`${ppBase(env)}/v2/checkout/orders/${orderId}`, { headers: { Authorization: `Bearer ${tok}` } });
    j = await res.json().catch(() => ({}));
  }
  const cap = j.purchase_units && j.purchase_units[0] && j.purchase_units[0].payments && j.purchase_units[0].payments.captures && j.purchase_units[0].payments.captures[0];
  const pu = j.purchase_units && j.purchase_units[0];
  const items = codeItems((cap && cap.custom_id) || (pu && pu.custom_id)).filter(k => catalog(env)[k]);
  const ok = items.length && j.status === "COMPLETED" && cap && cap.status === "COMPLETED" && cap.amount && cap.amount.currency_code === "USD" && Number(cap.amount.value) >= cartTotal(env, items, "usd") - 0.001;
  if (!ok) return page("Payment not completed", `<p>PayPal did not confirm this payment${cap && cap.status ? ` (status: ${esc(cap.status)})` : ""}. You can try again.</p><p><a class="btn" href="/paypal?items=${itemsCode(items.length ? items : ["kerv"])}">Try again</a></p>${backLink(env)}`, 402);
  const payerEmail = (j.payer && j.payer.email_address) || (j.payment_source && j.payment_source.paypal && j.payment_source.paypal.email_address) || "";
  return await deliver(env, "pp-" + cap.id, "PayPal transaction", cap.id, payerEmail, items);
}

// What a buyer can download (keys in the R2 bucket "kerv-files")
const DOWNLOADS = {
  win:   { file: "KERV_v1.0_Setup.exe",         label: "Windows installer",            note: "Windows 10 / 11 · VST3 + Standalone", type: "application/vnd.microsoft.portable-executable" },
  win2:  { file: "KERV_v1.0_Setup_NoAdmin.exe", label: "Windows installer (no admin)", note: "Use this one if the first installer shows an error", type: "application/vnd.microsoft.portable-executable" },
  mac:   { file: "KERV_v1.0_Mac.pkg",           label: "Mac installer",                note: "macOS 10.13+ · VST3 + AU + Standalone", type: "application/octet-stream" },
  all:   { file: "KERV_v1.0_Complete.zip",      label: "Everything (zip)",             note: "Windows + Mac + install guide", type: "application/zip" },
  newera: { file: "NEW_ERA_v1.0.kervx",         label: "NEW ERA expansion (.kervx)",   note: "In KERV: Editor → Expansions → IMPORT", type: "application/octet-stream" },
  industry: { file: "INDUSTRY_v1.0.zip",        label: "INDUSTRY drum kit (zip)",     note: "90 sounds · WAV 24-bit", type: "application/zip" },
  obsession: { file: "OBSESSION_v1.0.zip",       label: "OBSESSION drum kit (zip)",    note: "93 sounds · WAV", type: "application/zip" },
  djazz:  { file: "DJAZZ_v1.0.zip",             label: "DJAZZ drum loop kit (zip)",   note: "15 loops + stems · WAV 48 kHz", type: "application/zip" },
};
// what a download id gives: "pp-8AB12__kerv_newera" -> ["kerv","newera"]; ids from before the shop -> ["kerv"]
function idItems(id) { const i = id.indexOf("__"); return i < 0 ? ["kerv"] : codeItems(id.slice(i + 2)); }

async function download(url, env, req) {
  const t = url.searchParams.get("t") || "";
  const [txId, exp, sig] = t.split(".");
  if (!txId || !exp || !sig || (exp !== "0" && Date.now() > Number(exp)) || sig !== (await sign(env, `${txId}.${exp}`))) {
    return page("Link expired", `<p>This download link is not valid any more. Contact me on WhatsApp with your MonCash transaction number for a new one.</p>${backLink(env)}`, 403);
  }

  const c = catalog(env), items = idItems(txId).filter(k => c[k]);
  const allowed = items.flatMap(k => c[k].files);
  const which = url.searchParams.get("f");
  if (!which || !allowed.includes(which) || !DOWNLOADS[which]) {
    const q = encodeURIComponent(t);
    const btn = (k, main) => `<p style="margin:14px 0 4px"><a class="btn" ${main ? "" : 'style="background:#2A2438;border:1px solid #8B5CF6"'} href="/download?t=${q}&f=${k}">${esc(DOWNLOADS[k].label)}</a></p><p class="small" style="margin:0">${esc(DOWNLOADS[k].note)}</p>`;
    const block = k => k === "kerv"
      ? `<h2 style="margin:22px 0 4px;font-size:19px">${esc(c.kerv.name)}</h2><p class="small" style="margin:0">Choose your computer:</p>
         ${btn("win", true)}${btn("mac", true)}<div style="margin-top:14px;border-top:1px solid #37314A">${btn("win2", false)}${btn("all", false)}</div>`
      : `<h2 style="margin:22px 0 4px;font-size:19px">${esc(c[k].name)}</h2>${c[k].files.map(f => btn(f, true)).join("")}`;
    return page("Your downloads", `<p>Thank you for your order!</p>${items.map(block).join("")}
      <p class="small" style="margin-top:22px">Keep this link: it works any time, on any computer.</p>${backLink(env)}`);
  }

  const d = DOWNLOADS[which];
  if (env.FILES) {
    const ranged = req.headers.has("range");
    const obj = await env.FILES.get(d.file, ranged ? { range: req.headers } : undefined);
    if (obj) {
      const headers = new Headers({ "Content-Type": d.type, "Content-Disposition": `attachment; filename="${d.file}"`,
                                    "Accept-Ranges": "bytes", "Cache-Control": "private, no-store" });
      if (ranged && obj.range && obj.range.offset !== undefined) {
        const start = obj.range.offset, end = start + (obj.range.length ?? obj.size - start) - 1;
        headers.set("Content-Range", `bytes ${start}-${end}/${obj.size}`);
        headers.set("Content-Length", String(end - start + 1));
        return new Response(obj.body, { status: 206, headers });
      }
      headers.set("Content-Length", String(obj.size));
      return new Response(obj.body, { headers });
    }
    console.error("R2 object missing", d.file);
  }
  if (env.DOWNLOAD_URL) return Response.redirect(env.DOWNLOAD_URL.replace(/[^/]+$/, d.file), 302);
  throw new Error("No download configured");
}

async function sign(env, msg) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.SIGNING_KEY), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(msg));
  return btoa(String.fromCharCode(...new Uint8Array(mac))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function backLink(env) { return env.SITE_URL ? `<p><a href="${esc(env.SITE_URL)}">← Back to the shop</a></p>` : ""; }
function page(title, body, status = 200) {
  return new Response(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · KIMYONDABEAT</title>
<style>body{margin:0;background:#09090D;color:#fff;font:16px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif;display:grid;place-items:center;min-height:100vh;padding:20px}
main{max-width:520px;width:100%;background:#15131D;border:1px solid #37314A;border-radius:18px;padding:28px}h1{margin:0 0 12px;font-size:26px;color:#C4A5FF}
a{color:#C4A5FF}.btn{display:inline-block;background:#8B5CF6;color:#fff;text-decoration:none;border-radius:999px;padding:12px 24px;font-weight:600}.small{color:#A1A1AA;font-size:14px}
.f{display:flex;flex-direction:column;gap:10px;margin:20px 0}.f label{font-weight:600}.f input{font:16px system-ui,sans-serif;padding:12px 14px;border-radius:12px;border:1px solid #37314A;background:#09090D;color:#fff}.f button{border:0;cursor:pointer;font:600 16px system-ui,sans-serif}.f input[type=file]{padding:10px;color:#C9C3DA}.f input[type=file]::file-selector-button{margin-right:12px;border:0;border-radius:999px;padding:9px 16px;background:#2A2438;color:#fff;font:600 14px system-ui,sans-serif;cursor:pointer}</style>
</head><body><main><h1>${esc(title)}</h1>${body}</main></body></html>`, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}
