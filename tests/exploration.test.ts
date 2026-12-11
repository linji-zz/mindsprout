import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { buildExplorations } from '../shared/exploration.ts';
import type { Inquiry, InquiryState, Message } from '../shared/types.ts';
import { inquiryTurnSchema, nextInquiryState } from '../server/inquiry.ts';
import { LearningStore } from '../server/store.ts';
import { EvidenceLibrary } from '../server/evidence.ts';
import { createApp, fetch } from './authenticated-app.ts';

const inquiry = (overrides:Partial<Inquiry>={}):Inquiry => ({kind:'inquiry',goal:'脂肪的消化率',stage:'assess',insufficient:false,acknowledgement:'',question:'你现在如何理解脂肪的消化率？',learnerQuote:'',citations:[{sourceId:'source',quote:'用于测试的逐字原文摘录'}],...overrides});
const message = (role:'user'|'assistant',text:string,extra:Partial<Message>={}):Message => ({id:randomUUID(),role,mode:'socratic',text,createdAt:new Date().toISOString(),...extra});
const session = {id:'session',moduleId:'food-nutrients',topic:'脂肪'};

function conversation(){
  const first=message('assistant','公开提问',{inquiry:inquiry()});
  const wrong=message('user','我觉得所有脂肪的消化率都一样。');
  const probe=message('assistant','检查假设',{inquiry:inquiry({stage:'probe',learnerQuote:wrong.text,reflection:{quote:wrong.text,kind:'view'},question:'你会怎样检查这个看法？'})});
  const corrected=message('user','我修正刚才的想法：消化率与熔点相关，熔点越低消化率越高。');
  const transfer=message('assistant','变式提问',{inquiry:inquiry({stage:'transfer',learnerQuote:corrected.text,reflection:{quote:corrected.text,kind:'reason',revisesMessageId:wrong.id},question:'换成两种不同熔点的脂肪，你会如何比较？'})});
  return {messages:[message('user','开始探究脂肪的消化率'),first,wrong,probe,corrected,transfer],first,wrong,corrected};
}

test('探索路径只在核验完成后增长，保留错误原话与修正关系，不把起点当作正确结论',()=>{
  const {messages,wrong,corrected}=conversation();
  const start=buildExplorations(session,messages.slice(0,3))[0];
  assert.equal(start.nodes.length,2); // pending user has no verified reply yet
  const assessed=buildExplorations(session,messages.slice(0,4))[0];
  assert.equal(assessed.nodes.find(n=>n.id===wrong.id)?.status,'pending');
  const graph=buildExplorations(session,messages)[0];
  assert.equal(graph.nodes.find(n=>n.id===wrong.id)?.status,'revised');
  assert.equal(graph.nodes.find(n=>n.id===wrong.id)?.text,wrong.text);
  assert.equal(graph.nodes.find(n=>n.id===corrected.id)?.status,'clarified');
  assert.ok(graph.edges.some(e=>e.from===wrong.id&&e.to===corrected.id&&e.kind==='revises'));
  const failed=[...messages,message('user','失败的请求'),message('assistant','错误',{error:true})];
  assert.deepEqual(buildExplorations(session,failed),[graph]);
  const missing=inquiry({stage:'transfer',insufficient:true,citations:[],notice:'当前缺少证据',question:'愿意先确认范围吗？'});
  const insufficient=buildExplorations(session,[...messages,message('user','没有依据的说法'),message('assistant','确认范围',{inquiry:missing})])[0];
  assert.equal(insufficient.nodes.filter(n=>n.kind!=='goal'&&n.kind!=='question').length,2);
  assert.equal(JSON.stringify(graph).includes('PRIVATE'),false);
});

test('新问题分图；旧记录仅还原已发生的关系，注释不改变原话、判断或目标',()=>{
  const {messages,wrong}=conversation();
  const legacy=messages.map(m=>m.inquiry?{...m,inquiry:{...m.inquiry,reflection:undefined}}:m);
  const graph=buildExplorations(session,legacy,[{nodeId:wrong.id,label:'我的旧假设',note:'后来发现不能一概而论。'}])[0];
  assert.equal(graph.nodes.find(n=>n.id===wrong.id)?.label,'我的旧假设');
  assert.equal(graph.nodes.find(n=>n.id===wrong.id)?.text,wrong.text);
  assert.equal(graph.nodes.find(n=>n.id===wrong.id)?.status,'pending');
  assert.equal(graph.edges.some(e=>e.kind==='revises'),false);
  const completed=message('assistant','完成',{inquiry:inquiry({stage:'completed',question:'',learnerQuote:'我的总结'})});
  const next=message('assistant','新探究',{inquiry:inquiry({goal:'蛋白质互补作用'})});
  const graphs=buildExplorations(session,[...legacy,completed,message('user','新的问题'),next]);
  assert.equal(graphs.length,2);assert.equal(graphs[0].continuable,false);assert.equal(graphs[1].continuable,true);
  assert.equal(graphs[1].nodes.length,2);assert.equal(graphs[1].edges.some(e=>graph.nodes.some(n=>n.id===e.from)),false);
});

