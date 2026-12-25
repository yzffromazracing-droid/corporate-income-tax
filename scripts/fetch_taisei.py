#!/usr/bin/env python3
"""令和9年度税制改正大綱の「法人課税」の部分を取得し、data/taisei.json を生成する。

出典:
  財務省「税制改正の概要 令和９年度」
    https://www.mof.go.jp/tax_policy/tax_reform/outline/fy2027/index.html
  令和９年度税制改正の大綱（令和８年12月25日閣議決定、PDF）
    https://www.mof.go.jp/tax_policy/tax_reform/outline/fy2027/20261225taikou.pdf
（12/20～12/25 は自由民主党のホームページの与党大綱（令和8年12月18日）を速報として使っていた。
 法人課税の部分の文言は閣議決定の大綱と同じ）

使い方:
  python3 scripts/fetch_taisei.py             # 取得して data/taisei.json を出力
  python3 scripts/fetch_taisei.py --pdf x.pdf # 手元の PDF から生成

PDF の文字は pdftotext -layout（poppler-utils）で読み取る。本文はそのまま写し、要約・補完はしない。
変えるのは次の点だけ。
  - 「Ⅰ 令和９年度税制改正」の「三 法人課税」（「四 消費課税」の前まで）だけを取り出す
  - 法人事業税の税率の改正の「現 行｜改 正 案」の表は、PDF の列の位置で読んで表（区分｜現行｜改正案）にする。
    標準税率の下の行の制限税率（「（標準税率の1.2倍）」「（同左）」）は同じセルの 2 行目にする
  - それ以外の行の中の大きな空き（表の列の区切り）は全角空白 1 つにする
  - ページ番号の行を除き、PDF の折り返しの改行をつないで段落にする（①・イ・（注）などで始まる行は段落を分ける）
  - 項目（（1）（2）…）ごとに 1 件とし、大見出し（１ 「強い経済」の実現 など）・国税／地方税・〔新設〕などの区分を path に持つ
  - 項目の題名は、項目の 1 行目が見出し（「（1）事業ポートフォリオ転換・強化促進税制の創設」など）ならそれを、
    そうでなければ本文の最初の文（「。」まで、長いときは 60 字まで）を使う
  - 〔新設〕などで番号のない項目に続く（1）（2）は、その項目の要件として同じ項目の段落にする
本辞書による項目ごとのまとめは data/taisei-summaries.json（項目の id → 文章）に別に置く。
"""

import argparse
import datetime
import json
import re
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path

PAGE_URL = "https://www.mof.go.jp/tax_policy/tax_reform/outline/fy2027/index.html"
PDF_URL = "https://www.mof.go.jp/tax_policy/tax_reform/outline/fy2027/20261225taikou.pdf"
USER_AGENT = "hojin-jiten-fetcher/1.0 (+https://github.com/yzffromazracing-droid/corporate-income-tax)"
ROOT = Path(__file__).resolve().parent.parent
OUT_PATH = ROOT / "data" / "taisei.json"
SUMMARY_PATH = ROOT / "data" / "taisei-summaries.json"
# PDF のページ番号 = 大綱のページ番号（－50－ など）＋ PAGE_OFFSET（財務省版は同じ）
PAGE_OFFSET = 0
# 項目の 1 行目がこの字数より短ければ見出し（「事業ポートフォリオ転換・強化促進税制の創設」など）とみなす
HEAD_MAX = 30

SEC_RE = re.compile(r"^([１２３４５６７８９])\s+(.+)$")
KIND_RE = re.compile(r"^（(国\s*税|地方税)）$")
BRACKET_RE = re.compile(r"^〔(.+)〕$")
ITEM_RE = re.compile(r"^（(\d+)）(.*)$")
PAGE_RE = re.compile(r"^－\s*(\d+)\s*－$")
# 段落を分ける行頭（①、イ、（イ）、（注１）、（ⅰ）など）
PARA_RE = re.compile(r"^([①-⑳]|[イロハニホヘトチリヌルヲ]\s|（[イロハニホヘトチリヌルヲ]）|（注[０-９0-9]*）|（[ⅰ-ⅹ]+）|[ⅰ-ⅹ]+\s)")


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=120) as res:
        return res.read()


