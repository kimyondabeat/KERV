// KERV checkout with MonCash (Cloudflare Worker)
// Routes:
//   GET /pay                     -> creates a MonCash payment and sends the buyer to MonCash
//   GET /api/moncash/return      -> MonCash sends the buyer back here; we verify the payment
//   GET /download?t=...          -> signed, time-limited download of KERV
//   GET /thank-you               -> simple thank-you page
//   GET /paypal                  -> creates a PayPal order (PayPal account or card) and sends the buyer to PayPal
//   GET /paypal/return           -> PayPal sends the buyer back here; we capture and verify the payment
// Secrets (wrangler secret put ...): MONCASH_CLIENT_ID, MONCASH_CLIENT_SECRET, PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, SIGNING_KEY
// Vars (wrangler.toml): MONCASH_MODE / PAYPAL_MODE ("sandbox" | "live"), PRICE_HTG, PRICE_USD, SITE_URL, DOWNLOAD_URL
// Optional bindings: ORDERS (KV, limits re-use of a payment), FILES (R2 bucket holding the zip)

const HOSTS = {
  sandbox: { api: "https://sandbox.moncashbutton.digicelgroup.com/Api", gateway: "https://sandbox.moncashbutton.digicelgroup.com/Moncash-middleware" },
  live:    { api: "https://moncashbutton.digicelgroup.com/Api",         gateway: "https://moncashbutton.digicelgroup.com/Moncash-middleware" },
};
const FILE_NAME = "KERV_v1.0_Complete.zip";
const LINK_HOURS = 24;     // a download link works for 24 hours
const MAX_CLAIMS = 5;      // one payment can open the download page this many times (needs ORDERS KV)

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    try {
      if (url.pathname === "/pay") return await startPayment(env);
      if (url.pathname === "/api/moncash/return") return await finishPayment(url, req, env);
      if (url.pathname === "/paypal") return await paypalStart(env);
      if (url.pathname === "/paypal/return") return await paypalFinish(url, env);
      if (url.pathname === "/download") return await download(url, env);
      if (url.pathname === "/thank-you") return page("Thank you", `<p>Thank you for buying KERV. If you paid, your download page opens right after MonCash confirms the payment.</p>${backLink(env)}`);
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

async function startPayment(env) {
  const orderId = "KERV-" + Date.now() + "-" + crypto.getRandomValues(new Uint32Array(1))[0].toString(36);
  const r = await api(env, "CreatePayment", { amount: Number(env.PRICE_HTG), orderId });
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
  const paid = String(p.message || "").toLowerCase() === "successful" && Number(p.cost) >= Number(env.PRICE_HTG);
  if (!paid) {
    return page("Payment not completed", `<p>MonCash did not confirm this payment${p.message ? ` (status: ${esc(p.message)})` : ""}. Nothing was charged for KERV. You can try again.</p><p><a class="btn" href="/pay">Try again</a></p>${backLink(env)}`, 402);
  }

  const txId = String(p.transaction_id || tx || p.reference);
  return await deliver(env, "mc-" + txId, "MonCash transaction", txId);
}

async function deliver(env, key, label, shownId) {
  if (env.ORDERS) {
    const n = Number((await env.ORDERS.get(key)) || 0);
    if (n >= MAX_CLAIMS) return page("Link already used", `<p>This payment was already used to download KERV. Contact me on WhatsApp if you need a new link.</p>${backLink(env)}`, 403);
    await env.ORDERS.put(key, String(n + 1), { metadata: { at: new Date().toISOString() } });
  }
  const exp = Date.now() + LINK_HOURS * 3600 * 1000;
  const id = key.replace(/[^\w-]/g, "");
  const sig = await sign(env, `${id}.${exp}`);
  const link = `/download?t=${encodeURIComponent(`${id}.${exp}.${sig}`)}`;
  return page("Payment confirmed – PAID", `
    <p><b>Thank you!</b> Your payment for KERV is confirmed.</p>
    <p>${label}: <b>${esc(shownId)}</b></p>
    <p><a class="btn" href="${link}">Download KERV</a></p>
    <p class="small">This link works for ${LINK_HOURS} hours. Keep your ${label.toLowerCase()} number in case you need help.</p>
    ${backLink(env)}`);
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
async function paypalStart(env) {
  const tok = await ppToken(env);
  const self = env.WORKER_URL || "https://kerv-pay.kimyondabeat.workers.dev";
  const res = await fetch(`${ppBase(env)}/v2/checkout/orders`, {
    method: "POST",
    headers: { Authorization: `Bearer ${tok}`, "Content-Type": "application/json", "PayPal-Request-Id": crypto.randomUUID() },
    body: JSON.stringify({
      intent: "CAPTURE",
      purchase_units: [{ reference_id: "KERV", description: "KERV - Kompa Drum Engine v1.0 (digital download)", amount: { currency_code: "USD", value: String(env.PRICE_USD) } }],
      payment_source: { paypal: { experience_context: {
        brand_name: "KIMYONDABEAT", shipping_preference: "NO_SHIPPING", user_action: "PAY_NOW",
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
  const ok = j.status === "COMPLETED" && cap && cap.status === "COMPLETED" && cap.amount && cap.amount.currency_code === "USD" && Number(cap.amount.value) >= Number(env.PRICE_USD);
  if (!ok) return page("Payment not completed", `<p>PayPal did not confirm this payment${cap && cap.status ? ` (status: ${esc(cap.status)})` : ""}. You can try again.</p><p><a class="btn" href="/paypal">Try again</a></p>${backLink(env)}`, 402);
  return await deliver(env, "pp-" + cap.id, "PayPal transaction", cap.id);
}

async function download(url, env) {
  const t = url.searchParams.get("t") || "";
  const [txId, exp, sig] = t.split(".");
  if (!txId || !exp || !sig || Date.now() > Number(exp) || sig !== (await sign(env, `${txId}.${exp}`))) {
    return page("Link expired", `<p>This download link is not valid any more. Contact me on WhatsApp with your MonCash transaction number for a new one.</p>${backLink(env)}`, 403);
  }
  if (env.FILES) {
    const obj = await env.FILES.get(FILE_NAME);
    if (obj) return new Response(obj.body, { headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${FILE_NAME}"` } });
  }
  if (env.DOWNLOAD_URL) return Response.redirect(env.DOWNLOAD_URL, 302);
  throw new Error("No download configured");
}

async function sign(env, msg) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.SIGNING_KEY), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(msg));
  return btoa(String.fromCharCode(...new Uint8Array(mac))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function backLink(env) { return env.SITE_URL ? `<p><a href="${esc(env.SITE_URL)}">← Back to KERV</a></p>` : ""; }
function page(title, body, status = 200) {
  return new Response(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · KERV</title>
<style>body{margin:0;background:#09090D;color:#fff;font:16px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif;display:grid;place-items:center;min-height:100vh;padding:20px}
main{max-width:520px;width:100%;background:#15131D;border:1px solid #37314A;border-radius:18px;padding:28px}h1{margin:0 0 12px;font-size:26px;color:#C4A5FF}
a{color:#C4A5FF}.btn{display:inline-block;background:#8B5CF6;color:#fff;text-decoration:none;border-radius:999px;padding:12px 24px;font-weight:600}.small{color:#A1A1AA;font-size:14px}</style>
</head><body><main><h1>${esc(title)}</h1>${body}</main></body></html>`, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}