test('反思摘录和修正锚点绑定当前真实作答，拒绝跨图或伪造引用',()=>{
  const prior:InquiryState={goal:'脂肪的消化率',stage:'probe',pendingQuestion:'依据是什么？',turn:2,completedCount:0,milestones:{}};
  const valid=inquiry({stage:'probe',reflection:{quote:'我改变了看法',kind:'view',revisesMessageId:'old'}});
  assert.doesNotThrow(()=>inquiryTurnSchema(prior,'现在我改变了看法',[{id:'old',text:'旧观点'}]).parse(valid));
  assert.throws(()=>inquiryTurnSchema(prior,'现在我改变了看法',[]).parse(valid));
  assert.throws(()=>inquiryTurnSchema(prior,'不知道',[{id:'old',text:'旧观点'}]).parse(valid));
  assert.throws(()=>inquiryTurnSchema(undefined,'现在我改变了看法',[{id:'old',text:'旧观点'}]).parse({...valid,stage:'assess'}));
});

test('节点编辑通过真实HTTP隔离账号并保留原始作答；重启后图与笔记仍在，删除会清理注释',async()=>{
  const filename=path.join(mkdtempSync(path.join(tmpdir(),'exploration-')),'test.sqlite');
  let store=new LearningStore(filename);
  const {app,accounts,speech}=createApp(store,new EvidenceLibrary());
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');
  const base=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
  let id='',nodeId='',owner='';
  try{
    await fetch(`${base}/api/dashboard`);owner=accounts.list()[0].id;
    const fixture=conversation();nodeId=fixture.wrong.id;
    store.runAsUser(owner,()=>{
      id=store.createSession('脂肪','socratic').id;
      let state:InquiryState|undefined;
      for(const m of fixture.messages){
        if(m.inquiry){state=nextInquiryState(state,m.inquiry);store.saveInquiryTurn(id,m,state);}
        else store.addMessage(id,m);
      }
      // Persisted message IDs are assigned by the store; anchor the actual stored user node.
      nodeId=store.detail(id).explorations![0].nodes.find(n=>n.kind==='view')!.id;
    });
    const list=await (await fetch(`${base}/api/explorations`)).json();assert.equal(list.explorations.length,1);
    const original=store.messages(id).find(m=>m.id===nodeId)!.text;
    const response=await fetch(`${base}/api/sessions/${id}/exploration/annotate`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({nodeId,label:'我曾经的假设',note:'记录自己的变化'})});
    assert.equal(response.status,200);
    const detail=await response.json();const node=detail.explorations[0].nodes.find((n:{id:string})=>n.id===nodeId);
    assert.equal(node.label,'我曾经的假设');assert.equal(node.text,original);
    assert.equal(detail.session.inquiry.stage,'transfer');
    const invalid=await fetch(`${base}/api/sessions/${id}/exploration/annotate`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({nodeId:'missing',label:'',note:''})});assert.equal(invalid.status,404);
    store.runAsUser('other-user',()=>{assert.deepEqual(store.explorations(),[]);assert.throws(()=>store.annotateExploration(id,{nodeId,label:'偷偷改名',note:''}));});
  }finally{speech.close();await new Promise<void>(resolve=>server.close(()=>resolve()));store.close();}
  store=new LearningStore(filename);
  try{
    store.runAsUser(owner,()=>{
      const restored=store.detail(id).explorations![0].nodes.find(n=>n.id===nodeId)!;
      assert.equal(restored.label,'我曾经的假设');assert.equal(restored.note,'记录自己的变化');
      store.db.prepare('DELETE FROM messages WHERE session_id=?').run(id);store.db.prepare('DELETE FROM sessions WHERE id=?').run(id);
      assert.equal(store.db.prepare('SELECT COUNT(*) AS count FROM exploration_annotations').get()!.count,0);
    });
  }finally{store.close();}
});
