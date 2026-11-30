/* 가온자리 모임 기록 — 작은 마크다운 해석기
   쓰는 문법만 정확히 처리합니다.
   제목(#, ##, ###), 문단, 목록(중첩 2단), 체크목록, 표, 인용/콜아웃, 굵게·기울임·코드·링크, 구분선 */
(function (root) {
  "use strict";

  var ALERT_LABELS = {
    note: "참고",
    important: "요점",
    warning: "확인 필요",
    tip: "요령",
    quote: "한 줄 결론"
  };

  function esc(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function hashKey(s) {
    var h = 5381, i;
    for (i = 0; i < s.length; i++) {
      h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    }
    return (h >>> 0).toString(36);
  }

  function inline(text) {
    var stash = [];
    var s = String(text);

    // `코드`
    s = s.replace(/`([^`]+)`/g, function (_, code) {
      stash.push("<code>" + esc(code) + "</code>");
      return "\u0001" + (stash.length - 1) + "\u0001";
    });

    s = esc(s);

    // 링크
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (_, label, href) {
      var blank = /^https?:/i.test(href) ? ' target="_blank" rel="noopener"' : "";
      return '<a href="' + href + '"' + blank + ">" + label + "</a>";
    });

    // 굵게 / 기울임
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/(^|[\s(])\*([^*\n]+)\*/g, "$1<em>$2</em>");
    s = s.replace(/(^|[\s(])_([^_\n]+)_/g, "$1<em>$2</em>");

    // 줄바꿈(문장 끝 공백 두 칸)
    s = s.replace(/ {2,}$/gm, "<br>");

    return s.replace(/\u0001(\d+)\u0001/g, function (_, i) {
      return stash[Number(i)];
    });
  }

  function slugify(text, used) {
    var s = String(text)
      .replace(/`/g, "")
      .replace(/[*_~]/g, "")
      .replace(/^\s*\d+[.)]\s*/, "")
      .toLowerCase()
      .replace(/[·\/&]/g, "-")
      .replace(/[\[\](){}#:;,.!?"'“”‘’、。→←↔%—–]/g, "")
      .trim()
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "");
    if (!s) s = "section";
    var base = s, n = 2;
    while (used[s]) {
      s = base + "-" + n;
      n += 1;
    }
    used[s] = true;
    return s;
  }

  function splitRow(line) {
    var l = line.trim();
    if (l.charAt(0) === "|") l = l.slice(1);
    if (l.charAt(l.length - 1) === "|") l = l.slice(0, -1);
    return l.split("|").map(function (c) {
      return c.trim();
    });
  }

  function isTableStart(lines, i) {
    if (i + 1 >= lines.length) return false;
    if (lines[i].trim().charAt(0) !== "|") return false;
    var sep = lines[i + 1].trim();
    if (!/^\|?[\s:\-|]+\|?$/.test(sep)) return false;
    return sep.indexOf("-") !== -1;
  }

  function isBlockStart(line) {
    return (
      /^\s*$/.test(line) ||
      /^\s*(#{1,6})\s+/.test(line) ||
      /^\s*(-{3,}|\*{3,})\s*$/.test(line) ||
      /^\s*>/.test(line) ||
      /^\s*([-*+]|\d+[.)])\s+/.test(line) ||
      /^\s*\|/.test(line)
    );
  }

  function parseListItems(lines, start) {
    var items = [];
    var i = start;
    while (i < lines.length) {
      var line = lines[i];
      if (/^\s*$/.test(line)) {
        // 목록 안 빈 줄: 다음 줄이 계속 목록이면 이어감
        var j = i + 1;
        if (j < lines.length && /^(\s*)([-*+]|\d+[.)])\s+/.test(lines[j])) {
          i = j;
          continue;
        }
        break;
      }
      var m = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
      if (!m) break;
      var indent = m[1].replace(/\t/g, "  ").length;
      items.push({
        indent: indent,
        ordered: /^\d/.test(m[2]),
        text: m[3]
      });
      i += 1;
    }
    return { items: items, next: i };
  }

  function buildList(items, pos, indent, ordered, ctx) {
    var html = ordered ? "<ol>" : "<ul>";
    var tasks = false;

    while (pos < items.length) {
      var it = items[pos];
      if (it.indent < indent) break;
      if (it.indent > indent) {
        var sub0 = buildList(items, pos, it.indent, it.ordered, ctx);
        html += sub0.html;
        pos = sub0.pos;
        continue;
      }
      if (it.ordered !== ordered) break;

      pos += 1;
      var inner = "";
      if (pos < items.length && items[pos].indent > indent) {
        var sub = buildList(items, pos, items[pos].indent, items[pos].ordered, ctx);
        inner = sub.html;
        pos = sub.pos;
      }

      var text = it.text;
      var task = text.match(/^\[( |x|X)\]\s+(.*)$/);
      if (task) {
        tasks = true;
        var done = task[1].toLowerCase() === "x";
        var label = task[2];
        var key = ctx.session + ":" + hashKey(label);
        html +=
          '<li class="task' + (done ? " done" : "") + '">' +
          '<label><input type="checkbox" data-task-key="' + key + '"' +
          (done ? " checked" : "") + ">" +
          '<span class="task-text">' + inline(label) + "</span></label>" +
          inner +
          "</li>";
      } else {
        html += "<li>" + inline(text) + inner + "</li>";
      }
    }

    html += ordered ? "</ol>" : "</ul>";
    if (tasks) {
      html = html.replace(/^<ul>/, '<ul class="tasks">');
    }
    return { html: html, pos: pos };
  }

  function renderBlocks(lines, ctx) {
    var out = [];
    var i = 0;

    while (i < lines.length) {
      var line = lines[i];

      if (/^\s*$/.test(line)) {
        i += 1;
        continue;
      }

      // 구분선
      if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
        out.push("<hr>");
        i += 1;
        continue;
      }

      // 제목
      var h = line.match(/^(#{1,6})\s+(.*?)\s*$/);
      if (h) {
        var level = h[1].length;
        var raw = h[2];
        var id = "";
        var idm = raw.match(/\s*\{#([^}]+)\}\s*$/);
        if (idm) {
          id = idm[1];
          raw = raw.slice(0, idm.index);
          ctx.usedIds[id] = true;
        } else {
          id = slugify(raw, ctx.usedIds);
        }
        if (level === 2) {
          ctx.toc.push({ id: id, text: raw.replace(/[*_`]/g, "") });
        }
        out.push(
          "<h" + level + ' id="' + esc(id) + '">' +
          '<a class="anchor" href="#' + id + '" aria-hidden="true" tabindex="-1"></a>' +
          inline(raw) + "</h" + level + ">"
        );
        i += 1;
        continue;
      }

      // 표
      if (isTableStart(lines, i)) {
        var head = splitRow(lines[i]);
        var rows = [];
        i += 2;
        while (i < lines.length && lines[i].trim().charAt(0) === "|") {
          rows.push(splitRow(lines[i]));
          i += 1;
        }
        var t = '<div class="table-wrap"><table' + (head.length >= 3 ? ' class="wide"' : '') + '><thead><tr>';
        head.forEach(function (c) {
          t += "<th>" + inline(c) + "</th>";
        });
        t += "</tr></thead><tbody>";
        rows.forEach(function (r) {
          t += "<tr>";
          head.forEach(function (_, ci) {
            t += "<td>" + inline(r[ci] || "") + "</td>";
          });
          t += "</tr>";
        });
        t += "</tbody></table></div>";
        out.push(t);
        continue;
      }

      // 인용 / 콜아웃
      if (/^\s*>/.test(line)) {
        var qlines = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) {
          qlines.push(lines[i].replace(/^\s*>\s?/, ""));
          i += 1;
        }
        var kind = "plain";
        var title = "";
        var first = (qlines[0] || "").match(/^\[!(\w+)\]\s*(.*)$/);
        if (first) {
          kind = first[1].toLowerCase();
          title = first[2] || "";
          qlines.shift();
        }
        if (!ALERT_LABELS[kind] && kind !== "plain") kind = "note";
        if (!title) title = ALERT_LABELS[kind] || "";

        var body = renderBlocks(qlines, {
          session: ctx.session,
          usedIds: ctx.usedIds,
          toc: []
        });

        if (kind === "plain" && !title) {
          out.push('<aside class="callout">' + body + "</aside>");
        } else {
          out.push(
            '<aside class="callout callout-' + kind + '">' +
            (title ? '<div class="callout-title">' + inline(title) + "</div>" : "") +
            '<div class="callout-body">' + body + "</div>" +
            "</aside>"
          );
        }
        continue;
      }

      // 목록
      if (/^(\s*)([-*+]|\d+[.)])\s+/.test(line)) {
        var parsed = parseListItems(lines, i);
        var list = buildList(parsed.items, 0, parsed.items[0].indent, parsed.items[0].ordered, ctx);
        var html = list.html;
        var pos = list.pos;
        // 목록 종류가 바뀌면 이어 붙임
        while (pos < parsed.items.length) {
          var again = buildList(parsed.items, pos, parsed.items[pos].indent, parsed.items[pos].ordered, ctx);
          html += again.html;
          if (again.pos === pos) break;
          pos = again.pos;
        }
        out.push(html);
        i = parsed.next;
        continue;
      }

      // 문단
      var para = [];
      while (i < lines.length && !isBlockStart(lines[i])) {
        para.push(lines[i]);
        i += 1;
      }
      if (para.length) {
        out.push("<p>" + inline(para.join("\n")) + "</p>");
      } else {
        i += 1;
      }
    }

    return out.join("\n");
  }

  function render(markdown, options) {
    var opts = options || {};
    var ctx = {
      session: opts.session || "session",
      usedIds: {},
      toc: []
    };
    var body = String(markdown).replace(/\r\n?/g, "\n").replace(/\t/g, "  ");
    var html = renderBlocks(body.split("\n"), ctx);
    return { html: html, toc: ctx.toc };
  }

  root.MD = { render: render, inline: inline, slugify: slugify };
})(typeof window !== "undefined" ? window : this);
