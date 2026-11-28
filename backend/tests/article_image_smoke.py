"""CI-only integration test using disposable PostgreSQL and image storage."""
import base64
import json
import os
import urllib.request
import urllib.error
import uuid

BASE = os.environ.get("TEST_API_BASE", "http://127.0.0.1:5050")


def call(path, method="GET", payload=None, headers=None):
    headers = headers or {}
    if payload is not None and not isinstance(payload, bytes):
        payload = json.dumps(payload).encode()
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(BASE + path, data=payload, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=15) as response:
            body = response.read()
            return response.status, body, response.headers
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read(), exc.headers


def check(expected, actual, label):
    assert actual == expected, f"{label}: expected {expected}, got {actual}"


status, _, _ = call("/api/admin/media", "POST", b"")
check(401, status, "anonymous media upload")

status, _, headers = call(
    "/api/admin/auth/login", "POST",
    {"username": "ci-admin", "password": "ci-only-auth-smoke-password"},
)
check(200, status, "admin login")
session = headers.get("Set-Cookie", "").split(";", 1)[0]
assert session.startswith("FujitNotes.Admin=")
auth = {"Cookie": session}

png = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR5kAAAAASUVORK5CYII="
)
boundary = uuid.uuid4().hex
head = (
    "--" + boundary + "\r\n"
    + 'Content-Disposition: form-data; name="file"; filename="test.png"\r\n'
    + "Content-Type: image/png\r\n\r\n"
).encode()
multipart = head + png + ("\r\n--" + boundary + "--\r\n").encode()
status, body, _ = call(
    "/api/admin/media", "POST", multipart,
    {"Cookie": session, "Content-Type": "multipart/form-data; boundary=" + boundary},
)
check(200, status, "image upload")
image_path = json.loads(body)["url"]
assert image_path.startswith("/api/public/media/")

status, body, _ = call(image_path)
check(200, status, "public image download")
assert body == png

status, _, _ = call("/api/admin/media", "POST", multipart.replace(png, b"not a valid image"),
    {"Cookie": session, "Content-Type": "multipart/form-data; boundary=" + boundary})
check(400, status, "invalid image rejected")

content = '<!-- fujit-notes:richtext:v1 -->\n<p>CI image test</p><img src="' + image_path + '" alt="test">'
status, body, _ = call("/api/articles", "POST", {"title": "CI image article", "content": content}, auth)
check(201, status, "create draft")
article_id = json.loads(body)["id"]

status, body, _ = call("/api/articles/" + article_id, headers=auth)
check(200, status, "read draft")
assert image_path in json.loads(body)["content"]

status, _, _ = call("/api/public/articles/" + article_id)
check(404, status, "draft hidden")

status, _, _ = call("/api/articles/" + article_id + "/publish", "POST", headers=auth)
check(204, status, "publish")
status, body, _ = call("/api/public/articles/" + article_id)
check(200, status, "public article")
assert image_path in json.loads(body)["content"]

status, _, _ = call("/api/articles/" + article_id + "/archive", "POST", headers=auth)
check(204, status, "unpublish")
status, _, _ = call("/api/public/articles/" + article_id)
check(404, status, "archived hidden")

print("PASS: media upload, download, invalid content, draft, publish, archive")
