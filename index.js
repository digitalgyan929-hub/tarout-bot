const express = require("express");
const app = express();
app.use(express.json());

const VERIFY_TOKEN = process.env.VERIFY_TOKEN || "tarout_bot_2026";
const WA_TOKEN = process.env.WA_TOKEN || "";
const PHONE_NUMBER_ID = process.env.PHONE_NUMBER_ID || "1186457407893033";

app.get("/", (req, res) => res.send("Tarout bot is running"));

// Meta calls this once to verify your Callback URL
app.get("/webhook", (req, res) => {
  if (req.query["hub.mode"] === "subscribe" &&
      req.query["hub.verify_token"] === VERIFY_TOKEN) {
    return res.status(200).send(req.query["hub.challenge"]);
  }
  res.sendStatus(403);
});

// Meta sends incoming messages here
app.post("/webhook", async (req, res) => {
  res.sendStatus(200);
  console.log(JSON.stringify(req.body, null, 2));
  try {
    const msg = req.body.entry?.[0]?.changes?.[0]?.value?.messages?.[0];
    if (msg && WA_TOKEN) {
      await fetch(`https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/messages`, {
        method: "POST",
        headers: { "Authorization": `Bearer ${WA_TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: msg.from,
          type: "text",
          text: { body: "Hi! Thanks for messaging Tarout. We will reply shortly." }
        })
      });
    }
  } catch (e) { console.error(e); }
});

app.listen(process.env.PORT || 3000);
