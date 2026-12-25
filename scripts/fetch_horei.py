#!/usr/bin/env python3
"""e-Gov 法令 API から法人税法・法人税法施行令・法人税法施行規則の本則と、租税特別措置法・同施行令・
同施行規則の「第三章　法人税法の特例」を取得し、data/horei.json を生成する。

出典（e-Gov 法令検索）:
  法人税法（昭和四十年法律第三十四号）            https://laws.e-gov.go.jp/law/340AC0000000034
  法人税法施行令（昭和四十年政令第九十七号）      https://laws.e-gov.go.jp/law/340CO0000000097
  法人税法施行規則（昭和四十年大蔵省令第十二号）  https://laws.e-gov.go.jp/law/340M50000040012
  租税特別措置法（昭和三十二年法律第二十六号）    https://laws.e-gov.go.jp/law/332AC0000000026
  租税特別措置法施行令（昭和三十二年政令第四十三号）https://laws.e-gov.go.jp/law/332CO0000000043
  租税特別措置法施行規則（昭和三十二年大蔵省令第十五号）https://laws.e-gov.go.jp/law/332M50000040015
  本文 XML  : https://laws.e-gov.go.jp/api/1/lawdata/<法令ID>
  改正の情報: https://laws.e-gov.go.jp/api/2/laws?law_id=<法令ID>

使い方:
  python3 scripts/fetch_horei.py

標準ライブラリのみで動作する。条文はそのまま写し、要約・補完はしない。変えるのは次の点だけ。
  - 条の番号（「第二十二条の二」）を算用数字（「第22条の2」）でも表す（検索しやすくするため。
    本文の漢数字はそのまま）
  - ルビの読みを除く
  - 見出し（ArticleCaption）のない条は、共通見出し（直前の条の見出し）を使う。その条が款・目など
    の最初の条で直前の見出しがないときは、その款・目などの名称を使う（いずれも e-Gov の表示と同じ並び）
  - 各条の「path」は編・章・節・款・目の見出しの並び（目次での絞り込みに使う）
  - 号の中の欄（Column、定義規定の「用語」と「意義」など）は全角空白でつなぐ
載せないもの: 附則、租税特別措置法・同施行令・同施行規則の第三章以外の章と別表、別表のうち様式（施行規則の申告書等の様式）。附則と様式は e-Gov の原文で確認すること。
"""

import argparse
import datetime
import json
import re
import sys
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

LAWS = [
    # (source, 法令ID, 表示名, 取り出す章の名前（None は本則の全部と別表）)
    ("hojinzeiho", "340AC0000000034", "法人税法", None),
    ("hojinzeirei", "340CO0000000097", "法人税法施行令", None),
    ("hojinzeikisoku", "340M50000040012", "法人税法施行規則", None),
    # 租税特別措置法・同施行令・同施行規則は、法人税に関する「第三章　法人税法の特例」だけ
    ("sochihou", "332AC0000000026", "租税特別措置法", "法人税法の特例"),
    ("sochirei", "332CO0000000043", "租税特別措置法施行令", "法人税法の特例"),
    ("sochikisoku", "332M50000040015", "租税特別措置法施行規則", "法人税法の特例"),
]
XML_URL = "https://laws.e-gov.go.jp/api/1/lawdata/"
INFO_URL = "https://laws.e-gov.go.jp/api/2/laws?law_id="
LAW_URL = "https://laws.e-gov.go.jp/law/"
USER_AGENT = "hojin-jiten-fetcher/1.0 (+https://github.com/yzffromazracing-droid/corporate-income-tax)"
ROOT = Path(__file__).resolve().parent.parent
OUT_PATH = ROOT / "data" / "horei.json"

# 編・章・節・款・目（e-Gov のページ内リンクの記号）
LEVELS = {"Part": "Pa", "Chapter": "Ch", "Section": "Se", "Subsection": "Ss", "Division": "Di"}
# 号・イロハ…の字下げの深さ
ITEMS = ["Item", "Subitem1", "Subitem2", "Subitem3", "Subitem4", "Subitem5", "Subitem6"]
KANJI = {"〇": 0, "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}
UNITS = {"十": 10, "百": 100, "千": 1000}


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=180) as res:
        return res.read()


