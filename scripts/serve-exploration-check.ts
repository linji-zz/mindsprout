// Isolated browser fixture: no real-model calls or personal learning records.
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import type { z } from 'zod';
import { CourseAgent, type AgentResult } from '../server/agent.ts';
import { EvidenceLibrary } from '../server/evidence.ts';
import { LearningStore } from '../server/store.ts';
import { createApp } from '../server/app.ts';
import { nextInquiryState } from '../server/inquiry.ts';
import type { Inquiry, InquiryState, Mode, RunOptions } from '../shared/types.ts';

const library=new EvidenceLibrary(),store=new LearningStore(':memory:');
const chapter=library.forModule('food-nutrients');
const chunk=chapter.search('脂肪 消化率 熔点',undefined,10).find(c=>c.text.includes('熔点'))!;
const citations=[{sourceId:chunk.id,quote:chunk.text.slice(0,200)}];
const sources=chapter.validate(citations);
const goal='脂肪的消化率';
const inquiry=(overrides:Partial<Inquiry>={}):Inquiry=>({kind:'inquiry',goal,stage:'assess',insufficient:false,acknowledgement:'我们沿着你的想法继续。',question:'你怎样理解脂肪的消化率？',learnerQuote:'',citations,...overrides});
class FixtureAgent extends CourseAgent {
  override async run<T>(mode:Mode,id:string,task:string,schema:z.ZodType<T>,_kind:string,options:RunOptions={}):Promise<AgentResult<T>>{
    options.onProgress?.({type:'step',step:{id:'verify',kind:'check',name:'核对教材依据',status:'running',startedAt:Date.now()}});
    await new Promise(resolve=>setTimeout(resolve,650));options.signal?.throwIfAborted();
    const prior=store.getSession(id).inquiry;
    const learner=store.messages(id).at(-1)!.text;
    const priorUser=store.detail(id).explorations?.at(-1)?.nodes.find(n=>n.kind==='view');
    const stages={assess:'probe',probe:'transfer',transfer:'summarize',summarize:'completed',completed:'assess'} as const;
    const stage=prior?stages[prior.stage]:'assess';
    const questions={assess:'你怎样理解脂肪的消化率？',probe:'你会用什么依据检查这个看法？',transfer:'换成不同熔点的两种脂肪，你会怎样比较？',summarize:'你能用自己的话总结这次发现吗？',completed:''};
    const reflection=prior&&prior.stage!=='completed'?{quote:learner,kind:prior.stage==='transfer'?'application' as const:prior.stage==='summarize'?'summary' as const:prior.stage==='probe'?'reason' as const:'view' as const,
      ...(prior.stage==='probe'&&priorUser?{revisesMessageId:priorUser.messageId}:{})}:undefined;
    const output=schema.parse(inquiry({stage,question:questions[stage],learnerQuote:prior&&prior.stage!=='completed'?learner:'',reflection}));
    return {output,sources,trace:{skill:mode,tools:['search_textbook'],evidenceIds:[chunk.id],durationMs:650}};
  }
}
const {app,accounts,speech}=createApp(store,library,new FixtureAgent(library,store));
const user=await accounts.initializeAdmin({username:'exploration_qa',password:'fixture-password-29',displayName:'探索测试'});
store.runAsUser(user.id,()=>{
  const old=store.createSession('脂肪','socratic','food-nutrients');
  store.addMessage(old.id,{role:'user',mode:'socratic',text:'之前想理解脂肪的消化率'});
  const first=inquiry();store.saveInquiryTurn(old.id,{role:'assistant',mode:'socratic',text:first.question,inquiry:first,sources},nextInquiryState(undefined,first));
});
const server=app.listen(0,'127.0.0.1');await once(server,'listening');
writeFileSync('artifacts/exploration-fixture.json',JSON.stringify({base:`http://127.0.0.1:${(server.address() as {port:number}).port}`,username:'exploration_qa',password:'fixture-password-29',pid:process.pid}));
console.log('Exploration fixture ready');
function close(){speech.close();server.close(()=>{store.close();process.exit(0);});}
process.on('SIGINT',close);process.on('SIGTERM',close);
