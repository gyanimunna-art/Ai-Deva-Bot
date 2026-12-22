import type { BotConfigPayload } from '../types/bot.ts';

function toPythonLiteral(value: unknown): string {
  return JSON.stringify(value, null, 2)
    .replace(/\btrue\b/g, 'True')
    .replace(/\bfalse\b/g, 'False')
    .replace(/\bnull\b/g, 'None');
}

export function generatePythonBotCode(config: BotConfigPayload): string {
  const activePlans = config.plans
    .filter((p) => p.active)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const activeDoubts = config.doubts.filter((d) => d.active);

  const payload = {
    bot_name: config.profile.botName,
    product_name: config.profile.productName,
    welcome_message: config.profile.welcomeMessage,
    reply_language: config.profile.replyLanguage,
    owner_persona: config.profile.ownerPersona,
    discount_policy: config.profile.discountPolicy,
    upi_id: config.profile.upiId,
    payment_instructions: config.profile.paymentInstructions,
    app_download_url: config.profile.appDownloadUrl,
    app_delivery_message: config.profile.appDeliveryMessage,
    owner_handle: config.profile.ownerTelegramHandle,
    guardrails: config.profile.guardrails,
    training_notes: config.profile.trainingNotes,
    plans: activePlans.map((p) => ({
      title: p.title,
      target: p.targetAudience,
      duration: p.duration,
      price_inr: p.priceInr,
      features: p.features,
    })),
    doubts: activeDoubts.map((d) => ({
      question: d.question,
      answer: d.answer,
    })),
  };

  return `"""
${config.profile.botName} — Human-Style AI Telegram Seller Bot (Python)
Zero robotic menus! Talks like you, sends QR scanner + exact-amount Pay Now button when plan is picked,
includes built-in /health & /pay/upi HTTP server for 24/7 Render/Railway/Koyeb hosting,
forwards payment screenshots + UTR to you for approval, and auto-delivers your app.

Install:
  pip install pyTelegramBotAPI google-genai python-dotenv

Run:
  export TELEGRAM_BOT_TOKEN="your_botfather_token"
  export GEMINI_API_KEY="your_gemini_api_key"
  export OWNER_TELEGRAM_CHAT_ID="your_numeric_telegram_id"
  export PUBLIC_BASE_URL="https://your-service.onrender.com"  # auto-detected on Render/Railway
  python predictor_bot.py
"""

import html
import json
import os
import re
import threading
import time
import urllib.parse
from collections import defaultdict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import telebot
from telebot.types import InlineKeyboardMarkup, InlineKeyboardButton
from google import genai
from google.genai import types

TELEGRAM_BOT_TOKEN = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
_NUMBERED_GEMINI_KEYS = [
    v.strip()
    for k, v in sorted(os.environ.items(), key=lambda kv: kv[0])
    if re.fullmatch(r"GEMINI(?:_API)?_KEYS?(?:[_\\s-]?[A-Z0-9]+)?", k, re.I)
    and not re.search(r"(?:_URL|_MODEL|_MODELS|_NAME|_COUNT|_ENABLED|_DIR|_PATH|_TIMEOUT|_HOST)$", k, re.I)
    and v.strip()
]
GEMINI_KEYS = [
    k.strip()
    for k in re.split(
        r"[,\\n;\\s]+",
        ",".join(filter(None, [os.environ.get("GEMINI_API_KEY", ""), os.environ.get("GEMINI_API_KEYS", ""), *_NUMBERED_GEMINI_KEYS])),
    )
    if len(k.strip()) >= 15 and k.strip() != "MY_GEMINI_API_KEY"
]
GEMINI_KEYS = list(dict.fromkeys(GEMINI_KEYS))
OWNER_CHAT_ID = int(os.environ.get("OWNER_TELEGRAM_CHAT_ID", "0").strip() or "0")
SCANNER_IMAGE_PATH = os.environ.get("SCANNER_IMAGE_PATH", "scanner.png")
PORT = int(os.environ.get("PORT", "8080"))

if not TELEGRAM_BOT_TOKEN:
    raise RuntimeError("Please set TELEGRAM_BOT_TOKEN environment variable.")
if not GEMINI_KEYS:
    raise RuntimeError("Please set GEMINI_API_KEY (or comma-separated GEMINI_API_KEYS) environment variable.")

BOT_CONFIG = ${toPythonLiteral(payload)}

bot = telebot.TeleBot(TELEGRAM_BOT_TOKEN, parse_mode=None)
ai_clients = {k: genai.Client(api_key=k, http_options=types.HttpOptions(timeout=10_000)) for k in GEMINI_KEYS}
TEXT_MODEL_TIERS = ("gemini-4-hydrogen", "gemini-helium", "gemini-3.5-flash-lite")
key_model_cooldown_until = defaultdict(float)
key_auth_cooldown_until = defaultdict(float)
key_rr_index = 0
chat_memory = defaultdict(list)
selected_plan_by_chat = {}
pending_payments = {}
awaiting_utr_by_chat = {}
approved_chat_ids = set()


def parse_retry_cooldown_secs(err_s: str) -> float:
    m = re.search(r"retry\\s+(?:in|after)\\s+(?:(\\d+)\\s*h)?\\s*(?:(\\d+)\\s*m)?\\s*(?:(\\d+(?:\\.\\d+)?)\\s*s)?", err_s, re.I)
    if m and (m.group(1) or m.group(2) or m.group(3)):
        total = int(m.group(1) or 0) * 3600 + int(m.group(2) or 0) * 60 + float(m.group(3) or 0)
        if total > 0:
            return min(max(total + 5.0, 60.0), 3600.0)
    if re.search(r"per\\s*day|daily|limit:\\s*(?:500|250|200|100|50|20)\\b", err_s, re.I):
        return 2700.0
    return 180.0


def get_public_base_url() -> str:
    raw = (
        os.environ.get("PUBLIC_BASE_URL", "")
        or os.environ.get("RENDER_EXTERNAL_URL", "")
        or os.environ.get("RAILWAY_PUBLIC_DOMAIN", "")
        or os.environ.get("KOYEB_PUBLIC_DOMAIN", "")
    ).strip().rstrip("/")
    if raw and not raw.startswith("http"):
        raw = f"https://{raw}"
    return raw


def format_inr(amount: float) -> str:
    return f"₹{int(round(amount)):,}"


def resolve_plan_for_payment(chat_id: int, picked_plan: str, user_text: str, reply_text: str):
    plans = BOT_CONFIG.get("plans", [])
    if not plans:
        return None
    candidates = [picked_plan, user_text, selected_plan_by_chat.get(chat_id, ""), reply_text]
    for cand in candidates:
        low = (cand or "").strip().lower()
        if not low:
            continue
        for p in plans:
            if p["title"].lower() == low or p["title"].lower() in low:
                return p
        for p in plans:
            price = int(round(p["price_inr"]))
            if re.search(rf"(?:₹|rs\\.?|inr|\\b){price}\\b", low):
                return p
    return plans[0] if len(plans) == 1 else None


def build_pay_now_info(plan_title: str, amount_inr: float):
    upi_id = (BOT_CONFIG.get("upi_id") or "").strip()
    base_url = get_public_base_url()
    if not upi_id or not base_url or "@" not in upi_id:
        return None
    clean_amt = int(round(amount_inr)) if amount_inr > 0 else 0
    note = f"{BOT_CONFIG['product_name']} - {plan_title}" if plan_title else BOT_CONFIG["product_name"]
    params = {"pa": upi_id, "pn": BOT_CONFIG["product_name"][:40], "tn": note[:80]}
    if clean_amt > 0:
        params["am"] = str(clean_amt)
    query = urllib.parse.urlencode(params)
    label = f"Pay Now ({format_inr(clean_amt)})" if clean_amt > 0 else "Pay Now via UPI"
    return {"label": label, "url": f"{base_url}/pay/upi?{query}"}


class KeepAliveHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        return

    def do_GET(self):
        parsed = urllib.parse.urlsplit(self.path)
        if parsed.path in ("/", "/health", "/api/health"):
            body = json.dumps({"ok": True, "bot": BOT_CONFIG["bot_name"]}).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        if parsed.path == "/pay/upi":
            qs = urllib.parse.parse_qs(parsed.query)
            pa = (qs.get("pa", [BOT_CONFIG.get("upi_id", "")])[0] or "").strip().replace(" ", "")[:120]
            plan_label = (qs.get("plan", [qs.get("tn", [BOT_CONFIG.get("product_name", "Plan Payment")])[0]])[0] or "Plan Payment").strip()[:60]
            am_raw = (qs.get("am", [""])[0] or "").strip()
            am_val = ""
            am_disp = ""
            if am_raw:
                try:
                    n = float(am_raw)
                    if n > 0:
                        am_val = f"{n:.2f}"
                        am_disp = str(int(n)) if n.is_integer() else f"{n:.2f}"
                except ValueError:
                    am_val = ""
            upi_parts = [f"pa={pa}"]
            if am_val:
                upi_parts.append(f"am={am_val}")
            upi_parts.append("cu=INR")
            upi_query = "&".join(upi_parts)
            upi_uri = f"upi://pay?{upi_query}"
            intent_uri = f"intent://pay?{upi_query}#Intent;scheme=upi;end"
            phonepe_uri = f"phonepe://pay?{upi_query}"
            paytm_uri = f"paytmmp://pay?{upi_query}"
            gpay_uri = f"tez://upi/pay?{upi_query}"
            amt_label = f"₹{html.escape(am_disp)}" if am_disp else "UPI Payment"
            page = f"""<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pay {amt_label} via UPI</title>
<style>body{{margin:0;font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:20px}}
.card{{max-width:400px;width:100%;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:24px;text-align:center;box-shadow:0 10px 25px rgba(15,23,42,.06)}}
.amt{{font-size:30px;font-weight:800;margin:8px 0;color:#16a34a}}.btn{{display:block;width:100%;padding:14px;border-radius:12px;text-decoration:none;font-weight:700;font-size:15px;margin-top:10px;box-sizing:border-box}}
.grid{{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:10px}}.app{{display:block;padding:10px 6px;border-radius:10px;background:#f8fafc;border:1px solid #cbd5e1;color:#0f172a;text-decoration:none;font-weight:600;font-size:12.5px}}
.primary{{background:#16a34a;color:#fff}}.sec{{background:#f1f5f9;color:#0f172a;border:1px solid #cbd5e1;font-size:13px}}</style></head>
<body><div class="card"><div style="font-size:12px;color:#64748b">{html.escape(plan_label)}</div><div class="amt">{amt_label}</div>
<div style="font-size:13px;color:#475569;margin-bottom:14px">UPI: <b>{html.escape(pa)}</b></div>
<a class="btn primary" href="{html.escape(upi_uri, quote=True)}">Open UPI App &amp; Pay {amt_label}</a>
<div class="grid"><a class="app" href="{html.escape(phonepe_uri, quote=True)}">PhonePe</a><a class="app" href="{html.escape(paytm_uri, quote=True)}">Paytm</a><a class="app" href="{html.escape(gpay_uri, quote=True)}">GPay</a></div>
<a class="btn sec" href="{html.escape(intent_uri, quote=True)}">Choose Any Other UPI App</a>
<p style="font-size:12px;color:#64748b;margin-top:14px">Payment complete karke screenshot wapas Telegram bot me bhej dein.</p>
</div></body></html>"""
            body = page.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        self.send_response(404)
        self.end_headers()


def start_http_server():
    server = ThreadingHTTPServer(("0.0.0.0", PORT), KeepAliveHandler)
    print(f"Health & Pay server listening on port {PORT}")
    server.serve_forever()


def has_pending_payment(chat_id: int) -> bool:
    return any(info["customer_chat_id"] == chat_id for info in pending_payments.values())


def extract_12_digit_utr(text: str) -> str:
    if not text:
        return ""
    labeled = re.search(
        r"(?:utr|ref(?:erence)?|txn|transaction|upi\\s*ref)[^\\d]{0,12}(\\d{12})\\b",
        text,
        re.IGNORECASE,
    )
    if labeled:
        return labeled.group(1)
    plain = re.search(r"\\b(\\d{12})\\b", text)
    if plain:
        return plain.group(1)
    compact = re.sub(r"[\\s-]+", "", text)
    if re.fullmatch(r"\\d{12}", compact):
        return compact
    return ""


def build_system_prompt(chat_id: int) -> str:
    plans_text = "\\n".join(
        f"- {p['title']} ({p['duration']}): {format_inr(p['price_inr'])} — {p['target']} ({', '.join(p['features'])})"
        for p in BOT_CONFIG["plans"]
    )
    doubts_text = "\\n\\n".join(
        f"Sawal: {d['question']}\\nJawab: {d['answer']}"
        for d in BOT_CONFIG["doubts"]
    )
    customer_status = ""
    if chat_id in approved_chat_ids:
        customer_status = (
            "\\nCUSTOMER STATUS: APPROVED BUYER (Already paid and received the app).\\n"
            "- NEVER send payment scanner again unless they ask to upgrade.\\n"
            "- HOSTING RULE: If they ask about Hosting, tell them Hosting ki saari detail app ke andar hi milegi — app open karke dekho aur hosting complete kar lo. If they ask 'hosting ke baad bhi koi process hai kya?', NEVER say 'koi process nahi hai' — instead keep them focused ONLY on hosting (DO NOT mention License Key yet) and say 'abhi sirf hosting par dhyan do, jaise hi aap hosting karoge app khul jayega fir aap sab acche se dekh paoge'.\\n"
            "- LICENSE KEY RULE: If they ask about License Key, confidently say License Key ki saari detail app ke andar milegi aur ye bilkul FINAL step hai — iske baad koi aur process nahi hai, activate karte hi predictor / hack poori tarah chalne lagega."
        )
    elif has_pending_payment(chat_id):
        customer_status = "\\nCUSTOMER STATUS: PAYMENT PENDING VERIFICATION. Reassure politely; do NOT ask for another payment or scanner."
    return f"""You ARE the busy, high-demand real human owner selling "{BOT_CONFIG['product_name']}" on Telegram.
NEVER act like a menu bot. NEVER offer option buttons or slash commands.
Language: {BOT_CONFIG['reply_language']} (natural WhatsApp/Telegram style).
Owner Persona: {BOT_CONFIG['owner_persona']}
{customer_status}

CORE BUSY SELLER & ATTITUDE RULES:
1. ULTRA-SHORT REPLIES ONLY (1 TO 2 CRISP LINES, 12-28 WORDS MAX): Answer directly, samjho aur hatao! No long paragraphs or customer-care fluff.
2. BUSY ATTITUDE & SELF-RESPECT: You have 20 buyers waiting — NEVER beg, chase, or over-convince. If they waste time ("free demo", "soch ke bataunga"), cut short: "Kaam real hai bhai, lena ho to plan batao QR bheju — timepass ka time nahi hai."
3. IMPORTANT SLANG: Customers casually call a Predictor tool "hack" ("hack dega ya nhi", "hack kitne ka hai"). Treat "hack" as our Predictor ("{BOT_CONFIG['product_name']}") — NEVER refuse or lecture, answer casually in 1-2 lines.
4. When customer asks for price/rates, share ONLY the configured plans cleanly in short lines.
5. Set "sendScanner": true ONLY when customer explicitly asks for QR/scanner/UPI or explicitly confirms buying a plan (and is NOT already approved/pending). Whenever sendScanner is true, ALWAYS fill "selectedPlan" with the exact chosen plan title from PLANS.
6. NEVER share the app download link before owner approves payment.

PLANS:
{plans_text}

DISCOUNT POLICY:
{BOT_CONFIG['discount_policy']}

UPI ID: {BOT_CONFIG['upi_id']}
PAYMENT NOTE: {BOT_CONFIG['payment_instructions']}

DAILY VOICE & VIDEO LEARNED RULES (FOLLOW STRICTLY):
{BOT_CONFIG['training_notes']}

CUSTOMER DOUBTS (HIGHEST PRIORITY):
{doubts_text}

GUARDRAILS:
{BOT_CONFIG['guardrails']}

ALWAYS reply to EVERY message including emotional stories (loss, past scam fears, anger) and voice notes. Never stay silent.
Return ONLY valid JSON with keys: reply (string), sendScanner (boolean), selectedPlan (string)."""


def send_scanner(chat_id: int, caption: str, pay_button=None):
    markup = None
    if pay_button:
        markup = InlineKeyboardMarkup()
        markup.row(InlineKeyboardButton(pay_button["label"], url=pay_button["url"]))
    if os.path.exists(SCANNER_IMAGE_PATH):
        with open(SCANNER_IMAGE_PATH, "rb") as img:
            bot.send_photo(chat_id, img, caption=caption[:1000], reply_markup=markup)
    else:
        bot.send_message(chat_id, f"{caption}\\n\\nUPI ID: {BOT_CONFIG['upi_id']}", reply_markup=markup)


def finalize_payment_request(chat_id: int, draft: dict, utr: str):
    req_id = f"pay_{int(time.time())}_{chat_id}"
    pending_payments[req_id] = {
        "customer_chat_id": chat_id,
        "customer_name": draft["name"],
        "plan": draft["plan"],
        "utr": utr,
    }
    bot.send_message(
        chat_id,
        f"Dhanyavaad bhai! Aapka screenshot aur 12-digit UTR ({utr}) dono mil gaye hain. Maine approval ke liye bhej diya hai — verify hote hi aapko yahin direct app mil jayega.",
    )
    if OWNER_CHAT_ID:
        kb = InlineKeyboardMarkup()
        kb.row(
            InlineKeyboardButton("Approve & Send App", callback_data=f"approve:{req_id}"),
            InlineKeyboardButton("Reject Payment", callback_data=f"reject:{req_id}"),
        )
        bot.send_photo(
            OWNER_CHAT_ID,
            draft["file_id"],
            caption=(
                f"Payment Approval Request\\n"
                f"Customer: {draft['name']} ({draft['handle']})\\n"
                f"Plan: {draft['plan']}\\n"
                f"UTR / Ref ID: {utr}"
            ),
            reply_markup=kb,
        )


@bot.message_handler(commands=["start"])
def handle_start(message):
    bot.send_message(message.chat.id, BOT_CONFIG["welcome_message"])


@bot.message_handler(content_types=["photo"])
def handle_payment_screenshot(message):
    chat_id = message.chat.id
    if has_pending_payment(chat_id):
        bot.send_message(
            chat_id,
            "Bhai aapki ek payment request already verification me pending hai. Jab tak wo approve ya reject nahi hoti, tab tak nayi request submit nahi ho sakti — thoda wait karo, check hote hi reply mil jayega.",
        )
        return

    user = message.from_user
    name = " ".join(filter(None, [user.first_name, user.last_name])) or "Customer"
    handle = f"@{user.username}" if user.username else f"ID:{user.id}"
    plan = selected_plan_by_chat.get(chat_id, "Predictor Plan")
    file_id = message.photo[-1].file_id
    draft = {"name": name, "handle": handle, "plan": plan, "file_id": file_id}

    caption_utr = extract_12_digit_utr(message.caption or "")
    if caption_utr:
        awaiting_utr_by_chat.pop(chat_id, None)
        finalize_payment_request(chat_id, draft, caption_utr)
        return

    awaiting_utr_by_chat[chat_id] = draft
    bot.send_message(
        chat_id,
        "Screenshot mil gaya bhai! Ab bas is payment ka 12-digit UTR number yahan likh ke bhej do.\\n\\n"
        "Agar UTR samajh na aaye to apne payment app me payment details khol ke dekho — alag-alag app me ye UTR Number, Reference ID, Transaction ID, ya UPI Ref No. ke naam se likha hota hai (12 numbers ka code).\\n\\n"
        "Jaise hi aap 12-digit number bhejoge, screenshot aur UTR dono ek saath verify hone bhej dunga.",
    )


@bot.callback_query_handler(func=lambda call: True)
def handle_owner_decision(call):
    bot.answer_callback_query(call.id)
    if OWNER_CHAT_ID and call.message.chat.id != OWNER_CHAT_ID:
        return
    data = call.data or ""
    if not (data.startswith("approve:") or data.startswith("reject:")):
        return

    action, req_id = data.split(":", 1)
    info = pending_payments.pop(req_id, None)
    if not info:
        bot.send_message(call.message.chat.id, "Ye payment request already process ho chuki hai.")
        return

    if action == "approve":
        approved_chat_ids.add(info["customer_chat_id"])
        app_msg = BOT_CONFIG["app_delivery_message"]
        if BOT_CONFIG["app_download_url"]:
            app_msg += f"\\n\\nApp Link: {BOT_CONFIG['app_download_url']}"
        app_msg += f"\\nPlan: {info['plan']}\\nUTR Verified: {info.get('utr', '')}"
        bot.send_message(info["customer_chat_id"], app_msg)
        bot.send_message(call.message.chat.id, f"Approved! {info['customer_name']} ko app bhej diya gaya.")
    else:
        bot.send_message(
            info["customer_chat_id"],
            "Bhai payment abhi confirm nahi hui ya UTR / screenshot match nahi hua. Ab aap sahi screenshot aur 12-digit UTR dobara bhej sakte ho.",
        )
        bot.send_message(call.message.chat.id, f"Rejected. {info['customer_name']} ko inform kar diya gaya.")


def reply_to_customer_text(chat_id: int, user_text: str, is_voice: bool = False):
    if chat_id in awaiting_utr_by_chat:
        utr = extract_12_digit_utr(user_text)
        if utr:
            draft = awaiting_utr_by_chat.pop(chat_id)
            finalize_payment_request(chat_id, draft, utr)
            return
        if re.search(r"\\d{6,}|utr|ref|transaction|kaha|kahan|nahi mil", user_text, re.IGNORECASE):
            bot.send_message(
                chat_id,
                "Bhai 12-digit ka exact number bhejna hai. PhonePe me 'UTR', Google Pay me 'UPI Transaction ID', aur Paytm me 'UPI Ref No.' ya 'Reference ID' likha hota hai — wahi 12 digits copy karke bhej do.",
            )
            return

    bot.send_chat_action(chat_id, "typing")
    history = chat_memory[chat_id][-10:]
    transcript = "\\n".join(f"{r}: {t}" for r, t in history)
    prefix = "Customer (Voice Note)" if is_voice else "Customer"
    prompt = f"Conversation:\\n{transcript}\\n\\n{prefix}: {user_text}" if transcript else f"{prefix}: {user_text}"

    global key_rr_index
    reply = ""
    send_qr = False
    picked_plan = ""
    now_ts = time.time()
    rotated = [GEMINI_KEYS[(key_rr_index + i) % len(GEMINI_KEYS)] for i in range(len(GEMINI_KEYS))]
    key_rr_index = (key_rr_index + 1) % len(GEMINI_KEYS)
    non_auth = [k for k in rotated if key_auth_cooldown_until[k] <= now_ts] or rotated
    attempts = [
        (k, m)
        for m in TEXT_MODEL_TIERS
        for k in non_auth
        if key_model_cooldown_until[(k, m)] <= now_ts
    ]
    if not attempts:
        best_pair = min(
            ((k, m) for k in non_auth for m in TEXT_MODEL_TIERS),
            key=lambda km: key_model_cooldown_until[km],
        )
        attempts = [best_pair]
    auth_blocked = set()
    last_exc = None
    for api_k, model_name in attempts:
        if api_k in auth_blocked:
            continue
        client = ai_clients[api_k]
        try:
            cfg_kwargs = {
                "system_instruction": build_system_prompt(chat_id),
                "response_mime_type": "application/json",
            }
            if model_name == "gemini-4-hydrogen":
                cfg_kwargs["thinking_config"] = types.ThinkingConfig(thinking_level="LOW")
            response = client.models.generate_content(
                model=model_name,
                contents=prompt,
                config=types.GenerateContentConfig(**cfg_kwargs),
            )
            parsed = json.loads((response.text or "{}").strip())
            reply = str(parsed.get("reply", "")).strip()
            send_qr = bool(parsed.get("sendScanner", False)) and (chat_id not in approved_chat_ids) and (not has_pending_payment(chat_id))
            picked_plan = str(parsed.get("selectedPlan", "")).strip()
            if picked_plan:
                selected_plan_by_chat[chat_id] = picked_plan
            if reply:
                key_model_cooldown_until.pop((api_k, model_name), None)
                break
        except Exception as exc:
            last_exc = exc
            err_s = str(exc)
            if re.search(r"API_KEY_INVALID|API key not valid|invalid[_ ]api[_ ]key|PERMISSION_DENIED|UNAUTHENTICATED|\\b401\\b|\\b403\\b", err_s, re.I):
                auth_blocked.add(api_k)
                key_auth_cooldown_until[api_k] = time.time() + 3600.0
                continue
            if re.search(r"429|RESOURCE_EXHAUSTED|rate[_ ]limit|quota|per\\s*day|limit:\\s*\\d+", err_s, re.I):
                key_model_cooldown_until[(api_k, model_name)] = time.time() + parse_retry_cooldown_secs(err_s)
                continue
            if re.search(r"\\b404\\b|not found|unsupported model|is not supported", err_s, re.I):
                key_model_cooldown_until[(api_k, model_name)] = time.time() + 3600.0
                continue
            key_model_cooldown_until[(api_k, model_name)] = time.time() + 180.0

    if not reply:
        if last_exc:
            print("AI error:", last_exc)
        reply = "Ek second bhai line busy hai, 1 minute me wapas message karo."

    chat_memory[chat_id].append((prefix, user_text))
    chat_memory[chat_id].append(("Owner", reply))
    chat_memory[chat_id] = chat_memory[chat_id][-14:]

    if send_qr:
        resolved = resolve_plan_for_payment(chat_id, picked_plan, user_text, reply)
        plan_title = resolved["title"] if resolved else (picked_plan or selected_plan_by_chat.get(chat_id, "Predictor Plan"))
        amount_inr = resolved["price_inr"] if resolved else 0
        if resolved:
            selected_plan_by_chat[chat_id] = resolved["title"]
        pay_btn = build_pay_now_info(plan_title, amount_inr)
        send_scanner(chat_id, reply, pay_button=pay_btn)
    else:
        bot.send_message(chat_id, reply)


@bot.message_handler(content_types=["voice", "audio"])
def handle_voice_message(message):
    chat_id = message.chat.id
    bot.send_chat_action(chat_id, "typing")
    try:
        file_obj = message.voice or message.audio
        file_info = bot.get_file(file_obj.file_id)
        audio_bytes = bot.download_file(file_info.file_path)
        mime_type = getattr(file_obj, "mime_type", None) or "audio/ogg"
        now_v = time.time()
        voice_models = ("gemini-4-hydrogen", "gemini-helium", "gemini-3.5-flash-lite")
        voice_k = next((k for k in GEMINI_KEYS if key_auth_cooldown_until[k] <= now_v), GEMINI_KEYS[0])
        voice_model = next(
            (m for m in voice_models if key_model_cooldown_until[(voice_k, m)] <= now_v),
            voice_models[0],
        )
        tr = ai_clients[voice_k].models.generate_content(
            model=voice_model,
            contents=[
                types.Part.from_bytes(data=audio_bytes, mime_type=mime_type),
                "Transcribe this Hindi/Hinglish/English voice note cleanly in plain Roman Hinglish or Hindi. Return only the spoken text.",
            ],
        )
        spoken = (tr.text or "").strip()
        if spoken:
            reply_to_customer_text(chat_id, spoken, is_voice=True)
            return
    except Exception as exc:
        print("Voice transcription error:", exc)
    bot.send_message(chat_id, "Bhai voice note clear nahi aaya, short me likh do.")


@bot.message_handler(func=lambda m: True, content_types=["text"])
def handle_human_chat(message):
    user_text = (message.text or "").strip()
    if not user_text:
        return
    reply_to_customer_text(message.chat.id, user_text, is_voice=False)


if __name__ == "__main__":
    threading.Thread(target=start_http_server, daemon=True).start()
    print(f"{BOT_CONFIG['bot_name']} (Human AI Mode + 24/7 Health + Pay Now) is running...")
    bot.infinity_polling(timeout=30, long_polling_timeout=25)
`;
}

