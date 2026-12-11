import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import type { CourseInfo } from '../shared/types.ts';
import type { KnowledgeGraphView } from '../shared/knowledge-graph.ts';
import { config, root } from '../server/config.ts';
import { accessHeaders, loginBrowser, checkFetch as fetch } from './access-check.ts';

// Read-only verification of the actual saved graphs served by the running app.
const base = process.env.GRAPH_SERVER_URL || `http://127.0.0.1:${config.port}`;
await accessHeaders(base);
const course = await fetch(`${base}/api/course`).then(r => r.json()) as CourseInfo;
const importedModules = course.modules || [course.module];
const completedOnly = process.argv.includes('--completed-only');
const available = await Promise.all(importedModules.map(async module => {
  const view = await fetch(`${base}/api/knowledge-graphs/${module.id}`).then(r => r.json()) as KnowledgeGraphView;
  return { module, ready: Boolean(view.graph && !view.stale) };
}));
const modules = completedOnly ? available.filter(item => item.ready).map(item => item.module) : importedModules;
assert.ok(modules.length > 0);
const artifactPrefix = `knowledge-graphs-${completedOnly ? 'partial' : 'all'}`;
const executable = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ headless: true, executablePath: existsSync(executable) ? executable : undefined });
const context = await browser.newContext({ viewport: { width: 1500, height: 1100 }, locale: 'zh-CN', reducedMotion: 'reduce' });
const account = await loginBrowser(context, base);
await context.addInitScript(id => { localStorage.setItem(`mindsprout-user:${id}:zhiyang-view`, 'graph'); }, account.id);
const page = await context.newPage(), errors: string[] = [];
await page.route('**/api/workbench/visits', route => route.fulfill({ json: { ok: true } }));
page.on('pageerror', error => errors.push(error.message));
const chapters: { id: string; nodes: number; edges: number; archivedPage: number }[] = [];
mkdirSync(path.join(root, 'artifacts'), { recursive: true });
try {
  await page.goto(base);
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '知识图谱', exact: true }).click();
  for (const module of modules) {
    const view = await fetch(`${base}/api/knowledge-graphs/${module.id}`).then(r => r.json()) as KnowledgeGraphView;
    assert.ok(view.graph && !view.stale, `${module.chapter}没有当前版本图谱`);
    const graph = view.graph;
    await page.getByLabel('图谱章节').selectOption(module.id);
    await page.waitForFunction(({ nodes, edges }) => document.querySelector('.graph-chapter-bar > span')?.textContent === `${nodes} 个知识点 · ${edges} 条关系`, { nodes: graph.nodes.length, edges: graph.edges.length });
    await page.getByRole('group', { name: '知识图谱画布' }).waitFor();
    const node = graph.nodes.find(n => graph.overviewNodeIds.includes(n.id))!;
    await page.getByRole('button', { name: `知识点：${node.label}`, exact: true }).press('Enter');
    await page.locator('.graph-item-detail h2').filter({ hasText: node.label }).waitFor();
    await page.locator('.graph-evidence .source-chip').first().click();
    await page.getByRole('dialog').waitFor();
    await page.waitForFunction(() => { const img = document.querySelector('.pdf-page-view img') as HTMLImageElement; return img?.complete && img.naturalWidth > 0; });
    const imageUrl = await page.locator('.pdf-page-view img').getAttribute('src');
    assert.ok(imageUrl?.includes(`/knowledge-graphs/versions/${graph.id}/`));
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    chapters.push({ id: module.id, nodes: graph.nodes.length, edges: graph.edges.length, archivedPage: node.sources[0].pdfPage });
  }
  await page.screenshot({ path: path.join(root, 'artifacts', `${artifactPrefix}-desktop.png`), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.getByRole('group', { name: '知识图谱画布' }).waitFor();
  assert.equal(await page.getByLabel('图谱章节').inputValue(), modules.at(-1)!.id);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.screenshot({ path: path.join(root, 'artifacts', `${artifactPrefix}-mobile.png`), fullPage: true });
  assert.deepEqual(errors, []);
  writeFileSync(path.join(root, 'artifacts', `${artifactPrefix}-browser.json`), JSON.stringify({ passed: true, complete: chapters.length === importedModules.length, chapters, checks: ['逐章切换和图谱展示', '逐章知识点及归档原页加载', '刷新保留章节', '移动端无横向溢出', '无浏览器运行错误'], checkedAt: new Date().toISOString() }, null, 2));
  console.log(JSON.stringify({ passed: true, chapters: chapters.length }));
} finally { await browser.close(); }