def tidy(s):
    # 行の中の大きな空き（表の列の区切り）は全角空白 1 つにする
    s = re.sub(r" {4,}", "\u3000", s.strip())
    # 全角文字の間に pdftotext が入れる空白を除く（数字・英字の前後の空白も除く）
    s = re.sub(r"(?<=[^\x00-\x7f]) +(?=[^\x00-\x7f])", "", s)
    s = re.sub(r"(?<=[^\x00-\x7f]) +(?=[0-9A-Za-z])|(?<=[0-9A-Za-z]) +(?=[^\x00-\x7f])", "", s)
    return s.strip()


def lines_of(text):
    text = text.replace("\f", "\n")
    start = text.find("\n三 法人課税\n")
    end = text.find("\n四 消費課税\n", start)
    if start < 0 or end < 0:
        raise SystemExit("「三 法人課税」～「四 消費課税」を見つけられませんでした。")
    out = []
    page = None
    # ページ番号は各ページの末尾にあるので、行が属するページは次に出てくるページ番号
    raw = text[start + 1:end].split("\n")
    pending = []
    for line in raw:
        s = line.strip()
        m = PAGE_RE.match(s)
        if m:
            page = int(m.group(1))
            out += [(l, page) for l in pending]
            pending = []
            continue
        if s:
            pending.append((s, line.rstrip()))
    out += [(l, (page or 0) + 1) for l in pending]
    return out


def parse(lines):
    records = []
    sec = kind = bracket = ""
    cur = None

    def new(number, first, page):
        nonlocal cur
        path = [p for p in [sec, kind, bracket] if p]
        cur = {"number": number, "path": path, "paras": [], "page": page}
        records.append(cur)
        if first:
            cur["paras"].append(first)

    table = None  # 税率の表（「現 行｜改 正 案」の見出しから）を読んでいる途中のとき、その行の一覧

    for (line, raw), page in lines:
        # 税率の表：見出しの行で始め、段落の行頭の記号で終える。行は raw（列の空きを残したもの）で読む
        if re.sub(r"\s", "", line) == "現行改正案" and cur is not None:
            table = [[{"x": "区分", "h": 1}, {"x": "現行", "h": 1}, {"x": "改正案", "h": 1}]]
            cur["paras"].append(table)
            group = ""
            continue
        if table is not None:
            if PARA_RE.match(line) or ITEM_RE.match(line) or SEC_RE.match(line) or re.match(r"^[イロハニホヘト]\s", line):
                table = None
            else:
                toks = [tidy(t) for t in re.split(r"\s{2,}", raw.strip()) if t.strip()]
                vals = [t for t in toks if re.search(r"％$", t) or re.match(r"^（(標準税率|同左)", t)]
                labels = [t for t in toks if t not in vals]
                rates = [t for t in vals if t.endswith("％")]
                if len(rates) == 2:
                    table.append([{"x": (group + "　" if group else "") + "".join(labels)}, {"x": rates[0]}, {"x": rates[1]}])
                elif len(vals) == 2 and len(table) > 1:
                    row = table[-1]
                    if labels:
                        row[0]["x"] += "".join(labels)
                    row[1]["x"] += "\n" + vals[0]
                    row[2]["x"] += "\n" + vals[1]
                elif not vals and len(labels) == 1 and re.fullmatch(r"（.+）", labels[0]):
                    group = labels[0]
                else:
                    raise SystemExit("税率の表の行を読み取れません: %r" % raw)
                continue
        if line == "三 法人課税":
            continue
        m = SEC_RE.match(line)
        if m and not ITEM_RE.match(line):
            sec = m.group(1) + "　" + tidy(m.group(2))
            kind = bracket = ""
            cur = None
            continue
        m = KIND_RE.match(line)
        if m:
            kind = "国税" if "国" in m.group(1) else "地方税"
            bracket = ""
            cur = None
            continue
        m = BRACKET_RE.match(line)
        if m:
            bracket = "〔" + m.group(1) + "〕"
            cur = None
            continue
        # 項目（（1）（2）…）は行頭（字下げなし）から始まる。字下げした「（1）の延長に伴い」などは前の行の続き
        m = ITEM_RE.match(line) if raw[:1] not in (" ", "\u3000") else None
        if m:
            first = tidy(m.group(2))
            # 〔新設〕などで番号のない項目に続く（1）（2）は、その項目の中の要件として段落に加える
            if cur is not None and cur["number"] == "" and cur["path"] == [p for p in [sec, kind, bracket] if p]:
                cur["paras"].append("（" + m.group(1) + "）" + first)
                continue
            new("(" + m.group(1) + ")", "", page)
            if len(first) < HEAD_MAX and not first.endswith(("。", "、", "〕")):
                cur["head"] = first
            else:
                cur["paras"].append(first)
            continue
        if cur is None:
            new("", "", page)
        t = tidy(line)
        m2 = re.match(r"^([イロハニホヘトチリヌルヲ①-⑳])\s+(.*)$", line)
        if m2:
            t = m2.group(1) + "　" + tidy(m2.group(2))
        # 〔新設〕などで番号のない項目の中の（1）（2）（要件）は、字下げされていても段落を分ける
        if not cur["paras"] or PARA_RE.match(line) or PARA_RE.match(t) or (cur["number"] == "" and re.match(r"^（\d+）", line)):
            cur["paras"].append(t)
        else:
            cur["paras"][-1] += t
    return records


