import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { LearningStore } from '../server/store.ts';
import { EvidenceLibrary } from '../server/evidence.ts';
import { createApp } from '../server/app.ts';
import { StudyService, addDays, dateInZone, topicIdentity } from '../server/study.ts';
import { StudyFixtureAgent } from './study-fixture.ts';
import type { StudyDashboard, StudyPlan, StudyRun, StudyTopic, StudyAnalysis, StudyResource } from '../shared/study.ts';
import type { SessionDetail } from '../shared/types.ts';

async function fixture(filename=':memory:') {
  const store=new LearningStore(filename),library=new EvidenceLibrary(),agent=new StudyFixtureAgent(library,store),app=createApp(store,library,agent);
  let time=new Date('2026-10-29T04:00:00Z');
  const study=new StudyService(store,library,agent,()=>time);
  const admin=await app.accounts.initializeAdmin({username:'study_owner',password:'study-owner-29',displayName:'管理员'}),alice=await app.accounts.register({username:'study_alice',password:'study-alice-29',displayName:'甲'}),bob=await app.accounts.register({username:'study_bob',password:'study-bob-29',displayName:'乙'});
  const server=app.app.listen(0,'127.0.0.1');await once(server,'listening');const address=server.address();assert.ok(address&&typeof address!=='string');
  const base=`http://127.0.0.1:${address.port}`,cookies=new Map([admin,alice,bob].map(u=>[u.id,`mindsprout_account=${app.accounts.issue(u.id)}`]));
  const request=(url:string,data?:unknown,uid=alice.id)=>fetch(base+url,{method:data===undefined?'GET':'POST',headers:{cookie:cookies.get(uid)!,'Content-Type':'application/json'},body:data===undefined?undefined:JSON.stringify(data)});
  const as=<T>(work:()=>T,uid=alice.id)=>store.runAsUser(uid,work);
  const topic=study.topics().find(t=>t.moduleId==='food-nutrients')!;
  const planInput={title:'营养学习',topicIds:[topic.id],minutes:30,weekdays:[0,1,2,3,4,5,6],timezone:'Asia/Hong_Kong'};
  return{...app,study,store,library,agent,base,admin,alice,bob,request,as,topic,planInput,advance(days:number){time=new Date(addDays(time.toISOString().slice(0,10),days)+'T04:00:00Z');},async close(){app.speech.close();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));store.close();}};
}
test('知识点身份、时区与日期换日，计划可行性及任务排期保留完成记录',async()=>{
  assert.equal(topicIdentity('a','节','蛋白质'),topicIdentity('a','节','蛋白质'));assert.notEqual(topicIdentity('a','节','蛋白质'),topicIdentity('b','节','蛋白质'));
  assert.equal(dateInZone(new Date('2026-10-29T16:01:00Z'),'Asia/Hong_Kong'),'2026-10-30');assert.equal(addDays('2028-02-28',1),'2028-02-29');
  const f=await fixture();try{f.as(()=>{
    const plan=f.study.createPlan({...f.planInput,deadline:'2026-10-29',minutes:10});let d=f.study.dashboard();assert.equal(d.tasks.length,3);assert.ok(d.warning);assert.equal(d.tasks[0].date,'2026-10-29');
    const read=d.tasks.find(t=>t.kind==='read')!;f.study.changeTask(read.id,{status:'done'});f.advance(2);f.study.changePlan(plan.id,{reschedule:true});d=f.study.dashboard();assert.equal(d.tasks.find(t=>t.id===read.id)!.completedDate,'2026-10-29');
    assert.ok(d.tasks.filter(t=>t.status==='pending').every(t=>t.date>='2026-10-31'));assert.equal(d.tasks.find(t=>t.kind==='learn')!.originalDate,'2026-10-30');
    assert.throws(()=>f.study.createPlan(f.planInput),/已有正在/);const next=f.study.createPlan({...f.planInput,replace:'archive'});assert.equal(f.study.dashboard().plans.find(p=>p.id===plan.id)!.status,'archived');f.study.changePlan(next.id,{status:'paused'});assert.equal(f.study.dashboard().tasks.length,0);
  });}finally{await f.close();}
});
test('新学习幂等加入首次复习；三题全对推进、2题保持、不足2题重置，重复评分不重复推进',async()=>{
  const f=await fixture();try{await f.as(async()=>{
    f.study.completeTopic(f.topic.id);f.study.completeTopic(f.topic.id);assert.equal(f.study.dashboard().reviews.length,1);assert.equal(f.study.dashboard().reviews[0].due,'2026-10-30');
    const solve=async(answers:string[])=>{const detail=await f.study.startRun({kind:'review',topicId:f.topic.id});for(const[q,i]of detail.quizzes[0].questions.map((q,i)=>[q,i]as const))await f.service.submit(q.id,answers[i]);return detail;};
    const first=await solve(['A','A','符合教材定义']);assert.equal(f.study.dashboard().reviews[0].stage,1);assert.equal(f.study.dashboard().reviews[0].due,'2026-11-01');await f.service.submit(first.quizzes[0].questions[2].id,'符合教材定义');assert.equal(f.study.dashboard().reviews[0].stage,1);
    f.advance(3);await solve(['A','A','不知道']);assert.equal(f.study.dashboard().reviews[0].stage,1);assert.equal(f.study.dashboard().reviews[0].due,'2026-11-02');
    f.advance(1);await solve(['B','B','不知道']);assert.equal(f.study.dashboard().reviews[0].stage,0);assert.equal(f.study.dashboard().reviews[0].due,'2026-11-03');
    const analysis=f.study.analysis().topics.find(t=>t.topic.id===f.topic.id)!;assert.equal(analysis.first.total,0);assert.equal(analysis.retest.total,9);
  });}finally{await f.close();}
});
test('趋势按知识点归属统计，计划练习不重复计数，归档完成记录保留且账号隔离',async()=>{
  const f=await fixture();try{await f.as(async()=>{
    const plan=f.study.createPlan(f.planInput),tasks=f.study.dashboard().tasks;
    f.study.changeTask(tasks.find(t=>t.kind==='read')!.id,{status:'done'});
    const detail=await f.study.startRun({kind:'practice',topicId:f.topic.id,taskId:tasks.find(t=>t.kind==='practice')!.id});
    for(const q of detail.quizzes[0].questions)await f.service.submit(q.id,q.type==='single'?'A':'符合教材定义');
    f.study.changePlan(plan.id,{status:'archived'});
    let day=f.study.analysis().trend.at(-1)!;
    assert.equal(day.completed,2);assert.equal(day.byTopic[f.topic.id],2);
    const other=f.study.topics().find(t=>t.moduleId!==f.topic.moduleId)!;
    const review=await f.study.startRun({kind:'review',topicId:other.id});
    for(const q of review.quizzes[0].questions)await f.service.submit(q.id,q.type==='single'?'A':'符合教材定义');
    day=f.study.analysis().trend.at(-1)!;
    assert.equal(day.completed,3);assert.deepEqual(day.byTopic,{[f.topic.id]:2,[other.id]:1});
    assert.ok(f.study.analysis().trend.slice(0,-1).every(item=>item.completed===0&&Object.keys(item.byTopic).length===0));
  });
  f.as(()=>assert.ok(f.study.analysis().trend.every(day=>day.completed===0&&Object.keys(day.byTopic).length===0)),f.bob.id);
  }finally{await f.close();}
});
test('错题原题不覆盖、变式需跨日连续正确；再次出错重新进入复习，原题重做不推进',async()=>{
  const f=await fixture();try{await f.as(async()=>{
    const detail=await f.study.startRun({kind:'practice',topicId:f.topic.id});for(const q of detail.quizzes[0].questions)await f.service.submit(q.id,q.type==='single'?'B':'不知道');
    const wrong=f.study.wrong().find(w=>w.id===detail.quizzes[0].questions[2].id)!;assert.ok(wrong);assert.equal(wrong.enrolled,false);
    const originalQuestion=f.store.detail(detail.session.id).quizzes[0].questions[2];
    assert.equal(wrong.submittedAnswer,'不知道');assert.ok(originalQuestion.feedback?.nextPractice);assert.equal(wrong.nextPractice,originalQuestion.feedback.nextPractice);
    f.study.enrollWrong(wrong.id,true);
    const solve=async(kind:'original'|'variant',answer:string)=>{const data=await f.study.startRun({kind,wrongId:wrong.id,topicId:f.topic.id});await f.service.submit(data.quizzes[0].questions[0].id,answer);};
    await solve('original','符合教材定义');assert.equal(f.study.wrong().find(w=>w.id===wrong.id)!.streak,0);
    await solve('variant','符合教材定义');await solve('variant','符合教材定义');assert.equal(f.study.wrong().find(w=>w.id===wrong.id)!.streak,1);
    f.advance(1);await solve('variant','符合教材定义');assert.equal(f.study.wrong().find(w=>w.id===wrong.id)!.resolved,true);
    f.advance(1);await solve('variant','不知道');assert.equal(f.study.wrong().find(w=>w.id===wrong.id)!.resolved,false);assert.equal(f.store.getQuestion(wrong.id).question.prompt,wrong.prompt);assert.equal(f.store.attempt(wrong.id)!.original_answer,'不知道');
    assert.equal(f.study.wrong().length,3);assert.equal(f.study.wrong().find(w=>w.id===wrong.id)!.submittedAnswer,'不知道');assert.equal(f.study.wrong().find(w=>w.id===wrong.id)!.nextPractice,wrong.nextPractice);
  });}finally{await f.close();}
});
test('计划练习只能评分后自动完成，原始作答失败/不确定可重试且不会误推进',async()=>{
  const f=await fixture();try{await f.as(async()=>{
    const plan=f.study.createPlan(f.planInput);
    const protectedTask=f.study.dashboard().tasks.find(t=>t.kind==='practice')!;
    await assert.rejects(()=>f.study.startRun({kind:'review',topicId:f.topic.id,taskId:protectedTask.id}),/整组练习/);
    const task=protectedTask;assert.throws(()=>f.study.changeTask(task.id,{status:'done'}),/评分/);
    const detail=await f.study.startRun({kind:'practice',topicId:f.topic.id,taskId:task.id});for(const q of detail.quizzes[0].questions)await f.service.submit(q.id,q.type==='single'?'A':'符合教材定义');assert.equal(f.study.dashboard().tasks.find(t=>t.id===task.id)!.status,'done');
    const review=await f.study.startRun({kind:'review',topicId:f.topic.id});for(const q of review.quizzes[0].questions)await f.service.submit(q.id,q.type==='single'?'A':'待确认答案');const run=f.study.dashboard().runs.find(r=>r.sessionId===review.session.id)!;assert.equal(run.status,'waiting');assert.equal(f.study.dashboard().reviews.length,0);f.study.retryUncertain(run.id);assert.equal(f.store.attempt(review.quizzes[0].questions[2].id)!.original_answer,'待确认答案');
    f.study.changePlan(plan.id,{delete:true});assert.equal(f.study.dashboard().plans.length,0);assert.ok(f.store.listSessions().length>=2);
  });}finally{await f.close();}
});
test('笔记收藏与标注接口、计划任务、复习、分析、题目关联均按账号隔离，管理员无越权',async()=>{
  const f=await fixture();try{
    const created=await f.request('/api/study/plans',f.planInput);assert.equal(created.status,201);const plan=await created.json()as StudyPlan;
    const dashboard=await(await f.request('/api/study/dashboard')).json()as StudyDashboard;
    const resourceInput={kind:'note',title:'甲的笔记',body:'## 私人理解',tags:['营养'],target:{kind:'topic',topicId:f.topic.id},color:'yellow'};
    const resource=await(await f.request('/api/study/resources',resourceInput)).json()as StudyResource;
    for(const user of [f.bob,f.admin]){
      for(const[url,body]of[[`/api/study/plans/${plan.id}`,{delete:true}],[`/api/study/tasks/${dashboard.tasks[0].id}`,{status:'done'}],[`/api/study/resources/${resource.id}`,resourceInput],[`/api/study/resources/${resource.id}/delete`,{}]]as const)assert.equal((await f.request(url,body,user.id)).status,404,url);
      assert.deepEqual(await(await f.request('/api/study/resources',undefined,user.id)).json(),[]);assert.equal(((await(await f.request('/api/study/dashboard',undefined,user.id)).json())as StudyDashboard).plans.length,0);
      assert.equal(((await(await f.request('/api/study/analysis',undefined,user.id)).json())as StudyAnalysis).sourceCount,0);
    }
    assert.equal((await f.request('/api/study/resources',{...resourceInput,user_id:f.bob.id})).status,400);
    assert.equal((await f.request('/api/study/resources',{...resourceInput,kind:'annotation',target:{kind:'page',moduleId:f.topic.moduleId,page:f.topic.page,rect:[.5,.1,.2,.2]}})).status,400);
    assert.equal((await f.request('/api/study/resources',{...resourceInput,kind:'annotation',target:{kind:'page',moduleId:f.topic.moduleId,page:f.topic.page,rect:[.1,.1,.8,.3]}})).status,201);
    assert.equal((await f.request('/api/study/resources?q='+encodeURIComponent('私人理解'))).status,200);
  }finally{await f.close();}
});
test('复习摘要来自真实题目和作答，不暴露答案，续答与待确认重试保留同一组及原始回答',async()=>{
  const f=await fixture();try{await f.as(async()=>{
    const detail=await f.study.startRun({kind:'review',topicId:f.topic.id});
    let run=f.study.dashboard().runs.find(r=>r.sessionId===detail.session.id)!;
    assert.equal(run.overview?.total,3);assert.equal(run.overview?.answered,0);assert.equal(run.overview?.moduleId,f.topic.moduleId);
    await f.service.submit(detail.quizzes[0].questions[0].id,'A');
    run=f.study.dashboard().runs.find(r=>r.id===run.id)!;
    assert.equal(run.overview?.answered,1);assert.equal(run.overview?.graded,1);
    assert.equal((await f.study.startRun({kind:'review',topicId:f.topic.id})).session.id,detail.session.id);
    await f.service.submit(detail.quizzes[0].questions[1].id,'A');await f.service.submit(detail.quizzes[0].questions[2].id,'待确认答案');
    run=f.study.dashboard().runs.find(r=>r.id===run.id)!;
    assert.equal(run.status,'waiting');assert.equal(run.overview?.answered,3);assert.equal(run.overview?.graded,2);assert.equal(run.overview?.uncertain,1);
    assert.ok(!JSON.stringify(run.overview).includes('待确认答案'));assert.ok(!JSON.stringify(run.overview).includes('expectedAnswer'));
    f.study.retryUncertain(run.id);run=f.study.dashboard().runs.find(r=>r.id===run.id)!;
    assert.equal(run.status,'ready');assert.equal(run.overview?.failed,1);assert.equal(run.overview?.answered,3);
    assert.equal(f.store.attempt(detail.quizzes[0].questions[2].id)!.original_answer,'待确认答案');
    assert.equal(f.store.runAsUser(f.bob.id,()=>f.study.dashboard().runs).length,0);
    assert.throws(()=>f.store.runAsUser(f.bob.id,()=>f.study.retryUncertain(run.id)),/不存在/);
  });}finally{await f.close();}
});
test('资料来源补齐章节并隔离账号，回复与题目均可归入所属学习记录',async()=>{
  const f=await fixture();try{await f.as(async()=>{
    const detail=await f.study.startRun({kind:'practice',topicId:f.topic.id});
    const question=detail.quizzes[0].questions[0];
    const message=f.store.addMessage(detail.session.id,{role:'assistant',mode:'course-qa',text:'教材内容摘要'});
    const shared={kind:'bookmark',body:'个人备注',tags:['重点']};
    const byTopic=f.study.saveResource({...shared,title:'知识点收藏',target:{kind:'topic',topicId:f.topic.id}});
    const byPage=f.study.saveResource({...shared,title:'教材收藏',target:{kind:'page',moduleId:f.topic.moduleId,page:f.topic.page}});
    const byQuestion=f.study.saveResource({...shared,title:'题目收藏',target:{kind:'question',sessionId:detail.session.id,itemId:question.id}});
    const byMessage=f.study.saveResource({...shared,title:'回复收藏',target:{kind:'message',sessionId:detail.session.id,itemId:message.id}});
    const resources=f.study.resources();
    for(const saved of [byTopic,byPage,byQuestion,byMessage]) assert.equal(resources.find(r=>r.id===saved.id)!.sourceInfo?.moduleId,f.topic.moduleId);
    assert.equal(resources.find(r=>r.id===byQuestion.id)!.sourceInfo?.sessionTitle,detail.session.title);
    assert.equal(resources.find(r=>r.id===byMessage.id)!.sourceInfo?.sessionTitle,detail.session.title);
    assert.equal(f.store.runAsUser(f.bob.id,()=>f.study.resources()).length,0);
    f.store.deleteSessions([detail.session.id]);
    const deleted=f.study.resources().find(r=>r.id===byQuestion.id)!;
    assert.equal(deleted.sourceStatus,'deleted');assert.equal(deleted.body,'个人备注');assert.equal(deleted.sourceInfo?.sessionTitle,undefined);
    const {sourceInfo,sourceStatus,id,createdAt,updatedAt,...editable}=deleted;
    assert.equal(f.study.saveResource({...editable,body:'来源删除后补充理解'},id).body,'来源删除后补充理解');
    assert.throws(()=>f.study.saveResource({...editable,target:{kind:'question',sessionId:detail.session.id,itemId:'different'}},id),/不存在/);
    f.store.runAsUser(f.bob.id,()=>assert.throws(()=>f.study.saveResource({...editable,body:'越权修改'},id),/不存在/));
  });}finally{await f.close();}
});
test('历史手动关联、删除来源清理分析与复测，保留笔记和独立复测作答',async()=>{
  const f=await fixture();try{await f.as(async()=>{
    const session=f.store.createSession('旧主题'),qid=f.store.createQuiz(session.id,'历史题',[{type:'short',topic:'旧主题',prompt:'历史知识点如何理解？',answer:'依据教材',rubric:['教材'],explanation:'教材',citations:[{sourceId:'fixture',quote:'这是一段历史测试引用'}]}]);const question=f.store.quizzes(session.id)[0].questions[0];assert.equal(f.study.analysis().unlinked.length,1);
    f.study.associate(question.id,f.topic.id);assert.equal(f.study.analysis().unlinked.length,0);
    const resource=f.study.saveResource({kind:'note',title:'历史来源笔记',body:'保留我的理解',tags:[],target:{kind:'question',sessionId:session.id,itemId:question.id}});
    f.store.deleteSessions([session.id]);assert.equal(f.study.analysis().sourceCount,0);assert.equal(f.study.resources().find(r=>r.id===resource.id)!.sourceStatus,'deleted');assert.ok(qid);
  });}finally{await f.close();}
});
test('重启不重复迁移，个人资料在重新打开数据库后保留',async()=>{
  const directory=mkdtempSync(path.join(tmpdir(),'mindsprout-study-')),filename=path.join(directory,'learning.sqlite');
  const f=await fixture(filename);const id=f.as(()=>f.study.saveResource({kind:'note',title:'跨设备笔记',body:'持久化',tags:[],target:{kind:'none'}}).id),uid=f.alice.id;await f.close();
  try{const store=new LearningStore(filename),library=new EvidenceLibrary(),study=new StudyService(store,library,new StudyFixtureAgent(library,store));assert.equal(store.runAsUser(uid,()=>study.resources().find(r=>r.id===id)!.body),'持久化');assert.equal(store.db.prepare('PRAGMA integrity_check').get()!.integrity_check,'ok');store.close();assert.equal(readdirSync(directory).filter(n=>n.startsWith('learning.sqlite')).length>=1,true);}finally{rmSync(directory,{recursive:true,force:true});}
});

