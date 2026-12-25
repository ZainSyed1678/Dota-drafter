import asyncio
import difflib
import os
import re
import threading
import time
from datetime import date

import requests
import telebot

BACKEND_URL = os.environ.get("BACKEND_URL", "http://127.0.0.1:8000")
SITE_URL = "https://dota-drafter-rho.vercel.app"
REPO = "ZainSyed1678/Dota-drafter"
FINDINGS_URL = f"https://raw.githubusercontent.com/{REPO}/main/frontend/src/findings.json"
RETRAIN_URL = f"https://api.github.com/repos/{REPO}/actions/workflows/daily_retrain.yml/runs?per_page=1"

HELP = (
    "*Dota Drafter*\n\n"
    "`/suggest pudge, lina` - best picks against those heroes, with the reasons. "
    "Short names work too: `/suggest am qop jugg`\n\n"
    "`/status` - the live model: how old it is, how often it is right, new matches and the last retrain\n\n"
    f"[Drafter]({SITE_URL}/drafter) (your team and bans too) | [Review a match]({SITE_URL}) | [Findings]({SITE_URL}/findings)"
)
# Common short names that are neither initials nor the start of the hero's name
NICKNAMES = {"bb": "Bristleback", "bs": "Bloodseeker", "furion": "Nature's Prophet", "shaker": "Earthshaker",
             "tb": "Terrorblade", "wisp": "Io", "wr": "Windranger"}

# How often the deployed API checks that Telegram still has its webhook
WEBHOOK_CHECK_SECONDS = 600

_bot_instance = None
_lock_socket = None


def _get(url):
    r = requests.get(url, timeout=10)
    r.raise_for_status()
    return r.json()


def _words(text):
    return re.sub(r"[^a-z0-9]+", " ", re.sub("['’]", "", text.lower())).split()


def match_heroes(text, names):
    """Heroes as a player types them (commas or spaces, initials, starts of names) to full names.

    Raises ValueError with a message for the player.
    """
    words = {name: _words(name) for name in names}
    found = []
    for chunk in text.split(","):
        left = _words(chunk)
        while left:
            for n in range(len(left), 0, -1):
                q = "".join(left[:n])
                hits = (
                    [h for h, w in words.items() if q == "".join(w) or h == NICKNAMES.get(q)]
                    or [h for h, w in words.items() if len(w) > 1 and q == "".join(x[0] for x in w)]
                    or [h for h, w in words.items() if len(q) > 2 and any("".join(w[i:]).startswith(q) for i in range(len(w)))]
                )
                if hits:
                    break
            if not hits:
                joined = {"".join(w): h for h, w in words.items()}
                close = difflib.get_close_matches("".join(left), joined) or difflib.get_close_matches(left[0], joined)
                hint = f" Did you mean {' or '.join(joined[c] for c in close)}?" if close else ""
                raise ValueError(f"I don't know the hero \"{' '.join(left)}\".{hint}")
            if len(hits) > 1:
                raise ValueError(f"\"{' '.join(left[:n])}\" could be {' or '.join(hits)}. Which one?")
            found.append(hits[0])
            left = left[n:]
    return list(dict.fromkeys(found))


def suggest_text(args):
    if not args.strip():
        return "Name the enemy heroes, for example `/suggest pudge, lina`. Short names work: `/suggest am qop`"
    try:
        enemies = match_heroes(args, [h["name"] for h in _get(f"{BACKEND_URL}/heroes")])
    except ValueError as e:
        return str(e)
    if not 1 <= len(enemies) <= 5:
        return "Name one to five enemy heroes."
    r = requests.post(f"{BACKEND_URL}/suggest", json={"team": [], "enemy": enemies}, timeout=30)
    r.raise_for_status()
    lines = [f"*Best picks against {', '.join(enemies)}*"]
    for i, p in enumerate(r.json()["picks"][:5], 1):
        gain = (p.get("breakdown") or {}).get("gain")
        versus = f" ({gain:+.1f} vs an average pick)" if gain is not None else ""
        lines.append(f"{i}. *{p['name']}* - {50 + p['score'] * 100:.1f}% to win{versus}\n" + "\n".join(p["reasons"][:3]))
    lines.append(f"This counts only the enemies you named. Add your team and bans on the [Drafter]({SITE_URL}/drafter).")
    return "\n\n".join(lines)


def _day(iso):
    d = date.fromisoformat(iso[:10])
    age = (date.today() - d).days
    return f"{d.day} {d:%b %Y} ({'today' if age < 1 else f'{age} day' + 's' * (age > 1) + ' ago'})"


def status_text():
    h = _get(f"{BACKEND_URL}/health")
    data = h["data_freshness"]
    lines = [
        "*Dota Drafter status*",
        f"*Live model:* `{h['model_version']}`, patch {data['latest_patch']}\n"
        f"Trained {_day(data['latest_match_timestamp'])} on {data['match_count']:,} matches",
    ]
    try:
        f = _get(FINDINGS_URL)
        sure = [b for b in f["accuracy"]["bins"] if b["lo"] >= 0.6]
        right = sum(b["n"] * b["right"] for b in sure) / sum(b["n"] for b in sure)
        lines.append(
            f"*How often it is right:* {f['accuracy']['right']:.0%} of {f['accuracy']['matches']:,} newer matches, "
            f"{right:.0%} when it is over 60% sure"
        )
        lines.append(
            f"*Matches collected:* {f['matches']:,}, {f['heroes']['matches']:,} of them on {f['patch']}\n"
            f"Counted {_day(f['updated'])}, updated every Monday"
        )
    except Exception as e:
        print(f"Bot status: findings unavailable ({type(e).__name__})")
        lines.append("*Accuracy and match counts:* could not reach GitHub just now")
    try:
        run = _get(RETRAIN_URL)["workflow_runs"][0]
        result = {"success": "finished", "failure": "failed"}.get(run["conclusion"], run["conclusion"] or "running now")
        lines.append(f"*Last retrain:* {_day(run['created_at'])}, [{result}]({run['html_url']})")
    except Exception as e:
        print(f"Bot status: retrain run unavailable ({type(e).__name__})")
        lines.append("*Last retrain:* could not reach GitHub just now")
    lines.append(f"Retraining runs every 3 days. A new model is published only if it clearly beats this one.\n[Findings]({SITE_URL}/findings)")
    return "\n\n".join(lines)


