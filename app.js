/* 가온자리 모임 기록 — 화면 조립, 회차 전환, 찾기, 체크 저장 */
(function () {
  "use strict";

  var INDEX_URL = "sessions/index.json";
  var LS_LAST = "gm:last";
  var LS_TASKS = "gm:tasks";

  var state = {
    entries: [],
    byId: {},
    current: null,
    toc: [],
    find: { q: "", marks: [], idx: -1 }
  };

  var dom = {};
  var rafId = null;

  /* ---------- 작은 도우미 ---------- */

  function $(sel) {
    return document.querySelector(sel);
  }

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function stripQuotes(v) {
    v = String(v).trim();
    if ((v.charAt(0) === '"' && v.charAt(v.length - 1) === '"') ||
        (v.charAt(0) === "'" && v.charAt(v.length - 1) === "'")) {
      v = v.slice(1, -1);
    }
    return v;
  }

  function readStore(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function writeStore(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      /* 저장이 막힌 브라우저는 조용히 넘어갑니다 */
    }
  }

  function parseFrontMatter(text) {
    var data = {};
    var body = text;
    var m = text.match(/^\uFEFF?---\n([\s\S]*?)\n---[ \t]*\n?/);
    if (m) {
      body = text.slice(m[0].length);
      var last = null;
      m[1].split("\n").forEach(function (line) {
        if (!line.trim() || /^\s*#/.test(line)) return;
        var mm = line.match(/^(\s*)([^:]+):\s*(.*)$/);
        if (!mm) return;
        var indent = mm[1].length;
        var key = mm[2].trim();
        var val = mm[3].trim();
        if (indent === 0) {
          if (val === "") {
            data[key] = {};
            last = key;
          } else {
            data[key] = stripQuotes(val);
            last = null;
          }
        } else if (last) {
          data[last][key] = stripQuotes(val);
        }
      });
    }
    return { data: data, body: body };
  }

  function formatDate(dateStr, weekday) {
    var m = String(dateStr || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return { full: dateStr || "", short: dateStr || "", week: weekday || "" };
    return {
      full: m[1] + "년 " + Number(m[2]) + "월 " + Number(m[3]) + "일",
      short: Number(m[2]) + "." + Number(m[3]),
      week: weekday || ""
    };
  }

  /* ---------- 불러오기 ---------- */

  function fetchText(url) {
    return fetch(url, { cache: "no-cache" }).then(function (res) {
      if (!res.ok) throw new Error(url + " (" + res.status + ")");
      return res.text();
    });
  }

  function loadIndex() {
    return fetchText(INDEX_URL).then(function (raw) {
      var data = JSON.parse(raw);
      var files = data.sessions || [];
      return Promise.all(
        files.map(function (file) {
          var url = "sessions/" + file + ".enc";
          return window.GMLock.decryptFile(file).then(function (text) {
            var parsed = parseFrontMatter(text);
            var id = parsed.data.id || file.replace(/\.md$/, "");
            return {
              id: id,
              file: file,
              url: url,
              data: parsed.data,
              body: parsed.body
            };
          });
        })
      );
    }).then(function (list) {
      list.sort(function (a, b) {
        return String(b.data.date || "").localeCompare(String(a.data.date || ""));
      });
      state.entries = list;
      state.byId = {};
      list.forEach(function (entry) {
        state.byId[entry.id] = entry;
      });
      return list;
    });
  }

  /* ---------- 사이드바 ---------- */

  function renderSessionList() {
    dom.sessList.innerHTML = "";
    if (!state.entries.length) {
      var empty = el("li", "sess-empty", "아직 정리된 회차가 없습니다.");
      dom.sessList.appendChild(empty);
      return;
    }
    state.entries.forEach(function (entry) {
      var d = formatDate(entry.data.date, entry.data.weekday);
      var li = el("li");
      var a = el("a", "sess");
      a.href = "?m=" + encodeURIComponent(entry.id);
      a.dataset.id = entry.id;

      var dateBox = el("span", "sess-date");
      dateBox.appendChild(el("b", null, d.short));
      dateBox.appendChild(el("i", null, d.week));

      var txt = el("span", "sess-txt");
      txt.appendChild(el("strong", null, entry.data.title || entry.id));
      txt.appendChild(el("em", null, entry.data.subtitle || entry.data.place || ""));

      a.appendChild(dateBox);
      a.appendChild(txt);
      a.addEventListener("click", function (ev) {
        ev.preventDefault();
        goTo(entry.id, true);
      });

      li.appendChild(a);
      li.dataset.search = [
        entry.data.date, entry.data.weekday, entry.data.title,
        entry.data.subtitle, entry.data.place, entry.data.summary
      ].join(" ").toLowerCase();
      dom.sessList.appendChild(li);
    });
  }

  function setActiveSession(id) {
    Array.prototype.forEach.call(dom.sessList.querySelectorAll(".sess"), function (a) {
      var on = a.dataset.id === id;
      a.classList.toggle("active", on);
      if (on) {
        a.setAttribute("aria-current", "true");
      } else {
        a.removeAttribute("aria-current");
      }
    });
  }

  function filterSessions(q) {
    var needle = q.trim().toLowerCase();
    Array.prototype.forEach.call(dom.sessList.children, function (li) {
      if (!li.dataset.search) return;
      li.hidden = !!needle && li.dataset.search.indexOf(needle) === -1;
    });
  }

  /* ---------- 목차 ---------- */

  function renderToc(toc) {
    dom.tocList.innerHTML = "";
    state.toc = toc || [];
    state.toc.forEach(function (item, i) {
      var li = el("li");
      var a = el("a", null, item.text);
      a.href = "#" + item.id;
      a.dataset.target = item.id;
      a.addEventListener("click", function (ev) {
        ev.preventDefault();
        var target = document.getElementById(item.id);
        if (target) {
          target.scrollIntoView({ behavior: "smooth", block: "start" });
          if (history.replaceState) {
            history.replaceState(null, "", "?m=" + encodeURIComponent(state.current.id) + "#" + item.id);
          }
        }
        closeDrawer();
      });
      if (i === 0) a.classList.add("active");
      li.appendChild(a);
      dom.tocList.appendChild(li);
    });
  }

  function updateSpy() {
    var heads = dom.doc.querySelectorAll("h2");
    if (!heads.length) return;
    var line = (dom.toolbar ? dom.toolbar.getBoundingClientRect().height : 56) + 26;
    var currentId = heads[0].id;
    for (var i = 0; i < heads.length; i++) {
      if (heads[i].getBoundingClientRect().top <= line) {
        currentId = heads[i].id;
      } else {
        break;
      }
    }
    Array.prototype.forEach.call(dom.tocList.querySelectorAll("a"), function (a) {
      a.classList.toggle("active", a.dataset.target === currentId);
    });
  }

  /* ---------- 문서 그리기 ---------- */

  function renderHead(entry) {
    var d = formatDate(entry.data.date, entry.data.weekday);
    var head = el("header", "doc-head");

    var eyebrow = el("div", "doc-eyebrow");
    eyebrow.textContent = [
      d.full + (d.week ? " (" + d.week + ")" : ""),
      entry.data.place
    ].filter(Boolean).join(" · ");
    head.appendChild(eyebrow);

    head.appendChild(el("h1", null, entry.data.title || entry.id));
    if (entry.data.subtitle) {
      head.appendChild(el("p", "doc-sub", entry.data.subtitle));
    }

    var meta = entry.data.meta;
    if (meta && typeof meta === "object") {
      var keys = Object.keys(meta);
      if (keys.length) {
        var dl = el("dl", "doc-meta");
        keys.forEach(function (k) {
          dl.appendChild(el("dt", null, k));
          dl.appendChild(el("dd", null, meta[k]));
        });
        head.appendChild(dl);
      }
    }
    return head;
  }

  function wireTasks() {
    var boxes = dom.doc.querySelectorAll('input[type="checkbox"][data-task-key]');
    if (!boxes.length) return;
    var saved = readStore(LS_TASKS, {});

    function refresh() {
      var total = boxes.length;
      var done = 0;
      Array.prototype.forEach.call(boxes, function (box) {
        var li = box.closest("li");
        if (li) li.classList.toggle("done", box.checked);
        if (box.checked) done += 1;
      });
      if (dom.progress) {
        dom.progress.querySelector("b").textContent = done + " / " + total;
        dom.progress.querySelector(".bar i").style.width = total ? (done / total) * 100 + "%" : "0%";
        dom.progress.querySelector("span").textContent =
          done === total && total > 0 ? "모두 마쳤습니다" : "완료";
      }
    }

    Array.prototype.forEach.call(boxes, function (box) {
      var key = box.dataset.taskKey;
      if (saved[key]) box.checked = true;
      box.addEventListener("change", function () {
        var store = readStore(LS_TASKS, {});
        if (box.checked) {
          store[key] = true;
        } else {
          delete store[key];
        }
        writeStore(LS_TASKS, store);
        refresh();
      });
    });

    // 진행 막대 — 첫 체크목록 앞에 넣습니다
    var firstList = dom.doc.querySelector("ul.tasks");
    if (firstList) {
      var bar = el("div", "todo-progress");
      var track = el("div", "bar");
      track.appendChild(el("i"));
      bar.appendChild(track);
      bar.appendChild(el("b", null, "0 / 0"));
      bar.appendChild(el("span", null, "완료"));
      firstList.parentNode.insertBefore(bar, firstList);
      dom.progress = bar;
    }
    refresh();
  }

  function renderDoc(entry) {
    var result = window.MD.render(entry.body, { session: entry.id });
    dom.doc.innerHTML = "";
    dom.doc.appendChild(renderHead(entry));

    var content = el("div", "doc-body");
    content.innerHTML = result.html;
    dom.doc.appendChild(content);

    renderToc(result.toc);
    wireTasks();
    clearFind();
  }

  /* ---------- 회차 전환 ---------- */

  function goTo(id, push) {
    var entry = state.byId[id] || state.entries[0];
    if (!entry) return;

    var scrollTop = (state.current && state.current.id !== entry.id);

    state.current = entry;
    setActiveSession(entry.id);
    renderDoc(entry);
    document.title = (entry.data.title || entry.id) + " · 가온자리 모임 기록";

    var url = location.pathname + "?m=" + encodeURIComponent(entry.id);
    if (push && history.pushState) {
      history.pushState({ id: entry.id }, "", url);
    } else if (history.replaceState) {
      history.replaceState({ id: entry.id }, "", url);
    }

    closeDrawer();
    if (scrollTop) window.scrollTo({ top: 0, behavior: "auto" });
    writeStore(LS_LAST, entry.id);
    updateSpy();
  }

  /* ---------- 찾기 ---------- */

  function clearMarks() {
    Array.prototype.forEach.call(dom.doc.querySelectorAll("mark.hit"), function (mk) {
      var parent = mk.parentNode;
      if (!parent) return;
      parent.replaceChild(document.createTextNode(mk.textContent), mk);
      parent.normalize();
    });
    state.find.marks = [];
    state.find.idx = -1;
  }

  function clearFind() {
    clearMarks();
    state.find.q = "";
    if (dom.findInput) dom.findInput.value = "";
    if (dom.findCount) dom.findCount.textContent = "";
    setFindButtons(false);
  }

  function setFindButtons(on) {
    [dom.findPrev, dom.findNext, dom.findClear].forEach(function (b) {
      if (!b) return;
      if (on) {
        b.removeAttribute("hidden");
      } else {
        b.setAttribute("hidden", "");
      }
    });
  }

  function runFind(q) {
    clearMarks();
    state.find.q = q;
    if (!q || !q.trim()) {
      dom.findCount.textContent = "";
      setFindButtons(false);
      return;
    }
    var needle = q.toLowerCase();
    var walker = document.createTreeWalker(
      dom.doc,
      NodeFilter.SHOW_TEXT,
      {
        acceptNode: function (node) {
          if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
          var p = node.parentNode;
          if (!p) return NodeFilter.FILTER_REJECT;
          var tag = p.nodeName;
          if (tag === "SCRIPT" || tag === "STYLE" || tag === "MARK") return NodeFilter.FILTER_REJECT;
          if (p.classList && p.classList.contains("anchor")) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      },
      false
    );

    var nodes = [];
    var n;
    while ((n = walker.nextNode())) nodes.push(n);

    nodes.forEach(function (node) {
      var text = node.nodeValue;
      var lower = text.toLowerCase();
      var from = 0;
      var at;
      var pieces = [];
      var lastEnd = 0;
      while ((at = lower.indexOf(needle, from)) !== -1) {
        if (at > lastEnd) pieces.push(document.createTextNode(text.slice(lastEnd, at)));
        var mk = el("mark", "hit");
        mk.textContent = text.substr(at, needle.length);
        pieces.push(mk);
        lastEnd = at + needle.length;
        from = lastEnd;
      }
      if (pieces.length) {
        if (lastEnd < text.length) pieces.push(document.createTextNode(text.slice(lastEnd)));
        var frag = document.createDocumentFragment();
        pieces.forEach(function (p) {
          frag.appendChild(p);
        });
        node.parentNode.replaceChild(frag, node);
      }
    });

    state.find.marks = Array.prototype.slice.call(dom.doc.querySelectorAll("mark.hit"));
    dom.findCount.textContent = state.find.marks.length ? "0 / " + state.find.marks.length : "없음";
    setFindButtons(true);
    if (state.find.marks.length) {
      stepFind(1);
    }
  }

  function stepFind(dir) {
    var marks = state.find.marks;
    if (!marks.length) return;
    if (state.find.idx >= 0 && marks[state.find.idx]) {
      marks[state.find.idx].classList.remove("cur");
    }
    var next = state.find.idx + dir;
    if (next < 0) next = marks.length - 1;
    if (next >= marks.length) next = 0;
    state.find.idx = next;
    var mk = marks[next];
    mk.classList.add("cur");
    mk.scrollIntoView({ behavior: "smooth", block: "center" });
    dom.findCount.textContent = (next + 1) + " / " + marks.length;
  }

  /* ---------- 서랍 ---------- */

  function openDrawer() {
    dom.side.classList.add("open");
    dom.scrim.classList.add("show");
  }

  function closeDrawer() {
    dom.side.classList.remove("open");
    dom.scrim.classList.remove("show");
  }

  function toggleDrawer() {
    if (dom.side.classList.contains("open")) {
      closeDrawer();
    } else {
      openDrawer();
    }
  }

  /* ---------- 시작 ---------- */

  function boot() {
    dom.side = $("#side");
    dom.scrim = $("#scrim");
    dom.sessList = $("#sessList");
    dom.tocList = $("#tocList");
    dom.doc = $("#doc");
    dom.toolbar = $("#toolbar");
    dom.findInput = $("#findInput");
    dom.findCount = $("#findCount");
    dom.findPrev = $("#findPrev");
    dom.findNext = $("#findNext");
    dom.findClear = $("#findClear");
    dom.sessSearch = $("#sessSearch");

    $("#menuBtn").addEventListener("click", toggleDrawer);
    dom.scrim.addEventListener("click", closeDrawer);
    $("#printBtn").addEventListener("click", function () {
      window.print();
    });

    var lockNow = $("#lockNow");
    if (lockNow) {
      lockNow.addEventListener("click", function () {
        window.GMLock.lock();
      });
    }

    dom.sessSearch.addEventListener("input", function () {
      filterSessions(dom.sessSearch.value);
    });

    var timer = null;
    dom.findInput.addEventListener("input", function () {
      var q = dom.findInput.value;
      window.clearTimeout(timer);
      timer = window.setTimeout(function () {
        runFind(q);
      }, 180);
    });

    dom.findInput.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter") {
        ev.preventDefault();
        if (dom.findInput.value.trim() !== state.find.q) {
          runFind(dom.findInput.value);
        } else {
          stepFind(ev.shiftKey ? -1 : 1);
        }
      } else if (ev.key === "Escape") {
        clearFind();
        dom.findInput.blur();
      }
    });

    dom.findNext.addEventListener("click", function () {
      stepFind(1);
    });
    dom.findPrev.addEventListener("click", function () {
      stepFind(-1);
    });
    dom.findClear.addEventListener("click", function () {
      clearFind();
    });

    document.addEventListener("keydown", function (ev) {
      var tag = (ev.target && ev.target.tagName) || "";
      var typing = tag === "INPUT" || tag === "TEXTAREA" || ev.target.isContentEditable;
      if (!typing && (ev.key === "/" || (ev.key === "f" && (ev.metaKey || ev.ctrlKey)))) {
        ev.preventDefault();
        dom.findInput.focus();
        dom.findInput.select();
      }
    });

    window.addEventListener("scroll", function () {
      if (rafId) return;
      rafId = window.requestAnimationFrame(function () {
        rafId = null;
        updateSpy();
      });
    }, { passive: true });

    window.addEventListener("popstate", function () {
      var id = new URLSearchParams(location.search).get("m");
      if (id && state.byId[id] && (!state.current || state.current.id !== id)) {
        state.current = null;
        goTo(id, false);
      }
    });

    window.GMLock.ensureUnlocked()
      .then(function () {
        return loadIndex();
      })
      .then(function () {
        renderSessionList();
        var want = new URLSearchParams(location.search).get("m");
        var last = readStore(LS_LAST, null);
        var startId = (want && state.byId[want] && want) ||
          (last && state.byId[last] && last) ||
          (state.entries[0] && state.entries[0].id);
        if (!startId) {
          dom.doc.innerHTML =
            '<div class="state"><h2>아직 정리본이 없습니다</h2>' +
            "<p><code>sessions/index.json</code>에 정리본 파일 이름을 넣으면 여기에 붙습니다.</p></div>";
          return;
        }
        goTo(startId, false);
        if (location.hash) {
          var target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
          if (target) window.setTimeout(function () {
            target.scrollIntoView({ behavior: "auto", block: "start" });
          }, 60);
        }
      })
      .catch(function (err) {
        dom.doc.innerHTML =
          '<div class="state"><h2>정리본을 불러오지 못했습니다</h2>' +
          "<p>인터넷 연결을 확인한 뒤 다시 열어 주세요. 문제가 이어지면 아래 내용을 알려 주십시오.</p>" +
          "<p><code>" + String(err && err.message || err) + "</code></p></div>";
      });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
