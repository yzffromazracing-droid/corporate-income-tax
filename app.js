(function () {
  "use strict";

  var PAGE_SIZE = 50;
  // 出典の内部名 → 画面上の種別コード・表示名
  var TYPES = {
    tsu: { source: "tsutatsu", label: "法人税基本通達", short: "基本通達" },
    so: { source: "sochiho", label: "措置法通達", short: "措置法通達" },
    ta: { source: "taxanswer", label: "タックスアンサー", short: "タックスアンサー" },
    qa: { source: "shitsugi", label: "質疑応答事例", short: "質疑応答事例" },
    bk: { source: "bunsho", label: "文書回答事例", short: "文書回答事例" },
    fq: { source: "faq", label: "国税庁のQ&A・FAQ", short: "Q&A・FAQ" },
    tk: { source: "taisei", label: "令和9年度税制改正大綱", short: "税制改正大綱" },
    hl: { source: "hojinzeiho", label: "法人税法", short: "法人税法", law: true },
    hr: { source: "hojinzeirei", label: "法人税法施行令", short: "施行令", law: true },
    hk: { source: "hojinzeikisoku", label: "法人税法施行規則", short: "施行規則", law: true },
    sh: { source: "sochihou", label: "租税特別措置法", short: "措置法", law: true },
    sr: { source: "sochirei", label: "租税特別措置法施行令", short: "措置法施行令", law: true },
    sk: { source: "sochikisoku", label: "租税特別措置法施行規則", short: "措置法施行規則", law: true },
  };
  var TYPE_OF = { tsutatsu: "tsu", sochiho: "so", taxanswer: "ta", shitsugi: "qa", bunsho: "bk", faq: "fq", taisei: "tk", hojinzeiho: "hl", hojinzeirei: "hr", hojinzeikisoku: "hk", sochihou: "sh", sochirei: "sr", sochikisoku: "sk" };
  var TABS = ["dict", "taisei", "horei", "tsu", "nta"];
  // サブタブのあるタブ（先頭が既定）
  var SUBS = { horei: ["hl", "hr", "hk", "sh", "sr", "sk"], tsu: ["kihon", "so"], nta: ["ta", "qa", "bk", "fq"] };
  // 種別ごとの掲載先（タブ・サブタブ・一覧の要素ID接頭辞）
  var HOME = {
    tk: { tab: "taisei", sub: "taisei" },
    hl: { tab: "horei", sub: "hl" },
    hr: { tab: "horei", sub: "hr" },
    hk: { tab: "horei", sub: "hk" },
    sh: { tab: "horei", sub: "sh" },
    sr: { tab: "horei", sub: "sr" },
    sk: { tab: "horei", sub: "sk" },
    tsu: { tab: "tsu", sub: "kihon" },
    so: { tab: "tsu", sub: "so" },
    ta: { tab: "nta", sub: "ta" },
    qa: { tab: "nta", sub: "qa" },
    bk: { tab: "nta", sub: "bk" },
    fq: { tab: "nta", sub: "fq" },
  };
  var REF_PREVIEW = 8; // 益金・損金などのテーマで出典ごとに最初に表示する件数
  var INSTANCES = {};

  var ARTICLES = [];
  var ARTICLES_BY_ID = {};
  var YOMI_R = []; // 読み（ひらがな、読みの順）
  var YOMI_S = []; // 同じ位置の読みを持つ表記の配列

  function $(id) {
    return document.getElementById(id);
  }

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (key) {
      if (key === "text") node.textContent = attrs[key];
      else if (key === "html") node.innerHTML = attrs[key];
      else node.setAttribute(key, attrs[key]);
    });
    (children || []).forEach(function (child) {
      if (child) node.appendChild(child);
    });
    return node;
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* ---------- 検索 ---------- */

  // 全角英数・全角ハイフン等を半角に寄せ、大文字小文字を同一視する
  function norm(s) {
    return (s || "")
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[‐‑‒–—―−]/g, "-");
  }

  /* 検索語がひらがな・カタカナだけのときは、読み表（data/yomi.json）で読みがその語で始まる表記にも一致させる。
   * inc は「どれかに一致すればよい語の組」の配列、terms は強調表示に使う語の一覧 */
  function parseQuery(q) {
    var inc = [];
    var exc = [];
    norm(q)
      .split(/\s+/)
      .filter(Boolean)
      .forEach(function (t) {
        if (t.length > 1 && t.charAt(0) === "-" && !/^-\d/.test(t)) {
          yomiGroups(t.slice(1)).forEach(function (g) {
            exc.push.apply(exc, g);
          });
        } else {
          inc.push.apply(inc, yomiGroups(t));
        }
      });
    var terms = [];
    inc.forEach(function (g) {
      terms.push.apply(terms, g);
    });
    return { inc: inc, exc: exc, terms: terms };
  }

  function toHiragana(s) {
    return s.replace(/[ァ-ヶ]/g, function (c) {
      return String.fromCharCode(c.charCodeAt(0) - 0x60);
    });
  }

  // 読みが r で始まる表記（ほかの表記を含む長い表記は、短い表記で一致するので除く）
  function yomiPrefix(r, exact) {
    var lo = 0;
    var hi = YOMI_R.length;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (YOMI_R[mid] < r) lo = mid + 1;
      else hi = mid;
    }
    var found = [];
    for (var i = lo; i < YOMI_R.length && YOMI_R[i].indexOf(r) === 0; i++) {
      if (exact && YOMI_R[i] !== r) break;
      found.push.apply(found, YOMI_S[i]);
    }
    found.sort(function (x, y) {
      return x.length - y.length;
    });
    var kept = [];
    found.forEach(function (w) {
      if (kept.length >= 60) return;
      for (var k = 0; k < kept.length; k++) if (w.indexOf(kept[k]) !== -1) return;
      kept.push(norm(w));
    });
    return kept;
  }

  // 検索語 t を語の組の配列にする。読みに合う表記がなければ、読みを前後に分けてそれぞれの表記を探す
  function yomiGroups(t) {
    if (!YOMI_R.length || t.length < 2 || !/^[ぁ-ゖァ-ヺー]+$/.test(t)) return [[t]];
    var h = toHiragana(t);
    var hit = yomiPrefix(h, false);
    if (hit.length) return [[t].concat(hit)];
    for (var k = h.length - 1; k >= 2; k--) {
      if (h.length - k < 2) continue;
      var left = yomiPrefix(h.slice(0, k), true);
      if (!left.length) continue;
      var rest = yomiGroups(h.slice(k));
      if (rest.length === 1 && rest[0].length === 1) continue;
      return [left].concat(rest);
    }
    return [[t]];
  }

  function blocksText(blocks) {
    return blocks
      .map(function (b) {
        if (b[0] === "t") {
          return b[1]
            .map(function (row) {
              return row
                .map(function (c) {
                  return c.x;
                })
                .join(" ");
            })
            .join("\n");
        }
        return b[b.length - 1];
      })
      .join("\n");
  }

  function searchArticles(list, q, filter) {
    var query = parseQuery(q);
    var out = [];
    list.forEach(function (a) {
      if (filter.type && a.type !== filter.type) return;
      if (filter.category && a.category !== filter.category) return;
      if (filter.tree && a.treeKey.indexOf(filter.tree) !== 0) return;
      if (filter.cls && !a.tags[filter.cls]) return;
      if (filter.topic && a.tags[filter.cls].topic !== filter.topic) return;
      var score = 0;
      for (var i = 0; i < query.exc.length; i++) if (a.norm.indexOf(query.exc[i]) !== -1) return;
      for (var j = 0; j < query.inc.length; j++) {
        // 組のうち一致する語のうち、いちばん高い点を採る
        var best = -1;
        query.inc[j].forEach(function (t) {
          if (a.norm.indexOf(t) === -1) return;
          var sc = 0;
          if (a.noNorm === t || a.altNorm === t) sc += 1000;
          else if (a.noNorm.indexOf(t) === 0 || (a.altNorm && a.altNorm.indexOf(t) === 0)) sc += 200;
          if (a.titleNorm.indexOf(t) !== -1) sc += 50;
          if (a.pathNorm.indexOf(t) !== -1) sc += 10;
          var p = -1;
          var c = 0;
          while ((p = a.bodyNorm.indexOf(t, p + 1)) !== -1 && c < 20) c++;
          if (sc + c > best) best = sc + c;
        });
        if (best < 0) return;
        score += best;
      }
      out.push({ a: a, score: score });
    });
    if (query.inc.length) {
      out.sort(function (x, y) {
        return y.score - x.score || x.a.order - y.a.order;
      });
    }
    return out.map(function (x) {
      return x.a;
    });
  }

  // 検索語を <mark> で強調した HTML を返す（正規化前後の文字位置を対応付けて強調する）
  function highlight(text, terms) {
    if (!terms.length) return esc(text);
    var map = [];
    var normed = "";
    for (var i = 0; i < text.length; i++) {
      var ch = norm(text.charAt(i));
      for (var k = 0; k < ch.length; k++) map.push(i);
      normed += ch;
    }
    var marks = new Array(text.length + 1).fill(0);
    terms.forEach(function (t) {
      var p = -1;
      while ((p = normed.indexOf(t, p + 1)) !== -1) {
        marks[map[p]] += 1;
        marks[map[p + t.length - 1] + 1] -= 1;
      }
    });
    var html = "";
    var depth = 0;
    var open = false;
    for (var j = 0; j < text.length; j++) {
      depth += marks[j];
      if (depth > 0 && !open) {
        html += "<mark>";
        open = true;
      }
      if (depth <= 0 && open) {
        html += "</mark>";
        open = false;
      }
      html += esc(text.charAt(j));
    }
    return html + (open ? "</mark>" : "");
  }

  // 検索語が本文にだけ一致したとき、一致箇所の前後を見出しの下に出す
  function snippet(a, terms) {
    var flat = a.bodyText.replace(/\s+/g, " ");
    var nf = norm(flat);
    var pos = -1;
    terms.forEach(function (t) {
      var p = nf.indexOf(t);
      if (p !== -1 && (pos === -1 || p < pos)) pos = p;
    });
    if (pos === -1) return "";
    var start = Math.max(0, pos - 40);
    return (start > 0 ? "…" : "") + flat.slice(start, start + 120) + (start + 120 < flat.length ? "…" : "");
  }

  /* ---------- 法令の条番号へのリンク ---------- */

  var LAW_SRC = { hl: "hojinzeiho", hr: "hojinzeirei", hk: "hojinzeikisoku", sh: "sochihou", sr: "sochirei", sk: "sochikisoku" };
  // 条番号の前の法令名 → 法令。「法」「令」「規則」の略称は、通達（基本通達・措置法通達の凡例）と施行令・施行規則の本文で使われる
  var LAW_PREFIX = {
    法人税法: "hl", 法人税法施行令: "hr", 法人税法施行規則: "hk", 法: "hl", 令: "hr", 規則: "hk",
    租税特別措置法: "sh", 租税特別措置法施行令: "sr", 租税特別措置法施行規則: "sk", 措置法: "sh", 措置法令: "sr", 措置法規則: "sk",
  };
  var ABBR_DOCS = { tsu: true, so: true, hr: true, hk: true, sr: true, sk: true };
  // 租税特別措置法施行令・施行規則の本文では「法」は租税特別措置法、「令」は同施行令を指す
  var SOCHI_ABBR = { sr: { 法: "sh" }, sk: { 法: "sh", 令: "sr" } };
  // 質疑応答事例・タックスアンサー等の根拠法令の略称（法法 22 の 2 ①、法令 13、法規 27 など）
  var LAW_ABBR = { 法法: "hl", 法令: "hr", 法規: "hk", 措法: "sh", 措令: "sr", 措規: "sk" };
  var KNUM = "0-9０-９〇一二三四五六七八九十百千";
  var REF_RE = new RegExp("(租税特別措置法施行規則|租税特別措置法施行令|租税特別措置法|措置法規則|措置法令|措置法|法人税法施行規則|法人税法施行令|法人税法|規則|法|令)?第([" + KNUM + "]+)条((?:の[" + KNUM + "]+)*)", "g");
  var ABBR_RE = /(法法|法令|法規|措法|措令|措規)([0-9０-９]+(?:の[0-9０-９]+)*)/g;
  // 同じ法令の条名を並べるときのつなぎ（項・号・見出しの括弧・「及び」など）。これだけを挟む条番号は前の条番号と同じ法令とみなす
  var CHAIN_RE = new RegExp(
    "^(?:第[" + KNUM + "]+(?:項|号)(?:の[" + KNUM + "]+)*|[イロハニホヘトチリヌルヲワカヨタレソツネナラムウ]|[(（][0-9０-９一二三四五六七八九十]+[)）]|《[^》]*》|（[^（）]*）|各号|、|，|及び|又は|並びに|若しくは|から|まで|\\s)*$"
  );

  function isKanji(ch) {
    return !!ch && /[\u3400-\u9fff々〆ヶ]/.test(ch);
  }

  function toInt(s) {
    s = s.normalize("NFKC");
    if (/^[0-9]+$/.test(s)) return parseInt(s, 10);
    var D = { "〇": 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
    var U = { 十: 10, 百: 100, 千: 1000 };
    var total = 0;
    var cur = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charAt(i);
      if (c in D) cur = cur * 10 + D[c];
      else if (c in U) {
        total += (cur || 1) * U[c];
        cur = 0;
      } else return NaN;
    }
    return total + cur;
  }

  function lawId(type, main, subs) {
    var nums = [toInt(main)].concat(
      (subs || "")
        .split("の")
        .filter(Boolean)
        .map(toInt)
    );
    return LAW_SRC[type] + ":" + nums.join("_");
  }

  /* 本文中の法人税法・施行令・施行規則の条番号を探し、[{ s: 開始, e: 終了, id }] を返す（収録している条だけ）。
   * docType は本文の種別。法令名のない「第○条」は、条文の中では同じ法令、前の条番号から「及び」などでつながるときは前と同じ法令とする。
   * 前が漢字の「法」「令」（所得税法・措置法令・同法など）はほかの法令なので、つながる条番号ごとリンクしない */
  function findLawRefs(text, docType) {
    var out = [];
    if (!/第|法法|法令|法規/.test(text)) return out;
    var prevEnd = -1;
    var prevLaw = null;
    var m;
    REF_RE.lastIndex = 0;
    while ((m = REF_RE.exec(text))) {
      var prefix = m[1] || "";
      var before = text.charAt(m.index - 1);
      var law = null; // null：リンクしない
      var chained = prevEnd >= 0 && CHAIN_RE.test(text.slice(prevEnd, m.index));
      if (prefix) {
        var abbr = prefix.length <= 2;
        if (isKanji(before)) law = null;
        else if (abbr && !ABBR_DOCS[docType]) law = null;
        else law = (SOCHI_ABBR[docType] || {})[prefix] || LAW_PREFIX[prefix];
        if (prefix === "法" && (docType === "hl" || docType === "sh")) law = null;
      } else if (chained) {
        law = prevLaw;
      } else if (LAW_SRC[docType] && !isKanji(before) && before !== "）" && before !== ")") {
        law = docType;
      }
      prevEnd = m.index + m[0].length;
      prevLaw = law;
      if (!law) continue;
      var id = lawId(law, m[2], m[3]);
      if (ARTICLES_BY_ID[id]) out.push({ s: m.index, e: prevEnd, id: id });
    }
    ABBR_RE.lastIndex = 0;
    while ((m = ABBR_RE.exec(text))) {
      if (isKanji(text.charAt(m.index - 1))) continue;
      var t = LAW_ABBR[m[1]];
      var id2 = lawId(t, m[2].split("の")[0], m[2].split("の").slice(1).join("の"));
      if (ARTICLES_BY_ID[id2]) out.push({ s: m.index, e: m.index + m[0].length, id: id2 });
      // 「法法2、75の2、122」のように、読点で続く番号は同じ法令の条
      var rest = /^(?:[①-⑳㉑-㉟]|[一二三四五六七八九十]+|[イロハニホヘト]|[(（][0-9０-９]+[)）])*/;
      var pos = m.index + m[0].length;
      for (;;) {
        pos += rest.exec(text.slice(pos))[0].length;
        var nx = /^、\s?([0-9０-９]+(?:の[0-9０-９]+)*)/.exec(text.slice(pos));
        if (!nx) break;
        var id3 = lawId(t, nx[1].split("の")[0], nx[1].split("の").slice(1).join("の"));
        var st = pos + nx[0].length - nx[1].length;
        if (ARTICLES_BY_ID[id3]) out.push({ s: st, e: pos + nx[0].length, id: id3 });
        pos += nx[0].length;
      }
      ABBR_RE.lastIndex = Math.max(ABBR_RE.lastIndex, pos);
    }
    out.sort(function (x, y) {
      return x.s - y.s;
    });
    return out.filter(function (r, i) {
      return !i || r.s >= out[i - 1].e;
    });
  }

  // 検索語の強調に加えて、条番号を法令タブの該当条へのリンクにした HTML
  function richText(text, terms, docType, selfId) {
    var refs = findLawRefs(text, docType).filter(function (r) {
      return r.id !== selfId;
    });
    if (!refs.length) return highlight(text, terms);
    var html = "";
    var pos = 0;
    refs.forEach(function (r) {
      var a = ARTICLES_BY_ID[r.id];
      var h = HOME[a.type];
      html += highlight(text.slice(pos, r.s), terms);
      html +=
        '<a class="law-ref" href="#tab=' + h.tab + "&sub=" + h.sub + "&id=" + encodeURIComponent(r.id) + '" data-ref="' + esc(r.id) + '" title="' + esc(TYPES[a.type].label + " " + a.number + "（" + a.title + "）") + '">' +
        highlight(text.slice(r.s, r.e), terms) +
        "</a>";
      pos = r.e;
    });
    return html + highlight(text.slice(pos), terms);
  }

  /* ---------- 全文の表示 ---------- */

  function renderArticleBlocks(blocks, terms, doc) {
    var box = el("div", { class: "article-body" });
    var type = doc ? doc.type : "";
    var self = doc ? doc.id : "";
    function hl(t) {
      return richText(t, terms, type, self);
    }
    box.addEventListener("click", function (e) {
      var link = e.target.closest && e.target.closest("a.law-ref");
      if (!link || e.ctrlKey || e.metaKey || e.shiftKey) return;
      var a = ARTICLES_BY_ID[link.getAttribute("data-ref")];
      if (!a) return;
      e.preventDefault();
      openArticle(a, true);
    });
    var list = null;
    blocks.forEach(function (b) {
      if (b[0] !== "li") list = null;
      if (b[0] === "h") {
        box.appendChild(el(b[1] <= 2 ? "h4" : "h5", { class: "article-h", html: hl(b[2]) }));
      } else if (b[0] === "p") {
        box.appendChild(el("p", { class: "article-p", html: hl(b[1]) }));
      } else if (b[0] === "i") {
        // 法令の号・イロハ（字下げの深さ）
        box.appendChild(el("p", { class: "article-p article-i article-i" + Math.min(b[1], 6), html: hl(b[2]) }));
      } else if (b[0] === "li") {
        if (!list) {
          list = el("ul", { class: "article-ul" });
          box.appendChild(list);
        }
        list.appendChild(el("li", { class: "article-p", html: hl(b[1]) }));
      } else if (b[0] === "t") {
        var table = el("table", { class: "article-table" });
        b[1].forEach(function (row) {
          var tr = el("tr");
          row.forEach(function (c) {
            var attrs = { html: hl(c.x) };
            if (c.r > 1) attrs.rowspan = String(c.r);
            if (c.c > 1) attrs.colspan = String(c.c);
            tr.appendChild(el(c.h ? "th" : "td", attrs));
          });
          table.appendChild(tr);
        });
        box.appendChild(el("div", { class: "article-table-wrap" }, [table]));
      }
    });
    return box;
  }

  function sourceUrl(a) {
    // 通達はページ内の該当番号へテキストフラグメントで移動（対応ブラウザのみ）
    if ((a.type === "tsu" || a.type === "so") && a.number) return a.url + "#:~:text=" + encodeURIComponent(a.number).replace(/-/g, "%2D");
    return a.url;
  }

  function noLabel(a) {
    if (a.type === "ta") return "No." + a.number;
    if (a.type === "bk") return [a.date, a.dept].filter(Boolean).join("　");
    return a.number;
  }

  function renderOne(a, terms, opts) {
    var titleParts = [];
    var no = noLabel(a);
    var isTsutatsu = a.type === "tsu" || a.type === "so";
    // 法令は条の属する款・目など（下位の 2 階層）を出す
    var path = isTsutatsu ? a.path.slice(1).join(" › ") : a.type === "tk" ? a.path.join(" › ") : TYPES[a.type].law ? a.path.slice(1).slice(-2).join(" › ") : opts.showType ? a.category : "";
    if (no || path) {
      titleParts.push(
        el("span", { class: "article-no" }, [
          no ? el("span", { html: highlight(no, terms) }) : null,
          path ? el("span", { class: "article-path", text: (no ? "　" : "") + path }) : null,
        ])
      );
    }
    titleParts.push(el("span", { class: "item-name", html: highlight(a.title, terms) }));
    var snip = terms.length && a.titleNorm.indexOf(terms[0]) === -1 ? snippet(a, terms) : "";
    if (snip) titleParts.push(el("span", { class: "article-snippet", html: highlight(snip, terms) }));

    var head = [];
    if (opts.showType) head.push(el("span", { class: "badge article-type badge-" + a.type, text: TYPES[a.type].short }));
    head.push(el("span", { class: "article-title" }, titleParts));
    var summary = el("summary", { class: "item-head article-head" }, head);

    var body = el("div", { class: "item-body" });
    var details = el("details", {}, [summary, body]);
    // 全文は開いたときに描画する（通達は合わせて 2,000 件を超えるため）
    details.addEventListener("toggle", function () {
      if (!details.open || body.childNodes.length) return;
      if (a.asof) body.appendChild(el("p", { class: "article-asof", text: a.asof + "現在の法令・通達等に基づく内容" }));
      body.appendChild(renderArticleBlocks(a.blocks, terms, a));
      body.appendChild(
        el("p", {}, [
          el("a", { class: "article-link", href: sourceUrl(a), target: "_blank", rel: "noopener", text: TYPES[a.type].law ? "e-Gov法令検索の原文を開く ↗" : a.type === "tk" ? "税制改正大綱の原文（PDF）を開く ↗" : "国税庁の原文を開く ↗" }),
        ])
      );
    });
    return el("li", { class: "item article item-" + a.type }, [details]);
  }

  /*
   * 検索・絞り込み・一覧の 1 セットを作る。
   * prefix : 要素IDの接頭辞（例：tsu → #tsu-q, #tsu-results …）
   * opts.classes  : 「すべて」の右に出す整理区分（bunrui.js）のボタンの配列（省略時はボタンを出さない）
   * opts.types    : 整理区分の右に出す種別ボタンの種別コードの配列（省略可）
   * opts.subClasses : { 親の区分: [内訳の区分, …] }。内訳は親を選んだときに 2 段目に表示する
   * opts.topicChips : テーマの一覧をボタン（3 段目）で表示する区分の配列。この区分では分類の選択欄の代わりに使う
   * opts.extraChips : { 区分: [{ key, name, render(ul, q) }] }。3 段目の「すべてのテーマ」の次に置く、テーマ以外の表示（法定耐用年数の表など）
   * opts.only     : この種別の記事だけを扱う
   * opts.showType : 各項目に種別バッジを出す
   * opts.allLabel : 分類の選択肢の「すべて」の表記
   * opts.tree     : 分類の選択欄を編・章・節・款・目の目次（字下げ付き）にする（法令）
   */
  function setupDocTab(prefix, opts) {
    var st = { q: "", type: "", category: "", limit: PAGE_SIZE, focus: "" };
    var list = ARTICLES.filter(function (a) {
      return !opts.only || a.type === opts.only;
    });
    var chips = $(prefix + "-type-filters");
    var select = $(prefix + "-category-filter");

    // 2 段目に置く区分（「益金」「損金」を選ぶと、その下に内訳のボタンを出す）
    var subOf = opts.subClasses || {};
    var parentOf = {};
    Object.keys(subOf).forEach(function (p) {
      subOf[p].forEach(function (c) {
        parentOf[c] = p;
      });
    });
    var subChips = $(prefix + "-sub-filters");
    var topicChips = $(prefix + "-topic-filters");
    var topicFor = {};
    (opts.topicChips || []).forEach(function (c) {
      topicFor[c] = true;
    });
    var topicType = null;

    function chipButton(code, label) {
      var btn = el("button", {
        class: "chip" + (code ? " chip-" + code : ""),
        type: "button",
        "data-type": code,
        "aria-pressed": "false",
        text: label,
      });
      btn.addEventListener("click", function () {
        choose(code);
      });
      return btn;
    }

    function setActive(box, code) {
      Array.prototype.forEach.call(box.children, function (b) {
        var active = b.getAttribute("data-type") === code;
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-pressed", String(active));
      });
    }

    // 1 段目は親の区分を選択状態にし、親に内訳があれば 2 段目を表示する
    function refreshChips() {
      var top = parentOf[st.type] || st.type;
      setActive(chips, top);
      if (!subChips) return;
      var parent = subOf[top] ? top : "";
      subChips.hidden = !parent;
      subChips.textContent = "";
      if (!parent) return;
      [parent].concat(subOf[parent]).forEach(function (code) {
        subChips.appendChild(chipButton(code, code === parent ? BUNRUI[parent].label + "（全体）" : BUNRUI[code].label));
      });
      setActive(subChips, st.type);
    }

    // 3 段目：選んだ区分のテーマのタイトルを並べ、押すとそのテーマだけを表示する
    function syncTopicChips() {
      if (!topicChips) return;
      var show = !!topicFor[st.type];
      topicChips.hidden = !show;
      select.hidden = show;
      if (!show) {
        topicType = null;
        return;
      }
      if (topicType !== st.type) {
        topicType = st.type;
        topicChips.textContent = "";
        [{ key: "", name: "すべてのテーマ" }]
          .concat((opts.extraChips || {})[st.type] || [])
          .concat(
            BUNRUI[st.type].topics.map(function (t) {
              return { key: "topic|" + t.name, name: t.name };
            })
          )
          .forEach(function (t) {
            var btn = el("button", { class: "chip" + (t.render ? " chip-extra" : ""), type: "button", "data-type": t.key, "aria-pressed": "false", title: t.name, text: t.name });
            btn.addEventListener("click", function () {
              st.category = t.key;
              select.value = t.key;
              if (st.focus) clearFocus();
              renderList(true);
              if (btn.scrollIntoView) btn.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
            });
            topicChips.appendChild(btn);
          });
        topicChips.scrollLeft = 0;
      }
      setActive(topicChips, st.category);
    }

    function choose(code) {
      st.type = code;
      refreshChips();
      // 横スクロールの列で、押したボタンが見える位置に来るようにする
      [chips, subChips].forEach(function (box) {
        var b = box && box.querySelector('.is-active[data-type="' + code + '"]');
        if (b && b.scrollIntoView) b.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
      });
      fillCategories();
      renderList(true);
    }

    if ((opts.classes || opts.types) && chips) {
      [""].concat(opts.classes || [], opts.types || []).forEach(function (code) {
        if (parentOf[code]) return;
        chips.appendChild(chipButton(code, !code ? "すべて" : BUNRUI[code] ? BUNRUI[code].label : TYPES[code].label));
      });
      refreshChips();
    }


    select.addEventListener("change", function (e) {
      st.category = e.target.value;
      if (st.focus) clearFocus();
      renderList(true);
    });
    $(prefix + "-q").addEventListener("input", function (e) {
      st.q = e.target.value;
      if (st.focus) clearFocus();
      renderList(true);
    });

    // 辞書（益金・損金など）から移動してきた項目だけを開いて表示する
    function clearFocus() {
      st.focus = "";
      if (view.id) {
        view.id = "";
        writeHash();
      }
    }
    INSTANCES[prefix] = {
      focus: function (id) {
        if (st.focus === id) return;
        st.focus = id;
        if (id) {
          st.q = "";
          $(prefix + "-q").value = "";
          st.category = "";
          select.value = "";
        }
        renderList(true);
      },
      // あとから読み込んだ項目（法令など）を一覧に加える
      addItems: function (items) {
        items.forEach(function (a) {
          if (!opts.only || a.type === opts.only) list.push(a);
        });
        fillCategories();
        renderList(false);
      },
    };

    // 種別に応じて分類の選択肢を作り直す（国税庁の目次順）。益金・損金などではテーマの一覧にする
    function fillCategories() {
      var seen = {};
      select.textContent = "";
      var found = false;
      if (BUNRUI[st.type]) {
        select.appendChild(el("option", { value: "", text: "すべてのテーマ" }));
        BUNRUI[st.type].topics.forEach(function (t) {
          var key = "topic|" + t.name;
          if (key === st.category) found = true;
          select.appendChild(el("option", { value: key, text: t.name }));
        });
        ((opts.extraChips || {})[st.type] || []).forEach(function (x) {
          if (x.key === st.category) found = true;
        });
        if (!found) st.category = "";
        select.value = st.category;
        return;
      }
      select.appendChild(el("option", { value: "", text: opts.allLabel || "すべての分類" }));
      if (opts.tree) {
        // 目次：見出しを出てきた順に、階層の深さだけ字下げして並べる
        list.forEach(function (a) {
          for (var d = 0; d < a.path.length; d++) {
            var key = "tree|" + a.path.slice(0, d + 1).join("\u0001") + "\u0001";
            if (seen[key]) continue;
            seen[key] = true;
            if (key === st.category) found = true;
            select.appendChild(el("option", { value: key, text: new Array(d + 1).join("\u3000") + a.path[d] }));
          }
        });
        if (!found) st.category = "";
        select.value = st.category;
        return;
      }
      list.forEach(function (a) {
        if (st.type && a.type !== st.type) return;
        var key = a.type + "|" + a.category;
        if (seen[key]) return;
        seen[key] = true;
        if (key === st.category) found = true;
        var label = opts.showType && !st.type ? TYPES[a.type].short + "：" + a.category : a.category;
        select.appendChild(el("option", { value: key, text: label }));
      });
      if (!found) st.category = "";
      select.value = st.category;
    }

    function renderList(resetLimit) {
      if (resetLimit) st.limit = PAGE_SIZE;
      // 分類の値は「種別|分類」（種別をまたいで同名の分類があるため）、益金・損金などのテーマは「topic|テーマ」
      var cls = BUNRUI[st.type] ? st.type : "";
      syncTopicChips();
      if (st.focus) return renderFocus();
      var extra = ((opts.extraChips || {})[st.type] || []).filter(function (x) {
        return x.key === st.category;
      })[0];
      if (extra) {
        var box = $(prefix + "-results");
        box.textContent = "";
        $(prefix + "-count").textContent = "";
        return extra.render(box, st.q, $(prefix + "-count"));
      }
      var sep = st.category.indexOf("|");
      var isTopic = st.category.indexOf("topic|") === 0;
      var isTree = st.category.indexOf("tree|") === 0;
      var results = searchArticles(list, st.q, {
        type: cls || isTree ? "" : sep >= 0 ? st.category.slice(0, sep) : st.type,
        category: !isTopic && !isTree && sep >= 0 ? st.category.slice(sep + 1) : "",
        tree: isTree ? st.category.slice(5) : "",
        cls: cls,
        topic: isTopic ? st.category.slice(6) : "",
      });
      var terms = parseQuery(st.q).terms;
      var ul = $(prefix + "-results");
      ul.textContent = "";
      $(prefix + "-count").textContent =
        st.q.trim() || st.category || st.type ? results.length + " 件" : "全 " + results.length + " 件";
      if (cls) return renderTopics(ul, cls, results, terms);
      results.slice(0, st.limit).forEach(function (a) {
        ul.appendChild(renderOne(a, terms, opts));
      });
      if (!results.length) {
        ul.appendChild(el("li", { class: "empty" }, [el("p", { text: "該当する項目が見つかりませんでした。" })]));
      }
      if (results.length > st.limit) {
        var more = el("button", {
          class: "btn btn-ghost more",
          type: "button",
          text: "さらに表示（残り " + (results.length - st.limit) + " 件）",
        });
        more.addEventListener("click", function () {
          st.limit += PAGE_SIZE;
          renderList(false);
        });
        ul.appendChild(el("li", { class: "empty" }, [more]));
      }
      if (results.length === 1) ul.querySelector("details").open = true;
    }

    function renderFocus() {
      var ul = $(prefix + "-results");
      ul.textContent = "";
      var hit = list.filter(function (a) {
        return a.id === st.focus;
      });
      var fromDict = history.state && history.state.fromDict;
      var fromRef = history.state && history.state.fromRef;
      var back = el("button", { class: "btn btn-ghost", type: "button", text: fromRef ? "← 前の条文・記事に戻る" : fromDict ? "← 辞書の一覧に戻る" : "← 辞書へ" });
      back.addEventListener("click", function () {
        if (fromDict) history.back();
        else location.hash = "";
      });
      var all = el("button", { class: "btn btn-ghost", type: "button", text: "この一覧をすべて表示" });
      all.addEventListener("click", function () {
        clearFocus();
        renderList(true);
      });
      ul.appendChild(el("li", { class: "focus-bar" }, [back, all]));
      hit.forEach(function (a) {
        ul.appendChild(renderOne(a, [], opts));
      });
      if (hit.length) ul.querySelector("details").open = true;
      $(prefix + "-count").textContent = hit.length ? "選択した項目を表示しています" : "該当する項目が見つかりませんでした。";
    }

    // 益金・損金・資本的支出と修繕費・繰延資産・引当金・役員報酬と給与・交際費等・寄附金・租税公課・貸倒損失・保険料・減価償却・特別償却・圧縮記帳・繰越欠損金・組織再編成：テーマごとにタイトル・説明文と、関連する通達・記事のタイトル（番号）の一覧を出す。
    // 項目を押すと、その項目が掲載されているタブに移動して全文を開く
    function renderTopics(ul, cls, results, terms) {
      var c = BUNRUI[cls];
      ul.appendChild(
        el("li", { class: "class-intro" }, [
          el("h2", { class: "class-title", text: c.label }),
          el("p", { class: "class-desc", text: c.desc }),
          el("p", { class: "class-note", text: "説明は本辞書による概要です。項目を押すと、掲載先のタブで全文と国税庁の原文リンクを表示します。" }),
        ])
      );
      var topicFilter = st.category.indexOf("topic|") === 0 ? st.category.slice(6) : "";
      c.topics.forEach(function (t) {
        if (topicFilter && t.name !== topicFilter) return;
        var items = results.filter(function (a) {
          return a.tags[cls].topic === t.name;
        });
        if (!items.length && st.q.trim()) return;
        var groups = [];
        Object.keys(TYPES).forEach(function (code) {
          var g = items.filter(function (a) {
            return a.type === code;
          });
          if (g.length) groups.push(renderRefGroup(code, g, terms));
        });
        ul.appendChild(
          el("li", { class: "topic-card" }, [
            el("h3", { class: "topic-title" }, [
              el("span", { text: t.name }),
              el("span", { class: "topic-count", text: items.length + " 件" }),
            ]),
            el("p", { class: "topic-desc", text: t.desc }),
          ].concat(groups))
        );
      });
      if (!results.length) {
        ul.appendChild(el("li", { class: "empty" }, [el("p", { text: "該当する項目が見つかりませんでした。" })]));
      }
    }

    function renderRefGroup(code, items, terms) {
      var box = el("div", { class: "ref-group" });
      box.appendChild(
        el("h4", { class: "ref-head" }, [
          el("span", { class: "badge badge-" + code, text: TYPES[code].label }),
          el("span", { class: "topic-count", text: items.length + " 件" }),
        ])
      );
      var listEl = el("ul", { class: "ref-list" });
      function fill(n) {
        listEl.textContent = "";
        items.slice(0, n).forEach(function (a) {
          var no = noLabel(a);
          var btn = el("button", { class: "ref-link", type: "button" }, [
            no ? el("span", { class: "ref-no", html: highlight(no, terms) }) : null,
            el("span", { class: "ref-title", html: highlight(a.title, terms) }),
          ]);
          btn.addEventListener("click", function () {
            openArticle(a);
          });
          listEl.appendChild(el("li", {}, [btn]));
        });
      }
      fill(REF_PREVIEW);
      box.appendChild(listEl);
      if (items.length > REF_PREVIEW) {
        var more = el("button", { class: "ref-more", type: "button", text: "すべて表示（" + items.length + " 件）" });
        more.addEventListener("click", function () {
          fill(items.length);
          more.remove();
        });
        box.appendChild(more);
      }
      return box;
    }

    fillCategories();
    renderList(true);
  }

  /* ---------- 法定耐用年数（減価償却の 3 段目） ---------- */

  // 表の選択欄の表記（見出しには省令の正式な表名を出す）
  var BEPPYO_SHORT = {
    別表第一: "機械及び装置以外の有形減価償却資産",
    別表第二: "機械及び装置",
    別表第三: "無形減価償却資産",
    別表第四: "生物",
    別表第五: "公害防止用減価償却資産",
    別表第六: "開発研究用減価償却資産",
    別表第七: "旧定額法・旧定率法の償却率",
    別表第八: "定額法の償却率",
    別表第九: "定率法の償却率等（平19.4.1～平24.3.31取得）",
    別表第十: "定率法の償却率等（平24.4.1以後取得）",
    別表第十一: "残存割合",
  };
  var taiyoLoaded = null;
  var taiyoView = "main"; // "main"（国税庁の主な資産の表）または別表の番号（"別表第一" など）

  // 国税庁「主な減価償却資産の耐用年数表」（data/taiyo.json、scripts/fetch_taiyo.py）と、
  // 耐用年数省令の別表第一～第十一（data/beppyo.json、scripts/fetch_beppyo.py）を表示する。検索欄の語で行を絞り込む
  function renderTaiyo(ul, q, count) {
    if (!taiyoLoaded) {
      taiyoLoaded = Promise.all([getJSON("data/taiyo.json"), getJSON("data/beppyo.json")]).then(function (res) {
        res[0].sections.forEach(function (s) {
          s.rows.forEach(function (r) {
            r.norm = norm([s.name, r.struct].concat(r.path, [r.detail]).join(" "));
          });
        });
        res[1].tables.forEach(prepareBeppyo);
        return { main: res[0], beppyo: res[1] };
      });
    }
    var token = {};
    ul.taiyoToken = token;
    count.textContent = "読み込み中…";
    taiyoLoaded.then(
      function (d) {
        if (ul.taiyoToken === token) drawTaiyo(ul, q, count, d);
      },
      function () {
        if (ul.taiyoToken !== token) return;
        taiyoLoaded = null;
        count.textContent = "data/taiyo.json・data/beppyo.json を読み込めませんでした。";
      }
    );
  }

  // 別表の各行に、論理上の列の位置とまとまり（罫線で区切られた行の組）を付ける
  function prepareBeppyo(t) {
    var ncol = 0;
    t.head[0].forEach(function (c) {
      ncol += c.c || 1;
    });
    var occ = [];
    var span = []; // 列ごとに、上から結合して続いているセル
    for (var k = 0; k < ncol; k++) occ.push(0);
    t.ncol = ncol;
    var block = -1;
    var blockEnd = 0;
    var kind = "";
    t.blocks = [];
    t.rows.forEach(function (r, i) {
      var col = 0;
      var starts = false;
      r.forEach(function (c) {
        while (col < ncol && occ[col] > 0) col++;
        c.col = col;
        occ[col] = c.r || 1;
        for (var m = 0; m < (c.c || 1); m++) span[col + m] = c;
        // 左から 2 列目までのセルが上に罫線を持つか、行を結合していれば新しいまとまり
        if (col <= 1 && (c.r > 1 || (c.nb || "").indexOf("t") === -1 || (col === 0 && c.t && i === 0))) starts = true;
        col += c.c || 1;
      });
      // 絞り込み表示用：この行の各列のセル（上の行から結合して続くセルを含む）
      r.grid = span.slice(0, ncol);
      for (var j = 0; j < ncol; j++) occ[j] = Math.max(0, occ[j] - 1);
      if (i >= blockEnd && (starts || block < 0)) {
        block = t.blocks.length;
        t.blocks.push({ rows: [], kind: "" });
      }
      r.forEach(function (c) {
        if (c.r > 1) blockEnd = Math.max(blockEnd, i + c.r);
        if (c.col === 0 && c.t) kind = c.t;
      });
      // 1 列目が空のまとまりは、上の 1 列目（「建物」など）を絞り込み時に添える
      if (!t.blocks[block].rows.length) t.blocks[block].kind = kind;
      t.blocks[block].rows.push(r);
      r.norm = norm(
        r
          .map(function (c) {
            return c.t;
          })
          .join(" ")
      );
    });
    t.blocks.forEach(function (b) {
      b.norm = norm(b.kind) + " " + b.rows.map(function (r) {
        return r.norm;
      }).join(" ");
    });
  }

  function rowMatches(text, query) {
    for (var i = 0; i < query.exc.length; i++) if (text.indexOf(query.exc[i]) !== -1) return false;
    return query.inc.every(function (g) {
      return g.some(function (t) {
        return text.indexOf(t) !== -1;
      });
    });
  }

  function taiyoLink(href, text) {
    return el("a", { href: href, target: "_blank", rel: "noopener", text: text });
  }

  function drawTaiyo(ul, q, count, d) {
    var query = parseQuery(q);
    var searching = query.inc.length || query.exc.length;
    var b = d.beppyo;
    ul.textContent = "";
    ul.appendChild(
      el("li", { class: "class-intro" }, [
        el("h2", { class: "class-title", text: "法定耐用年数（耐用年数省令の別表）" }),
        el("p", {
          class: "class-desc",
          text:
            "減価償却資産の耐用年数・償却率などは「" +
            b.law_title +
            "」（" +
            b.law_num +
            "）の別表第一～第十一で定められています。下のボタンで表を切り替えます。国税庁が主なものを抜き出した「" +
            d.main.title +
            "」もあります。",
        }),
        el("p", { class: "class-desc" }, [
          taiyoLink(b.law_url, "耐用年数省令（e-Gov法令検索）"),
          document.createTextNode("　"),
          taiyoLink(d.main.source_url, "国税庁「" + d.main.title + "」（PDF）"),
          document.createTextNode("　"),
          taiyoLink(d.main.page_url, "タックスアンサー No.2100 減価償却のあらまし"),
        ]),
        el("p", {
          class: "class-note",
          text:
            "別表は e-Gov 法令検索の省令本文（最終改正：" +
            b.amendment_law_num +
            "、" +
            b.amendment_enforcement_date +
            " 施行）をそのまま表にしたもので、年数・率の漢数字だけ算用数字にしています（取得日：" +
            b.generated_at.slice(0, 10) +
            "）。国税庁の表の取得日：" +
            d.main.generated_at.slice(0, 10) +
            "。実際の適用は原文でご確認ください。",
        }),
      ])
    );

    // 表の切り替え（検索中は表ごとの該当件数を添える）
    var views = [{ key: "main", label: "主な資産（国税庁の早見表）", hits: 0 }].concat(
      b.tables.map(function (t) {
        return { key: t.no, label: t.no + " " + (BEPPYO_SHORT[t.no] || t.name), hits: 0, table: t };
      })
    );
    views.forEach(function (v) {
      if (v.table) {
        v.hits = v.table.rows.filter(function (r, i) {
          return rowMatches(r.norm, query);
        }).length;
        v.total = v.table.rows.length;
      } else {
        v.total = 0;
        d.main.sections.forEach(function (s) {
          v.total += s.rows.length;
          v.hits += s.rows.filter(function (r) {
            return rowMatches(r.norm, query);
          }).length;
        });
      }
    });
    var picker = el("li", { class: "taiyo-picker" });
    views.forEach(function (v) {
      var btn = el("button", {
        class: "chip" + (v.key === taiyoView ? " is-active" : ""),
        type: "button",
        "aria-pressed": String(v.key === taiyoView),
        text: v.label + (searching ? "（" + v.hits + "）" : ""),
      });
      if (searching && !v.hits) btn.classList.add("is-empty");
      btn.addEventListener("click", function () {
        taiyoView = v.key;
        drawTaiyo(ul, q, count, d);
      });
      picker.appendChild(btn);
    });
    ul.appendChild(picker);

    var cur = views.filter(function (v) {
      return v.key === taiyoView;
    })[0] || views[0];
    if (cur.table) drawBeppyo(ul, cur.table, query, searching);
    else drawMainTable(ul, d.main, query);
    count.textContent = searching ? cur.hits + " 件（" + cur.label + " 全 " + cur.total + " 件）" : cur.label + "：全 " + cur.total + " 件";
    if (searching && !cur.hits) ul.appendChild(el("li", { class: "empty" }, [el("p", { text: "この表には該当する行がありません。ほかの表の（）内の件数をご覧ください。" })]));
  }

  // 別表：省令本文の表のとおり（行の結合・罫線を含む）に表示する。検索中は該当する行を含むまとまりだけを表示する
  function drawBeppyo(ul, t, query, searching) {
    var thead = el("thead");
    t.head.forEach(function (r) {
      thead.appendChild(
        el(
          "tr",
          {},
          r.map(function (c) {
            var a = { scope: "col", text: c.t };
            if (c.r > 1) a.rowspan = String(c.r);
            if (c.c > 1) a.colspan = String(c.c);
            return el("th", a);
          })
        )
      );
    });
    var ncol = 0;
    t.head[0].forEach(function (c) {
      ncol += c.c || 1;
    });
    var numeric = /償却率|保証率/.test(
      t.head[0]
        .map(function (c) {
          return c.t;
        })
        .join("")
    );
    var tbody = el("tbody");
    function fullRow(r, hit) {
      var tr = el("tr", { class: hit ? "is-hit" : "" });
      r.forEach(function (c) {
        var a = { class: "bp-cell" + (c.nb ? " nb-" + c.nb : "") + (c.col === ncol - 1 && !numeric ? " bp-num" : "") };
        if (c.r > 1) a.rowspan = String(c.r);
        if (c.c > 1) a.colspan = String(c.c);
        tr.appendChild(el("td", a, []));
        tr.lastChild.innerHTML = highlight(c.t, query.terms);
      });
      return tr;
    }
    t.blocks.forEach(function (bl) {
      if (!searching) {
        bl.rows.forEach(function (r) {
          tbody.appendChild(fullRow(r, false));
        });
        return;
      }
      if (!rowMatches(bl.norm, query)) return;
      // 該当する行と、そのすぐ上に続く年数のない行（見出しの行）だけを表示し、間は「…」で省く。
      // 結合されたセル（構造・用途など）は、表示する最初の行に薄く添える
      var show = bl.rows.map(function (r) {
        return rowMatches(r.norm, query);
      });
      if (show.indexOf(true) === -1) show[0] = true;
      for (var i = bl.rows.length - 1; i > 0; i--) {
        if (show[i]) {
          for (var j = i - 1; j >= 0 && !bl.rows[j].grid[ncol - 1].t && bl.rows[j].grid[ncol - 1] === bl.rows[j][bl.rows[j].length - 1]; j--) show[j] = true;
        }
      }
      var group = [];
      var first = true;
      var skipped = 0;
      function flushSkip() {
        if (!skipped) return;
        var n = skipped;
        var btn = el("button", { class: "bp-more", type: "button", text: "… " + n + " 行を省略（このまとまりをすべて表示）" });
        var tr = el("tr", { class: "bp-skip" }, [el("td", { colspan: String(ncol) }, [btn])]);
        btn.addEventListener("click", function () {
          group.forEach(function (x) {
            if (x !== rowsEnd) x.remove();
          });
          bl.rows.forEach(function (r) {
            tbody.insertBefore(fullRow(r, rowMatches(r.norm, query)), rowsEnd);
          });
        });
        group.push(tr);
        tbody.appendChild(tr);
        skipped = 0;
        first = true;
      }
      bl.rows.forEach(function (r, i) {
        if (!show[i]) {
          skipped++;
          return;
        }
        flushSkip();
        var tr = el("tr", { class: rowMatches(r.norm, query) ? "is-hit" : "" });
        r.grid.forEach(function (c, col) {
          if (c.col !== col) return; // 横に結合したセルの 2 列目以降
          var own = r.indexOf(c) !== -1;
          var a = { class: "bp-cell" + (col === ncol - 1 && !numeric ? " bp-num" : "") };
          if (c.c > 1) a.colspan = String(c.c);
          var td = el("td", a);
          if (own && c.t) td.innerHTML = highlight(c.t, query.terms);
          else if (first && col < ncol - 2) {
            // 表示する最初の行では、空の列に、同じまとまりの上の行にある同じ列の文字（結合セルを含む）を薄く添える
            var ctx = c.t;
            for (var k = i - 1; !ctx && k >= 0; k--) {
              var up = bl.rows[k].grid[col];
              if (up.col === col) ctx = up.t;
            }
            if (!ctx && col === 0) ctx = bl.kind;
            if (ctx) td.appendChild(el("span", { class: "bp-kind", text: ctx }));
          }
          tr.appendChild(td);
        });
        first = false;
        group.push(tr);
        tbody.appendChild(tr);
      });
      flushSkip();
      var rowsEnd = el("tr", { class: "bp-sep" }, [el("td", { colspan: String(ncol) })]);
      group.push(rowsEnd);
      tbody.appendChild(rowsEnd);
    });
    // 列の幅：年数・率の列は狭く、細目の列を広くとる
    var cg = el("colgroup");
    for (var w = 0; w < ncol; w++) {
      var width = numeric ? "" : w === ncol - 1 ? "5.5em" : ncol === 4 && w < 2 ? (w === 0 ? "13%" : "24%") : ncol === 3 && w === 0 ? "30%" : "";
      cg.appendChild(el("col", width ? { style: "width:" + width } : {}));
    }
    ul.appendChild(
      el("li", { class: "topic-card taiyo-card" }, [
        el("h3", { class: "topic-title" }, [el("span", { text: t.no + "　" + t.name })]),
        el("div", { class: "taiyo-wrap" }, [el("table", { class: "taiyo-table bp-table" + (numeric ? " bp-rates" : "") }, [cg, thead, tbody])]),
      ])
    );
  }

  // 国税庁の「主な減価償却資産の耐用年数表」：区分ごとの表（構造・用途｜細目｜耐用年数）
  function drawMainTable(ul, main, query) {
    var nav = el("li", { class: "taiyo-nav" });
    ul.appendChild(nav);
    main.sections.forEach(function (s, si) {
      var rows = s.rows.filter(function (r) {
        return rowMatches(r.norm, query);
      });
      if (!rows.length) return;
      var id = "taiyo-" + si;
      var jump = el("button", { class: "chip", type: "button", text: s.name });
      jump.addEventListener("click", function () {
        var h = $(id);
        if (h && h.scrollIntoView) h.scrollIntoView({ block: "start", behavior: "smooth" });
      });
      nav.appendChild(jump);
      var tbody = el("tbody");
      rows.forEach(function (r, i) {
        var tr = el("tr");
        if (i === 0 || rows[i - 1].struct !== r.struct) {
          var span = 1;
          while (i + span < rows.length && rows[i + span].struct === r.struct) span++;
          tr.appendChild(el("th", { scope: "rowgroup", rowspan: String(span), class: "taiyo-struct", html: highlight(r.struct, query.terms) }));
        }
        var cell = el("td", { class: "taiyo-detail" });
        // 細目の親子（例：電子計算機 › パーソナルコンピュータ）は字下げで示す
        r.path.forEach(function (p, depth) {
          cell.appendChild(el("span", { class: "taiyo-path", style: "padding-left:" + depth + "em", html: highlight(p, query.terms) }));
        });
        if (r.detail) cell.appendChild(el("span", { class: "taiyo-item", style: "padding-left:" + r.path.length + "em", html: highlight(r.detail, query.terms) }));
        tr.appendChild(cell);
        tr.appendChild(el("td", { class: "taiyo-years", text: r.years + "年" }));
        tbody.appendChild(tr);
      });
      ul.appendChild(
        el("li", { class: "topic-card taiyo-card" }, [
          el("h3", { class: "topic-title", id: id }, [
            el("span", { text: s.name }),
            el("span", { class: "topic-count", text: rows.length + " 件" }),
          ]),
          el("div", { class: "taiyo-wrap" }, [
            el("table", { class: "taiyo-table" }, [
              el("thead", {}, [
                el("tr", {}, [
                  el("th", { scope: "col", text: s.name === "機械・装置" ? "設備の種類" : "構造・用途" }),
                  el("th", { scope: "col", text: "細目" }),
                  el("th", { scope: "col", text: "耐用年数" }),
                ]),
              ]),
              tbody,
            ]),
          ]),
        ])
      );
    });
    if (!nav.children.length) nav.remove();
    var note = el("li", {
      class: "class-note taiyo-foot",
      text: "国税庁が主な資産だけを抜き出した表です（構築物・船舶・航空機・無形減価償却資産・生物などは載っていません）。すべての資産は上の別表第一～第六でご確認ください。",
    });
    ul.appendChild(note);
  }

  /* ---------- タブ ---------- */

  var view = { tab: "dict", sub: { horei: "hl", tsu: "kihon", nta: "ta" }, id: "" };

  function showView() {
    Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (b) {
      var active = b.getAttribute("data-tab") === view.tab;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-selected", String(active));
    });
    TABS.forEach(function (t) {
      $("tab-" + t).hidden = t !== view.tab;
    });
    Object.keys(SUBS).forEach(function (t) {
      SUBS[t].forEach(function (s) {
        var active = s === view.sub[t];
        var b = document.querySelector('.subtab[data-sub="' + s + '"]');
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-selected", String(active));
        $("sub-" + s).hidden = !active;
      });
    });
    // 検索欄はタイトルの下に並べてあり、開いているタブ（下位タブ）のものだけを表示する
    var current = SUBS[view.tab] ? view.sub[view.tab] : view.tab;
    Array.prototype.forEach.call(document.querySelectorAll(".search-slot .search-box"), function (box) {
      box.hidden = box.getAttribute("data-for") !== current;
    });
  }

  // タブは URL（#tab=tsu&sub=so、#tab=nta&sub=qa）でも開ける
  function readHash() {
    var p = new URLSearchParams(location.hash.slice(1));
    view.tab = TABS.indexOf(p.get("tab")) !== -1 ? p.get("tab") : "dict";
    Object.keys(SUBS).forEach(function (t) {
      view.sub[t] = view.tab === t && SUBS[t].indexOf(p.get("sub")) !== -1 ? p.get("sub") : SUBS[t][0];
    });
    view.id = p.get("id") || "";
  }

  // URL の id（例：#tab=tsu&id=tsutatsu:9-2-12）の項目を、掲載先の一覧で開く
  function applyFocus() {
    if (!ARTICLES.length) return;
    var target = view.id ? HOME[(ARTICLES_BY_ID[view.id] || {}).type] : null;
    Object.keys(HOME).forEach(function (code) {
      var h = HOME[code];
      var inst = INSTANCES[h.sub];
      if (!inst) return;
      var on = target && target.sub === h.sub && view.tab === h.tab && (!SUBS[h.tab] || view.sub[h.tab] === h.sub);
      inst.focus(on ? view.id : "");
    });
  }

  // fromRef：本文中の条番号のリンクから開いたとき（戻るボタンの表記を変える）
  function openArticle(a, fromRef) {
    var h = HOME[a.type];
    view.tab = h.tab;
    view.sub[h.tab] = h.sub;
    view.id = a.id;
    var p = new URLSearchParams();
    p.set("tab", h.tab);
    if (SUBS[h.tab] && h.sub !== SUBS[h.tab][0]) p.set("sub", h.sub);
    p.set("id", a.id);
    history.pushState({ fromDict: true, fromRef: !!fromRef }, "", "#" + p.toString());
    showView();
    applyFocus();
    window.scrollTo(0, 0);
  }

  function writeHash() {
    var p = new URLSearchParams();
    if (view.tab !== "dict") p.set("tab", view.tab);
    if (SUBS[view.tab] && view.sub[view.tab] !== SUBS[view.tab][0]) p.set("sub", view.sub[view.tab]);
    if (view.id) p.set("id", view.id);
    var h = p.toString();
    history.replaceState(history.state, "", h ? "#" + h : location.pathname + location.search);
  }

  function setupTabs() {
    Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (b) {
      b.addEventListener("click", function () {
        view.tab = b.getAttribute("data-tab");
        view.id = "";
        writeHash();
        showView();
        applyFocus();
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll(".subtab"), function (b) {
      b.addEventListener("click", function () {
        var s = b.getAttribute("data-sub");
        Object.keys(SUBS).forEach(function (t) {
          if (SUBS[t].indexOf(s) !== -1) view.sub[t] = s;
        });
        view.id = "";
        writeHash();
        showView();
        applyFocus();
      });
    });
    function onNavigate() {
      readHash();
      showView();
      applyFocus();
    }
    window.addEventListener("hashchange", onNavigate);
    window.addEventListener("popstate", onNavigate);
    readHash();
    showView();
  }

  /* ---------- 起動 ---------- */

  function toArticle(r, i) {
    var bodyText = blocksText(r.blocks);
    var path = r.path || [];
    return {
      id: r.id,
      type: TYPE_OF[r.source],
      order: i,
      number: r.number,
      title: r.title,
      category: r.category,
      path: path,
      blocks: r.blocks,
      asof: r.asof || "",
      date: r.date || "",
      dept: r.dept || "",
      url: r.url,
      bodyText: bodyText,
      noNorm: norm(r.number),
      altNorm: r.kanji ? norm(r.number.replace(/^第|条/g, "")) : "", // 法令の条：「22の2」
      titleNorm: norm(r.title),
      pathNorm: norm(path.join(" ")),
      bodyNorm: norm(bodyText),
      // 法令の条は漢数字の条名（第二十二条の二）と「22の2」の形でも検索できるようにする
      norm: norm([r.number, r.kanji, r.kanji ? r.number.replace(/^第|条/g, "") : "", r.date, r.dept, r.title, path.join(" ")].join(" ")) + "\n" + norm(bodyText),
      treeKey: path.join("\u0001") + "\u0001",
      tags: {},
    };
  }

  // サブタブを固定表示する位置（ヘッダーの高さ）を CSS 変数に入れる
  (function () {
    var header = document.querySelector(".site-header");
    if (!header) return;
    function setH() { document.documentElement.style.setProperty("--header-h", header.offsetHeight + "px"); }
    setH();
    if (window.ResizeObserver) new ResizeObserver(setH).observe(header);
    else window.addEventListener("resize", setH);
  })();

  function init(data) {
    ARTICLES = data.records.map(toArticle);

    // 整理表（bunrui.js）を各項目に当てはめる。項目は複数の区分（例：損金と資本的支出と修繕費）に属しうる
    var rule = {};
    var order = 0;
    Object.keys(BUNRUI).forEach(function (cls) {
      BUNRUI[cls].topics.forEach(function (t) {
        order++;
        t.rules.forEach(function (r) {
          var key = r.join("|");
          (rule[key] = rule[key] || []).push({ cls: cls, topic: t.name, order: order });
        });
      });
    });
    var used = {};
    ARTICLES.forEach(function (a) {
      a.tags = {};
      var base = a.type + "|" + a.category;
      // 個別指定（id）＞ 節まで一致 ＞ 分類（目次の見出し）の順に、区分ごとに最初に当たったものを採る
      ["id|" + a.id, base + "|" + (a.path[1] || ""), base].forEach(function (key) {
        (rule[key] || []).forEach(function (hit) {
          if (a.tags[hit.cls]) return;
          a.tags[hit.cls] = hit;
          used[key] = true;
        });
      });
    });
    Object.keys(rule).forEach(function (k) {
      if (!used[k]) console.warn("bunrui.js: 該当する項目がない見出し・ID", k);
    });

    ARTICLES.forEach(function (a) {
      ARTICLES_BY_ID[a.id] = a;
    });

    var fetched = data.generated_at.slice(0, 10);
    Array.prototype.forEach.call(document.querySelectorAll(".fetched"), function (n) {
      n.textContent = fetched;
    });
    Array.prototype.forEach.call(document.querySelectorAll(".fetched-faq"), function (n) {
      n.textContent = (data.faq_generated_at || "").slice(0, 10);
    });
    $("item-total").textContent = "収録 " + ARTICLES.length.toLocaleString() + " 件（取得日：" + fetched + "）";

    setupDocTab("dict", { classes: ["ekin", "sonkin", "keisan", "zeiritsu", "zeigaku", "aoiro", "shinkoku", "dozoku", "tsusan", "koeki", "gaikoku", "kokusai", "setsuritsu", "haigyo", "shueki", "haito", "hyokaeki", "jyuzo", "shushi", "kurinobe", "hikiate", "kashidaore", "yakuin", "kosai", "kifu", "sozei", "hoken", "genka", "tokusho", "asshuku", "kesson", "saihen"],
      subClasses: {
        ekin: ["shueki", "haito", "hyokaeki", "jyuzo"],
        sonkin: ["shushi", "kurinobe", "hikiate", "kashidaore", "yakuin", "kosai", "kifu", "sozei", "hoken", "genka", "tokusho", "asshuku", "kesson", "saihen"],
      },
      extraChips: { genka: [{ key: "extra|taiyo", name: "法定耐用年数（別表）", render: renderTaiyo }] },
      topicChips: ["ekin", "sonkin", "keisan", "zeiritsu", "zeigaku", "aoiro", "shinkoku", "dozoku", "tsusan", "koeki", "gaikoku", "kokusai", "setsuritsu", "haigyo", "shueki", "haito", "hyokaeki", "jyuzo", "shushi", "kurinobe", "hikiate", "kashidaore", "yakuin", "kosai", "kifu", "sozei", "hoken", "genka", "tokusho", "asshuku", "kesson", "saihen"],
      showType: true,
    });
    setupDocTab("kihon", { only: "tsu", allLabel: "すべての章" });
    setupDocTab("so", { only: "so", allLabel: "すべての章" });
    setupDocTab("ta", { only: "ta" });
    setupDocTab("qa", { only: "qa" });
    setupDocTab("fq", { only: "fq", allLabel: "すべての資料" });
    setupDocTab("bk", { only: "bk" });
    applyFocus();
  }

  setupTabs();
  function getJSON(url) {
    return fetch(url).then(function (res) {
      if (!res.ok) throw new Error(res.status);
      return res.json();
    });
  }

  // 読み表がなくても、読み仮名による検索ができないだけで辞書は使える
  var yomiLoaded = getJSON("data/yomi.json")
    .then(function (rows) {
      rows.forEach(function (row) {
        YOMI_R.push(row[0]);
        YOMI_S.push(row[1].split("|"));
      });
    })
    .catch(function () {
      console.warn("data/yomi.json を読み込めませんでした（読み仮名による検索は使えません）");
    });

  // 法令（data/horei.json、scripts/fetch_horei.py）。辞書の表示を待たせないよう、あとから追加する
  var lawsLoaded = getJSON("data/horei.json");

  function addLaws(data) {
    var base = ARTICLES.length;
    data.records.forEach(function (r, i) {
      var a = toArticle(r, base + i);
      ARTICLES.push(a);
      ARTICLES_BY_ID[a.id] = a;
    });
    Object.keys(data.sources).forEach(function (src) {
      var m = data.sources[src];
      var n = $("law-meta-" + TYPE_OF[src]);
      if (!n) return;
      var date = (m.amendment_enforcement_date || "").replace(/^(\d+)-0?(\d+)-0?(\d+)$/, "$1年$2月$3日");
      n.textContent = m.law_num + "。" + m.amendment_law_num + "による改正（" + date + "施行）まで反映。";
    });
    Array.prototype.forEach.call(document.querySelectorAll(".fetched-horei"), function (n) {
      n.textContent = (data.generated_at || "").slice(0, 10);
    });
    $("item-total").textContent += "・法令 " + data.records.length.toLocaleString() + " 条等";
    // 辞書タブの横断検索にも法令の条を含める（テーマ別の整理には入らない）
    INSTANCES.dict.addItems(ARTICLES.slice(base));
    setupDocTab("hl", { only: "hl", allLabel: "すべての編・章（目次）", tree: true });
    setupDocTab("hr", { only: "hr", allLabel: "すべての編・章（目次）", tree: true });
    setupDocTab("hk", { only: "hk", allLabel: "すべての編・章（目次）", tree: true });
    setupDocTab("sh", { only: "sh", allLabel: "第三章　法人税法の特例（目次）", tree: true });
    setupDocTab("sr", { only: "sr", allLabel: "第三章　法人税法の特例（目次）", tree: true });
    setupDocTab("sk", { only: "sk", allLabel: "第三章　法人税法の特例（目次）", tree: true });
    applyFocus();
  }

  // 税制改正大綱の法人課税（data/taisei.json、scripts/fetch_taisei.py）。辞書の表示のあとに追加する
  var taiseiLoaded = getJSON("data/taisei.json");

  function addTaisei(data) {
    var base = ARTICLES.length;
    data.records.forEach(function (r, i) {
      var a = toArticle(r, base + i);
      ARTICLES.push(a);
      ARTICLES_BY_ID[a.id] = a;
    });
    var meta = $("taisei-meta");
    if (meta) meta.textContent = data.publisher + "「" + data.title.replace(/（.*$/, "") + "」（" + data.decided + "）";
    Array.prototype.forEach.call(document.querySelectorAll(".fetched-taisei"), function (n) {
      n.textContent = (data.generated_at || "").slice(0, 10);
    });
    setupDocTab("taisei", { only: "tk", allLabel: "すべての項目" });
    applyFocus();
  }

  // 国税庁の Q&A・FAQ（data/faq.json、scripts/fetch_faq.py）。読み込めなくても辞書は使える
  var faqLoaded = getJSON("data/faq.json").catch(function () {
    console.warn("data/faq.json を読み込めませんでした（国税庁のQ&A・FAQは表示されません）");
    return { records: [] };
  });

  Promise.all([getJSON("data/hojin.json"), yomiLoaded, faqLoaded])
    .then(function (res) {
      res[0].records = res[0].records.concat(res[2].records || []);
      res[0].faq_generated_at = res[2].generated_at || "";
      init(res[0]);
      taiseiLoaded.then(addTaisei, function () {
        $("taisei-count").textContent = "data/taisei.json を読み込めませんでした（scripts/fetch_taisei.py で生成してください）。";
      });
      lawsLoaded.then(addLaws, function () {
        ["hl", "hr", "hk", "sh", "sr", "sk"].forEach(function (c) {
          $(c + "-count").textContent = "data/horei.json を読み込めませんでした（scripts/fetch_horei.py で生成してください）。";
        });
      });
    })
    .catch(function () {
      $("dict-count").textContent =
        "data/hojin.json を読み込めませんでした。scripts/fetch_nta.py でデータを生成し、HTTP サーバー経由で開いてください。";
    });
})();