def text(e):
    """要素の文字（ルビの読み Rt は除く）。"""
    if e is None:
        return ""
    out = e.text or ""
    for c in e:
        if c.tag != "Rt":
            out += text(c)
        out += c.tail or ""
    return out


def clean(s):
    return re.sub(r"\s*\n\s*", "", s).strip()


def kanji_num(s):
    """「二百二十三」→ 223"""
    total, cur = 0, 0
    for ch in s:
        if ch in KANJI:
            cur = cur * 10 + KANJI[ch] if cur else KANJI[ch]
        elif ch in UNITS:
            total += (cur or 1) * UNITS[ch]
            cur = 0
        else:
            raise ValueError(s)
    return total + cur


def arabic(title):
    """「第二十二条の二の三」→「第22条の2の3」、「第二編」→「第2編」"""
    return re.sub(r"[〇一二三四五六七八九十百千]+", lambda m: str(kanji_num(m.group(0))), title)


def sentences(e):
    """Sentence・Column の並びを 1 つの文字列にする。"""
    cols = e.findall("Column")
    if cols:
        return "　".join(clean(" ".join(text(s) for s in c.iter("Sentence"))) for c in cols)
    return clean("".join(text(s) for s in e.findall("Sentence")))


def table(ts):
    rows = []
    for tr in ts.iter("TableRow"):
        row = []
        for c in tr.findall("TableColumn"):
            cell = {"x": "\n".join(clean(text(s)) for s in c.iter("Sentence"))}
            if c.get("rowspan"):
                cell["r"] = int(c.get("rowspan"))
            if c.get("colspan"):
                cell["c"] = int(c.get("colspan"))
            row.append(cell)
        rows.append(row)
    return ["t", rows]


def extras(e, blocks):
    """項・号の後に置かれる表など。"""
    for c in e:
        if c.tag == "TableStruct":
            title = c.find("TableStructTitle")
            if title is not None and clean(text(title)):
                blocks.append(["p", clean(text(title))])
            blocks.append(table(c.find("Table")))
        elif c.tag in ("List",):
            for s in c.iter("ListSentence"):
                blocks.append(["i", 1, sentences(s)])


def items(parent, depth, blocks):
    tag = ITEMS[depth]
    for it in parent.findall(tag):
        title = clean(text(it.find(tag + "Title")))
        body = sentences(it.find(tag + "Sentence")) if it.find(tag + "Sentence") is not None else ""
        blocks.append(["i", depth + 1, (title + "　" + body).strip()])
        extras(it, blocks)
        if depth + 1 < len(ITEMS):
            items(it, depth + 1, blocks)


def article_blocks(a):
    blocks = []
    for p in a.findall("Paragraph"):
        num = clean(text(p.find("ParagraphNum")))
        caption = clean(text(p.find("ParagraphCaption")))
        if caption:
            blocks.append(["p", caption])
        body = sentences(p.find("ParagraphSentence"))
        blocks.append(["p", (num + "　" + body) if num else body])
        extras(p, blocks)
        items(p, 0, blocks)
    return blocks


