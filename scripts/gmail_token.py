"""Mint GMAIL_REFRESH_TOKEN for the vendor-enquiry mailbox and save it to .env.

Needs GMAIL_SENDER, GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET (a Desktop OAuth client)
in .env. Opens Google's consent page; sign in as GMAIL_SENDER and allow access. The
token is written to .env and never printed.

    python -m scripts.gmail_token
"""

import base64
import hashlib
import http.server
import json
import re
import secrets
import urllib.parse
import urllib.request
import webbrowser
from pathlib import Path

from dotenv import dotenv_values

ENV = Path(__file__).resolve().parent.parent / ".env"
SCOPES = "https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly"


def save(text: str, key: str, value: str) -> str:
    line = f"{key}={value}"
    if re.search(rf"(?m)^{key}=.*$", text):
        return re.sub(rf"(?m)^{key}=.*$", lambda _: line, text)
    return text.rstrip("\n") + f"\n{line}\n"


def main() -> None:
    env = dotenv_values(ENV)
    sender, client, secret = (
        env.get(k, "").strip()
        for k in ("GMAIL_SENDER", "GMAIL_CLIENT_ID", "GMAIL_CLIENT_SECRET")
    )
    if not (sender and client and secret):
        raise SystemExit(
            "Set GMAIL_SENDER, GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET in .env first."
        )
    state, verifier = secrets.token_urlsafe(24), secrets.token_urlsafe(64)
    challenge = (
        base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest())
        .rstrip(b"=")
        .decode()
    )
    got: dict = {}

    class Catch(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            got.update(urllib.parse.parse_qsl(urllib.parse.urlparse(self.path).query))
            self.send_response(200)
            self.send_header("Content-Type", "text/plain")
            self.end_headers()
            self.wfile.write(b"Done. You can close this tab.")

        def log_message(self, *_):
            pass

    server = http.server.HTTPServer(("127.0.0.1", 0), Catch)
    redirect = f"http://127.0.0.1:{server.server_port}"
    url = "https://accounts.google.com/o/oauth2/v2/auth?" + urllib.parse.urlencode(
        {
            "client_id": client,
            "redirect_uri": redirect,
            "response_type": "code",
            "scope": SCOPES,
            "access_type": "offline",
            "prompt": "consent",
            "login_hint": sender,
            "state": state,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
        }
    )
    print(f"Sign in as {sender} and allow access:\n{url}\n")
    webbrowser.open(url)
    while "code" not in got and "error" not in got:
        server.handle_request()
    if got.get("state") != state or "code" not in got:
        raise SystemExit(f"Consent failed: {got.get('error', 'state mismatch')}")
    body = urllib.parse.urlencode(
        {
            "code": got["code"],
            "client_id": client,
            "client_secret": secret,
            "redirect_uri": redirect,
            "grant_type": "authorization_code",
            "code_verifier": verifier,
        }
    ).encode()
    with urllib.request.urlopen(
        "https://oauth2.googleapis.com/token", body, timeout=20
    ) as r:
        token = json.load(r)
    request = urllib.request.Request(
        "https://gmail.googleapis.com/gmail/v1/users/me/profile",
        headers={"Authorization": f"Bearer {token['access_token']}"},
    )
    missing = set(SCOPES.split()) - set(token.get("scope", "").split())
    if missing:
        raise SystemExit(
            f"Not allowed on the consent page: {', '.join(missing)}. Run again and tick both."
        )
    try:
        with urllib.request.urlopen(request, timeout=20) as r:
            mailbox = json.load(r)["emailAddress"]
    except urllib.error.HTTPError as e:  # Google's reason, e.g. API not enabled
        raise SystemExit(
            f"Gmail refused ({e.code}): {e.read().decode()[:500]}"
        ) from None
    if mailbox.casefold() != sender.casefold():
        raise SystemExit(f"Signed in as {mailbox}, not {sender}; nothing saved.")
    if "refresh_token" not in token:
        raise SystemExit(
            "Google returned no refresh token; remove the app's access and retry."
        )
    ENV.write_text(save(ENV.read_text(), "GMAIL_REFRESH_TOKEN", token["refresh_token"]))
    print(f"Saved GMAIL_REFRESH_TOKEN for {mailbox} to .env.")


if __name__ == "__main__":
    assert save("A=1\nB=2\n", "B", "x") == "A=1\nB=x\n"
    assert save("A=1", "B", "x") == "A=1\nB=x\n"
    main()
