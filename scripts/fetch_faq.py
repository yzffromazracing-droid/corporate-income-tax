#!/usr/bin/env python3
"""国税庁の交際費等に関する Q&A・FAQ を取得し、data/faq.json を生成する。

出典:
  接待飲食費に関するFAQ（平成26年4月1日現在の法令等。Q10 は平成26年7月9日追加）
    https://www.nta.go.jp/publication/pamph/hojin/settai_faq/01.htm
  交際費等（飲食費）に関するＱ＆Ａ（平成18年5月、PDF）
    https://www.nta.go.jp/law/joho-zeikaishaku/hojin/5065.pdf

使い方:
  python3 scripts/fetch_faq.py

HTML の解析は scripts/fetch_nta.py と同じもの（BlockParser）を使う。PDF の文字は
pdfminer.six（pip install pdfminer.six）で読み取る。本文はそのまま写し、要約・補完は
しない。変えるのは次の点だけ。
  - FAQ の本文に文字で書かれている丸数字の代わりの「{1}」などを「①」などにする
    （国税庁のほかのページで画像の丸数字を文字にしているのと同じ扱い）
  - PDF の改行・ページ番号を取り除いて段落にまとめる。全角文字と半角数字の間に
    PDF の読み取りで入る空白を取り除く。Ｑ８の算式は配置が崩れるため、
    算式の語句を元の並びのとおりに 1 行にする
  - PDF の末尾の「関係法令（抄）」は載せない
"""

import datetime
import json
import re
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_nta import USER_AGENT, blocks_of, circled, decode, norm_space, to_block  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
OUT_PATH = ROOT / "data" / "faq.json"
SETTAI_URL = "https://www.nta.go.jp/publication/pamph/hojin/settai_faq/01.htm"
QA_URL = "https://www.nta.go.jp/law/joho-zeikaishaku/hojin/5065.pdf"
SETTAI_CAT = "接待飲食費に関するFAQ（平成26年）"
QA_CAT = "交際費等（飲食費）に関するＱ＆Ａ（平成18年5月）"


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=60) as res:
        return res.read()


def braces(s):
    return re.sub(r"\{(\d+)\}", lambda m: circled(int(m.group(1))), s)


def text_of(fragment):
    return braces(norm_space(" ".join(b["text"] for b in blocks_of(fragment) if b["tag"] != "table")))


def settai_records():
    doc = decode(get(SETTAI_URL))
    sections = re.findall(r'<h2 id="q(\d+)">(.*?)</h2>\s*<dl>\s*<dt>(.*?)</dt>\s*<dd>(.*?)</dd>\s*</dl>', doc, re.S)
    if len(sections) < 10:
        raise SystemExit("接待飲食費に関するFAQ の Q を読み取れませんでした（%d 件）。" % len(sections))
    records = []
    for no, head, q, a in sections:
        head = text_of(head)
        q = re.sub(r"^\[Q\d+\]\s*", "", text_of(q))
        blocks = [["h", 2, "質問"], ["p", q], ["h", 2, "回答"]]
        for b in blocks_of(a):
            blk = to_block(b)
            if blk[0] != "t":
                blk[-1] = braces(blk[-1])
            if blk[0] == "p" and blk[1].strip() == "[A]":
                continue
            blocks.append(blk)
        records.append({
            "id": "faq:settai/q%s" % no,
            "source": "faq",
            "number": "Q%s" % no,
            "title": q,
            "category": SETTAI_CAT,
            "path": [SETTAI_CAT, head],
            "blocks": blocks,
            "asof": "平成26年4月1日",
            "url": "%s#q%s" % (SETTAI_URL, no),
        })
    return records


def pdf_text(raw):
    from pdfminer.high_level import extract_text  # pip install pdfminer.six

    with tempfile.NamedTemporaryFile(suffix=".pdf") as tmp:
        tmp.write(raw)
        tmp.flush()
        return extract_text(tmp.name)


LIST_HEAD = re.compile(r"^(\(\d+\)|[イロハニホヘトチ]\s|\(注\)|（注）|\(算式\)|したがって|すなわち|なお|また|ただし|一方|この|しかしながら)")