def create_bot(token: str):
    bot = telebot.TeleBot(token, threaded=False)

    def answer(message, make, *args):
        try:
            text = make(*args)
        except Exception as e:
            print(f"Bot could not answer: {type(e).__name__}: {e}")
            text = "Something went wrong on my side. Please try again in a minute."
        bot.reply_to(message, text, parse_mode="Markdown", disable_web_page_preview=True)

    @bot.message_handler(commands=["suggest"])
    def suggest(message):
        answer(message, suggest_text, telebot.util.extract_arguments(message.text))

    # The older names stay as aliases: they each showed a part of this
    @bot.message_handler(commands=["status", "stats", "health", "model", "matches"])
    def status(message):
        answer(message, status_text)

    @bot.message_handler(commands=["start", "help"])
    @bot.message_handler(func=lambda m: True, chat_types=["private"])
    def send_help(message):
        answer(message, lambda: HELP)

    return bot


def get_or_create_bot(token: str):
    global _bot_instance
    if _bot_instance is None:
        _bot_instance = create_bot(token)
    return _bot_instance


async def process_telegram_webhook(request):
    global _bot_instance
    if not _bot_instance:
        token = os.environ.get("TELEGRAM_TOKEN")
        if token:
            _bot_instance = create_bot(token)
        else:
            return {"status": "error", "message": "TELEGRAM_TOKEN not configured"}
    try:
        data = await request.json()
        update = telebot.types.Update.de_json(data)
        if update:
            await asyncio.to_thread(_bot_instance.process_new_updates, [update])
        return {"status": "ok"}
    except Exception as e:
        print(f"Error processing telegram webhook: {e}")
        return {"status": "error", "message": str(e)}


def acquire_bot_lock() -> bool:
    global _lock_socket
    import socket

    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        s.bind(("127.0.0.1", 9999))
        _lock_socket = s
        return True
    except OSError:
        return False


def ensure_webhook(bot, webhook_url: str) -> bool:
    """Register the webhook if Telegram does not have it. Returns True if it had to be set."""
    if bot.get_webhook_info().url == webhook_url:
        return False
    bot.set_webhook(url=webhook_url, drop_pending_updates=False)
    print(f"Telegram Bot enabled via Webhook on {webhook_url}")
    return True


def keep_webhook(bot, webhook_url: str):
    """Keep the webhook registered: anything using the same token elsewhere can remove it."""
    failures = 0
    while True:
        try:
            ensure_webhook(bot, webhook_url)
            failures = 0
            delay = WEBHOOK_CHECK_SECONDS
        except Exception as e:
            # Restarts overlap on Render, so Telegram can answer 409/429 for a moment
            failures += 1
            delay = min(2 * failures, 60)
            print(f"Webhook check failed ({type(e).__name__}), retrying in {delay}s")
        time.sleep(delay)


def start_bot_service(token: str):
    """
    With a public URL (Render), keeps the webhook registered and does not return.
    Without one, does nothing unless BOT_LOCAL_POLLING=1: polling removes the token's
    webhook, which would silence the live bot. Use a separate test bot's token for it.
    """
    public_url = os.environ.get("RENDER_EXTERNAL_URL") or os.environ.get("WEBHOOK_URL")
    if public_url:
        keep_webhook(get_or_create_bot(token), f"{public_url.rstrip('/')}/telegram/webhook")
        return None

    if os.environ.get("BOT_LOCAL_POLLING") != "1":
        print("Telegram bot not started: no public URL, and BOT_LOCAL_POLLING is not 1.")
        return None

    bot = get_or_create_bot(token)

    # Local polling with lock and 409 conflict backoff
    if not acquire_bot_lock():
        print("Another worker holds the bot lock. Skipping duplicate polling thread.")
        return None

    def _polling_runner():
        print("Telegram Supervisor Bot starting local polling...")
        try:
            bot.remove_webhook()
        except Exception:
            pass

        last_offset = 0
        while True:
            try:
                updates = bot.get_updates(offset=last_offset, timeout=20)
                if updates:
                    bot.process_new_updates(updates)
                    last_offset = updates[-1].update_id + 1
            except telebot.apihelper.ApiTelegramException as e:
                if e.error_code == 409:
                    print("Telegram Bot 409 Conflict: another instance is active. Sleeping 60s...")
                    time.sleep(60)
                else:
                    print(f"Telegram Bot polling error (will retry in 5s): {e}")
                    time.sleep(5)
            except Exception as e:
                print(f"Telegram Bot polling error (will retry in 5s): {e}")
                time.sleep(5)

    t = threading.Thread(target=_polling_runner, daemon=True)
    t.start()
    return t


def start_bot_thread(token: str):
    """Set up the bot without holding up app startup (the webhook check keeps running)."""
    t = threading.Thread(target=start_bot_service, args=(token,), daemon=True)
    t.start()
    return t
