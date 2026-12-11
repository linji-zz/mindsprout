"""Build a versioned, page-verified index. The original textbook is read-only."""
from pathlib import Path
import hashlib
import json
import re
import sys
import fitz

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "course"
SECTIONS = ["碳水化合物", "蛋白质", "脂类", "矿物质", "维生素", "水", "膳食纤维", "食物中的生物活性成分"]


def clean(text):
    return re.sub(r"[\s\u2002\u2003\u2009]+", " ", text).strip()


def prepare():
    files = list((ROOT / "原始教材").glob("*.pdf"))
    if len(files) != 1:
        raise RuntimeError("Expected exactly one textbook PDF in 原始教材")
    pdf = files[0]
    digest = hashlib.sha256(pdf.read_bytes()).hexdigest()
    doc = fitz.open(pdf)
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "pages").mkdir(exist_ok=True)
    chunks, pages = [], []
    section = "章节导入"
    section_label = "第二章 食物营养成分"
    for pdf_page in range(29, 47):
        page = doc[pdf_page - 1]
        blocks = [b for b in page.get_text("blocks", sort=True) if b[6] == 0]
        footers = [clean(b[4]) for b in blocks if b[1] > 745 and re.fullmatch(r"\d+", clean(b[4]))]
        expected = pdf_page - 20
        if str(expected) not in footers:
            raise RuntimeError(f"Printed page not verified: PDF {pdf_page}: {footers}")
        pages.append({"pdfPage": pdf_page, "printedPage": str(expected), "footerVerified": True, "width": page.rect.width, "height": page.rect.height})
        page.get_pixmap(matrix=fitz.Matrix(1.7, 1.7), alpha=False).save(OUT / "pages" / f"{pdf_page}.png")
        # Full raw text is retained for audit; the retrievable index excludes known problem regions.
        (OUT / "pages" / f"{pdf_page}.txt").write_text(page.get_text(sort=True), encoding="utf-8")
        group, box, quality = [], None, "text"

        def flush():
            nonlocal group, box, quality
            text = "".join(group).strip()
            if len(text) >= 14:
                stable_id = hashlib.sha256((digest + "|" + text + "|" + str(box)).encode("utf-8")).hexdigest()[:12]
                chunks.append({
                    "id": f"cn2024-p{pdf_page:03d}-{stable_id}",
                    "moduleId": "food-nutrients", "chapter": "第二章 食物营养成分",
                    "section": section, "sectionLabel": section_label,
                    "pdfPage": pdf_page, "printedPage": str(expected),
                    "text": text, "bbox": [round(v, 2) for v in box],
                    "quality": quality, "usable": quality == "text",
                })
            group, box, quality = [], None, "text"

        for b in blocks:
            x0, y0, x1, y1, raw = b[:5]
            text = clean(raw)
            if y0 < 40 or y0 > 745 or not text or "本章数字资源" in text:
                continue
            heading = re.match(r"第[一二三四五六七八]节\s*[|｜]?\s*(.+)", text)
            if heading:
                flush()
                section = heading.group(1).strip()
                section_label = text.replace("|", " ")
                continue
            if text.startswith("第二章") or (pdf_page == 46 and y0 > 600):
                continue
            region_quality = "text"
            if pdf_page == 29 and 357 <= y0 < 505:
                region_quality = "unreviewed-table"
            if pdf_page == 42 and (65 <= y0 <= 112 or 240 <= y0 <= 320):
                region_quality = "disputed"
            if pdf_page == 32 and (198 <= y0 <= 279 or 357 <= y0 <= 405 or 498 <= y0 <= 516):
                region_quality = "disputed"
            if (pdf_page == 43 and section == "水") or re.match(r"图\s*2[-－]", text):
                region_quality = "unreviewed-figure"
            is_heading = bool(re.match(r"[一二三四五六七八九十]+、|\d+\.", text))
            if group and (region_quality != quality or is_heading or sum(map(len, group)) > 430):
                flush()
            quality = region_quality
            # Preserve source characters; remove only line-layout whitespace between Chinese lines.
            line = re.sub(r"\s*\n\s*", "", raw).strip()
            group.append(line)
            box = [min(box[0], x0), min(box[1], y0), max(box[2], x1), max(box[3], y1)] if box else [x0, y0, x1, y1]
        flush()

    metadata = {
        "id": "clinical-nutrition-2024", "title": "临床营养学",
        "authors": "石汉平、陈伟 主编", "publisher": "人民卫生出版社",
        "edition": "2024年10月第1版", "isbn": "978-7-117-37007-3",
        "sha256": digest, "relativePdfPath": pdf.relative_to(ROOT).as_posix(),
        "module": {"id": "food-nutrients", "title": "食物营养成分", "chapter": "第二章", "pdfPages": [29, 46], "sections": SECTIONS},
        "pages": pages,
        "issues": [
            {"id": "protein-formulas", "pdfPage": 32, "printedPage": "12", "kind": "教材疑义", "message": "蛋白质真消化率、氮量及净利用率的部分公式与同页文字关系存在待核查疑义。保留可用的定义与定性说明，不讲授或出题考查相关计算公式、消化率数值大小关系。"},
            {"id": "folate-ul", "pdfPage": 42, "printedPage": "22", "kind": "教材疑义", "message": "维生素C段末尾的营养素指代及上限数值与同页叶酸段存在疑义。保留原文，相关摄入量段不用于教学结论或判分。"},
            {"id": "table-2-1", "pdfPage": 29, "printedPage": "9", "kind": "图表待复核", "message": "表2-1自动识别存在漏行，未复核前不使用表格结构与分类数值出题。"},
            {"id": "figure-2-4", "pdfPage": 43, "printedPage": "23", "kind": "图表待复核", "message": "图2-4包含图形关系，未复核前不提供读图讲解或据图判分。"},
        ],
    }
    (OUT / "index.json").write_text(json.dumps({"metadata": metadata, "chunks": chunks}, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"pagesVerified": len(pages), "chunks": len(chunks), "usableChunks": sum(c["usable"] for c in chunks), "sha256": digest}))


if __name__ == "__main__":
    try:
        prepare()
    except Exception as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(1)
