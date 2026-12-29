"""End to end: the commercial plugins sealed, sold by a local store and opened only on a licensed server.

    python scripts/e2e.py [--sluurp path/to/sluurp] [--keep]

1. A test signing key, a test business licence and SluurpHQ's test publisher licence (never the real key).
2. A store on the commerce plugin (the key service, as sluurp.org runs it) on 127.0.0.1:8131.
3. Studio, the Storyboard and Hawkeye released sealed into a local registry, their keys registered with the store.
4. A licensed server (8132) installs Hawkeye and the Storyboard and serves them from memory.
5. An unlicensed server (8133) refuses to install them, saying why; then buys Hawkeye alone and runs it.
6. A third party (Acme, with its own publisher licence) releases a paid plugin; its payouts are set up with Stripe
   Connect; the licensed server buys it, Acme is paid less the store's 10%, and the server installs it.

Stripe is a stand-in on 127.0.0.1:8134 (STRIPE_API, which the payments plugin takes only for an address on this machine): it answers Checkout and
Connect as Stripe's test mode does, and keeps what it was asked, so the fee and the seller's account are checked.

A debug build of Sluurp is needed: only it trusts the test key (SLUURP_LICENSE_TEST_PUBLIC). --keep leaves the servers
running, for a look in a browser (admin: e2e@sluurp.test / e2e-password-1); --serve starts them again on what the
last run left, without releasing anything.
"""
import argparse, base64, hashlib, http.server, json, os, pathlib, shutil, subprocess, sys, threading, time, urllib.error, urllib.parse, urllib.request, uuid
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

PRO = pathlib.Path(__file__).resolve().parent.parent
PLUGINS = PRO.parent / "sluurp-plugins"
WORK = PRO / ".e2e"
EMAIL, PASSWORD = "e2e@sluurp.test", "e2e-password-1"


