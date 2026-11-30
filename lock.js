/* 가온자리 모임 기록 — 비밀번호 잠금 (AES-GCM 복호화)
 *
 * 정리본 본문은 sessions/*.enc 에 AES-GCM 암호문으로만 올라갑니다.
 * 비밀번호를 넣으면 브라우저가 PBKDF2 로 열쇠를 만들고 그 열쇠를 이 기기에 저장해,
 * 새로고침하거나 다시 들어와도 비밀번호를 다시 묻지 않습니다.
 * '🔒 잠그기'는 저장한 열쇠를 지우고 잠금 화면으로 돌아갑니다.
 */
(function () {
  "use strict";

  var CFG = {
    v: 1,
    iter: 250000,
    salt: "dlZV6POi5a3EXFaRuNY3Mg==",
    verify: "GynRvAmZdcqErSH1T3NF4Ait1TBn1ix0FwV9xr1vaAieWGhlbHVAhkQWQGHu9qY=",
    aad: "gaonjari-meeting-v1",
    lsKey: "gm:key.v1"
  };

  var key = null;       /* 지금 열려 있는 AES 열쇠 */
  var waiting = null;   /* 잠금 해제를 기다리는 약속 */
  var ui = {};

  /* ---------- 바이트 도우미 ---------- */

  function b64ToBytes(b64) {
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function bytesToB64(bytes) {
    var bin = "";
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function enc(str) { return new TextEncoder().encode(str); }
  function dec(buf) { return new TextDecoder("utf-8").decode(buf); }

  function subtleOk() {
    return !!(window.crypto && window.crypto.subtle && window.crypto.subtle.decrypt);
  }

  function aadFor(name) { return enc(CFG.aad + ":" + name); }

  /* ---------- 열쇠 ---------- */

  function deriveKey(password) {
    var ctor = window.crypto.subtle;
    return ctor.importKey("raw", enc(password), "PBKDF2", false, ["deriveKey"])
      .then(function (base) {
        return ctor.deriveKey(
          { name: "PBKDF2", salt: b64ToBytes(CFG.salt), iterations: CFG.iter, hash: "SHA-256" },
          base,
          { name: "AES-GCM", length: 256 },
          true,
          ["decrypt"]
        );
      });
  }

  /* blob = iv(12바이트) + 암호문 */
  function openWith(keyObj, blob, aadName) {
    return window.crypto.subtle.decrypt(
      { name: "AES-GCM", iv: blob.subarray(0, 12), additionalData: aadFor(aadName), tagLength: 128 },
      keyObj,
      blob.subarray(12)
    ).then(dec);
  }

  function checkPassword(password) {
    return deriveKey(password).then(function (k) {
      return openWith(k, b64ToBytes(CFG.verify), "verify").then(function () { return k; });
    });
  }

  function loadStored() {
    try {
      var raw = localStorage.getItem(CFG.lsKey);
      if (!raw) return null;
      var obj = JSON.parse(raw);
      if (!obj || obj.v !== CFG.v || !obj.k) return null;
      return b64ToBytes(obj.k);
    } catch (e) {
      return null;
    }
  }

  function storeKey(k) {
    try {
      return window.crypto.subtle.exportKey("raw", k).then(function (raw) {
        try {
          localStorage.setItem(CFG.lsKey, JSON.stringify({ v: CFG.v, k: bytesToB64(new Uint8Array(raw)), t: Date.now() }));
        } catch (e) { /* 저장이 막힌 브라우저는 이번 방문만 열립니다 */ }
      });
    } catch (e) {
      return Promise.resolve();
    }
  }

  function clearStored() {
    try { localStorage.removeItem(CFG.lsKey); } catch (e) {}
  }

  function importStored() {
    var raw = loadStored();
    if (!raw) return Promise.resolve(null);
    return window.crypto.subtle.importKey("raw", raw, "AES-GCM", true, ["decrypt"])
      .then(function (k) {
        return openWith(k, b64ToBytes(CFG.verify), "verify").then(function () { return k; });
      })
      .catch(function () {
        clearStored();
        return null;
      });
  }

  /* ---------- 화면 ---------- */

  function showLock() {
    document.body.classList.add("locked");
    ui.wrap.setAttribute("aria-hidden", "false");
    window.setTimeout(function () {
      try { ui.pw.focus({ preventScroll: true }); } catch (e) { try { ui.pw.focus(); } catch (e2) {} }
    }, 40);
  }

  function reveal() {
    document.body.classList.remove("locked");
    ui.wrap.setAttribute("aria-hidden", "true");
    ui.pw.value = "";
    ui.msg.textContent = "";
  }

  function fail(text) {
    ui.msg.textContent = text;
    if (ui.card) {
      ui.card.classList.remove("shake");
      void ui.card.offsetWidth;
      ui.card.classList.add("shake");
    }
    try { ui.pw.select(); } catch (e) {}
  }

  /* ---------- 공개 ---------- */

  function ensureUnlocked() {
    if (key) return Promise.resolve();

    return new Promise(function (resolve, reject) {
      waiting = { resolve: resolve, reject: reject };

      if (!subtleOk()) {
        ui.msg.textContent = "보안 연결(https)에서만 열 수 있습니다.";
        showLock();
        return;
      }

      importStored().then(function (k) {
        if (k) {
          key = k;
          reveal();
          var w = waiting;
          waiting = null;
          if (w) w.resolve();
        } else {
          showLock();
        }
      }).catch(function () {
        showLock();
      });
    });
  }

  function decryptFile(name) {
    if (!key) return Promise.reject(new Error("잠금이 풀리지 않았습니다."));
    var url = "sessions/" + encodeURIComponent(name) + ".enc";
    return fetch(url, { cache: "no-cache" })
      .then(function (res) {
        if (!res.ok) throw new Error(url + " (" + res.status + ")");
        return res.arrayBuffer();
      })
      .then(function (buf) {
        return openWith(key, new Uint8Array(buf), name);
      });
  }

  function lock() {
    clearStored();
    key = null;
    window.location.reload();
  }

  /* ---------- 시작 ---------- */

  function init() {
    ui.wrap = document.getElementById("lockWrap");
    ui.form = document.getElementById("lockForm");
    ui.card = document.getElementById("lockCard") || ui.form;
    ui.pw = document.getElementById("lockPw");
    ui.btn = document.getElementById("lockOpen");
    ui.msg = document.getElementById("lockMsg");

    if (!ui.wrap || !ui.form) return;

    ui.form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      if (ui.btn.disabled) return;

      var pw = ui.pw.value;
      if (!pw) { fail("비밀번호를 입력해 주세요."); return; }

      ui.btn.disabled = true;
      ui.btn.textContent = "확인 중…";
      ui.msg.textContent = "";

      checkPassword(pw).then(function (k) {
        key = k;
        return storeKey(k).then(function () {
          reveal();
          var w = waiting;
          waiting = null;
          if (w) w.resolve();
        });
      }).catch(function (err) {
        if (err && (err.name === "OperationError" || err.name === "DataError")) {
          fail("비밀번호가 맞지 않습니다. 다시 확인해 주세요.");
        } else {
          fail("열지 못했습니다. 잠시 후 다시 시도해 주세요.");
        }
        ui.btn.disabled = false;
        ui.btn.textContent = "열기";
      });
    });

    /* 열쇠 없이 앱이 열려 있으면 곧바로 잠급니다. */
    if (!loadStored()) {
      document.body.classList.add("locked");
      ui.wrap.setAttribute("aria-hidden", "false");
    }
  }

  window.GMLock = {
    ensureUnlocked: ensureUnlocked,
    decryptFile: decryptFile,
    lock: lock,
    isUnlocked: function () { return !!key; }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
