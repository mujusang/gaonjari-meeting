#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""가온자리 모임 기록 — 평문 정리본을 AES-GCM 암호문으로 바꿔 올립니다.

저장소가 공개(public)이므로 `_sources/*.md` 평문은 커밋하지 않습니다(.gitignore).
이 스크립트가 `sessions/<이름>.md.enc` 를 만들고 `sessions/index.json` 을 다시 씁니다.

    python3 tools/build.py          # _sources/*.md 전부 암호화 + index.json 재생성
    python3 tools/build.py --init   # lock.js 의 salt·검증값을 새로 만든다 (비밀번호를 바꿀 때)

비밀번호는 `_sources/.password`(커밋 안 됨) 또는 환경변수 GM_PASSWORD 에서 읽습니다.
암호문 형식: iv(12바이트) + AES-GCM 암호문, AAD = "gaonjari-meeting-v1:<파일 이름>"
"""
import base64
import datetime
import hashlib
import json
import os
import re
import secrets
import sys
from pathlib import Path

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "_sources"
OUT = ROOT / "sessions"
LOCK = ROOT / "lock.js"
AAD = "gaonjari-meeting-v1"
ITER = 250000


def password():
    env = os.environ.get("GM_PASSWORD")
    if env:
        return env
    f = SRC / ".password"
    if f.exists():
        return f.read_text(encoding="utf-8").strip()
    sys.exit("비밀번호를 찾을 수 없습니다. _sources/.password 또는 GM_PASSWORD 를 확인하십시오.")


def field(text, name):
    m = re.search(name + r':\s*"([^"]*)"', text)
    return m.group(1) if m else ""


def put_field(text, name, value):
    return re.sub(name + r':\s*"[^"]*"', '%s: "%s"' % (name, value), text, count=1)


def derive(pw, salt):
    return hashlib.pbkdf2_hmac("sha256", pw.encode(), salt, ITER, 32)


def seal(key, plain, name):
    iv = secrets.token_bytes(12)
    return iv + AESGCM(key).encrypt(iv, plain, ("%s:%s" % (AAD, name)).encode())


def mask(body):
    """머리글(---)만 남기고 본문은 가린 미리보기 — 확인용."""
    parts = body.split(b"\n---", 1)
    return parts[0][:200].decode("utf-8", "replace").replace("\n", " / ")


def front_date(text):
    m = re.search(r"^date:\s*(\S+)\s*$", text, re.M)
    return m.group(1) if m else ""


def main():
    if not SRC.is_dir():
        sys.exit("_sources 폴더가 없습니다.")
    pw = password()
    lock = LOCK.read_text(encoding="utf-8")

    salt_b64 = field(lock, "salt")
    verify_b64 = field(lock, "verify")
    fresh = "--init" in sys.argv or not salt_b64 or salt_b64.startswith("__")
    if fresh:
        salt_b64 = base64.b64encode(secrets.token_bytes(16)).decode()
        verify_b64 = base64.b64encode(
            seal(derive(pw, base64.b64decode(salt_b64)), b"gaonjari-meeting-ok", "verify")
        ).decode()
        lock = put_field(lock, "salt", salt_b64)
        lock = put_field(lock, "verify", verify_b64)
        LOCK.write_text(lock, encoding="utf-8")
        print("lock.js 에 salt·검증값을 새로 넣었습니다.")

    key = derive(pw, base64.b64decode(salt_b64))

    # 암호문이 맞는 열쇠로 풀리는지 먼저 확인한다.
    blob = base64.b64decode(verify_b64)
    assert AESGCM(key).decrypt(blob[:12], blob[12:], ("%s:verify" % AAD).encode()) == b"gaonjari-meeting-ok"

    OUT.mkdir(exist_ok=True)
    names = sorted(p.name for p in SRC.glob("*.md") if not p.name.startswith("_"))
    written = []
    for name in names:
        plain = (SRC / name).read_bytes()
        enc = seal(key, plain, name)
        (OUT / (name + ".enc")).write_bytes(enc)
        back = AESGCM(key).decrypt(enc[:12], enc[12:], ("%s:%s" % (AAD, name)).encode())
        assert back == plain, name
        written.append((name, len(plain), len(enc)))

    # 목록에서 빠진 암호문은 지운다.
    for p in OUT.glob("*.md.enc"):
        if p.name[:-4] not in names:
            p.unlink()
            print("지움:", p.name)

    entries = []
    for name in names:
        text = (SRC / name).read_text(encoding="utf-8")
        entries.append((front_date(text), name))
    entries.sort(reverse=True)

    index = {
        "updated": datetime.date.today().isoformat(),
        "sessions": [name for _, name in entries],
    }
    (OUT / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print("암호화 완료 —", len(written), "편")
    for name, p, c in written:
        print("  %-28s 평문 %6d바이트 → 암호문 %6d바이트" % (name, p, c))
    print("index.json:", json.dumps(index, ensure_ascii=False))
    print("비밀번호:", "설정됨" if pw else "없음")


if __name__ == "__main__":
    main()
