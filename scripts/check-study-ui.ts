import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { createApp } from '../server/app.ts';
import { LearningStore } from '../server/store.ts';
import { EvidenceLibrary } from '../server/evidence.ts';
import { StudyFixtureAgent } from '../tests/study-fixture.ts';
import { loginBrowser } from './access-check.ts';

// A separate database and deterministic model: never writes real learner data.
const store=new LearningStore(':memory:'),library=new EvidenceLibrary();
const local=createApp(store,library,new StudyFixtureAgent(library,store));
const server=local.app.listen(0,'127.0.0.1');await once(server,'listening');
const address=server.address();assert.ok(address&&typeof address!=='string');
const base=`http://127.0.0.1:${address.port}`;
const executable='C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser=await chromium.launch({headless:true,executablePath:existsSync(executable)?executable:undefined,args:['--no-proxy-server']});
const context=await browser.newContext({viewport:{width:1440,height:1000},locale:'zh-CN',reducedMotion:'reduce'});
await loginBrowser(context,base,{initialize:true});
const page=await context.newPage(),errors:string[]=[],checks:string[]=[];
page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));
const folder='artifacts/study-ui';mkdirSync(folder,{recursive:true});
async function nav(name:string){const button=page.locator('.main-nav').getByRole('button',{name:name==='复习中心'?/^复习中心/:name,exact:true}),toggle=page.getByRole('button',{name:'打开导航'});if(await toggle.isVisible()&&await toggle.getAttribute('aria-expanded')==='false')await toggle.click();await button.click();await page.locator('.study-workspace h1').waitFor();}
async function solve(count=3){for(let i=0;i<count;i++){if(i===count-1)await page.getByRole('textbox',{name:'简答题回答'}).fill('符合教材定义');else await page.locator('.option').first().click();await page.getByRole('button',{name:'提交本题',exact:true}).click();if(i<count-1)await page.getByRole('button',{name:'下一题',exact:true}).click();}await page.getByText('本轮自测已完成',{exact:true}).waitFor();}
try{
  await page.goto(base);await page.locator('.book-chapter').first().waitFor();await nav('学习计划');
  await page.getByRole('button',{name:'创建学习计划',exact:true}).click();
  const form=page.locator('.study-plan-editor');await form.getByLabel('计划名称').fill('营养学每日计划');await form.getByLabel('个人学习章节筛选').selectOption('food-nutrients');
  await form.locator('.study-topic-options input').first().check();await form.getByRole('button',{name:'保存学习计划'}).click();await form.waitFor({state:'detached'});
  await page.locator('.study-task-list article').filter({hasText:'阅读 ·'}).getByRole('button',{name:'开始任务'}).click();
  const reader=page.locator('.evidence-dialog');await reader.waitFor();await reader.locator('.pdf-page-view img').waitFor();
  await reader.getByText('用百分比指定区域',{exact:true}).click();await reader.getByRole('button',{name:'添加区域批注'}).click();
  const editor=page.locator('dialog.study-dialog');await editor.getByLabel('标题',{exact:true}).fill('教材定义区域');await editor.getByLabel('备注',{exact:true}).fill('定义需要再次核对');await editor.getByRole('button',{name:'保存到我的资料'}).click();await editor.waitFor({state:'detached'});
  await reader.getByRole('button',{name:'阅读批注：教材定义区域'}).waitFor();
  await reader.getByRole('button',{name:'收藏',exact:true}).click();await editor.waitFor();await page.keyboard.press('Escape');await editor.waitFor({state:'detached'});assert.ok(await reader.isVisible());
  await reader.getByRole('button',{name:'关闭原文',exact:true}).click();await page.getByRole('button',{name:'完成当前任务'}).click();
  await page.locator('.study-task-list article').filter({hasText:'学习 ·'}).getByRole('button',{name:'标记完成'}).click();
  await page.locator('.study-task-list article').filter({hasText:'练习 ·'}).getByRole('button',{name:'开始任务'}).click();await solve();
  const data=await(await context.request.get(base+'/api/study/dashboard')).json();assert.equal(data.tasks.filter((t:{status:string})=>t.status==='done').length,3);assert.equal(data.reviews.length,1);checks.push('创建单知识点计划，原页阅读及区域批注，显式完成学习，三题练习评分后自动完成');
  await nav('复习中心');await page.getByLabel('知识点复习状态').selectOption('all');await page.getByRole('button',{name:'提前复习',exact:true}).click();await solve();
  assert.equal((await(await context.request.get(base+'/api/study/dashboard')).json()).reviews[0].stage,1);checks.push('提前复习三题全部评分后推进间隔；练习卡按实际题数完成');
  await nav('笔记与收藏');await page.getByRole('button',{name:'新建笔记',exact:true}).click();await editor.getByLabel('标题',{exact:true}).fill('蛋白质学习笔记');await editor.getByLabel('标签（逗号分隔）').fill('营养,重点');await editor.getByLabel('笔记正文（支持 Markdown）').fill('## 我的理解\n\n**蛋白质**与教材定义。');await editor.getByRole('button',{name:'预览 Markdown'}).click();await editor.getByRole('heading',{name:'我的理解'}).waitFor();await editor.getByRole('button',{name:'保存到我的资料'}).click();await editor.waitFor({state:'detached'});
  await page.reload();await page.getByRole('heading',{name:'蛋白质学习笔记'}).waitFor();
  const search=page.getByPlaceholder('搜索标题、正文、标签或来源');
  await search.fill('重点');assert.equal(await page.locator('.notebook-card').count(),1);await search.fill('');
  const openNote=page.getByRole('button',{name:'查看资料：蛋白质学习笔记',exact:true}),detail=page.locator('dialog.notebook-detail');
  await openNote.click();await detail.getByRole('heading',{name:'我的理解'}).waitFor();assert.equal(await detail.locator('strong').innerText(),'蛋白质');
  await detail.getByRole('button',{name:'编辑资料',exact:true}).click();await editor.waitFor();await page.keyboard.press('Escape');await editor.waitFor({state:'detached'});assert.ok(await detail.isVisible());
  assert.equal(await page.evaluate(()=>document.activeElement?.textContent),'编辑资料');await page.keyboard.press('Escape');await detail.waitFor({state:'detached'});assert.ok(await openNote.evaluate(el=>el===document.activeElement));
  await page.getByRole('button',{name:'查看资料：教材定义区域',exact:true}).click();assert.equal(await detail.getByRole('button',{name:'回到来源'}).isEnabled(),true);await detail.getByRole('button',{name:'回到来源'}).click();await reader.getByRole('button',{name:'阅读批注：教材定义区域'}).waitFor();await reader.getByRole('button',{name:'关闭原文',exact:true}).click();
  checks.push('完整Markdown详情、标签搜索、刷新持久化、批注返回原页；编辑器Escape回到详情，关闭详情恢复卡片焦点');
  const topics=await(await context.request.get(base+'/api/study/topics')).json(),topic=topics.find((t:{moduleId:string})=>t.moduleId==='food-nutrients');
  for(let i=0;i<13;i++){const saved=await context.request.post(base+'/api/study/resources',{data:{kind:'bookmark',title:`教材积累 ${String(i+1).padStart(2,'0')}`,body:'## 阅读摘记\n\n教材概念与自己的理解相互印证。记录边界条件，回到原文检查例子。',tags:i%2?['复习']:['重点'],target:{kind:'topic',topicId:topic.id}}});assert.ok(saved.ok());}
  const {sessions}=await(await context.request.get(base+'/api/dashboard')).json(),session=await(await context.request.get(base+'/api/sessions/'+sessions[0].id)).json();
  for(const [kind,itemId]of [['message',session.messages[0].id],['question',session.quizzes[0].questions[0].id]]){const saved=await context.request.post(base+'/api/study/resources',{data:{kind:'bookmark',title:`${kind}来源收藏`,body:'学习记录内容摘记',tags:['关联'],target:{kind,sessionId:session.session.id,itemId}}});assert.ok(saved.ok());}
  await page.reload();await page.locator('.notebook-card').first().waitFor();assert.equal(await page.locator('.notebook-card').count(),12);
  const firstTitle=await page.locator('.notebook-card h3').first().innerText();await page.getByRole('button',{name:'下一页',exact:true}).click();assert.equal(await page.locator('.notebook-card').count(),5);assert.notEqual(await page.locator('.notebook-card h3').first().innerText(),firstTitle);
  await page.getByLabel('资料章节筛选',{exact:true}).selectOption('food-nutrients');assert.match(await page.locator('.notebook-pagination').innerText(),/第 1 \/ 2 页/);
  await page.getByLabel('资料标签筛选',{exact:true}).selectOption('关联');assert.equal(await page.locator('.notebook-card').count(),2);await page.getByLabel('资料来源状态筛选',{exact:true}).selectOption('available');assert.equal(await page.locator('.notebook-card').count(),2);
  await search.fill('question');assert.equal(await page.locator('.notebook-card').count(),1);await search.fill('没有匹配的资料');await page.getByRole('heading',{name:'没有符合条件的资料'}).waitFor();
  await page.getByRole('button',{name:'清除筛选',exact:true}).click();await page.getByRole('button',{name:'笔记 1',exact:true}).click();assert.equal(await page.locator('.notebook-card').count(),1);await page.getByRole('button',{name:'全部资料 17',exact:true}).click();
  await page.getByLabel('资料排序',{exact:true}).selectOption('title');await page.screenshot({path:`${folder}/notebook-desktop.png`,fullPage:true});
  checks.push('类型数量、12份分页、筛选重置页码、全文搜索与章节标签来源交集、回复与题目章节归属、空状态及排序');
  const changed=await(await context.request.post(base+'/api/study/resources',{data:{kind:'bookmark',title:'版本变化的教材收藏',body:'保留原有理解',tags:[],target:{kind:'page',moduleId:topic.moduleId,page:topic.page,sha:'previous-textbook'}}})).json();
  const ownerId=String(store.db.prepare('SELECT user_id FROM sessions WHERE id=?').get(session.session.id)!.user_id);
  const removed=store.runAsUser(ownerId,()=>{const s=store.createSession('临时来源'),m=store.addMessage(s.id,{role:'assistant',mode:'course-qa',text:'待保留的原记录'});return{session:s,message:m};});
  const deleted=await context.request.post(base+'/api/study/resources',{data:{kind:'note',title:'原记录已删除的笔记',body:'保存的独立理解',tags:[],target:{kind:'message',sessionId:removed.session.id,itemId:removed.message.id}}});assert.ok(deleted.ok());
  store.runAsUser(ownerId,()=>store.deleteSessions([removed.session.id]));await page.reload();await page.locator('.notebook-card').first().waitFor();
  await page.getByLabel('资料来源状态筛选').selectOption('changed');await page.getByRole('button',{name:'查看资料：版本变化的教材收藏',exact:true}).click();assert.ok(await detail.getByRole('button',{name:'回到来源'}).isDisabled());await detail.getByText('来源版本已变化，请检查或重新关联。',{exact:true}).waitFor();await page.keyboard.press('Escape');
  await page.getByLabel('资料来源状态筛选').selectOption('deleted');await page.getByRole('button',{name:'查看资料：原记录已删除的笔记',exact:true}).click();assert.ok(await detail.getByRole('button',{name:'回到来源'}).isDisabled());await detail.getByRole('button',{name:'编辑资料'}).click();await editor.getByLabel('笔记正文（支持 Markdown）').fill('原来源删除后仍能补充理解');await editor.getByRole('button',{name:'保存到我的资料'}).click();await editor.waitFor({state:'detached'});await detail.getByText('原来源删除后仍能补充理解',{exact:true}).waitFor();
  await detail.getByText('更多操作',{exact:true}).click();page.once('dialog',dialog=>void dialog.accept());await detail.getByRole('button',{name:'删除资料',exact:true}).click();await detail.waitFor({state:'detached'});await page.getByRole('heading',{name:'没有符合条件的资料'}).waitFor();
  await context.request.post(base+`/api/study/resources/${changed.id}/delete`,{data:{}});await page.getByRole('button',{name:'清除筛选',exact:true}).click();
  checks.push('来源变化与删除状态、禁用失效跳转、已删除来源的笔记继续编辑、次级操作删除与空状态');
  await nav('学习分析');await page.locator('.an-metrics').waitFor();
  assert.equal(await page.locator('.an-panel').count(),4);assert.equal(await page.locator('.an-details').getAttribute('open'),null);
  await page.screenshot({path:`${folder}/analysis-desktop.png`,fullPage:true});
  await page.getByLabel('个人学习章节筛选').selectOption('food-nutrients');
  await page.locator('.an-details>summary').click();const row=page.locator('.study-table tbody tr').first();assert.match(await row.innerText(),/3\/3/);
  await page.getByLabel('知识点显示范围').selectOption('all');assert.equal(await page.locator('.study-table tbody tr').count(),20);
  const firstName=await page.locator('.study-table tbody tr th strong').first().innerText();
  await page.getByRole('button',{name:'下一页知识点',exact:true}).click();assert.notEqual(await page.locator('.study-table tbody tr th strong').first().innerText(),firstName);
  await page.getByPlaceholder('搜索知识点名称或小节').fill('不存在的知识点-空状态');await page.getByText('没有符合筛选条件的知识点',{exact:true}).waitFor();
  await page.getByPlaceholder('搜索知识点名称或小节').fill('');await page.getByLabel('知识点显示范围').selectOption('active');
  await page.getByLabel('知识点表现筛选').selectOption('weak');await page.getByText('没有符合筛选条件的知识点',{exact:true}).waitFor();
  await page.getByLabel('知识点表现筛选').selectOption('all');checks.push('四组图表、首次与复测样本、默认收起明细、完整分页、搜索与表现筛选空状态');
  await page.getByLabel('个人学习章节筛选').selectOption('chapter-01');
  assert.equal((await page.locator('.an-metric>strong').first().innerText()).trim(),'0题');
  assert.equal(await page.locator('.an-rate-row strong').first().innerText(),'—');await page.getByText('这一范围还没有学习活动',{exact:true}).waitFor();
  await page.getByLabel('个人学习章节筛选').selectOption('');
  await page.getByRole('button',{name:'查看近期稳定的 1 个知识点',exact:true}).click();
  assert.equal(await page.getByLabel('知识点表现筛选').inputValue(),'stable');assert.equal(await page.locator('.study-table tbody tr').count(),1);
  checks.push('无活动章节保留零值与无样本说明；分布图分类可直接打开对应明细');
  await page.setViewportSize({width:390,height:844});
  for(const name of ['学习计划','复习中心','笔记与收藏','学习分析']){await nav(name);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`${name} mobile overflow`);await page.screenshot({path:`${folder}/${name}-mobile.png`});if(name==='笔记与收藏'){await page.locator('.notebook-card-open').first().click();await detail.waitFor();assert.ok(await detail.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'detail mobile overflow');assert.equal(await detail.evaluate(el=>Math.round(el.getBoundingClientRect().height)),844);await page.screenshot({path:`${folder}/notebook-detail-mobile.png`});await page.keyboard.press('Escape');await detail.waitFor({state:'detached'});}}
  await page.locator('.an-details>summary').click();await page.locator('.an-mobile-topics li').first().waitFor();
  assert.equal(await page.locator('.an-desktop-table').isVisible(),false);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'expanded analysis mobile overflow');
  await page.screenshot({path:`${folder}/analysis-details-mobile.png`,fullPage:true});checks.push('手机明细使用卡片、保留样本与操作，展开无页面横向溢出');
  checks.push('390px手机四个入口无页面横向溢出');assert.deepEqual(errors,[]);
  const report={ok:true,checks,errors};writeFileSync(`${folder}/report.json`,JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}catch(error){await page.screenshot({path:`${folder}/failure.png`});console.error((await page.locator('body').innerText()).slice(-5000));throw error;}
finally{await browser.close();local.speech.close();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));store.close();}