def title_of(r):
    if r.get("head"):
        return r["head"]
    paras = r["paras"]
    first = paras[0] if paras else ""
    # 括弧の外の最初の「。」までを最初の文とする
    t, depth = first, 0
    for i, ch in enumerate(first):
        depth += ch in "（(「" and 1 or 0
        depth -= ch in "）)」" and 1 or 0
        if ch == "。" and depth <= 0:
            t = first[:i + 1]
            break
    return t if len(t) <= 60 else t[:60] + "…"


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--pdf", help="取得済みの PDF を使う")
    ap.add_argument("--out", default=str(OUT_PATH))
    args = ap.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        pdf = Path(args.pdf) if args.pdf else Path(tmp) / "taiko.pdf"
        if not args.pdf:
            pdf.write_bytes(get(PDF_URL))
        txt = Path(tmp) / "taiko.txt"
        subprocess.run(["pdftotext", "-layout", str(pdf), str(txt)], check=True)
        text = txt.read_text(encoding="utf-8")
    recs = parse(lines_of(text))
    if len(recs) < 30:
        raise SystemExit("法人課税の項目を読み取れませんでした（%d 件）。" % len(recs))
    summaries = json.loads(SUMMARY_PATH.read_text(encoding="utf-8")) if SUMMARY_PATH.exists() else {}
    records = []
    count = {}
    for r in recs:
        key = "|".join(r["path"])
        count[key] = count.get(key, 0) + 1
        rid = "taisei:%s/%d" % (re.sub(r"[〔〕\s]", "", key), count[key])
        blocks = []
        if summaries.get(rid):
            blocks += [["h", 2, "本辞書のまとめ"], ["p", summaries[rid]], ["h", 2, "大綱の原文"]]
        blocks += [["t", p] if isinstance(p, list) else ["p", p] for p in r["paras"]]
        records.append({
            "id": rid,
            "source": "taisei",
            "number": r["number"],
            "title": title_of(r),
            "category": r["path"][0] if r["path"] else "",
            "path": r["path"],
            "blocks": blocks,
            "asof": "",
            "page": r["page"],
            "url": PDF_URL + "#page=%d" % (r["page"] + PAGE_OFFSET),
        })
    out = {
        "generated_at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
        "title": "令和９年度税制改正の大綱（法人課税）",
        "publisher": "財務省",
        "decided": "令和8年12月25日閣議決定",
        "page_url": PAGE_URL,
        "pdf_url": PDF_URL,
        "records": records,
    }
    Path(args.out).write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print("wrote %s（%d 件、まとめ %d 件）" % (args.out, len(records), sum(1 for r in records if summaries.get(r["id"]))), file=sys.stderr)


if __name__ == "__main__":
    main()
