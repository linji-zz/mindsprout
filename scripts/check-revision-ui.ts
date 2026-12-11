import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { createApp } from '../server/app.ts';
import { LearningStore } from '../server/store.ts';
import { EvidenceLibrary } from '../server/evidence.ts';
import { StudyService, addDays } from '../server/study.ts';
import { StudyFixtureAgent } from '../tests/study-fixture.ts';
import { loginBrowser } from './access-check.ts';
import type { StudyDashboard } from '../shared/study.ts';

// Isolated deterministic acceptance, including actual continuation and recovery.
const store=new LearningStore(':memory:'),library=new EvidenceLibrary(),agent=new StudyFixtureAgent(library,store);
let failNext=false;const originalRun=agent.run.bind(agent);
agent.run=(async(...args:Parameters<StudyFixtureAgent['run']>)=>{if(failNext){failNext=false;throw new Error('fixture generation failure');}return originalRun(...args);}) as StudyFixtureAgent['run'];
const local=createApp(store,library,agent),study=new StudyService(store,library,agent);
async function listenForBrowser(){
  // Windows can allocate a low ephemeral port that Fetch and Chromium block.
  const blockedPorts=new Set([1719,1720,1723,2049,3659,4045,5060,5061,6000,6566,6665,6666,6667,6668,6669,6697,10080]);
  for(let attempt=0;attempt<20;attempt++){
    const server=local.app.listen(0,'127.0.0.1');await once(server,'listening');const address=server.address();assert.ok(address&&typeof address!=='string');
    if(address.port>1024&&!blockedPorts.has(address.port))return{server,base:`http://127.0.0.1:${address.port}`};
    await new Promise<void>(resolve=>server.close(()=>resolve()));
  }
  throw new Error('Unable to allocate a browser-compatible test port');
}
const {server,base}=await listenForBrowser(),executable='C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser=await chromium.launch({headless:true,executablePath:existsSync(executable)?executable:undefined,args:['--no-proxy-server']});
const context=await browser.newContext({viewport:{width:1440,height:1000},locale:'zh-CN',reducedMotion:'reduce'});await loginBrowser(context,base,{initialize:true});
const owner=local.accounts.list()[0].id,topics=study.topics().filter(topic=>topic.moduleId==='food-nutrients').slice(0,14);
const page=await context.newPage(),errors:string[]=[],checks:string[]=[],folder='artifacts/revision-ui';mkdirSync(folder,{recursive:true});
page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.message));
const dashboard=async()=>(await(await context.request.get(base+'/api/study/dashboard')).json()) as StudyDashboard;
async function nav(){const toggle=page.getByRole('button',{name:'打开导航'});if(await toggle.isVisible()&&await toggle.getAttribute('aria-expanded')==='false')await toggle.click();await page.locator('.main-nav').getByRole('button',{name:/^复习中心/}).click();await page.locator('.rv-overview').waitFor();}
const reviewQueue=page.getByRole('region',{name:'知识点复习队列',exact:true}),wrongQueue=page.getByRole('region',{name:'错题回顾队列',exact:true});
const reviewCard=(name:string)=>reviewQueue.locator('.rv-task').filter({has:page.getByRole('heading',{name,exact:true})});
async function checkRevisionBadge(){
  const data=await dashboard(),expected=data.reviews.filter(item=>!item.paused&&item.due<=data.date).length+data.wrong.filter(item=>item.enrolled&&!item.resolved&&(item.due||data.date)<=data.date).length;
  const badge=page.locator('.main-nav').getByRole('button',{name:/^复习中心/}).locator('.count');
  if(expected)await badge.getByText(String(expected),{exact:true}).waitFor();else await badge.waitFor({state:'hidden'});
}
try{
  await store.runAsUser(owner,async()=>{
    for(const [index,topic]of topics.entries()){study.completeTopic(topic.id);study.reviewChange(topic.id,{due:study.today(),paused:index===13});}
    for(let i=0;i<5;i++){const detail=await study.startRun({kind:'practice',topicId:topics[0].id});for(const question of detail.quizzes[0].questions)await local.service.submit(question.id,question.type==='single'?'B':'不知道');}
    const wrong=study.wrong();for(const item of wrong.slice(0,14))study.enrollWrong(item.id,true);
    store.db.prepare("UPDATE study_documents SET payload=json_set(payload,'$.due',?) WHERE user_id=? AND bucket='wrong' AND id=?").run(addDays(study.today(),1),owner,wrong[1].id);
    store.db.prepare("UPDATE study_documents SET payload=json_set(payload,'$.resolved',json('true'),'$.streak',2) WHERE user_id=? AND bucket='wrong' AND id=?").run(owner,wrong[2].id);
    for(const [index,topic]of topics.slice(0,8).entries()){
      const detail=await study.startRun({kind:'review',topicId:topic.id});
      if(index===0)await local.service.submit(detail.quizzes[0].questions[0].id,'A');
      if(index===1)for(const question of detail.quizzes[0].questions)await local.service.submit(question.id,question.type==='single'?'A':'待确认答案');
    }
  });
  failNext=true;assert.equal((await context.request.post(base+'/api/study/runs',{data:{kind:'review',topicId:topics[8].id}})).status(),500);
  await page.goto(base);await page.locator('.book-chapter').first().waitFor();await nav();
  assert.equal(await page.locator('.main-nav').getByRole('button',{name:/自测与错题/}).count(),0);
  assert.equal(await page.getByLabel('错题回顾状态').inputValue(),'all');await checkRevisionBadge();
  assert.match(await wrongQueue.locator('.rv-wrong-feedback').first().innerText(),/本次作答[\s\S]*复习建议/);
  await wrongQueue.getByRole('button',{name:'查看原学习记录与完整反馈',exact:true}).first().click();await page.locator('.quiz-card').waitFor();await nav();
  const savedSession=(await dashboard()).runs[0].sessionId;
  await page.evaluate(({owner,savedSession})=>{localStorage.setItem(`mindsprout-user:${owner}:zhiyang-view`,'wrong');localStorage.setItem(`mindsprout-user:${owner}:zhiyang-session`,savedSession);},{owner,savedSession});
  await page.reload();await page.locator('.rv-overview').waitFor();assert.equal(await page.evaluate(owner=>localStorage.getItem(`mindsprout-user:${owner}:zhiyang-view`),owner),'revision');
  checks.push('独立错题导航已合并、全部错题含原作答和建议、完整反馈可达、到期导航计数、旧页面恢复标记兼容');
  assert.equal(await page.locator('.rv-metric-label').count(),4);assert.equal(await page.locator('.rv-chart').count(),2);
  assert.equal(await page.locator('.rv-disclosure').first().getAttribute('open'),null);assert.equal(await page.locator('.rv-manual').getAttribute('open'),null);
  assert.equal(await reviewQueue.locator('.rv-task').count(),12);assert.equal(await wrongQueue.locator('.rv-task').count(),12);
  assert.match(await page.locator('.rv-overview').innerText(),/到期知识点\s*13/);checks.push('知识点默认到期、错题默认全部、四项概览、两组阶段图、历史与手动加入默认收起');
  const ready=(await dashboard()).runs.find(run=>run.kind==='review'&&run.topicId===topics[0].id)!;
  await reviewCard(topics[0].name).getByText('1/3 题已提交',{exact:true}).waitFor();await reviewCard(topics[0].name).getByRole('button',{name:'继续复习',exact:true}).click();
  await page.getByRole('button',{name:'第2题',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'第2题',exact:true}).getAttribute('aria-current'),'step');
  assert.equal((await dashboard()).runs.filter(run=>run.kind==='review'&&run.topicId===topics[0].id).length,1);assert.equal((await dashboard()).runs.find(run=>run.id===ready.id)!.overview?.answered,1);await nav();
  await reviewCard(topics[1].name).getByRole('button',{name:'重试评分',exact:true}).click();await page.getByRole('button',{name:'重试评分',exact:true}).waitFor();
  assert.equal(await page.getByRole('textbox',{name:'简答题回答'}).inputValue(),'待确认答案');assert.ok(await page.getByRole('textbox',{name:'简答题回答'}).isDisabled());await nav();
  await reviewCard(topics[8].name).getByRole('button',{name:'重新生成',exact:true}).click();await page.locator('.quiz-card').waitFor();
  const retries=(await dashboard()).runs.filter(run=>run.kind==='review'&&run.topicId===topics[8].id);assert.equal(retries.length,2);assert.ok(retries.some(run=>run.status==='failed'));assert.ok(retries.some(run=>run.status==='ready'&&run.overview?.total===3));await nav();
  checks.push('真实1/3进度、续答原组且定位第2题、待确认重试保留原始作答、失败重新生成有效题组并保留失败历史');
  const adjustable=reviewCard(topics[9].name);await adjustable.getByText('更多操作',{exact:true}).click();await adjustable.getByRole('button',{name:'暂停复习',exact:true}).click();
  await page.getByLabel('知识点复习状态').selectOption('paused');await reviewCard(topics[9].name).waitFor();await reviewCard(topics[9].name).getByText('更多操作',{exact:true}).click();await reviewCard(topics[9].name).getByRole('button',{name:'恢复复习',exact:true}).click();
  await page.getByLabel('知识点复习状态').selectOption('all');const adjusted=reviewCard(topics[9].name);await adjusted.getByText('更多操作',{exact:true}).click();const tomorrow=addDays((await dashboard()).date,1),savedDate=page.waitForResponse(response=>response.url().endsWith(`/api/study/reviews/${topics[9].id}`)&&response.request().method()==='POST');await adjusted.getByLabel(`下次复习日期：${topics[9].name}`,{exact:true}).fill(tomorrow);assert.ok((await savedDate).ok());
  assert.equal((await dashboard()).reviews.find(review=>review.topicId===topics[9].id)!.due,tomorrow);
  await page.getByRole('button',{name:'下一页知识点复习',exact:true}).click();assert.equal(await reviewQueue.locator('.rv-task').count(),2);await page.getByLabel('知识点复习状态').selectOption('paused');assert.match(await reviewQueue.locator('.rv-pagination').innerText(),/第 1 \/ 1 页/);
  await page.getByLabel('错题回顾状态').selectOption('all');await page.getByRole('button',{name:'下一页错题回顾',exact:true}).click();assert.equal(await wrongQueue.locator('.rv-task').count(),3);await page.getByLabel('错题回顾状态').selectOption('unenrolled');assert.equal(await wrongQueue.locator('.rv-task').count(),1);
  await wrongQueue.getByRole('button',{name:'加入复测',exact:true}).click();await page.getByLabel('错题回顾状态').selectOption('resolved');assert.equal(await wrongQueue.locator('.rv-task').count(),1);
  await checkRevisionBadge();
  checks.push('暂停恢复与调期、知识点/错题完整12条分页、筛选重置页码、未加入与已解决状态、加入复测');
  await page.locator('.rv-disclosure').first().locator('summary').first().click();await page.locator('.rv-history-card').first().waitFor();assert.equal(await page.locator('.rv-history-card').count(),12);
  await page.getByRole('button',{name:'下一页复习历史',exact:true}).click();assert.equal(await page.locator('.rv-history-card').count(),3);await page.getByLabel('复习历史状态').selectOption('failed');assert.equal(await page.locator('.rv-history-card').count(),1);
  await page.getByLabel('复习章节筛选').selectOption('chapter-01');await reviewQueue.getByRole('heading',{name:'没有符合条件的知识点',exact:true}).waitFor();
  assert.equal(await page.locator('.rv-overview strong').first().innerText(),'0项');assert.equal(await page.locator('.rv-history-card').count(),0);
  await page.getByLabel('复习章节筛选').selectOption('food-nutrients');await page.getByLabel('复习关键词').fill('不存在的知识点-空结果');assert.equal(await reviewQueue.locator('.rv-task').count(),0);assert.equal(await wrongQueue.locator('.rv-task').count(),0);await page.getByRole('button',{name:'清除筛选',exact:true}).click();
  assert.equal(await page.getByLabel('错题回顾状态').inputValue(),'all');
  await page.getByRole('button',{name:/查看 \d+ 组待处理复习记录/}).click();assert.equal(await page.getByLabel('复习历史状态').inputValue(),'incomplete');assert.ok(await page.locator('.rv-history-card').count()>0);
  checks.push('历史类型状态与完整分页、章节和关键词统一作用于概览/队列/图表/历史、零值空状态、概览直达待处理记录');
  await page.locator('.rv-manual>summary').click();await page.getByLabel('复习章节筛选').selectOption('chapter-06');const extra=study.topics().find(topic=>topic.moduleId==='chapter-06')!;
  await page.getByLabel('手动加入复习小节').selectOption(extra.section);await page.getByLabel('手动加入复习知识点').selectOption(extra.id);await page.getByRole('button',{name:'确认已学，加入首次复习',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.rv-overview strong')?.textContent==='0项');assert.ok((await dashboard()).reviews.some(review=>review.topicId===extra.id));
  await page.getByLabel('复习章节筛选').selectOption('');await page.getByLabel('知识点复习状态').selectOption('due');await page.getByLabel('错题回顾状态').selectOption('due');
  await page.locator('.study-heading').scrollIntoViewIfNeeded();await page.screenshot({path:`${folder}/desktop.png`});await page.locator('.rv-progress-section').screenshot({path:`${folder}/progress-charts.png`});
  for(const [state,offset] of [['start',0],['middle',170],['end',Number.MAX_SAFE_INTEGER]] as const){
    await page.locator('.rv-task-list').evaluateAll((lists,top)=>lists.forEach(list=>list.scrollTop=top),offset);
    await page.locator('.rv-queues').screenshot({path:`${folder}/queues-scroll-${state}.png`});
  }
  await page.setViewportSize({width:390,height:844});await nav();assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:`${folder}/mobile.png`});
  if(await page.locator('.rv-disclosure').first().getAttribute('open')===null)await page.locator('.rv-disclosure').first().locator('summary').first().click();await page.locator('.rv-history-card').first().waitFor();assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.locator('.rv-history-card').first().screenshot({path:`${folder}/mobile-history-card.png`});
  checks.push('手动小节/知识点选择与首次复习加入、390px双队列单列与展开历史无横向溢出');assert.deepEqual(errors,[]);
  const runsBefore=(await dashboard()).runs.length;
  await page.getByLabel('复习章节筛选').selectOption('chapter-06');await page.getByRole('button',{name:'开始自测',exact:true}).click();
  await page.getByLabel('学习方式').waitFor();assert.equal(await page.getByLabel('切换教材章节').inputValue(),'chapter-06');assert.equal(await page.getByLabel('学习方式').inputValue(),'self-test');assert.match(await page.getByLabel('学习问题',{exact:true}).inputValue(),/出5道自测题/);
  await page.getByRole('button',{name:'发送学习问题',exact:true}).click();await page.locator('.quiz-card').waitFor();assert.equal((await dashboard()).runs.length,runsBefore);
  await nav();assert.equal(await page.getByLabel('错题回顾状态').inputValue(),'all');assert.ok(await page.getByRole('button',{name:'开始自测',exact:true}).isEnabled());
  await page.screenshot({path:`${folder}/mobile-merged.png`});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.deepEqual(errors,[]);
  checks.push('手机常驻自测入口携带所选章节、开启全新自测并生成题目、自测与结构化复习历史保持原有范围');
  const report={ok:true,checks,errors};writeFileSync(`${folder}/report.json`,JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}catch(error){await page.screenshot({path:`${folder}/failure.png`});console.error((await page.locator('body').innerText()).slice(-6000));throw error;}
finally{await browser.close();local.speech.close();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));store.close();}