test('从旧账号数据库升级自动备份，保留旧记录且不自动加入逾期复习',async()=>{
  const directory=mkdtempSync(path.join(tmpdir(),'mindsprout-study-migrate-')),filename=path.join(directory,'learning.sqlite');
  try{
    const f=await fixture(filename),uid=f.alice.id;
    const old=f.as(()=>f.store.createSession('迁移前的记录','course-qa','food-nutrients'));
    await f.close();
    const legacy=new DatabaseSync(filename);legacy.exec('DROP TABLE study_question_topics; DROP TABLE study_session_topics; DROP TABLE study_documents;');legacy.close();
    const store=new LearningStore(filename),library=new EvidenceLibrary(),study=new StudyService(store,library,new StudyFixtureAgent(library,store));
    store.runAsUser(uid,()=>{assert.equal(store.getSession(old.id).topic,'迁移前的记录');assert.equal(study.dashboard().reviews.length,0);});store.close();
    const backups=readdirSync(path.join(directory,'backups')).filter(n=>n.startsWith('before-study-'));assert.equal(backups.length,1);
    const backup=new DatabaseSync(path.join(directory,'backups',backups[0]),{readOnly:true});assert.equal(backup.prepare('SELECT topic FROM sessions WHERE id=?').get(old.id)!.topic,'迁移前的记录');assert.equal(backup.prepare("SELECT 1 FROM sqlite_master WHERE name='study_documents'").get(),undefined);backup.close();
    new LearningStore(filename).close();assert.equal(readdirSync(path.join(directory,'backups')).filter(n=>n.startsWith('before-study-')).length,1);
  }finally{rmSync(directory,{recursive:true,force:true});}
});
