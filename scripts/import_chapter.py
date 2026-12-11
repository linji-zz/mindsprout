"""Extract chapters from this textbook's bookmarks; publication is owned by the server."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import fitz

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'data' / 'course'


def compact(text):
    return re.sub(r'\s+', '', text)


def save_json(target, value):
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_suffix(target.suffix + '.tmp')
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding='utf-8')
    temporary.replace(target)


def catalog(doc, digest):
    chapters, current = [], None
    for level, title, page in doc.get_toc():
        match = re.match(r'(第[一二三四五六七八九十百]+章)\s*(.*)', title)
        if level == 1 and match:
            if current:
                current['pdfPages'][1] = page - 1
            order = len(chapters) + 1
            current = {'id': 'food-nutrients' if order == 2 else f'chapter-{order:02d}',
                       'order': order, 'chapter': match[1], 'title': compact(match[2]),
                       'pdfPages': [page, page], 'sections': []}
            chapters.append(current)
        elif level == 1 and current:
            current['pdfPages'][1] = page - 1
            current = None
        elif level == 2 and current:
            section = re.sub(r'^第[一二三四五六七八九十百]+节\s*', '', title)
            current['sections'].append(compact(section))
    if current:
        current['pdfPages'][1] = len(doc)
    for chapter in chapters:
        chapter['printedPages'] = [p - 20 for p in chapter['pdfPages']]
    if len(chapters) != 23 or chapters[-1]['pdfPages'][1] != 438:
        raise ValueError('教材目录与当前版本不符，需要重新核对章节边界')
    return {'sha256': digest, 'chapters': chapters}


def extract(doc, pdf, digest, chapter):
    # Retain source characters and coordinates; only remove line-layout whitespace.
    chunks, pages, issues = [], [], []
    section = '章节导入'
    section_label = chapter['chapter'] + ' ' + chapter['title']
    section_map = {compact(s): s for s in chapter['sections']}
    image_dir = OUT / 'pages'
    image_dir.mkdir(parents=True, exist_ok=True)
    for pdf_page in range(chapter['pdfPages'][0], chapter['pdfPages'][1] + 1):
        page = doc[pdf_page - 1]
        blocks = [b for b in page.get_text('blocks', sort=True) if b[6] == 0]
        footers = [compact(b[4]) for b in blocks if b[1] > 745 and re.fullmatch(r'\d+', compact(b[4]))]
        printed = str(pdf_page - 20)
        if printed not in footers:
            raise ValueError(f'PDF {pdf_page} 页脚未通过核对')
        pages.append({'pdfPage': pdf_page, 'printedPage': printed, 'footerVerified': True,
                      'width': page.rect.width, 'height': page.rect.height})
        image = image_dir / f'{pdf_page}.png'
        if not image.exists():
            temp_image = image_dir / f'{pdf_page}.{os.getpid()}.tmp.png'
            page.get_pixmap(matrix=fitz.Matrix(1.4, 1.4), alpha=False).save(temp_image)
            temp_image.replace(image)
        (image_dir / f'{pdf_page}.txt').write_text(page.get_text(sort=True), encoding='utf-8')
        tables = [fitz.Rect(t.bbox) for t in page.find_tables().tables]
        illustrations = [fitz.Rect(i['bbox']) for i in page.get_image_info() if i['bbox'][3] - i['bbox'][1] > 30]
        group, box, quality = [], None, 'text'

        def flush():
            nonlocal group, box, quality
            text = ''.join(group).strip()
            if len(text) >= 14:
                stable = hashlib.sha256((digest + '|' + text + '|' + str(box)).encode()).hexdigest()[:12]
                chunks.append({'id': f'cn2024-p{pdf_page:03d}-{stable}', 'moduleId': chapter['id'],
                               'chapter': chapter['chapter'] + ' ' + chapter['title'],
                               'section': section, 'sectionLabel': section_label, 'pdfPage': pdf_page,
                               'printedPage': printed, 'text': text, 'bbox': [round(v, 2) for v in box],
                               'quality': quality, 'usable': quality == 'text'})
            group, box, quality = [], None, 'text'

        for b in blocks:
            x0, y0, x1, y1, raw = b[:5]
            text = re.sub(r'\s+', ' ', raw).strip()
            if y0 < 40 or y0 > 745 or not text or '本章数字资源' in text:
                continue
            heading = re.match(r'第[一二三四五六七八九十百]+节\s*[|｜]?\s*(.+)', text)
            if heading:
                name = compact(heading[1])
                if name not in section_map and ('|' in text or '｜' in text):
                    raise ValueError(f'PDF {pdf_page} 节标题无法与目录匹配：{name}')
                if name in section_map:
                    flush()
                    section, section_label = section_map[name], text.replace('|', ' ')
                    continue
            if compact(text) in (chapter['chapter'], compact(chapter['chapter'] + chapter['title'])):
                continue
            if re.search(r'案例分析|本章目标测试|本章思维导图|思考题', text) and y0 > 560:
                flush()
                break
            rect = fitz.Rect(x0, y0, x1, y1)
            region = 'text'
            if any((rect & t).get_area() > rect.get_area() * .15 for t in tables) or re.match(r'表\s*\d+[-－]', text):
                region = 'unreviewed-table'
            elif any((rect & r).get_area() > rect.get_area() * .15 for r in illustrations) or re.match(r'图\s*\d+[-－]', text):
                region = 'unreviewed-figure'
            if group and (region != quality or re.match(r'[一二三四五六七八九十]+、|\d+\.', text) or sum(map(len, group)) > 600):
                flush()
            quality = region
            group.append(re.sub(r'\s*\n\s*', '', raw).strip())
            box = [min(box[0], x0), min(box[1], y0), max(box[2], x1), max(box[3], y1)] if box else [x0, y0, x1, y1]
        flush()
        blocked = [c for c in chunks if c['pdfPage'] == pdf_page and not c['usable']]
        if blocked:
            issues.append({'id': f'layout-{pdf_page}', 'pdfPage': pdf_page, 'printedPage': printed,
                           'kind': '图表待复核', 'message': '本页检测到表格或图形区域，相关片段已隔离，复核前不用于教学结论或判分。'})
    if not chunks:
        raise ValueError('本章没有可提取的文字')
    module = {k: v for k, v in chapter.items() if k not in ('order', 'printedPages')}
    return {'metadata': {'id': 'clinical-nutrition-2024', 'title': '临床营养学',
                         'authors': '石汉平、陈伟 主编', 'publisher': '人民卫生出版社',
                         'edition': '2024年10月第1版', 'isbn': '978-7-117-37007-3',
                         'sha256': digest, 'relativePdfPath': pdf.relative_to(ROOT).as_posix(),
                         'module': module, 'pages': pages, 'issues': issues}, 'chunks': chunks}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--chapter')
    parser.add_argument('--output', type=Path)
    parser.add_argument('--initialize', action='store_true')
    args = parser.parse_args()
    files = list((ROOT / '原始教材').glob('*.pdf'))
    if len(files) != 1:
        raise ValueError('原始教材目录应恰好包含当前教材的一个 PDF')
    pdf = files[0]
    digest = hashlib.sha256(pdf.read_bytes()).hexdigest()
    with fitz.open(pdf) as doc:
        contents = catalog(doc, digest)
        save_json(OUT / 'catalog.json', contents)
        if args.initialize:
            target = OUT / 'index.json'
            if not target.exists():
                from prepare_course import prepare
                prepare()
            current = json.loads(target.read_text(encoding='utf-8'))
            if current['metadata']['sha256'] != digest:
                raise ValueError('教材已变更，需要先迁移现有来源索引')
            for c in current['chunks']:
                if c['section'] == '脂 类':
                    c['section'] = '脂类'
            current['metadata'].setdefault('modules', [current['metadata']['module']])
            save_json(target, current)
        elif args.chapter:
            if not args.output:
                raise ValueError('章节提取需要 --output 暂存路径')
            chapter = next(c for c in contents['chapters'] if c['id'] == args.chapter)
            if chapter['id'] == 'food-nutrients':
                raise ValueError('第二章保留原有已核对索引，无需重复导入')
            extracted = extract(doc, pdf, digest, chapter)
            save_json(args.output, extracted)
        print(json.dumps({'chapters': len(contents['chapters']), 'chapter': args.chapter, 'sha256': digest}))


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
