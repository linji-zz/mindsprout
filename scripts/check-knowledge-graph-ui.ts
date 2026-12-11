import { loginBrowser, checkFetch as fetch } from './access-check.ts';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../server/app.ts';
import { root } from '../server/config.ts';
import { EvidenceLibrary } from '../server/evidence.ts';
import { type GraphExtractor } from '../server/graph-agent.ts';
import { KnowledgeGraphService } from '../server/knowledge-graphs.ts';
import { LearningStore } from '../server/store.ts';

// Real textbook excerpts and page images, deterministic extraction, isolated persistence.
const original = new EvidenceLibrary().forModule('food-nutrients');
const directory = mkdtempSync(path.join(tmpdir(), 'pi-graph-ui-'));
const index = structuredClone(original.index);
index.metadata.module.sections = ['蛋白质', '维生素']; index.metadata.modules = [index.metadata.module];
index.chunks = [original.index.chunks.find(c => c.usable && c.text.includes('组成蛋白质的基本单位是氨基'))!,
  original.index.chunks.find(c => c.usable && c.text.includes('脂溶性') && c.text.includes('水溶性'))!];
index.metadata.pages = index.metadata.pages.filter(p => index.chunks.some(c => c.pdfPage === p.pdfPage));
mkdirSync(path.join(directory, 'pages'));
for (const chunk of index.chunks) copyFileSync(path.join(original.courseDir, 'pages', `${chunk.pdfPage}.png`), path.join(directory, 'pages', `${chunk.pdfPage}.png`));
copyFileSync(path.join(original.courseDir, 'catalog.json'), path.join(directory, 'catalog.json'));
const library = new EvidenceLibrary(index, directory), store = new LearningStore(':memory:');
let fail = true, release!: () => void;
const gate = new Promise<void>(resolve => { release = resolve; });
const extractor: GraphExtractor = { extract: async (_library, batch) => {
  if (fail) { fail = false; throw new Error('fixture first attempt'); }
  if (batch.section === '维生素') await gate;
  const protein = batch.section === '蛋白质';
  const entries = protein ? ['蛋白质', '氨基酸', '肽链', '氮元素', '肽键'] : ['维生素', '脂溶性维生素', '水溶性维生素', '维生素A', '维生素D'];
  const descriptions = protein ? ['蛋白质是生命现象中的基本物质。', '氨基酸是组成蛋白质的基本单位。', '氨基酸通过脱水缩合形成肽链。', '蛋白质含有氮元素。', '多肽链以肽键连接折叠而成蛋白质。']
    : ['维生素是维持正常生命活动所必需的微量有机化合物。', '脂溶性维生素不溶于水，溶于脂肪及有机溶剂。', '水溶性维生素可溶于水。', '维生素A属于脂溶性维生素。', '维生素D属于脂溶性维生素。'];
  const citations = [{ sourceId: batch.chunks[0].id, quote: batch.chunks[0].text.slice(0, 240) }];
  return { output: { summary: protein ? '本节介绍蛋白质的基本组成与氨基酸。' : '本节介绍维生素的定义与按溶解性的分类。',
    nodes: entries.map((label, i) => ({ id: `local${i}`, label, aliases: protein && i === 0 ? ['protein'] : [],
      kind: '概念', description: descriptions[i], core: i === 0, citations })),
    edges: [{ from: 'local0', to: 'local1', label: protein ? '基本单位是' : '分为', description: protein ? descriptions[1] : '按溶解性可分为脂溶性和水溶性两类。', citations }], notes: [] },
    trace: { skill: 'knowledge-graph', tools: ['read_graph_batch'], durationMs: 1 } };
} };
const graphs = new KnowledgeGraphService(library, extractor), { app } = createApp(store, library, undefined, undefined, graphs);
const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
const address = server.address(); assert.ok(address && typeof address !== 'string'); const base = `http://127.0.0.1:${address.port}`;
const candidate = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ headless: true, executablePath: existsSync(candidate) ? candidate : undefined });
const context = await browser.newContext({ viewport: { width: 1500, height: 1100 }, locale: 'zh-CN', reducedMotion: 'reduce' });
await loginBrowser(context, base, { initialize: true });
const page = await context.newPage(), checks: string[] = [], errors: string[] = [];
page.on('pageerror', e => errors.push(e.message)); mkdirSync(path.join(root, 'artifacts'), { recursive: true });
try {
  await page.goto(base);
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '知识图谱', exact: true }).click();
  await page.getByRole('button', { name: '生成知识图谱', exact: true }).click();
  await page.getByRole('button', { name: '继续重试', exact: true }).waitFor();
  await page.getByRole('button', { name: '继续重试', exact: true }).click();
  await page.getByText(/已处理 1 \/ 2 段正文/).waitFor();
  await page.getByRole('button', { name: '学习工作台', exact: true }).click();
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '知识图谱', exact: true }).click();
  await page.reload(); await page.getByText(/已处理 1 \/ 2 段正文/).waitFor();
  checks.push('章节入口、失败重试、离开页面继续、刷新恢复进度');
  release(); await graphs.idle();
  await page.getByRole('group', { name: '知识图谱画布' }).waitFor();
  const initialCount = await page.locator('[data-graph-item=node]').count(); assert.ok(initialCount < 10);
  await page.getByRole('button', { name: '知识点：蛋白质', exact: true }).click();
  await page.locator('.graph-item-detail h2').filter({ hasText: '蛋白质' }).waitFor();
  await page.locator('.graph-evidence .source-chip').first().click();
  await page.getByRole('dialog').waitFor(); await page.getByText('图谱生成时的教材版本', { exact: true }).waitFor();
  await page.waitForFunction(() => { const img = document.querySelector('.pdf-page-view img') as HTMLImageElement; return img?.complete && img.naturalWidth > 0; });
  assert.match(await page.locator('.pdf-page-view img').getAttribute('src') || '', /knowledge-graphs\/versions\//);
  await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'hidden' });
  checks.push('节点解释、原文摘录、版本归档原页及弹窗关闭');
  await page.getByRole('button', { name: /关系：蛋白质 基本单位是 氨基酸/ }).locator('text').click();
  await page.locator('.graph-item-detail h2').filter({ hasText: '基本单位是' }).waitFor();
  assert.ok(await page.locator('.graph-evidence blockquote').count() > 0);
  const search = page.getByRole('textbox', { name: '搜索知识点' }); await search.fill('维生素D');
  await page.locator('.graph-search-results button').filter({ hasText: '维生素D' }).click();
  await page.locator('.graph-item-detail h2').filter({ hasText: '维生素D' }).waitFor();
  assert.ok(await page.locator('[data-graph-item=node]').count() > initialCount);
  await search.fill('protein'); await page.locator('.graph-search-results button').filter({ hasText: '蛋白质' }).click();
  checks.push('关系证据、全章搜索、隐藏知识点展开定位及别名搜索');
  await search.fill('');
  const before = await page.getByLabel('图谱缩放比例').textContent();
  await page.getByRole('button', { name: '放大图谱', exact: true }).click();
  assert.notEqual(await page.getByLabel('图谱缩放比例').textContent(), before);
  await page.getByRole('button', { name: '适应画布', exact: true }).click();
  const canvas = page.getByRole('group', { name: '知识图谱画布' }); await canvas.focus();
  const transform = await page.locator('.knowledge-canvas > g').getAttribute('transform');
  await page.keyboard.press('ArrowRight'); assert.notEqual(await page.locator('.knowledge-canvas > g').getAttribute('transform'), transform);
  await page.keyboard.press('Home');
  await page.getByRole('button', { name: '核心概览', exact: true }).click();
  assert.equal(await page.locator('[data-graph-item=node]').count(), initialCount);
  checks.push('缩放复位、键盘移动画布与核心概览');
  await page.screenshot({ path: 'artifacts/knowledge-graph-desktop.png', fullPage: true, animations: 'disabled' });
  await page.getByRole('button', { name: '学习工作台', exact: true }).click();
  await page.getByRole('textbox', { name: '学习问题' }).fill('生成本章知识图谱');
  await page.getByRole('button', { name: '发送学习问题', exact: true }).click();
  await page.getByRole('button', { name: '查看章节图谱与进度', exact: true }).click();
  await graphs.idle(); await page.getByRole('group', { name: '知识图谱画布' }).waitFor();
  checks.push('自然语言对话入口调用同一 Skill 后台任务并可打开图谱');
  library.index.chunks[0].text += '教材更新标记。';
  await page.reload(); await page.getByText(/教材已更新，需要重新生成/).waitFor();
  checks.push('教材更新后保留旧图谱并提示过期');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'artifacts/knowledge-graph-mobile.png', fullPage: true, animations: 'disabled' });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  const mobileSearch = page.getByRole('textbox', { name: '搜索知识点' }); await mobileSearch.fill('氮元素');
  await page.locator('.graph-search-results button').filter({ hasText: '氮元素' }).click();
  await page.locator('.graph-item-detail h2').filter({ hasText: '氮元素' }).waitFor();
  checks.push('手机布局无横向溢出、搜索及详情可操作');
  assert.deepEqual(errors, []);
  writeFileSync('artifacts/knowledge-graph-ui-report.json', JSON.stringify({ checks, errors, modelCalls: 0 }, null, 2));
  console.log(JSON.stringify({ checks, errors, modelCalls: 0 }, null, 2));
} catch (error) {
  await page.screenshot({ path: 'artifacts/knowledge-graph-ui-failure.png', fullPage: true, animations: 'disabled' }); throw error;
} finally { release(); await graphs.idle(); await browser.close(); await new Promise<void>(resolve => server.close(() => resolve())); store.close(); }
