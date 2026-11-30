// TarOut WhatsApp sales bot v2 (Meta WhatsApp Cloud API, no third-party platform)
// Flow: greeting -> pick format -> pick pack -> name -> address + pincode -> payment link
// Needs Node 18+. Secrets come from environment variables, never typed in this file.

const express = require("express");
const app = express();
app.use(express.json());

const VERIFY_TOKEN = process.env.VERIFY_TOKEN;       // any secret word you choose
const WA_TOKEN = process.env.WHATSAPP_TOKEN;         // permanent System User token
const PHONE_NUMBER_ID = process.env.PHONE_NUMBER_ID; // Phone number ID of +91 98854 24838
const GRAPH = "https://graph.facebook.com/v21.0";

// ===================== EDIT THIS SECTION =====================
const SITE = "https://tarout.in";
const DISCOUNT_CODE = ""; // optional, e.g. "WELCOME10" (must exist in Shopify). Leave "" for none.

// Shopify variant IDs: Products > open product > click a variant > number at end of the page address
const VARIANTS = {
  syrup:  { kickstart: "PASTE_ID", ritual: "PASTE_ID", lifestyle: "PASTE_ID" },
  bags:   { kickstart: "PASTE_ID", ritual: "PASTE_ID", lifestyle: "PASTE_ID" },
  powder: { kickstart: "PASTE_ID", ritual: "PASTE_ID", lifestyle: "PASTE_ID" },
};

const FORMATS = {
  syrup:  { name: "Herbal Syrup",      note: "200 ml bottle" },
  bags:   { name: "Herbal Tea Bags",   note: "20 tea bags per pack" },
  powder: { name: "Herbal Tea Powder", note: "100 g pack" },
};

const PACKS = {
  kickstart: { name: "Kickstart", qty: "1 pack",  price: 399,  title: "Kickstart ₹399" },
  ritual:    { name: "Ritual",    qty: "3 packs", price: 1050, save: 147, title: "Ritual ₹1,050" },
  lifestyle: { name: "Lifestyle", qty: "5 packs", price: 1650, save: 345, title: "Lifestyle ₹1,650" },
};

const DELIVERY_HYD = "Hyderabad: 1-3 working days.";
const DELIVERY_OTHER = "Other cities: [ADD YOUR DELIVERY TIME].";

const TEXT = {
  welcome: "Hi! Welcome to TarOut 🌿\nAyurvedic herbal tea and syrup, made in India. How can we help you today?",
  ingredients:
    "Ingredients differ by product and format, so please check the composition and directions printed on your pack.\n" +
    "Some tea formulations list green tea, which contains caffeine.\n" +
    "If you have a health condition, are pregnant or take medication, please consult a qualified healthcare professional before use.",
  delivery:
    "Orders are processed within 24 hours.\n" + DELIVERY_HYD + "\n" + DELIVERY_OTHER + "\n" +
    "For order status, please send your order number and our team will check it for you.",
  payment:
    "Checkout is prepaid: UPI, all major cards and wallets.\nCash on Delivery is not available at the moment.",
  returns:
    "[ADD A SHORT SUMMARY OF YOUR RETURN / REFUND RULES]\n" + SITE + "/policies/refund-policy",
  human:
    "Sure, our team will reply here as soon as possible. [ADD YOUR HOURS, e.g. Mon-Sat 10 am-7 pm]",
  fallback: "Sorry, I didn't understand that. Please choose an option below, or type MENU.",
};

// Typed words -> answer. First match wins.
const KEYWORDS = [
  ["human", /human|agent|person|call me|talk|complaint|support|problem|issue/],
  ["returns", /return|refund|replace|cancel|damage|wrong/],
  ["payment", /cod|cash|payment|pay\b|upi|card/],
  ["delivery", /deliver|shipping|ship|dispatch|track|courier|where is|status/],
  ["ingredients", /ingredient|herb|caffeine|sugar|how to|how do|use|dose|directions|safe|pregnan/],
  ["shop", /price|cost|\brate\b|buy|order|syrup|\btea\b|powder|\bbags?\b|\bpacks?\b|offer|purchase/],
  ["welcome", /^(hi|hii|hello|hey|hlo|menu|start|namaste)\b/],
];
// ===================== END OF EDIT SECTION =====================

