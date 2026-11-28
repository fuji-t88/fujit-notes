"""End-to-end smoke test through Next.js admin API proxy, with CI-only credentials."""
import base64
import http.cookiejar
import json
import os
import urllib.error
import urllib.request
import uuid
import time

BASE = os.environ.get("E2E_BASE", "http://127.0.0.1:3000")
ORIGIN = BASE
jar = http.cookiejar.CookieJar()
client = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
# CI uses plain HTTP, whereas production cookies have Secure=true.
# Send the received cookie explicitly in this isolated HTTP-only test.
ci_cookie = None

def call(path, method="GET", payload=None, headers=None):
    headers = dict(headers or {})
    if ci_cookie and "Cookie" not in headers:
        headers["Cookie"] = ci_cookie
    if payload is not None and not isinstance(payload, bytes):
        payload = json.dumps(payload).encode()
        headers["Content-Type"] = "application/json"
    if method in ("POST", "PUT", "DELETE") and "Origin" not in headers:
        headers["Origin"] = ORIGIN
    req = urllib.request.Request(BASE + path, data=payload, method=method, headers=headers)
    try:
        with client.open(req, timeout=25) as res:
            return res.status, res.read(), res.headers
    except urllib.error.HTTPError as e:
        return e.code, e.read(), e.headers

def public_api(path):
    req = urllib.request.Request("http://127.0.0.1:5050" + path)
    try:
        with urllib.request.urlopen(req, timeout=20) as res:
            return res.status, res.read(), res.headers
    except urllib.error.HTTPError as e:
        return e.code, e.read(), e.headers

def assert_status(expected, result, label):
    code, data, _ = result
    assert code == expected, f"{label}: expected {expected}, got {code}: {data[:400]!r}"
    return data

for attempt in range(50):
    try:
        if call("/admin/login")[0] == 200:
            break
    except (OSError, TimeoutError):
        pass
    time.sleep(1)
else:
    raise RuntimeError("Next.js did not start")

assert_status(401, call("/api/admin/auth/me"), "anonymous session")
assert_status(401, call("/api/admin/articles"), "anonymous article list")
assert_status(403, call("/api/admin/auth/login", "POST",
    {"username":"ci-admin","password":"ci-only-auth-smoke-password"},
    {"Origin":"https://malicious.example"}), "reject foreign origin")
assert_status(401, call("/api/admin/auth/login", "POST",
    {"username":"ci-admin","password":"incorrect"}), "reject bad password")
login_result = call("/api/admin/auth/login", "POST",
    {"username":"ci-admin","password":"ci-only-auth-smoke-password"})
assert_status(200, login_result, "login")
set_cookie = login_result[2].get("Set-Cookie")
assert set_cookie and "FujitNotes.Admin=" in set_cookie, "missing auth cookie"
ci_cookie = set_cookie.split(";", 1)[0]
assert_status(200, call("/api/admin/auth/me"), "authenticated session")

# Valid tiny PNG for actual media processing.
png = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAIAAAACDbGyAAAAFElEQVR4nGM8USHCgASYGFABqXwAaiwBXllYNbsAAAAASUVORK5CYII=")
boundary = uuid.uuid4().hex
body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"test.png\"\r\nContent-Type: image/png\r\n\r\n".encode()
        + png + f"\r\n--{boundary}--\r\n".encode())
upload = call("/api/admin/media", "POST", body,
    {"Content-Type": f"multipart/form-data; boundary={boundary}"})
data = assert_status(200, upload, "upload image")
url = json.loads(data)["url"]
assert url.startswith("/api/public/media/") and url.endswith(".png")
assert_status(200, call(url), "retrieve image")

article_payload = {
    "title":"CI fullstack draft",
    "content": '<!-- fujit-notes:richtext:v1 -->\n<p>CI smoke</p><img src="' + url + '" alt="test">',
    "metadata":{"category":"Build in Public","tags":["Next.js","ASP.NET Core"]}
}
draft = json.loads(assert_status(201, call("/api/admin/articles","POST",article_payload), "save draft"))
article_id = draft["id"]
assert_status(200, call("/api/admin/articles/" + article_id), "read draft")
assert_status(200, call("/api/admin/articles"), "list drafts")
assert_status(404, public_api("/api/public/articles/" + article_id), "draft not public")
assert_status(204, call("/api/admin/articles/" + article_id + "/publish", "POST"), "publish")
assert_status(200, public_api("/api/public/articles/" + article_id), "published API")
published_html = assert_status(200, call("/articles/" + article_id), "public article page")
assert b"CI fullstack draft" in published_html, "published page missing article title"
assert_status(204, call("/api/admin/articles/" + article_id + "/archive", "POST"), "archive")
assert_status(404, public_api("/api/public/articles/" + article_id), "archived not public")
assert_status(204, call("/api/admin/auth/logout", "POST"), "logout")
ci_cookie = None
assert_status(401, call("/api/admin/auth/me"), "session invalidated")
print("PASS: full stack login, CSRF origin, media, draft, publish, archive, logout")