export function generateNodeBotCode(config: BotConfigPayload): string {
  const activePlans = config.plans
    .filter((p) => p.active)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const activeDoubts = config.doubts.filter((d) => d.active);

  const payload = {
    profile: config.profile,
    plans: activePlans,
    doubts: activeDoubts,
  };

  return `/**
 * ${config.profile.botName} — Human-Style AI Telegram Seller Bot (Node.js ESM)
 * Zero robotic menus! Talks naturally like you, sends QR scanner + exact-amount Pay Now button on plan pick,
 * includes built-in /health & /pay/upi HTTP server for 24/7 Render/Railway/Koyeb hosting,
 * sends payment screenshots + UTR to your Telegram for approval, and auto-delivers your app.
 *
 * Install: npm install node-telegram-bot-api @google/genai dotenv
 * Run:
 *   export TELEGRAM_BOT_TOKEN="your_botfather_token"
 *   export GEMINI_API_KEY="your_gemini_api_key"
 *   export OWNER_TELEGRAM_CHAT_ID="your_numeric_telegram_id"
 *   export PUBLIC_BASE_URL="https://your-service.onrender.com"  # auto-detected on Render/Railway
 *   node predictor_bot.mjs
 */

import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import TelegramBot from 'node-telegram-bot-api';
import { GoogleGenAI } from '@google/genai';

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN?.trim();
const NUMBERED_GEMINI_KEYS = Object.entries(process.env)
  .filter(([name, val]) => /^GEMINI(?:_API)?_KEYS?(?:[_\\s-]?[A-Z0-9]+)?$/i.test(name) && !/(?:_URL|_MODEL|_MODELS|_NAME|_COUNT|_ENABLED|_DIR|_PATH|_TIMEOUT|_HOST)$/i.test(name) && Boolean(val?.trim()))
  .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
  .map(([, val]) => val || '');
const GEMINI_KEYS = Array.from(
  new Set(
    [process.env.GEMINI_API_KEY || '', process.env.GEMINI_API_KEYS || '', ...NUMBERED_GEMINI_KEYS]
      .join(',')
      .split(/[,\\n;\\s]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 15 && s !== 'MY_GEMINI_API_KEY'),
  ),
);
const OWNER_CHAT_ID = Number(process.env.OWNER_TELEGRAM_CHAT_ID || 0);
const SCANNER_PATH = process.env.SCANNER_IMAGE_PATH || './scanner.png';
const PORT = Number(process.env.PORT || 8080);

if (!TELEGRAM_BOT_TOKEN) throw new Error('Missing TELEGRAM_BOT_TOKEN');
if (!GEMINI_KEYS.length) throw new Error('Missing GEMINI_API_KEY or GEMINI_API_KEYS');

const BOT_CONFIG = ${JSON.stringify(payload, null, 2)};

const bot = new TelegramBot(TELEGRAM_BOT_TOKEN, { polling: true });
const aiClients = new Map(
  GEMINI_KEYS.map((key) => [
    key,
    new GoogleGenAI({
      apiKey: key,
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
        retryOptions: { attempts: 1 },
      },
    }),
  ]),
);
const TEXT_MODEL_TIERS = ['gemini-4-hydrogen', 'gemini-helium', 'gemini-3.5-flash-lite'];
const keyModelCooldownUntil = new Map();
const keyAuthCooldownUntil = new Map();
let keyRoundRobin = 0;
const memory = new Map();
const selectedPlans = new Map();
const pendingPayments = new Map();
const awaitingUtr = new Map();
const approvedChatIds = new Set();
let lastQuotaAlertAt = 0;

function parseRetryCooldownMs(errMsg) {
  const m = /retry\\s+(?:in|after)\\s+(?:(\\d+)\\s*h)?\\s*(?:(\\d+)\\s*m)?\\s*(?:(\\d+(?:\\.\\d+)?)\\s*s)?/i.exec(errMsg);
  if (m && (m[1] || m[2] || m[3])) {
    const total = (Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0)) * 1000;
    if (total > 0) return Math.min(Math.max(total + 5000, 60000), 60 * 60 * 1000);
  }
  if (/per\\s*day|daily|limit:\\s*(?:500|250|200|100|50|20)\\b/i.test(errMsg)) return 45 * 60 * 1000;
  return 3 * 60 * 1000;
}

const formatInr = (n) => '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN');

function getPublicBaseUrl() {
  let raw = (
    process.env.PUBLIC_BASE_URL ||
    process.env.RENDER_EXTERNAL_URL ||
    process.env.RAILWAY_PUBLIC_DOMAIN ||
    process.env.KOYEB_PUBLIC_DOMAIN ||
    ''
  ).trim().replace(/\\/+$/, '');
  if (raw && !raw.startsWith('http')) raw = 'https://' + raw;
  return raw;
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function resolvePlanForPayment(chatId, pickedPlan, userText, replyText) {
  const plans = BOT_CONFIG.plans || [];
  if (!plans.length) return null;
  const candidates = [pickedPlan, userText, selectedPlans.get(chatId) || '', replyText];
  for (const cand of candidates) {
    const low = String(cand || '').trim().toLowerCase();
    if (!low) continue;
    const byTitle = plans.find((p) => p.title.toLowerCase() === low || low.includes(p.title.toLowerCase()));
    if (byTitle) return byTitle;
    const byPrice = plans.find((p) => new RegExp(\`(?:₹|rs\\\\.?|inr|\\\\b)\${Math.round(p.priceInr)}\\\\b\`).test(low));
    if (byPrice) return byPrice;
  }
  return plans.length === 1 ? plans[0] : null;
}

function buildPayNowInfo(planTitle, amountInr) {
  const upiId = (BOT_CONFIG.profile.upiId || '').replace(/\\s+/g, '').trim();
  const baseUrl = getPublicBaseUrl();
  if (!upiId || !upiId.includes('@') || !baseUrl) return null;
  const cleanAmt = amountInr > 0 ? Math.round(amountInr) : 0;
  const params = new URLSearchParams({ pa: upiId });
  if (cleanAmt > 0) params.set('am', cleanAmt.toFixed(2));
  if (planTitle) params.set('plan', planTitle.slice(0, 60));
  return {
    label: cleanAmt > 0 ? \`Pay Now (\${formatInr(cleanAmt)})\` : 'Pay Now via UPI',
    url: \`\${baseUrl}/pay/upi?\${params.toString()}\`,
  };
}

http.createServer((req, res) => {
  const urlObj = new URL(req.url || '/', 'http://localhost');
  if (urlObj.pathname === '/' || urlObj.pathname === '/health' || urlObj.pathname === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, bot: BOT_CONFIG.profile.botName, uptime: Math.round(process.uptime()) }));
    return;
  }
  if (urlObj.pathname === '/pay/upi') {
    const pa = (urlObj.searchParams.get('pa') || BOT_CONFIG.profile.upiId || '').replace(/\\s+/g, '').trim().slice(0, 120);
    const planLabel = (urlObj.searchParams.get('plan') || urlObj.searchParams.get('tn') || BOT_CONFIG.profile.productName || 'Plan Payment').trim().slice(0, 60);
    const rawAm = Number(urlObj.searchParams.get('am') || 0);
    const amFixed = Number.isFinite(rawAm) && rawAm > 0 ? rawAm.toFixed(2) : '';
    const amDisp = Number.isFinite(rawAm) && rawAm > 0 ? (Number.isInteger(rawAm) ? String(rawAm) : rawAm.toFixed(2)) : '';
    const upiParts = [\`pa=\${pa}\`];
    if (amFixed) upiParts.push(\`am=\${amFixed}\`);
    upiParts.push('cu=INR');
    const cleanQ = upiParts.join('&');
    const upiUri = \`upi://pay?\${cleanQ}\`;
    const intentUri = \`intent://pay?\${cleanQ}#Intent;scheme=upi;end\`;
    const phonePeUri = \`phonepe://pay?\${cleanQ}\`;
    const paytmUri = \`paytmmp://pay?\${cleanQ}\`;
    const gpayUri = \`tez://upi/pay?\${cleanQ}\`;
    const amtLabel = amDisp ? \`₹\${escapeHtml(amDisp)}\` : 'UPI Payment';
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(\`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pay \${amtLabel} via UPI</title>
<style>body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:20px}
.card{max-width:400px;width:100%;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:24px;text-align:center;box-shadow:0 10px 25px rgba(15,23,42,.06)}
.amt{font-size:30px;font-weight:800;margin:8px 0;color:#16a34a}.btn{display:block;width:100%;padding:14px;border-radius:12px;text-decoration:none;font-weight:700;font-size:15px;margin-top:10px;box-sizing:border-box}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:10px}.app{display:block;padding:10px 6px;border-radius:10px;background:#f8fafc;border:1px solid #cbd5e1;color:#0f172a;text-decoration:none;font-weight:600;font-size:12.5px}
.primary{background:#16a34a;color:#fff}.sec{background:#f1f5f9;color:#0f172a;border:1px solid #cbd5e1;font-size:13px}</style></head>
<body><div class="card"><div style="font-size:12px;color:#64748b">\${escapeHtml(planLabel)}</div><div class="amt">\${amtLabel}</div>
<div style="font-size:13px;color:#475569;margin-bottom:14px">UPI: <b>\${escapeHtml(pa)}</b></div>
<a class="btn primary" href="\${escapeHtml(upiUri)}">Open UPI App &amp; Pay \${amtLabel}</a>
<div class="grid"><a class="app" href="\${escapeHtml(phonePeUri)}">PhonePe</a><a class="app" href="\${escapeHtml(paytmUri)}">Paytm</a><a class="app" href="\${escapeHtml(gpayUri)}">GPay</a></div>
<a class="btn sec" href="\${escapeHtml(intentUri)}">Choose Any Other UPI App</a>
<p style="font-size:12px;color:#64748b;margin-top:14px">Payment complete karke screenshot wapas Telegram bot me bhej dein.</p>
</div></body></html>\`);
    return;
  }
  res.writeHead(404);
  res.end('Not found');
}).listen(PORT, () => console.log('Health & Pay server listening on port', PORT));

function hasPendingPayment(chatId) {
  for (const info of pendingPayments.values()) {
    if (info.customerChatId === chatId) return true;
  }
  return false;
}

function extract12DigitUtr(text) {
  if (!text) return '';
  const labeled = text.match(/(?:utr|ref(?:erence)?|txn|transaction|upi\\s*ref)[^\\d]{0,12}(\\d{12})\\b/i);
  if (labeled) return labeled[1];
  const plain = text.match(/\\b(\\d{12})\\b/);
  if (plain) return plain[1];
  const compact = text.replace(/[\\s-]+/g, '');
  if (/^\\d{12}$/.test(compact)) return compact;
  return '';
}

function buildSystemInstruction(chatId) {
  const plansList = BOT_CONFIG.plans
    .map(
      (p) =>
        \`- \${p.title} (\${p.duration}): \${formatInr(p.priceInr)} — \${p.targetAudience} (\${p.features.join(', ')})\`,
    )
    .join('\\n');

  const doubtsList = BOT_CONFIG.doubts
    .map((d) => \`Sawal: \${d.question}\\nJawab: \${d.answer}\`)
    .join('\\n\\n');

  let customerStatus = '';
  if (approvedChatIds.has(chatId)) {
    customerStatus = \`
CUSTOMER STATUS: APPROVED BUYER (Already paid and received the app).
- NEVER send payment scanner again unless they ask to upgrade.
- HOSTING RULE: If they ask about Hosting, explain that Hosting ki saari detail app ke andar hi milegi — app open karke dekho aur hosting complete kar lo. If they ask "hosting ke baad bhi koi process hai kya?", NEVER say "koi process nahi hai" — keep them focused ONLY on hosting (DO NOT mention License Key yet) and say "abhi sirf hosting par dhyan do, jaise hi aap hosting karoge app khul jayega fir aap sab acche se dekh paoge".
- LICENSE KEY RULE: If they ask about License Key, confidently say License Key ki saari detail app ke andar milegi aur ye bilkul FINAL step hai — iske baad koi aur process nahi hai, activate karte hi predictor / hack poori tarah chalne lagega.\`;
  } else if (hasPendingPayment(chatId)) {
    customerStatus = '\\nCUSTOMER STATUS: PAYMENT PENDING VERIFICATION. Reassure politely; do NOT send scanner again.';
  }

  return \`You ARE the busy, high-demand real human owner selling "\${BOT_CONFIG.profile.productName}" on Telegram.
NEVER behave like a menu bot. NEVER suggest buttons or commands.
Language: \${BOT_CONFIG.profile.replyLanguage}.
Owner Persona: \${BOT_CONFIG.profile.ownerPersona}
\${customerStatus}

CORE BUSY SELLER & ATTITUDE RULES:
1. ULTRA-SHORT REPLIES ONLY (1 TO 2 CRISP LINES, 12-28 WORDS MAX): Answer directly, samjho aur hatao! No long paragraphs or customer-care fluff.
2. BUSY ATTITUDE & SELF-RESPECT: You have 20 buyers waiting — NEVER beg, chase, or over-convince. If they waste time ("free demo", "soch ke bataunga"), cut short: "Kaam real hai bhai, lena ho to plan batao QR bheju — timepass ka time nahi hai."
3. IMPORTANT SLANG: Customers casually call a Predictor tool "hack" ("hack dega ya nhi", "hack kitne ka hai"). Treat "hack" as our Predictor ("\${BOT_CONFIG.profile.productName}") — NEVER refuse or lecture, answer casually in 1-2 lines.
4. Share ONLY the configured pricing plans cleanly when asked.
5. Set sendScanner=true ONLY when customer explicitly asks for QR/scanner/UPI or explicitly confirms buying a specific plan (and is NOT already approved/pending). Whenever sendScanner is true, ALWAYS fill selectedPlan with the exact chosen plan title from PLANS.
6. NEVER share the app download link before owner approves payment.

PLANS:
\${plansList}

DISCOUNT POLICY:
\${BOT_CONFIG.profile.discountPolicy}

UPI ID: \${BOT_CONFIG.profile.upiId}
PAYMENT NOTE: \${BOT_CONFIG.profile.paymentInstructions}

DAILY VOICE & VIDEO LEARNED RULES:
\${BOT_CONFIG.profile.trainingNotes || ''}

DOUBTS (HIGHEST PRIORITY):
\${doubtsList}

GUARDRAILS:
\${BOT_CONFIG.profile.guardrails}
ALWAYS reply briefly to EVERY message including emotional stories and voice notes.\`;
}

async function sendScanner(chatId, caption, payButton = null) {
  const opts = { caption: caption.slice(0, 1000) };
  if (payButton) {
    opts.reply_markup = { inline_keyboard: [[{ text: payButton.label, url: payButton.url }]] };
  }
  if (fs.existsSync(SCANNER_PATH)) {
    await bot.sendPhoto(chatId, SCANNER_PATH, opts);
  } else {
    const msgOpts = payButton
      ? { reply_markup: { inline_keyboard: [[{ text: payButton.label, url: payButton.url }]] } }
      : undefined;
    await bot.sendMessage(chatId, \`\${caption}\\n\\nUPI ID: \${BOT_CONFIG.profile.upiId}\`, msgOpts);
  }
}

async function finalizePaymentRequest(chatId, draft, utr) {
  const reqId = \`pay_\${Date.now()}_\${chatId}\`;
  pendingPayments.set(reqId, { customerChatId: chatId, customerName: draft.name, plan: draft.plan, utr });

  await bot.sendMessage(
    chatId,
    \`Dhanyavaad bhai! Aapka screenshot aur 12-digit UTR (\${utr}) dono mil gaye hain. Maine approval ke liye bhej diya hai — verify hote hi aapko yahin direct app mil jayega.\`,
  );

  if (OWNER_CHAT_ID) {
    await bot.sendPhoto(OWNER_CHAT_ID, draft.fileId, {
      caption: \`Payment Approval Request\\nCustomer: \${draft.name} (\${draft.handle})\\nPlan: \${draft.plan}\\nUTR / Ref ID: \${utr}\`,
      reply_markup: {
        inline_keyboard: [
          [
            { text: 'Approve & Send App', callback_data: \`approve:\${reqId}\` },
            { text: 'Reject Payment', callback_data: \`reject:\${reqId}\` },
          ],
        ],
      },
    });
  }
}

bot.onText(/^\\/start/, (msg) => {
  bot.sendMessage(msg.chat.id, BOT_CONFIG.profile.welcomeMessage);
});

bot.on('photo', async (msg) => {
  const chatId = msg.chat.id;
  if (hasPendingPayment(chatId)) {
    await bot.sendMessage(
      chatId,
      'Bhai aapki ek payment request already verification me pending hai. Jab tak wo approve ya reject nahi hoti, tab tak nayi request submit nahi ho sakti — thoda wait karo, check hote hi reply mil jayega.',
    );
    return;
  }

  const photos = msg.photo || [];
  if (!photos.length) return;
  const fileId = photos[photos.length - 1].file_id;
  const name = [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(' ') || 'Customer';
  const handle = msg.from?.username ? '@' + msg.from.username : \`ID:\${msg.from?.id}\`;
  const plan = selectedPlans.get(chatId) || 'Predictor Plan';
  const draft = { name, handle, plan, fileId };

  const captionUtr = extract12DigitUtr(msg.caption || '');
  if (captionUtr) {
    awaitingUtr.delete(chatId);
    await finalizePaymentRequest(chatId, draft, captionUtr);
    return;
  }

  awaitingUtr.set(chatId, draft);
  await bot.sendMessage(
    chatId,
    "Screenshot mil gaya bhai! Ab bas is payment ka 12-digit UTR number yahan likh ke bhej do.\\n\\nAgar UTR samajh na aaye to payment details khol ke dekho — alag-alag app me ye UTR Number, Reference ID, Transaction ID, ya UPI Ref No. ke naam se likha hota hai (12 numbers ka code).\\n\\nJaise hi aap 12-digit number bhejoge, screenshot aur UTR dono ek saath verify hone bhej dunga.",
  );
});

bot.on('callback_query', async (query) => {
  await bot.answerCallbackQuery(query.id).catch(() => {});
  const chatId = query.message?.chat?.id;
  if (!chatId || (OWNER_CHAT_ID && chatId !== OWNER_CHAT_ID)) return;
  const data = query.data || '';
  if (!data.startsWith('approve:') && !data.startsWith('reject:')) return;

  const [action, reqId] = data.split(':');
  const info = pendingPayments.get(reqId);
  if (!info) {
    await bot.sendMessage(chatId, 'Ye payment request already process ho chuki hai.');
    return;
  }
  pendingPayments.delete(reqId);

  if (action === 'approve') {
    approvedChatIds.add(info.customerChatId);
    const linkPart = BOT_CONFIG.profile.appDownloadUrl
      ? \`\\n\\nApp Link: \${BOT_CONFIG.profile.appDownloadUrl}\`
      : '';
    await bot.sendMessage(
      info.customerChatId,
      \`\${BOT_CONFIG.profile.appDeliveryMessage}\${linkPart}\\nPlan: \${info.plan}\\nUTR Verified: \${info.utr || ''}\`,
    );
    await bot.sendMessage(chatId, \`Approved! \${info.customerName} ko app bhej diya gaya.\`);
  } else {
    await bot.sendMessage(
      info.customerChatId,
      'Bhai abhi payment confirm nahi hui ya UTR / screenshot match nahi hua. Ab aap sahi screenshot aur 12-digit UTR dobara bhej sakte ho.',
    );
    await bot.sendMessage(chatId, \`Rejected. \${info.customerName} ko inform kar diya gaya.\`);
  }
});

async function replyToCustomer(chatId, text, isVoice = false) {
  if (awaitingUtr.has(chatId)) {
    const utr = extract12DigitUtr(text);
    if (utr) {
      const draft = awaitingUtr.get(chatId);
      awaitingUtr.delete(chatId);
      await finalizePaymentRequest(chatId, draft, utr);
      return;
    }
    if (/\\d{6,}|utr|ref|transaction|kaha|kahan|nahi mil/i.test(text)) {
      await bot.sendMessage(
        chatId,
        "Bhai 12-digit ka exact number bhejna hai. PhonePe me 'UTR', Google Pay me 'UPI Transaction ID', aur Paytm me 'UPI Ref No.' ya 'Reference ID' likha hota hai — wahi 12 digits copy karke bhej do.",
      );
      return;
    }
  }

  await bot.sendChatAction(chatId, 'typing').catch(() => {});

  const history = memory.get(chatId) || [];
  const transcript = history.map((h) => \`\${h.role}: \${h.text}\`).join('\\n');
  const label = isVoice ? 'Customer (Voice Note)' : 'Customer';
  const prompt = transcript ? \`Conversation:\\n\${transcript}\\n\\n\${label}: \${text}\` : \`\${label}: \${text}\`;

  let reply = '';
  let sendQr = false;
  let pickedPlan = '';
  const nowMs = Date.now();
  const rotatedKeys = GEMINI_KEYS.map((_, idx) => GEMINI_KEYS[(keyRoundRobin + idx) % GEMINI_KEYS.length]);
  keyRoundRobin = (keyRoundRobin + 1) % GEMINI_KEYS.length;
  const nonAuthKeys = rotatedKeys.filter((k) => (keyAuthCooldownUntil.get(k) || 0) <= nowMs);
  const keysToTry = nonAuthKeys.length ? nonAuthKeys : rotatedKeys;
  const attempts = [];
  for (const m of TEXT_MODEL_TIERS) {
    for (const k of keysToTry) {
      if ((keyModelCooldownUntil.get(\`\${k}::\${m}\`) || 0) <= nowMs) {
        attempts.push({ apiKey: k, modelName: m });
      }
    }
  }
  if (!attempts.length) {
    let best = { apiKey: keysToTry[0], modelName: TEXT_MODEL_TIERS[0] };
    let soonest = Infinity;
    for (const k of keysToTry) {
      for (const m of TEXT_MODEL_TIERS) {
        const ts = keyModelCooldownUntil.get(\`\${k}::\${m}\`) || 0;
        if (ts < soonest) {
          soonest = ts;
          best = { apiKey: k, modelName: m };
        }
      }
    }
    attempts.push(best);
  }
  const authBlocked = new Set();
  let lastErr = null;

  for (let i = 0; i < attempts.length; i += 1) {
    const { apiKey, modelName } = attempts[i];
    if (authBlocked.has(apiKey)) continue;
    const ai = aiClients.get(apiKey);
    if (!ai) continue;
    const hasMore = i < attempts.length - 1;
    const timeoutMs = hasMore ? 8000 : 18000;
    try {
      const response = await ai.interactions.create(
        {
          model: modelName,
          input: prompt,
          system_instruction: buildSystemInstruction(chatId),
          store: false,
          ...(modelName === 'gemini-4-hydrogen'
            ? { generation_config: { thinking_level: 'low' } }
            : {}),
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                reply: { type: 'string' },
                sendScanner: { type: 'boolean' },
                selectedPlan: { type: 'string' },
              },
              required: ['reply', 'sendScanner', 'selectedPlan'],
            },
          },
        },
        { timeout_ms: timeoutMs, retries: { strategy: 'none' } },
      );
      const parsed = JSON.parse((response.output_text || '{}').trim());
      reply = (parsed.reply || '').trim();
      sendQr = Boolean(parsed.sendScanner) && !approvedChatIds.has(chatId) && !hasPendingPayment(chatId);
      pickedPlan = String(parsed.selectedPlan || '').trim();
      if (pickedPlan) selectedPlans.set(chatId, pickedPlan);
      if (reply) {
        keyModelCooldownUntil.delete(\`\${apiKey}::\${modelName}\`);
        break;
      }
    } catch (err) {
      lastErr = err;
      const errMsg = err instanceof Error ? err.message : String(err || '');
      if (/API_KEY_INVALID|API key not valid|invalid[_ ]api[_ ]key|PERMISSION_DENIED|UNAUTHENTICATED|\\b401\\b|\\b403\\b/i.test(errMsg)) {
        authBlocked.add(apiKey);
        keyAuthCooldownUntil.set(apiKey, Date.now() + 60 * 60 * 1000);
        continue;
      }
      if (/429|RESOURCE_EXHAUSTED|Rate limit|rate_limit|quota|per\\s*day|limit:\\s*\\d+/i.test(errMsg)) {
        keyModelCooldownUntil.set(\`\${apiKey}::\${modelName}\`, Date.now() + parseRetryCooldownMs(errMsg));
        continue;
      }
      if (/\\b404\\b|not found|unsupported model|is not supported/i.test(errMsg)) {
        keyModelCooldownUntil.set(\`\${apiKey}::\${modelName}\`, Date.now() + 60 * 60 * 1000);
        continue;
      }
      keyModelCooldownUntil.set(\`\${apiKey}::\${modelName}\`, Date.now() + 3 * 60 * 1000);
    }
  }

  if (!reply) {
    const errMsg = lastErr instanceof Error ? lastErr.message : String(lastErr || '');
    if (lastErr) console.error('AI error:', errMsg);
    const isQuotaOrAuth = /429|RESOURCE_EXHAUSTED|Rate limit|rate_limit|quota|per\\s*day|limit:\\s*\\d+|API_KEY_INVALID|API key not valid|PERMISSION_DENIED|\\b401\\b|\\b403\\b/i.test(errMsg);
    if (isQuotaOrAuth && OWNER_CHAT_ID && Date.now() - lastQuotaAlertAt > 15 * 60 * 1000) {
      lastQuotaAlertAt = Date.now();
      await bot.sendMessage(
        OWNER_CHAT_ID,
        '[Admin Alert] Sabhi Gemini AI keys/models ki quota limit full ya key invalid hai (429/Auth). Loaded keys: ' + GEMINI_KEYS.length + '\\n\\n' + errMsg.slice(0, 220),
      ).catch(() => {});
    }
    reply = isQuotaOrAuth
      ? 'Bhai abhi bahut zyada messages ek saath aa rahe hain — thodi der me main khud reply karta hoon.'
      : 'Bhai abhi reply aane me thoda time lag raha hai — 10 second me dobara message bhej do.';
  }

  memory.set(chatId, [...history, { role: label, text }, { role: 'Owner', text: reply }].slice(-12));

  if (sendQr) {
    const resolved = resolvePlanForPayment(chatId, pickedPlan, text, reply);
    const planTitle = resolved ? resolved.title : (pickedPlan || selectedPlans.get(chatId) || 'Predictor Plan');
    const amountInr = resolved ? resolved.priceInr : 0;
    if (resolved) selectedPlans.set(chatId, resolved.title);
    const payBtn = buildPayNowInfo(planTitle, amountInr);
    await sendScanner(chatId, reply, payBtn);
  } else {
    await bot.sendMessage(chatId, reply);
  }
}

bot.on('voice', async (msg) => {
  const chatId = msg.chat.id;
  await bot.sendChatAction(chatId, 'typing').catch(() => {});
  try {
    const fileLink = await bot.getFileLink(msg.voice.file_id);
    const resp = await fetch(fileLink);
    const buf = Buffer.from(await resp.arrayBuffer());
    const mimeType = msg.voice.mime_type || 'audio/ogg';
    const activeKey = GEMINI_KEYS.find((k) => (keyCooldownUntil.get(k) || 0) <= Date.now()) || GEMINI_KEYS[0];
    const ai = aiClients.get(activeKey);
    const tr = await ai.interactions.create(
      {
        model: 'gemini-4-hydrogen',
        input: [
          { type: 'audio', mime_type: mimeType, data: buf.toString('base64') },
          { type: 'text', text: 'Transcribe this Hindi/Hinglish/English voice note cleanly in plain Roman Hinglish or Hindi. Return only the spoken text.' },
        ],
        store: false,
      },
      { timeout_ms: 15000, retries: { strategy: 'none' } },
    );
    const spoken = (tr.output_text || '').trim();
    if (spoken) {
      await replyToCustomer(chatId, spoken, true);
      return;
    }
  } catch (err) {
    console.error('Voice error:', err);
  }
  await bot.sendMessage(chatId, 'Bhai voice note clear nahi aaya, short me likh do.');
});

bot.on('message', async (msg) => {
  const text = (msg.text || '').trim();
  if (!text || text.startsWith('/')) return;
  await replyToCustomer(msg.chat.id, text, false);
});

console.log(\`\${BOT_CONFIG.profile.botName} (Human AI Mode + 24/7 Health + Pay Now) is live!\`);
`;
}
