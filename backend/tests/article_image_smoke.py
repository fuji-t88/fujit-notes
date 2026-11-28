"""CI-only image and article lifecycle integration test."""
import base64
import json
import os
import struct
import urllib.error
import urllib.request
import uuid
import zlib

BASE = os.environ.get("TEST_API_BASE", "http://127.0.0.1:5050")


def call(path, method="GET", payload=None, headers=None):
    headers = dict(headers or {})
    if payload is not None and not isinstance(payload, bytes):
        payload = json.dumps(payload).encode()
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(BASE + path, data=payload, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=20) as response:
            return response.status, response.read(), response.headers
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read(), exc.headers


def check(expected, actual, label):
    assert actual == expected, f"{label}: expected {expected}, got {actual}"


def upload(data, name, mime, cookie):
    boundary = uuid.uuid4().hex
    header = (
        "--" + boundary + "\r\n"
        + 'Content-Disposition: form-data; name="file"; filename="' + name + '"\r\n'
        + "Content-Type: " + mime + "\r\n\r\n"
    ).encode()
    body = header + data + ("\r\n--" + boundary + "--\r\n").encode()
    headers = {"Content-Type": "multipart/form-data; boundary=" + boundary}
    if cookie:
        headers["Cookie"] = cookie
    return call("/api/admin/media", "POST", body, headers)


status, _, _ = call("/api/admin/media", "POST", b"")
check(401, status, "anonymous media upload")

status, _, headers = call("/api/admin/auth/login", "POST", {
    "username": "ci-admin", "password": "ci-only-auth-smoke-password"
})
check(200, status, "admin login")
cookie = headers.get("Set-Cookie", "").split(";", 1)[0]
assert cookie.startswith("FujitNotes.Admin=")
auth = {"Cookie": cookie}

png = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAIAAAACDbGyAAAAFElEQVR4nGM8USHCgASYGFABqXwAaiwBXllYNbsAAAAASUVORK5CYII=")
jpeg = base64.b64decode("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAFAAUDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCWiiivhz6s/9k=")
webp = base64.b64decode("UklGRjoAAABXRUJQVlA4IC4AAADwAQCdASoFAAUAAUAmJaACdLoB+AAGQgAA2m/9ej+ej+ej/P9/+ema8wf4WAAA")

# Include private metadata in the source PNG; it must not survive upload.
payload = b"Description\x00PRIVATE_LOCATION_TEST"
chunk = b"tEXt" + payload
text_chunk = struct.pack(">I", len(payload)) + chunk + struct.pack(">I", zlib.crc32(chunk))
png = png[:33] + text_chunk + png[33:]

uploaded_urls = {}
for ext, source, mime, magic in [
    ("png", png, "image/png", b"\x89PNG"),
    ("jpg", jpeg, "image/jpeg", b"\xff\xd8"),
    ("webp", webp, "image/webp", b"RIFF"),
]:
    status, result, _ = upload(source, "sample." + ext, mime, cookie)
    check(200, status, ext + " upload")
    url = json.loads(result)["url"]
    assert url.endswith("." + ext), url
    status, returned, headers = call(url)
    check(200, status, ext + " public download")
    assert returned.startswith(magic)
    assert len(returned) > 30
    assert b"PRIVATE_LOCATION_TEST" not in returned
    check(mime, headers.get("Content-Type"), ext + " content type")
    uploaded_urls[ext] = url

status, _, _ = upload(b"not an image", "fake.png", "image/png", cookie)
check(400, status, "invalid image")

status, _, _ = upload(b"x" * (5 * 1024 * 1024 + 1), "huge.png", "image/png", cookie)
check(400, status, "oversize image")

image_url = uploaded_urls["png"]
content = '<!-- fujit-notes:richtext:v1 -->\n<p>CI image test</p><img src="' + image_url + '" alt="test">'
status, result, _ = call("/api/articles", "POST", {"title": "CI image article", "content": content}, auth)
check(201, status, "create draft")
article_id = json.loads(result)["id"]

status, result, _ = call("/api/articles/" + article_id, headers=auth)
check(200, status, "read draft")
assert image_url in json.loads(result)["content"]

status, _, _ = call("/api/public/articles/" + article_id)
check(404, status, "draft hidden")

status, _, _ = call("/api/articles/" + article_id + "/publish", "POST", headers=auth)
check(204, status, "publish")
status, result, _ = call("/api/public/articles/" + article_id)
check(200, status, "public article")
assert image_url in json.loads(result)["content"]

status, _, _ = call("/api/articles/" + article_id + "/archive", "POST", headers=auth)
check(204, status, "unpublish")
status, _, _ = call("/api/public/articles/" + article_id)
check(404, status, "archived hidden")

print("PASS: PNG JPEG WebP, metadata stripping, invalid/oversize, draft, publish, archive")