def law_records(source, law_id, name, chapter=None):
    root = ET.fromstring(get(XML_URL + law_id))
    if root.findtext("Result/Code") != "0":
        raise SystemExit("e-Gov API のエラー（%s）: %s" % (name, root.findtext("Result/Message") or ""))
    body = root.find(".//LawBody")
    title = clean(text(body.find("LawTitle")))
    if title != name:
        raise SystemExit("法令名が違います: %s（%s を想定）" % (title, name))
    info = json.loads(get(INFO_URL + law_id))["laws"][0]
    rev = info["revision_info"]
    records = []
    state = {"caption": "", "fresh": True}

    def walk(e, path, anchor):
        for c in e:
            if c.tag in LEVELS:
                t = clean(text(c.find(c.tag + "Title")))
                # 章を指定した法令は、その章（第三章　法人税法の特例 など）だけを取り出す
                if chapter and c.tag == "Chapter" and not path and chapter not in t:
                    continue
                state["fresh"] = True
                walk(c, path + [t], anchor + ["%s_%s" % (LEVELS[c.tag], c.get("Num"))])
            elif c.tag == "Article":
                no = clean(text(c.find("ArticleTitle")))
                cap = clean(text(c.find("ArticleCaption")))
                blocks = article_blocks(c)
                deleted = len(blocks) == 1 and blocks[0] == ["p", "削除"]
                if cap:
                    head = cap
                elif deleted:
                    head = "（削除）"
                elif state["caption"] and not state["fresh"]:
                    head = state["caption"]  # 共通見出し
                elif path:
                    head = "（" + re.sub(r"^第\S+?[編章節款目](の[〇一二三四五六七八九十]+)*\s*", "", path[-1]) + "）"
                else:
                    head = ""
                if cap:
                    state["caption"] = cap
                state["fresh"] = False
                num = arabic(no)
                records.append({
                    "id": "%s:%s" % (source, c.get("Num")),
                    "source": source,
                    "number": num,
                    "kanji": no,
                    "title": head.strip("（）") if head else "",
                    "category": path[0] if path else "",
                    "path": path,
                    "blocks": blocks,
                    "url": "%s%s#%s" % (LAW_URL, law_id, "-".join(["Mp"] + anchor + ["At_" + c.get("Num")])),
                })
            elif c.tag in ("Paragraph",):
                # 条のない法令（ここでは使わない）
                raise SystemExit("%s: 条の外に項があります。" % name)

    walk(body.find("MainProvision"), [], [])
    # 別表（表のみ。様式 AppdxStyle は載せない）
    for i, ap in enumerate(body.findall("AppdxTable") if not chapter else [], 1):
        no = clean(text(ap.find("AppdxTableTitle")))
        rel = clean(text(ap.find("RelatedArticleNum")))
        blocks = []
        for c in ap:
            if c.tag == "TableStruct":
                blocks.append(table(c.find("Table")))
            elif c.tag == "Remarks":
                for s in c.iter("Sentence"):
                    blocks.append(["p", clean(text(s))])
        items(ap, 0, blocks)
        if not blocks:
            continue
        records.append({
            "id": "%s:appdx%d" % (source, i),
            "source": source,
            "number": arabic(no),
            "kanji": no,
            "title": rel,
            "category": "別表",
            "path": ["別表"],
            "blocks": blocks,
            "url": LAW_URL + law_id,
        })
    if len(records) < (50 if chapter else 100):
        raise SystemExit("%s: 条を読み取れませんでした（%d 件）。" % (name, len(records)))
    meta = {
        "label": name,
        "law_id": law_id,
        "law_num": info["law_info"]["law_num"],
        "url": LAW_URL + law_id,
        "amendment_law_num": rev.get("amendment_law_num"),
        "amendment_enforcement_date": rev.get("amendment_enforcement_date"),
        "egov_updated": rev.get("updated"),
    }
    return meta, records


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--out", default=str(OUT_PATH))
    args = ap.parse_args()
    sources, records = {}, []
    for source, law_id, name, chapter in LAWS:
        meta, recs = law_records(source, law_id, name, chapter)
        if chapter:
            meta["chapter"] = recs[0]["path"][0] if recs and recs[0]["path"] else chapter
        sources[source] = meta
        records += recs
        print("%s：%d 件（最終改正 %s、施行 %s）" % (name, len(recs), meta["amendment_law_num"], meta["amendment_enforcement_date"]), file=sys.stderr)
    out = {
        "generated_at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
        "sources": sources,
        "records": records,
    }
    Path(args.out).write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print("wrote %s（%d 件）" % (args.out, len(records)), file=sys.stderr)


if __name__ == "__main__":
    main()
