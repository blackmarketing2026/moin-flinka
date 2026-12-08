const { createHash, timingSafeEqual } = require("node:crypto");
const stripe = require("./_lib/stripe-client");
const { acceptingOrders } = require("../order-availability.json");

const tokenHash = Buffer.from("58d3a1f5a25af729c10e54ed6487522245c48ad5ca687f6e8f110ea95a2a7f06", "hex");
const tokenExpiresAt = 1796720777000;

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const authorization = req.headers.authorization || "";
  const supplied = createHash("sha256").update(authorization).digest();
  if (req.method !== "POST" || acceptingOrders || Date.now() >= tokenExpiresAt || !timingSafeEqual(supplied, tokenHash)) {
    return res.status(404).end();
  }

  const candidates = [];
  let expired = 0;
  let failed = 0;
  try {
    const origin = new URL(process.env.SITE_URL || "https://www.moin-flinka.de").origin;
    for await (const session of stripe.checkout.sessions.list({ status: "open", limit: 100 })) {
      const returnUrl = session.return_url || session.success_url || "";
      const belongsToShop = returnUrl.startsWith(`${origin}/dankesseite-stripe?`);
      if (session.mode === "payment" && session.metadata?.plateType && belongsToShop) candidates.push(session.id);
    }

    for (const id of candidates) {
      try {
        await stripe.checkout.sessions.expire(id);
        expired++;
      } catch {
        const session = await stripe.checkout.sessions.retrieve(id);
        if (session.status === "expired") expired++;
        else failed++;
      }
    }

    return res.status(failed ? 409 : 200).json({ open: candidates.length, expired, failed });
  } catch {
    return res.status(502).json({ open: candidates.length, expired, failed, error: "Stripe-Abfrage fehlgeschlagen." });
  }
};