def paragraphs(lines):
    """PDF の行を段落にまとめる（文末「。」で終わる行・見出し記号で始まる行で段落を分ける）。"""
    out = []
    for line in lines:
        if out and not out[-1].endswith(("。", "）", ")")) and not LIST_HEAD.match(line):
            out[-1] += line
        elif out and out[-1].endswith(("）", ")")) and not out[-1].endswith("。）") and not LIST_HEAD.match(line) and not re.match(r"^[イロハニホヘト]", out[-1]):
            out[-1] += line
        else:
            out.append(line)
    return out


def tidy(s):
    s = re.sub(r"(?<=[^\x00-\x7f]) +(?=[0-9])|(?<=[0-9]) +(?=[^\x00-\x7f])", "", s)
    s = re.sub(r"(?<=[0-9]) (?=[0-9])", "", s)
    return s.strip()


def qa_records():
    text = pdf_text(get(QA_URL))
    text = text.split("【関係法令")[0]
    lines = [tidy(l) for l in text.splitlines()]
    lines = [l for l in lines if l and not re.fullmatch(r"-\s*\d+\s*-", l)]
    body = "\n".join(lines)
    # Ｑ８の算式（PDF の配置が崩れるため、語句を元の並びで 1 行にする）
    body = re.sub(
        r"\(算式\)\s*飲食等のために要する費\s*飲食等に参加\s*用として支出する金額\s*÷\s*した者の数\s*＝\s*１人当たりの金額",
        "(算式)\n［飲食等のために要する費用として支出する金額］÷［飲食等に参加した者の数］＝［１人当たりの金額］",
        body,
    )
    parts = re.split(r"（Ｑ(\d+)）", body)
    if len(parts) < 3:
        raise SystemExit("交際費等（飲食費）に関するＱ＆Ａ の Q を読み取れませんでした。")
    records = []
    head = ""
    for i in range(1, len(parts), 2):
        no = int(parts[i])
        prev = parts[i - 1].rstrip().splitlines()
        if prev and re.fullmatch(r"（.+）", prev[-1].strip()):
            head = prev[-1].strip()[1:-1]
        chunk = parts[i + 1]
        # 次の Q の前にある見出し（「（会議費等との関係）」「４  保存書類への記載事項」）を除く
        tail = chunk.rstrip().splitlines()
        while tail and (re.fullmatch(r"（.+）", tail[-1].strip()) or re.match(r"^[１-９]\s", tail[-1].strip())):
            tail.pop()
        chunk = "\n".join(tail)
        if "（Ａ）" not in chunk:
            raise SystemExit("Ｑ%d の回答を読み取れませんでした。" % no)
        q, a = chunk.split("（Ａ）", 1)
        q = "".join(l.strip() for l in q.splitlines())
        blocks = [["h", 2, "質問"], ["p", q], ["h", 2, "回答"]]
        for p in paragraphs([l.strip() for l in a.splitlines() if l.strip()]):
            p = re.sub(r"^([イロハニホヘト]|\(注\))\s+", "\\1　", p).replace("(算式)［", "(算式)\n［")
            blocks.append(["p", p])
        records.append({
            "id": "faq:qa2006/q%d" % no,
            "source": "faq",
            "number": "Q%d" % no,
            "title": q,
            "category": QA_CAT,
            "path": [QA_CAT, head],
            "blocks": blocks,
            "asof": "平成18年5月",
            "url": QA_URL,
        })
    if [r["number"] for r in records] != ["Q%d" % n for n in range(1, len(records) + 1)]:
        raise SystemExit("Ｑの番号が連続していません。")
    return records


def main():
    records = settai_records() + qa_records()
    out = {
        "generated_at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
        "sources": {
            "faq": {
                "label": "国税庁のQ&A・FAQ（交際費等）",
                "index": [SETTAI_URL, QA_URL],
            }
        },
        "records": records,
    }
    OUT_PATH.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    by = {}
    for r in records:
        by[r["category"]] = by.get(r["category"], 0) + 1
    print("wrote %s : %d records %s" % (OUT_PATH, len(records), by), file=sys.stderr)


if __name__ == "__main__":
    main()