const HUMAN_MUTE_MS = 12 * 60 * 60 * 1000;   // bot stays quiet 12h after "Talk to us"
const SESSION_MS = 24 * 60 * 60 * 1000;      // forget an unfinished order after 24h
const mutedUntil = new Map(); // phone -> timestamp
const sessions = new Map();   // phone -> { step, format, pack, name, updated }
const seen = new Set();       // message ids already handled

// ---------- sending ----------
async function send(to, payload) {
  const res = await fetch(`${GRAPH}/${PHONE_NUMBER_ID}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${WA_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to, ...payload }),
  });
  if (!res.ok) console.error("Send failed:", res.status, await res.text());
}
const sendText = (to, body) => send(to, { type: "text", text: { body, preview_url: true } });

const sendButtons = (to, body, buttons) =>
  send(to, {
    type: "interactive",
    interactive: {
      type: "button",
      body: { text: body },
      action: { buttons: buttons.map((b) => ({ type: "reply", reply: { id: b.id, title: b.title } })) },
    },
  });

const sendList = (to, body, buttonLabel, rows) =>
  send(to, {
    type: "interactive",
    interactive: {
      type: "list",
      body: { text: body },
      action: { button: buttonLabel, sections: [{ title: "Options", rows }] },
    },
  });

const sendWelcome = (to, intro = TEXT.welcome) =>
  sendButtons(to, intro, [
    { id: "shop", title: "Shop now" },
    { id: "ingredients", title: "Ingredients" },
    { id: "human", title: "Talk to us" },
  ]);

const sendNextSteps = (to) =>
  sendButtons(to, "Would you like to order?", [
    { id: "shop", title: "Shop now" },
    { id: "human", title: "Talk to us" },
  ]);

const sendFormats = (to) =>
  sendList(to, "Which format would you like?", "Choose format",
    Object.entries(FORMATS).map(([key, f]) => ({ id: "fmt_" + key, title: f.name, description: f.note })));

const sendPacks = (to, format) =>
  sendButtons(
    to,
    `${FORMATS[format].name}: choose a pack\n` +
      `• Kickstart: 1 pack, ₹399\n` +
      `• Ritual: 3 packs, ₹1,050 (save ₹${PACKS.ritual.save}), most popular\n` +
      `• Lifestyle: 5 packs, ₹1,650 (save ₹${PACKS.lifestyle.save})`,
    Object.entries(PACKS).map(([key, p]) => ({ id: "pack_" + key, title: p.title }))
  );

// ---------- helpers ----------
function session(from) {
  let s = sessions.get(from);
  if (!s || Date.now() - s.updated > SESSION_MS) s = { step: "menu" };
  s.updated = Date.now();
  sessions.set(from, s);
  return s;
}
const reset = (from) => sessions.set(from, { step: "menu", updated: Date.now() });

function cartLink(s, from, address, pin) {
  const vid = VARIANTS[s.format]?.[s.pack];
  if (!/^\d+$/.test(String(vid))) return `${SITE}/collections/all`; // IDs not filled in yet
  const parts = s.name.trim().split(/\s+/);
  const p = new URLSearchParams();
  p.set("checkout[shipping_address][first_name]", parts[0]);
  if (parts.length > 1) p.set("checkout[shipping_address][last_name]", parts.slice(1).join(" "));
  p.set("checkout[shipping_address][address1]", address.slice(0, 200));
  p.set("checkout[shipping_address][zip]", pin);
  p.set("checkout[shipping_address][country]", "India");
  p.set("checkout[shipping_address][phone]", "+" + from);
  if (DISCOUNT_CODE) p.set("discount", DISCOUNT_CODE);
  p.set("utm_source", "whatsapp");
  p.set("utm_medium", "bot");
  return `${SITE}/cart/${vid}:1?${p.toString()}`;
}

async function finishOrder(from, s, address, pin) {
  const f = FORMATS[s.format], pk = PACKS[s.pack];
  const delivery = /^500/.test(pin) ? DELIVERY_HYD : "Delivery time for your pincode: " + DELIVERY_OTHER.replace("Other cities: ", "");
  const link = cartLink(s, from, address, pin);
  console.log("ORDER", from, s.format, s.pack, s.name, pin, address);
  await sendText(
    from,
    `Order summary\n• ${f.name}, ${pk.name} (${pk.qty})\n• Total: ₹${pk.price.toLocaleString("en-IN")}\n` +
      `• Deliver to: ${s.name}, pincode ${pin}\n\n` +
      `Tap to review your address and pay by UPI, card or wallet:\n${link}\n\n` +
      `Prepaid only, no Cash on Delivery. Dispatch within 24 hours. ${delivery}`
  );
  await sendText(from, "Once you've paid, you'll get an order confirmation. Type MENU anytime to see options again.");
  reset(from);
}

// ---------- conversation ----------
async function handle(from, id, text) {
  const s = session(from);
  const t = (text || "").toLowerCase().trim();

  // Typed answers while filling in the order form
  if ((s.step === "ask_name" || s.step === "ask_address") && !id) {
    if (/^(menu|cancel|stop|hi|hello)$/.test(t)) { reset(from); return sendWelcome(from); }
    if (s.step === "ask_name") {
      s.name = text.trim().slice(0, 60);
      s.step = "ask_address";
      return sendText(from, `Thanks ${s.name.split(/\s+/)[0]}! Please send your full delivery address with the 6-digit pincode (house no, street, area, city).`);
    }
    const pin = (text.match(/\b\d{6}\b/) || [])[0];
    if (!pin) return sendText(from, "I couldn't find a 6-digit pincode. Please send the full address again, including the pincode.");
    return finishOrder(from, s, text.trim(), pin);
  }

  // Button and list taps
  if (id === "shop") { s.step = "pick_format"; return sendFormats(from); }
  if (id && id.startsWith("fmt_") && FORMATS[id.slice(4)]) {
    s.format = id.slice(4); s.step = "pick_pack"; return sendPacks(from, s.format);
  }
  if (id && id.startsWith("pack_") && PACKS[id.slice(5)] && s.format) {
    s.pack = id.slice(5); s.step = "ask_name";
    return sendText(from, `${FORMATS[s.format].name}, ${PACKS[s.pack].name} pack selected. Please send your full name for the order.`);
  }
  if (id === "ingredients") { await sendText(from, TEXT.ingredients); return sendNextSteps(from); }
  if (id === "human") return talkToHuman(from);

  // Typed keywords
  const key = (KEYWORDS.find(([, re]) => re.test(t)) || [])[0];
  if (key === "human") return talkToHuman(from);
  if (key === "shop") { s.step = "pick_format"; return sendFormats(from); }
  if (key === "welcome") return sendWelcome(from);
  if (key && TEXT[key]) { await sendText(from, TEXT[key]); return sendNextSteps(from); }

  return sendWelcome(from, TEXT.fallback);
}

async function talkToHuman(from) {
  mutedUntil.set(from, Date.now() + HUMAN_MUTE_MS);
  reset(from);
  return sendText(from, TEXT.human);
}

// ---------- webhook ----------
app.get("/webhook", (req, res) => {
  if (req.query["hub.mode"] === "subscribe" && req.query["hub.verify_token"] === VERIFY_TOKEN) {
    return res.status(200).send(req.query["hub.challenge"]);
  }
  res.sendStatus(403);
});

app.post("/webhook", (req, res) => {
  res.sendStatus(200); // reply to Meta immediately, then process
  try {
    const changes = (req.body.entry || []).flatMap((e) => e.changes || []);
    for (const change of changes) {
      // Staff replied from the WhatsApp Business app: keep the bot quiet in that chat
      for (const echo of change.value?.message_echoes || []) {
        if (echo.to) mutedUntil.set(echo.to, Date.now() + HUMAN_MUTE_MS);
      }
      for (const msg of change.value?.messages || []) {
        if (seen.has(msg.id)) continue;
        seen.add(msg.id);
        if (seen.size > 5000) seen.clear();

        const from = msg.from;
        let id = null, text = "";
        if (msg.type === "interactive") {
          id = msg.interactive?.list_reply?.id || msg.interactive?.button_reply?.id || null;
        } else if (msg.type === "text") {
          text = msg.text.body;
        }
        console.log("IN", from, msg.type, id || text);
        if (mutedUntil.get(from) > Date.now()) continue; // a person is handling this chat
        handle(from, id, text).catch((e) => console.error(e));
      }
    }
  } catch (e) {
    console.error(e);
  }
});

app.get("/", (_req, res) => res.send("TarOut WhatsApp sales bot is running"));
app.listen(process.env.PORT || 3000, () => console.log("Bot listening"));
