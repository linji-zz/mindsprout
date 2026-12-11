import { z } from 'zod';
import { CourseAgent, type AgentResult } from '../server/agent.ts';
import type { Mode, RunOptions } from '../shared/types.ts';

/** Deterministic textbook-backed runner shared by offline API and browser acceptance. */
export class StudyFixtureAgent extends CourseAgent {
  override async run<T>(mode:Mode,id:string,task:string,schema:z.ZodType<T>,kind:string,options:RunOptions={}):Promise<AgentResult<T>> {
    options.signal?.throwIfAborted();
    const session=this.store.getSession(id),library=this.library.forModule(session.moduleId);
    const chunk=library.index.chunks.find(c=>c.usable&&!c.retired&&c.text.length>40)!;
    const citations=[{sourceId:chunk.id,quote:chunk.text.slice(0,40)}];
    const trace={skill:mode,tools:['search_textbook'],evidenceIds:[chunk.id],durationMs:1};
    let output:unknown;
    if(kind.startsWith('quiz')) {
      type QuizContract={properties?:{questions?:{minItems?:number}};anyOf?:QuizContract[]};
      const contract=z.toJSONSchema(schema,{unrepresentable:'any'}) as QuizContract;
      const count=contract.properties?.questions?.minItems||contract.anyOf?.find(branch=>branch.properties?.questions)?.properties?.questions?.minItems||3;
      const firstShort=count===5?3:count-1;
      output={kind:'quiz',title:`${session.topic}复习`,questions:Array.from({length:count},(_,i)=>({type:i>=firstShort?'short':'single',topic:session.topic,prompt:`请说明${session.topic}的教材定义（练习${i+1}）`,options:i>=firstShort?undefined:{A:'符合教材定义',B:'不符合教材定义',C:'与教材无关',D:'以上皆非'},answer:i>=firstShort?'符合教材定义':'A',rubric:['符合教材定义'],explanation:'请结合原文核对。',citations}))};
    } else if(kind==='feedback') {
      const incorrect=task.includes('不知道'),uncertain=task.includes('待确认答案');
      output={kind:'feedback',verdict:uncertain?'uncertain':incorrect?'incorrect':'correct',score:incorrect||uncertain?0:1,blocks:[{heading:'教材反馈',text:'请按教材定义理解这个知识点。',citations}],possibleCause:'',followUp:'',nextPractice:'复习定义后再做一道变式题。'};
    } else output={kind:'answer',title:'教材学习',insufficient:false,blocks:[{heading:'定义',text:'请结合这一段教材理解。',citations}]};
    return {output:schema.parse(output),sources:library.validate(citations),trace};
  }
}
