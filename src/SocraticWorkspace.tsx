import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ArrowUp, ArrowUpRight, BookOpen, Check, ChevronRight, GitBranch, Lightbulb, LoaderCircle, MessageCircleQuestion, Plus, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';
import type { CourseModule, SessionDetail, Source } from '../shared/types';
import { inquiryStageLabels } from '../shared/types';
import { explorationKindLabels, type ExplorationGraph, type ExplorationNode, type ExplorationSummary } from '../shared/exploration';
import { api } from './api';
import { InquiryProgress } from './InquiryView';
import './socratic.css';

const statusLabels = { pending: '待验证', clarified: '已澄清', revised: '已修正' };
const short = (text: string, count: number) => Array.from(text).slice(0,count).join('') + (Array.from(text).length > count ? '…' : '');

function NodeDetail({ node, busy, onSave, onClose, onOpen }: { node: ExplorationNode; busy: boolean; onSave: (label:string,note:string)=>Promise<void>; onClose:()=>void; onOpen:(source:Source)=>void }) {
  const [label,setLabel] = useState(node.label.slice(0,120)), [note,setNote] = useState(node.note), [saving,setSaving] = useState(false), [error,setError] = useState('');
  const titleId = useId();
  return <section className="exploration-node-detail" aria-labelledby={titleId}>
    <header><div><span>{explorationKindLabels[node.kind]}</span><h3 id={titleId}>这一步的思考</h3></div><button className="icon-button" aria-label="关闭节点详情" onClick={onClose}><X size={17}/></button></header>
    {!['goal','question'].includes(node.kind) && <small className={`node-status ${node.status}`}>{statusLabels[node.status]}</small>}
    <p className="node-original-label">{node.kind === 'question' ? '公开提问' : node.kind === 'goal' ? '本次目标' : '我的原始回答'}</p><blockquote>{node.text}</blockquote>
    {node.question && <details><summary>当时的问题</summary><p>{node.question}</p></details>}
    {node.sources.length > 0 && <details><summary>按需查阅教材出处</summary><div className="sources">{node.sources.map((s,i)=><button key={i} className="source-chip" onClick={()=>onOpen(s)}><BookOpen size={12}/>书内 {s.printedPage} 页<ArrowUpRight size={12}/></button>)}</div></details>}
    <form onSubmit={async e=>{e.preventDefault();setSaving(true);setError('');try{await onSave(label,note);}catch(e){setError((e as Error).message);}finally{setSaving(false);}}}>
      <label>节点名称<input value={label} maxLength={120} onChange={e=>setLabel(e.target.value)} disabled={saving}/></label>
      <label>思考笔记<textarea value={note} maxLength={2000} onChange={e=>setNote(e.target.value)} placeholder="记下当时的疑问，或现在回看的发现……" disabled={saving}/></label>
      <p className="muted">名称和笔记可修改，原始回答保留。学习进度以对话中的实际作答为准。</p>
      {error && <p role="alert">{error}</p>}<button className="primary" disabled={saving||busy}>{saving?<LoaderCircle size={14} className="spin"/>:<Check size={14}/>}保存节点</button>
    </form>
  </section>;
}