def b64url(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def sign(key, prefix, details):
    body = json.dumps(details, separators=(",", ":")).encode()
    return prefix + b64url(body) + "." + b64url(key.sign(body))


def call(base, method, path, body=None, token=None):
    req = urllib.request.Request(base + path, method=method, data=None if body is None else json.dumps(body).encode())
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            text = r.read().decode()
            return r.status, (json.loads(text) if text.strip().startswith(("{", "[")) else text), r.headers
    except urllib.error.HTTPError as e:
        text = e.read().decode()
        try:
            return e.code, json.loads(text), e.headers
        except ValueError:
            return e.code, text, e.headers


def serve(sluurp, port, app, data, env):
    log = open(WORK / f"server-{port}.log", "w")
    proc = subprocess.Popen([sluurp, "serve", "--addr", f"127.0.0.1:{port}", "--dir", str(data), "--public", str(app)], env=env, stdout=log, stderr=subprocess.STDOUT)
    base = f"http://127.0.0.1:{port}"
    for _ in range(120):
        try:
            if call(base, "GET", "/api/health")[0] == 200:
                break
        except OSError:
            pass
        time.sleep(0.5)
    else:
        sys.exit(f"the server on {port} did not start: see {log.name}")
    call(base, "POST", "/api/superusers/install", {"email": EMAIL, "password": PASSWORD})
    status, body, _ = call(base, "POST", "/api/collections/_superusers/auth-with-password", {"identity": EMAIL, "password": PASSWORD})
    assert status == 200, body
    return proc, base, body["token"]


class FakeStripe(http.server.BaseHTTPRequestHandler):
    """Stripe's test mode, as much as the store uses: Checkout sessions, Express accounts and their onboarding links."""
    sessions, accounts = {}, {}

    def log_message(self, *a):
        pass

    def answer(self, body, status=200):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        form = urllib.parse.parse_qs(self.rfile.read(int(self.headers.get("Content-Length", 0))).decode())
        form = {k: v[0] for k, v in form.items()}
        if not self.headers.get("Authorization", "").startswith("Bearer sk_test_"):
            return self.answer({"error": {"message": "test mode only"}}, 401)
        if self.path == "/v1/checkout/sessions":
            sid = f"cs_test_{len(self.sessions) + 1}"
            self.sessions[sid] = dict(form, paid=False)
            return self.answer({"id": sid, "url": f"http://127.0.0.1:8134/pay/{sid}"})
        if self.path == "/v1/accounts":
            acct = f"acct_test{len(self.accounts) + 1}"
            self.accounts[acct] = form
            return self.answer({"id": acct})
        if self.path == "/v1/account_links":
            return self.answer({"url": f"http://127.0.0.1:8134/onboard/{form.get('account')}"})
        self.answer({"error": {"message": "unknown"}}, 404)

    def do_GET(self):
        parts = self.path.strip("/").split("/")
        if self.path.startswith("/v1/checkout/sessions/"):
            s = self.sessions.get(parts[-1], {})
            return self.answer({"id": parts[-1], "status": "complete" if s.get("paid") else "open", "payment_status": "paid" if s.get("paid") else "unpaid"})
        if self.path.startswith("/v1/accounts/"):
            return self.answer({"id": parts[-1], "charges_enabled": True, "payouts_enabled": True})
        self.answer({"error": {"message": "unknown"}}, 404)


def pay(sid):
    """The buyer paying on Stripe's page (a test payment), and the payment id their way back names."""
    FakeStripe.sessions[sid]["paid"] = True
    back = FakeStripe.sessions[sid]["success_url"]
    return urllib.parse.parse_qs(urllib.parse.urlparse(back.split("#")[0]).query)["paid"][0]


def app_dir(path, plugins):
    path.mkdir(parents=True)
    (path / "index.html").write_text("<!doctype html><title>e2e</title><p>e2e</p>")
    for p in plugins:
        shutil.copytree(PLUGINS / p, path / "plugins" / p)


def check(what, ok, said=""):
    print(("ok    " if ok else "FAIL  ") + what + ("" if ok else f": {said}"))
    if not ok:
        raise SystemExit(1)


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--sluurp", default=str(PRO.parent / "sluurp" / "target" / "debug" / "sluurp.exe"))
    a.add_argument("--keep", action="store_true")
    a.add_argument("--serve", action="store_true")
    a = a.parse_args()
    if a.serve:
        return serve_again(a.sluurp)
    if WORK.exists():
        shutil.rmtree(WORK)
    WORK.mkdir()

    key = Ed25519PrivateKey.generate()
    public = base64.b64encode(key.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)).decode()
    licence = sign(key, "SLUURP-PLUS-", {"id": str(uuid.uuid4()), "licensee": "E2E Ltd", "email": "e2e@sluurp.test", "kind": "business", "issued": "2026-10-04T00:00:00+00:00"})
    publisher = sign(key, "SLUURP-PUBLISHER-", {"id": str(uuid.uuid4()), "kind": "publisher", "publisher": "sluurp", "name": "Sluurp", "email": "plugins@sluurp.test"})
    acme = sign(key, "SLUURP-PUBLISHER-", {"id": str(uuid.uuid4()), "kind": "publisher", "publisher": "acme", "name": "Acme Charts", "email": "dev@acme.test"})
    stripe = http.server.ThreadingHTTPServer(("127.0.0.1", 8134), FakeStripe)
    threading.Thread(target=stripe.serve_forever, daemon=True).start()
    # The registry: a copy of SluurpHQ/plugins, with the sealed releases put in it as they will be there.
    registry = WORK / "registry"
    shutil.copytree(PLUGINS, registry, ignore=shutil.ignore_patterns(".git", "node_modules", ".sluurp"))
    env = dict(os.environ, SLUURP_PLUGINS=str(registry), SLUURP_LICENSE_TEST_PUBLIC=public, SLUURP_KEYS="http://127.0.0.1:8131", COMMERCE_SECRET="e2e-secret", SLUURP_MASTER_KEY="e2e-master", STRIPE_API="http://127.0.0.1:8134")
    env.pop("SLUURP_LICENSE", None)
    # What --serve needs to start the servers again: the test key's public half (nothing secret).
    (WORK / "env.json").write_text(json.dumps({"SLUURP_PLUGINS": env["SLUURP_PLUGINS"], "SLUURP_LICENSE_TEST_PUBLIC": public}))
    procs = []
    try:
        # The store: commerce, with the licences and publisher licences it trusts, 10% for the platform.
        app_dir(WORK / "store", ["commerce", "storefront"])
        proc, store, store_admin = serve(a.sluurp, 8131, WORK / "store", WORK / "store-data", env)
        procs.append(proc)
        tokens = [
            {"name": "licence", "prefix": "SLUURP-PLUS-", "keys": [public], "id": ["of", "id"], "where": {"kind": "!noncommercial"}},
            {"name": "publisher", "prefix": "SLUURP-PUBLISHER-", "keys": [public], "where": {"kind": "publisher"}, "seller": "publisher"},
            {"name": "install", "prefix": "SLUURP-INSTALL-", "plain": True},
        ]
        status, body, _ = call(store, "PUT", "/api/payments/payees", {"payees": [{"id": "stripe", "name": "Sluurp", "provider": "stripe", "key": "sk_test_e2e"}]}, store_admin)
        check("the store's Stripe payee (test mode)", status == 200, body)
        status, body, _ = call(store, "PUT", "/api/commerce", {"fee_percent": 10, "currency": "usd", "payee": "stripe", "tokens": tokens}, store_admin)
        check("the store takes its settings", status == 200, body)
        status, body, _ = call(store, "PUT", "/api/commerce/sellers/new", {"name": "Sluurp", "handle": "sluurp", "platform": True, "verified": True}, store_admin)
        check("SluurpHQ is the platform's seller", status == 200, body)

        # Released, sealed.
        renv = dict(env, SLUURP_PUBLISHER_KEY=publisher)
        subprocess.run([sys.executable, str(PRO / "scripts" / "release.py"), "--registry", str(registry), "--sluurp", a.sluurp], env=renv, check=True)
        for name in ["studio", "storyboard", "hawkeye"]:
            check(f"{name} released without its source", (registry / name / "release.sealed").is_file() and not (registry / name / "admin").exists())
            sealed = (registry / name / "release.sealed").read_bytes()
            check(f"{name}'s release has nothing plain", b"export default" not in sealed and b"sluurp/kit" not in sealed)
        status, body, _ = call(store, "GET", "/api/commerce/products/hawkeye")
        check("Hawkeye is a product, included with a licence and sold alone", status == 200 and body.get("included_with") == "licence" and body.get("price_cents") == 14900, body)
        check("Hawkeye's docs are public in the registry", (registry / "hawkeye" / "docs" / "hawkeye.md").is_file() and (registry / "hawkeye" / "docs" / "hawkeye-frames.png").is_file())

        # A licensed server installs and runs them.
        app_dir(WORK / "licensed", ["marketplace", "storefront"])
        proc, licensed, admin = serve(a.sluurp, 8132, WORK / "licensed", WORK / "licensed-data", env)
        procs.append(proc)
        status, body, _ = call(licensed, "PUT", "/api/license", {"key": licence}, admin)
        check("the licence is taken", status == 200 and body.get("plus"), body)
        status, body, _ = call(licensed, "POST", "/api/plugins/install", {"specs": ["hawkeye", "storyboard"]}, admin)
        check("Hawkeye and the Storyboard install on a licensed server", status == 200, body)
        for name in ["hawkeye", "storyboard", "studio"]:
            check(f"{name}: no plain code on disk", not (WORK / "licensed" / "plugins" / name / "admin").exists())
        for path in ["/plugins/hawkeye/admin/hawkeye.js", "/plugins/storyboard/admin/storyboard.js", "/plugins/studio/client/frames.js"]:
            status, body, headers = call(licensed, "GET", path)
            check(f"{path} served from memory, obfuscated", status == 200 and "javascript" in headers.get("Content-Type", "") and "_0x" in str(body), str(body)[:200])
        status, screens, _ = call(licensed, "GET", "/_/admin-extensions")
        check("their screens are in the admin", "/plugins/hawkeye/admin/hawkeye.js" in screens and "/plugins/storyboard/admin/storyboard.js" in screens, screens)
        status, cat, _ = call(licensed, "GET", "/api/plugins?fresh=1", token=admin)
        owned = {p["name"]: p.get("owned") for p in cat["plugins"]}
        check("the Marketplace says they come with the licence", owned.get("hawkeye") == "included", owned)

        # An unlicensed server refuses.
        app_dir(WORK / "unlicensed", ["marketplace", "storefront"])
        proc, unlicensed, admin2 = serve(a.sluurp, 8133, WORK / "unlicensed", WORK / "unlicensed-data", env)
        procs.append(proc)
        status, body, _ = call(unlicensed, "POST", "/api/plugins/install", {"specs": ["hawkeye"]}, admin2)
        check("an unlicensed server refuses Hawkeye, saying why", status == 400 and "business licence" in json.dumps(body), body)
        check("and keeps nothing of it", not (WORK / "unlicensed" / "plugins" / "hawkeye").exists())
        status, body, _ = call(unlicensed, "GET", "/plugins/hawkeye/admin/hawkeye.js")
        check("nothing is served", status != 200, status)

        # It buys Hawkeye alone: Stripe's page, paid, back; then it installs and runs, with studio that comes with it.
        status, body, _ = call(unlicensed, "POST", "/api/plugins/store", {"op": "checkout", "name": "hawkeye", "back": f"{unlicensed}/_/#/marketplace"}, admin2)
        check("buying Hawkeye alone opens Stripe's page", status == 200 and "/pay/cs_test_" in body.get("url", ""), body)
        sid = body["url"].rsplit("/", 1)[1]
        check("SluurpHQ's own sale goes to its own account, with no fee", "payment_intent_data[transfer_data][destination]" not in FakeStripe.sessions[sid], FakeStripe.sessions[sid])
        status, body, _ = call(unlicensed, "POST", "/api/plugins/store", {"op": "confirm", "payment": pay(sid)}, admin2)
        check("back from paying, it is the server's", status == 200 and body.get("status") == "paid", body)
        status, body, _ = call(unlicensed, "POST", "/api/plugins/install", {"specs": ["hawkeye"]}, admin2)
        check("Hawkeye installs on the server that bought it", status == 200, body)
        status, body, _ = call(unlicensed, "GET", "/plugins/hawkeye/admin/hawkeye.js")
        check("and runs there, without a licence", status == 200, status)
        install_id = (WORK / "unlicensed-data" / "install-id").read_text().strip()
        owner = "install:" + hashlib.sha256(install_id.encode()).hexdigest()
        status, body, _ = call(store, "GET", f"/api/commerce/entitlements?owner={owner}", token=store_admin)
        check("the store keeps the server as a hash, owning Hawkeye and studio with it", sorted(e["title"] for e in body.get("items", [])) == ["Hawkeye", "Studio"], body)

        # A third party sells a plugin: Acme releases it with its publisher licence, then sets up its payouts.
        subprocess.run([a.sluurp, "plugin", "release", "charts-pro", "--registry", str(registry), "--source", str(PRO / "examples" / "charts-pro")], env=dict(env, SLUURP_PUBLISHER_KEY=acme), check=True)
        status, body, _ = call(licensed, "POST", "/api/plugins/store", {"op": "checkout", "name": "charts-pro", "back": f"{licensed}/_/#/marketplace"}, admin)
        check("a seller is paid only once Stripe has onboarded them", status == 400 and "can't be paid yet" in json.dumps(body), body)
        sellers = call(store, "GET", "/api/commerce/sellers", token=store_admin)[1]["items"]
        seller = next(s for s in sellers if s.get("handle") == "acme")
        status, body, _ = call(store, "POST", f"/api/commerce/sellers/{seller['id']}/onboard", {"back": f"{store}/_/"}, store_admin)
        check("Acme gets a Stripe Express account and its onboarding link", status == 200 and body.get("account", "").startswith("acct_"), body)
        status, body, _ = call(store, "POST", f"/api/commerce/sellers/{seller['id']}/check", {}, store_admin)
        check("once onboarded, Acme can be paid", status == 200 and body.get("ready"), body)
        status, body, _ = call(licensed, "POST", "/api/plugins/store", {"op": "checkout", "name": "charts-pro", "back": f"{licensed}/_/#/marketplace"}, admin)
        check("the licensed server buys Charts Pro", status == 200 and body.get("url"), body)
        sid = body["url"].rsplit("/", 1)[1]
        s = FakeStripe.sessions[sid]
        check("Acme is paid through Connect, the store keeping 10%", s.get("payment_intent_data[transfer_data][destination]", "").startswith("acct_") and s.get("payment_intent_data[application_fee_amount]") == "190" and s.get("line_items[0][price_data][unit_amount]") == "1900", s)
        call(licensed, "POST", "/api/plugins/store", {"op": "confirm", "payment": pay(sid)}, admin)
        status, body, _ = call(licensed, "POST", "/api/plugins/install", {"specs": ["charts-pro"]}, admin)
        check("Charts Pro installs once bought", status == 200, body)
        status, body, _ = call(licensed, "GET", "/plugins/charts-pro/admin/charts-pro.js")
        check("and runs", status == 200, status)
        status, body, _ = call(store, "GET", "/api/commerce/sales", token=store_admin)
        check("the store's sales: Hawkeye and Charts Pro, 1.90 in fees", body.get("fees_cents") == 190 and body.get("total_cents") == 4900 + 1900, body)
        print("all good")
        if a.keep:
            print("servers kept: store http://127.0.0.1:8131, licensed http://127.0.0.1:8132/_/, unlicensed http://127.0.0.1:8133/_/ (Ctrl+C stops them)")
            while True:
                time.sleep(3600)
    finally:
        for p in procs:
            p.terminate()


def serve_again(sluurp):
    saved = json.loads((WORK / "env.json").read_text())
    env = dict(os.environ, SLUURP_KEYS="http://127.0.0.1:8131", COMMERCE_SECRET="e2e-secret", SLUURP_MASTER_KEY="e2e-master", STRIPE_API="http://127.0.0.1:8134", **saved)
    procs = []
    try:
        for port, name in [(8131, "store"), (8132, "licensed"), (8133, "unlicensed")]:
            log = open(WORK / f"server-{port}.log", "a")
            procs.append(subprocess.Popen([sluurp, "serve", "--addr", f"127.0.0.1:{port}", "--dir", str(WORK / f"{name}-data"), "--public", str(WORK / name)], env=env, stdout=log, stderr=subprocess.STDOUT))
        print("serving: store http://127.0.0.1:8131, licensed http://127.0.0.1:8132/_/, unlicensed http://127.0.0.1:8133/_/", flush=True)
        while True:
            time.sleep(3600)
    finally:
        for p in procs:
            p.terminate()


if __name__ == "__main__":
    main()
