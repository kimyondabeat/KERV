// KERV checkout with MonCash (Cloudflare Worker)
// Routes:
//   GET /pay                     -> creates a MonCash payment and sends the buyer to MonCash
//   GET /api/moncash/return      -> MonCash sends the buyer back here; we verify the payment
//   GET /download?t=...          -> signed, time-limited download of KERV
//   GET /thank-you               -> simple thank-you page
// Secrets (wrangler secret put ...): MONCASH_CLIENT_ID, MONCASH_CLIENT_SECRET, SIGNING_KEY
// Vars (wrangler.toml): MONCASH_MODE ("sandbox" | "live"), PRICE_HTG, SITE_URL, DOWNLOAD_URL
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
  if (env.ORDERS) {
    const n = Number((await env.ORDERS.get(txId)) || 0);
    if (n >= MAX_CLAIMS) return page("Link already used", `<p>This payment was already used to download KERV. Contact me on WhatsApp if you need a new link.</p>${backLink(env)}`, 403);
    await env.ORDERS.put(txId, String(n + 1), { metadata: { order: p.reference, payer: p.payer, cost: p.cost, at: new Date().toISOString() } });
  }

  const exp = Date.now() + LINK_HOURS * 3600 * 1000;
  const sig = await sign(env, `${txId}.${exp}`);
  const link = `/download?t=${encodeURIComponent(`${txId}.${exp}.${sig}`)}`;
  return page("Payment confirmed – PAID", `
    <p><b>Thank you!</b> MonCash confirmed your payment for KERV.</p>
    <p>MonCash transaction: <b>${esc(txId)}</b></p>
    <p><a class="btn" href="${link}">Download KERV</a></p>
    <p class="small">This link works for ${LINK_HOURS} hours. Keep your MonCash transaction number in case you need help.</p>
    ${backLink(env)}`);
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