function ExplorationCanvas({ graph, busy, onSave, onOpen }: {graph:ExplorationGraph;busy:boolean;onSave:(nodeId:string,label:string,note:string)=>Promise<void>;onOpen:(source:Source)=>void}) {
  const [selected,setSelected] = useState<string>(), [scale,setScale] = useState(1);
  const [fresh,setFresh] = useState<string[]>([]);
  const previous = useRef(new Set(graph.nodes.map(n=>n.id)));
  const view = useRef<HTMLDivElement>(null);
  const [compact,setCompact] = useState(false);
  useEffect(()=>{const element=view.current;if(!element)return;const observer=new ResizeObserver(()=>setCompact(element.clientWidth<460));observer.observe(element);return()=>observer.disconnect();},[]);
  const marker = useId().replace(/:/g,'');
  useEffect(()=>{
    const added = graph.nodes.filter(n=>!previous.current.has(n.id)).map(n=>n.id);
    previous.current = new Set(graph.nodes.map(n=>n.id));
    if(added.length){setFresh(added);const timer=setTimeout(()=>setFresh([]),2500);return()=>clearTimeout(timer);}
  },[graph.nodes]);
  const node = graph.nodes.find(n=>n.id===selected);
  const width=compact?370:570;
  const positions = new Map(graph.nodes.map((n,i)=>[n.id,{x:compact?20:n.kind==='goal'?150:n.kind==='question'?24:290,y:26+i*106,w:compact?318:n.kind==='goal'?250:n.kind==='question'?226:246}]));
  const height = Math.max(360,graph.nodes.length*106+40);
  const pan = useRef<{x:number;y:number;left:number;top:number}|null>(null);
  return <section className="exploration-map" aria-label="个人探索图">
    <header><div><GitBranch size={18}/><h2>探索图</h2><span>{graph.nodes.filter(n=>!['goal','question'].includes(n.kind)).length} 步思考</span></div><div className="map-tools"><button aria-label="缩小探索图" onClick={()=>setScale(s=>Math.max(.5,s-.15))} disabled={scale<=.5}><ZoomOut size={16}/></button><button aria-label="重置探索图" onClick={()=>{setScale(1);view.current?.scrollTo({top:0,left:0});}}><RotateCcw size={14}/></button><button aria-label="放大探索图" onClick={()=>setScale(s=>Math.min(1.75,s+.15))} disabled={scale>=1.75}><ZoomIn size={16}/></button></div></header>
    <p className="map-caption">沿着自己的想法，看到理解如何生长。点击节点回看。</p>
    <div className="exploration-canvas" ref={view} tabIndex={0} aria-label="可滚动、缩放的探索路径"
      onPointerDown={e=>{if((e.target as Element).closest('[data-node]'))return;pan.current={x:e.clientX,y:e.clientY,left:e.currentTarget.scrollLeft,top:e.currentTarget.scrollTop};e.currentTarget.setPointerCapture(e.pointerId);}}
      onPointerMove={e=>{if(!pan.current)return;e.currentTarget.scrollLeft=pan.current.left+pan.current.x-e.clientX;e.currentTarget.scrollTop=pan.current.top+pan.current.y-e.clientY;}}
      onPointerUp={()=>{pan.current=null;}} onPointerCancel={()=>{pan.current=null;}}>
      <svg width={`${scale*100}%`} style={{height:'auto',aspectRatio:`${width} / ${height}`}} viewBox={`0 0 ${width} ${height}`} role="group" aria-label="按时间记录的思考节点">
        <defs><marker id={marker} markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6" fill="currentColor"/></marker></defs>
        {graph.edges.map((edge,i)=>{const a=positions.get(edge.from)!,b=positions.get(edge.to)!;const revision=edge.kind==='revises';return <g key={i} className={`exploration-edge ${revision?'revision':''}`}><path d={revision?`M${a.x+a.w},${a.y+38} C${width-5},${a.y+38} ${width-5},${b.y+38} ${b.x+b.w},${b.y+38}`:`M${a.x+a.w/2},${a.y+76} C${a.x+a.w/2},${a.y+96} ${b.x+b.w/2},${b.y-20} ${b.x+b.w/2},${b.y}`} markerEnd={`url(#${marker})`}/>{revision&&<text x={width-28} y={(a.y+b.y)/2+38} textAnchor="end">修正</text>}</g>;})}
        {graph.nodes.map(n=>{const p=positions.get(n.id)!;const isThought=!['goal','question'].includes(n.kind);const lines=Array.from(short(n.label,32));return <g key={n.id} data-node={n.id} role="button" tabIndex={0} aria-label={`${explorationKindLabels[n.kind]}：${n.label}${isThought?'，'+statusLabels[n.status]:''}`} aria-pressed={selected===n.id}
          className={`exploration-node ${n.kind} ${n.status} ${selected===n.id?'selected':''} ${fresh.includes(n.id)?'just-added':''}`} transform={`translate(${p.x},${p.y})`} onClick={()=>setSelected(n.id)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setSelected(n.id);}}}>
          <rect width={p.w} height="76" rx="14"/><circle cx="16" cy="18" r="3"/><text x="25" y="22" className="node-kind">{explorationKindLabels[n.kind]}{isThought?' · '+statusLabels[n.status]:''}</text>
          <text x="14" y="44" className="node-label"><tspan>{lines.slice(0,16).join('')}</tspan><tspan x="14" dy="19">{lines.slice(16).join('')}</tspan></text>
          {n.note&&<circle cx={p.w-13} cy="16" r="3" className="has-note"/>}
        </g>;})}
      </svg>
    </div>
    {busy&&<p className="map-updating" role="status"><LoaderCircle size={14} className="spin"/>正在核对本轮，完成后更新探索图</p>}
    <footer><span><i className="legend-thought"/>我的思考</span><span><i className="legend-question"/>公开提问</span><span><i className="legend-revised"/>已修正</span><button className="text-button" onClick={()=>view.current?.scrollTo({top:view.current.scrollHeight,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'})}>最新一步<ChevronRight size={12}/></button></footer>
    {node&&<NodeDetail key={node.id} node={node} busy={busy} onClose={()=>setSelected(undefined)} onOpen={onOpen} onSave={(label,note)=>onSave(node.id,label,note)}/>}
  </section>;
}

export function SocraticWorkspace({ chapters,moduleId,topic,detail,selectedId,onSelectId,busy,onScope,onNew,onResume,onSend,onDetail,onOpen,renderConversation,activity }: {
  chapters:CourseModule[];moduleId:string;topic:string;detail?:SessionDetail;selectedId?:string;onSelectId:(id:string)=>void;busy:boolean;
  onScope:(moduleId:string,topic:string,section?:string)=>void;onNew:()=>void;onResume:(id:string,graphId:string)=>void;onSend:(message:string)=>Promise<boolean|void>;
  onDetail:(detail:SessionDetail)=>void;onOpen:(source:Source)=>void;renderConversation:(graph?:ExplorationGraph)=>ReactNode;activity:ReactNode;
}) {
  const [draft,setDraft]=useState(''),[list,setList]=useState<ExplorationSummary[]>([]),[showList,setShowList]=useState(false),[listError,setListError]=useState('');
  const [tab,setTab]=useState<'chat'|'map'>('chat');
  const chatBottom=useRef<HTMLDivElement>(null), follow=useRef(true), previousCount=useRef(0);
  const graph=detail?.explorations?.find(g=>g.id===selectedId)||detail?.explorations?.at(-1);
  const chapter=chapters.find(c=>c.id===moduleId);
  const topics=(chapter?.topics||[]).flatMap(t=>t.names.map(name=>({name,section:t.section})));
  const suggestions=(topics.length?topics.slice(0,3).map(t=>`我想弄清楚${t.name}`):(chapter?.sections||[]).slice(0,3).map(s=>`我想从${s}开始探究`));
  useEffect(()=>{let live=true;api<{explorations:ExplorationSummary[]}>('/api/explorations').then(r=>{if(live){setList(r.explorations);setListError('');}}).catch(e=>{if(live)setListError(e.message);});return()=>{live=false;};},[detail?.session.updatedAt,detail?.session.id,showList]);
  useEffect(()=>{setDraft('');setTab('chat');follow.current=true;previousCount.current=0;},[detail?.session.id,graph?.id]);
  useEffect(()=>{const count=detail?.messages.length||0;if(follow.current&&count>previousCount.current)chatBottom.current?.scrollIntoView({block:'nearest',behavior:'auto'});previousCount.current=count;},[detail?.messages.length]);
  async function send(){const text=draft.trim();if(!text||busy)return;setDraft('');if(await onSend(text)===false)setDraft(text);}
  return <section className="socratic-workspace">
    <header className="socratic-heading"><div><span className="eyebrow">THINK · QUESTION · DISCOVER</span><h1><Lightbulb size={29}/>启思对话</h1><p>从一个好问题出发，让理解在自己的思考中生长。</p></div><div><button className="text-button" onClick={()=>setShowList(v=>!v)}>我的探索 <span className="exploration-count">{list.length}</span></button><button className="primary" disabled={busy} onClick={()=>{setShowList(false);onNew();}}><Plus size={15}/>新建探索</button></div></header>
    {showList&&<section className="my-explorations" aria-label="我的探索"><header><h2>我的探索</h2><button className="icon-button" aria-label="收起我的探索" onClick={()=>setShowList(false)}><X size={16}/></button></header>
      {listError?<p role="alert">{listError}</p>:list.length?<div className="exploration-records">{list.map(item=><button key={item.id} disabled={busy} className={item.id===graph?.id?'active':''} onClick={()=>{onSelectId(item.id);onResume(item.sessionId,item.id);setShowList(false);}}><span className="exploration-record-icon"><GitBranch size={19}/></span><span><strong>{item.goal}</strong><small>{chapters.find(c=>c.id===item.moduleId)?.title||item.topic} · {item.nodeCount} 步思考 · {item.stage==='completed'?'已完成':inquiryStageLabels[item.stage]}</small></span><ChevronRight size={16}/></button>)}</div>:<p className="muted">还没有探索记录。从一个你想弄清楚的问题开始。</p>}
    </section>}
    {!detail?.messages.length?<section className="exploration-start"><div className="exploration-intro"><span className="inquiry-stage"><MessageCircleQuestion size={17}/>苏格拉底式学习</span><h2>答案，先从你的想法开始。</h2><p>每次一个问题。提出看法、寻找依据、检查假设，再用自己的话讲清楚。你的思考会慢慢连成一张探索图。</p><div className="exploration-steps"><span>提出看法</span><ChevronRight size={13}/><span>说明依据</span><ChevronRight size={13}/><span>检验与修正</span><ChevronRight size={13}/><span>自主总结</span></div></div>
      <form onSubmit={e=>{e.preventDefault();void send();}}><div className="exploration-scope"><label>教材章节<select aria-label="探索章节" value={moduleId} disabled={busy} onChange={e=>onScope(e.target.value,'全章','')}>{chapters.map(c=><option value={c.id} key={c.id}>{c.chapter} {c.title}</option>)}</select></label><label>知识点<select aria-label="探索知识点" value={topic} disabled={busy} onChange={e=>{const t=topics.find(t=>t.name===e.target.value);onScope(moduleId,e.target.value,t?.section);}}><option value="全章">从本章选择一个问题</option>{!topics.some(t=>t.name===topic)&&topic!=='全章'&&<option>{topic}</option>}{topics.map((t,i)=><option key={i} value={t.name}>{t.name}</option>)}</select></label></div><label className="exploration-goal-label">你想弄清楚什么？<textarea aria-label="探索问题" maxLength={4000} value={draft} disabled={busy} onChange={e=>setDraft(e.target.value)} placeholder={topic==='全章'?'写下你的疑问，也可以从下面选一个知识点开始……':`我想弄清楚${topic}……`}/></label><button className="primary" type="submit" disabled={busy||!draft.trim()}>{busy?<LoaderCircle size={16} className="spin"/>:<MessageCircleQuestion size={16}/>}开始探索</button></form>
      <div className="exploration-suggestions"><span>从教材知识点开始</span>{suggestions.map(q=><button disabled={busy} key={q} onClick={()=>setDraft(q)}>{q}<ArrowUpRight size={13}/></button>)}</div>
    </section>:<>
      <div className="exploration-mobile-tabs" role="tablist" aria-label="探索视图"><button role="tab" aria-selected={tab==='chat'} aria-controls="exploration-chat" id="exploration-chat-tab" onClick={()=>setTab('chat')}><MessageCircleQuestion size={16}/>对话</button><button role="tab" aria-selected={tab==='map'} aria-controls="exploration-map" id="exploration-map-tab" onClick={()=>setTab('map')}><GitBranch size={16}/>探索图</button></div>
      <div className={`exploration-layout tab-${tab}`}>
        <div id="exploration-chat" className="exploration-chat" role="region" aria-label="启思学习对话">
          {detail.session.inquiry&&<InquiryProgress state={graph?{...detail.session.inquiry,goal:graph.goal,stage:graph.stage}:detail.session.inquiry}/>}
          <div className="exploration-chat-scroll" onScroll={e=>{const el=e.currentTarget;follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<120;}}>{renderConversation(graph)}{activity}<div ref={chatBottom}/></div>
          {graph&&!graph.continuable?<div className="exploration-complete"><Check size={18}/><div><strong>{graph.stage==='completed'?'本次探索已完成':'正在回看历史探索'}</strong><p>回看思考路径，或带着新的问题开始下一次探索。</p></div><button className="text-button" disabled={busy} onClick={onNew}>新建探索<Plus size={14}/></button></div>:<form className="exploration-composer" onSubmit={e=>{e.preventDefault();void send();}}><label className="sr-only" htmlFor="exploration-reply">我的思考</label><textarea id="exploration-reply" aria-label="我的思考" value={draft} maxLength={4000} disabled={busy} onChange={e=>setDraft(e.target.value)} placeholder="说说你的想法和理由；不确定也可以直接说明……" onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send();}}}/><div><small>每次一个问题 · 思考进度自动保存</small><button className="send-button" aria-label="发送我的思考" disabled={busy||!draft.trim()}>{busy?<LoaderCircle size={17} className="spin"/>:<ArrowUp size={18}/>}</button></div></form>}
          {detail.messages.some(m=>m.mode!=='socratic')&&<details className="exploration-original-history"><summary>查看完整原始对话</summary>{renderConversation()}</details>}
        </div>
        <div id="exploration-map" className="exploration-map-column" role="region" aria-label="探索图面板">{graph?<ExplorationCanvas key={graph.id} graph={graph} busy={busy} onOpen={onOpen} onSave={async(nodeId,label,note)=>{const updated=await api<SessionDetail>(`/api/sessions/${detail.session.id}/exploration/annotate`,{nodeId,label,note});onDetail(updated);}}/>:<div className="exploration-map map-empty"><GitBranch size={28}/><h2>探索图即将生长</h2><p>第一轮提问完成后，这里将留下你的思考路径。</p></div>}</div>
      </div>
    </>}
  </section>;
}
