import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, CheckCircle2, ChevronDown, Expand, LoaderCircle, Network, RotateCcw, Search, ZoomIn, ZoomOut } from 'lucide-react';
import type { KnowledgeEdge, KnowledgeGraph, KnowledgeGraphView, KnowledgeNode } from '../shared/knowledge-graph';
import type { CourseModule, Source } from '../shared/types';
import { api } from './api';

const sectionLabel = (name: string) => name === '章节导入' ? '章节概述' : name;
const colors: Record<KnowledgeNode['kind'], string> = { '概念': '#356d58', '营养素': '#798a3d', '疾病': '#ad7060', '过程': '#64899c', '指标': '#9b854d', '干预': '#84779e' };
type Selection = { kind: 'node' | 'edge'; id: string };
type Position = { x: number; y: number };
const nodeRadius = (node: KnowledgeNode) => node.core ? 52 : 44;

function nodeLabel(label: string) {
  const lines: string[] = [];
  let line = '', width = 0;
  for (const character of Array.from(label)) {
    const weight = /[\x00-\x7f]/.test(character) ? .55 : 1;
    if (width + weight > 6) { lines.push(line); line = ''; width = 0; }
    line += character; width += weight;
  }
  if (line) lines.push(line);
  return lines.length > 3 ? [...lines.slice(0, 2), `${Array.from(lines[2]).slice(0, -1).join('')}…`] : lines;
}

function layoutNodes(nodes: KnowledgeNode[], graph: KnowledgeGraph, size: { width: number; height: number }) {
  const degree = new Map<string, number>();
  graph.edges.forEach(edge => {
    degree.set(edge.from, (degree.get(edge.from) || 0) + 1);
    degree.set(edge.to, (degree.get(edge.to) || 0) + 1);
  });
  const names = [...new Set([...graph.sections.map(section => section.name), ...nodes.map(node => node.sections[0])])];
  const clusters = names.map(name => {
    const ordered = nodes.filter(node => node.sections[0] === name)
      .sort((a, b) => Number(b.core) - Number(a.core) || (degree.get(b.id) || 0) - (degree.get(a.id) || 0));
    const local = new Map<string, Position>();
    let radius = 80;
    if (ordered.length === 1) local.set(ordered[0].id, { x: 0, y: 0 });
    else if (ordered.length <= 6) {
      const orbit = Math.max(74, ordered.length * 22);
      ordered.forEach((node, index) => {
        const angle = -Math.PI / 2 + index * 2 * Math.PI / ordered.length;
        local.set(node.id, { x: Math.cos(angle) * orbit, y: Math.sin(angle) * orbit });
      });
      radius = orbit + 72;
    } else {
      local.set(ordered[0].id, { x: 0, y: 0 });
      let offset = 1, ring = 0;
      while (offset < ordered.length) {
        const orbit = 128 + ring * 124;
        const count = Math.min(ordered.length - offset, Math.floor(2 * Math.PI * orbit / 118));
        ordered.slice(offset, offset + count).forEach((node, index) => {
          const angle = -Math.PI / 2 + index * 2 * Math.PI / count + ring * .24;
          local.set(node.id, { x: Math.cos(angle) * orbit, y: Math.sin(angle) * orbit });
        });
        offset += count; ring++; radius = orbit + 72;
      }
    }
    return { name, local, radius, total: graph.nodes.filter(node => node.sections[0] === name).length };
  }).filter(cluster => cluster.local.size);
  const minimumWidth = Math.max(200, ...clusters.map(cluster => cluster.radius * 2));
  const maximumWidth = Math.max(minimumWidth, clusters.reduce((sum, cluster) => sum + cluster.radius * 2 + 48, 0));
  const pack = (targetWidth: number) => {
    const boxes: { name: string; x: number; y: number; radius: number; count: number; total: number }[] = [];
    const positions = new Map<string, Position>();
    let x = 24, y = 60, rowHeight = 0, width = 0;
    clusters.forEach(cluster => {
      const diameter = cluster.radius * 2;
      if (x > 24 && x + diameter > targetWidth + 24) { x = 24; y += rowHeight + 76; rowHeight = 0; }
      const center = { x: x + cluster.radius, y: y + cluster.radius };
      boxes.push({ name: cluster.name, ...center, radius: cluster.radius, count: cluster.local.size, total: cluster.total });
      cluster.local.forEach((position, id) => positions.set(id, { x: center.x + position.x, y: center.y + position.y }));
      width = Math.max(width, x + diameter + 24);
      x += diameter + 48; rowHeight = Math.max(rowHeight, diameter);
    });
    const height = y + rowHeight + 24;
    return { positions, boxes, width, height, scale: Math.min((size.width - 40) / width, (size.height - 40) / height) };
  };
  // Choose a row width that makes the section circles fill this viewport without equal-sized grid cells.
  return Array.from({ length: 17 }, (_, index) => pack(minimumWidth + (maximumWidth - minimumWidth) * index / 16))
    .reduce((best, candidate) => candidate.scale > best.scale ? candidate : best);
}

function GraphCanvas({ graph, expanded, selected, focusId, onFocused, onSelect, onExpand }: {
  graph: KnowledgeGraph; expanded: string[]; selected?: Selection; focusId?: string; onFocused: () => void;
  onSelect: (selection: Selection) => void; onExpand: (section: string) => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 900, height: 600 });
  const [camera, setCamera] = useState({ x: 0, y: 0, scale: 1 });
  const drag = useRef<{ x: number; y: number; initialX: number; initialY: number; pointer: number } | undefined>(undefined);
  const visible = useMemo(() => graph.nodes.filter(n => graph.overviewNodeIds.includes(n.id) || n.sections.some(s => expanded.includes(s))), [graph, expanded]);
  const layout = useMemo(() => layoutNodes(visible, graph, size), [visible, graph, size]);
  const edges = graph.edges.filter(e => layout.positions.has(e.from) && layout.positions.has(e.to));
  const fit = useCallback(() => {
    const scale = Math.max(.15, Math.min(1.15, (size.width - 40) / layout.width, (size.height - 40) / layout.height));
    setCamera({ scale, x: (size.width - layout.width * scale) / 2, y: (size.height - layout.height * scale) / 2 });
  }, [size, layout]);
  useEffect(() => {
    if (!svg.current) return;
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(svg.current); return () => observer.disconnect();
  }, []);
  useEffect(() => { fit(); }, [fit]);
  const zoom = useCallback((factor: number, x = size.width / 2, y = size.height / 2) => setCamera(current => {
    const scale = Math.max(.15, Math.min(3, current.scale * factor)), ratio = scale / current.scale;
    return { scale, x: x - (x - current.x) * ratio, y: y - (y - current.y) * ratio };
  }), [size]);
  useEffect(() => {
    const element = svg.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault(); const rect = element.getBoundingClientRect();
      zoom(Math.exp(-event.deltaY * .0015), event.clientX - rect.left, event.clientY - rect.top);
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [zoom]);
  useEffect(() => {
    const position = focusId && layout.positions.get(focusId);
    if (!position) return;
    setCamera({ scale: 1.15, x: size.width / 2 - position.x * 1.15, y: size.height / 2 - position.y * 1.15 }); onFocused();
  }, [focusId, layout, size, onFocused]);
  const selectedNode = selected?.kind === 'node' ? selected.id : undefined;
  const activeEdge = graph.edges.find(e => selected?.kind === 'edge' && selected.id === e.id);
  const activate = (event: React.KeyboardEvent, selection: Selection) => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); onSelect(selection); }
  };
  return <div className="graph-canvas-wrap">
    <div className="graph-canvas-toolbar"><span><Network size={14}/>{visible.length} / {graph.nodes.length} 个知识点 · {edges.length} 条可见关系</span><div>
      <button aria-label="缩小图谱" onClick={() => zoom(.8)}><ZoomOut size={17}/></button>
      <output aria-label="图谱缩放比例">{Math.round(camera.scale * 100)}%</output>
      <button aria-label="放大图谱" onClick={() => zoom(1.25)}><ZoomIn size={17}/></button>
      <button aria-label="适应画布" onClick={fit}><Expand size={17}/></button>
    </div></div>
    <svg ref={svg} className="knowledge-canvas" role="group" aria-label="知识图谱画布" aria-describedby="graph-canvas-help" tabIndex={0}
      onPointerDown={event => {
        if (event.button !== 0 || (event.target as Element).closest('[data-graph-item]')) return;
        drag.current = { x: event.clientX, y: event.clientY, initialX: camera.x, initialY: camera.y, pointer: event.pointerId };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => { if (drag.current?.pointer === event.pointerId) {
        const d = drag.current; setCamera(current => ({ ...current, x: d.initialX + event.clientX - d.x, y: d.initialY + event.clientY - d.y }));
      } }} onPointerUp={() => { drag.current = undefined; }} onPointerCancel={() => { drag.current = undefined; }}
      onKeyDown={event => {
        if (event.target !== event.currentTarget) return;
        if (event.key === '+' || event.key === '=') zoom(1.25);
        else if (event.key === '-') zoom(.8);
        else if (event.key === 'Home') fit();
        else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) setCamera(current => ({ ...current,
          x: current.x + (event.key === 'ArrowLeft' ? 50 : event.key === 'ArrowRight' ? -50 : 0),
          y: current.y + (event.key === 'ArrowUp' ? 50 : event.key === 'ArrowDown' ? -50 : 0) }));
        else return;
        event.preventDefault();
      }}>
      <defs><marker id="graph-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke"/></marker></defs>
      <g transform={`translate(${camera.x} ${camera.y}) scale(${camera.scale})`}>
        {layout.boxes.map(box => <g key={box.name} className="graph-section-box" data-section={box.name}>
          <circle cx={box.x} cy={box.y} r={box.radius}/>
          <g data-graph-item="section" role="button" tabIndex={0} aria-label={`${expanded.includes(box.name) ? '收起' : '展开'}小节：${sectionLabel(box.name)}`} aria-pressed={expanded.includes(box.name)}
            onClick={() => onExpand(box.name)} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onExpand(box.name); } }}>
            <text className="graph-section-title" x={box.x} y={box.y - box.radius - 28} textAnchor="middle">{sectionLabel(box.name).length > Math.min(18, Math.floor(box.radius / 11)) ? `${sectionLabel(box.name).slice(0, Math.min(17, Math.floor(box.radius / 11) - 1))}…` : sectionLabel(box.name)} {expanded.includes(box.name) ? '−' : '+'}</text>
            <text className="graph-section-count" x={box.x} y={box.y - box.radius - 8} textAnchor="middle">{box.count} / {box.total} 个知识点</text>
            <title>{sectionLabel(box.name)} · {box.count} / {box.total} 个知识点 · 点击{expanded.includes(box.name) ? '收起' : '展开'}</title>
          </g>
        </g>)}
        {edges.map((edge, index) => {
          const a = layout.positions.get(edge.from)!, b = layout.positions.get(edge.to)!;
          const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy) || 1;
          const from = graph.nodes.find(n => n.id === edge.from)!, to = graph.nodes.find(n => n.id === edge.to)!;
          const bend = (index % 2 ? -1 : 1) * Math.min(36, length * .12);
          const control = { x: (a.x + b.x) / 2 - dy / length * bend, y: (a.y + b.y) / 2 + dx / length * bend };
          const startLength = Math.hypot(control.x - a.x, control.y - a.y) || 1;
          const endLength = Math.hypot(control.x - b.x, control.y - b.y) || 1;
          const ax = a.x + (control.x - a.x) / startLength * (nodeRadius(from) + 5), ay = a.y + (control.y - a.y) / startLength * (nodeRadius(from) + 5);
          const bx = b.x + (control.x - b.x) / endLength * (nodeRadius(to) + 9), by = b.y + (control.y - b.y) / endLength * (nodeRadius(to) + 9);
          const mx = control.x, my = control.y;
          const d = `M${ax},${ay} Q${mx},${my} ${bx},${by}`;
          const active = edge.id === activeEdge?.id || edge.from === selectedNode || edge.to === selectedNode;
          return <g key={edge.id} data-graph-item="edge" role="button" tabIndex={0} aria-label={`关系：${from.label} ${edge.label} ${to.label}`} aria-pressed={edge.id === activeEdge?.id}
            className={`graph-edge ${from.sections[0] !== to.sections[0] ? 'cross-section' : ''} ${active ? 'active' : ''}`} onClick={() => onSelect({ kind: 'edge', id: edge.id })} onKeyDown={event => activate(event, { kind: 'edge', id: edge.id })}>
            <path d={d} className="graph-edge-hit"/><path d={d} className="graph-edge-line" markerEnd="url(#graph-arrow)"/>
            <text x={(ax + bx + 2 * mx) / 4} y={(ay + by + 2 * my) / 4 - 5} textAnchor="middle">{edge.label}</text><title>{from.label} {edge.label} {to.label}</title>
          </g>;
        })}
        {visible.map(node => {
          const p = layout.positions.get(node.id)!;
          const active = selectedNode === node.id || node.id === activeEdge?.from || node.id === activeEdge?.to;
          const lines = nodeLabel(node.label), radius = nodeRadius(node);
          return <g key={node.id} data-graph-item="node" data-section={node.sections[0]} role="button" tabIndex={0} aria-label={`知识点：${node.label}`} aria-pressed={selectedNode === node.id}
            className={`graph-node ${node.core ? 'core' : ''} ${active ? 'selected' : ''}`} style={{ '--node-color': colors[node.kind] } as React.CSSProperties} transform={`translate(${p.x} ${p.y})`}
            onClick={() => onSelect({ kind: 'node', id: node.id })} onKeyDown={event => activate(event, { kind: 'node', id: node.id })}>
            <circle className="graph-node-halo" r={radius + 7}/><circle className="graph-node-body" r={radius}/>
            <circle className="graph-node-dot" cy={-(lines.length - 1) * 9 - 21} r={3}/>
            <text textAnchor="middle">{lines.map((line, index) => <tspan key={index} x={0} y={(index - (lines.length - 1) / 2) * 18 + 1}>{line}</tspan>)}</text>
            <text y={(lines.length - 1) * 9 + 21} textAnchor="middle" className="graph-node-kind">{node.kind}{node.core ? ' · 核心' : ''}</text><title>{node.label}：{node.description} · 所在小节：{node.sections.map(sectionLabel).join('、')}</title>
          </g>;
        })}
      </g>
    </svg>
    <p id="graph-canvas-help" className="graph-canvas-help">拖动画布 · 滚轮或按钮缩放 · 点击知识点和连线查看依据 · 键盘方向键移动，Home 复位</p>
  </div>;
}

function GraphExplorer({ graph, onOpen, focusTopic, focusSection, onLearn }: { graph: KnowledgeGraph; onOpen: (source: Source, graph: KnowledgeGraph) => void; focusTopic?: string; focusSection?: string; onLearn?: (section: string, topic: string) => void }) {
  const [expanded, setExpanded] = useState<string[]>([]), [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Selection>(), [focusId, setFocusId] = useState<string>();
  const onFocused = useCallback(() => setFocusId(undefined), []);
  const toggleSection = (section: string) => setExpanded(current => current.includes(section) ? current.filter(s => s !== section) : [...current, section]);
  const select = (selection: Selection) => {
    setSelected(selection);
    if (selection.kind === 'edge') {
      const edge = graph.edges.find(e => e.id === selection.id)!;
      setExpanded(current => [...new Set([...current, ...edge.sections])]);
    }
  };
  const locate = (node: KnowledgeNode) => { setExpanded(current => [...new Set([...current, ...node.sections])]); setSelected({ kind: 'node', id: node.id }); setFocusId(node.id); };
  useEffect(() => {
    const target = graph.nodes.find(n => n.label === focusTopic || n.aliases.includes(focusTopic || ''));
    if (target) { setExpanded(target.sections); setSelected({ kind: 'node', id: target.id }); setFocusId(target.id); }
    else if (focusSection) setExpanded([focusSection]);
  }, [graph.id, focusTopic, focusSection]);
  const node = graph.nodes.find(n => selected?.kind === 'node' && selected.id === n.id);
  const edge = graph.edges.find(e => selected?.kind === 'edge' && selected.id === e.id);
  const item = node || edge;
  const matches = graph.nodes.filter(n => [n.label, ...n.aliases].some(name => name.toLowerCase().includes(query.trim().toLowerCase())));
  const related = node ? graph.edges.filter(e => e.from === node.id || e.to === node.id) : [];
  const edgeName = (edge: KnowledgeEdge) => `${graph.nodes.find(n => n.id === edge.from)!.label} → ${edge.label} → ${graph.nodes.find(n => n.id === edge.to)!.label}`;
  return <>
    <div className="graph-section-controls" role="group" aria-label="图谱小节筛选"><button aria-pressed={!expanded.length} onClick={() => { setExpanded([]); setSelected(undefined); }}>核心概览</button>
      {graph.sections.filter(s => s.sourceCount).map(section => <button key={section.name} aria-pressed={expanded.includes(section.name)} onClick={() => toggleSection(section.name)}>{sectionLabel(section.name)}<ChevronDown size={12}/></button>)}</div>
    <div className="graph-explorer">
      <div className="graph-visual"><GraphCanvas graph={graph} expanded={expanded} selected={selected} focusId={focusId} onFocused={onFocused} onSelect={select} onExpand={toggleSection}/>
        <div className="graph-legend">{Object.entries(colors).map(([name, color]) => <span key={name}><i style={{ background: color }}/>{name}</span>)}<span className="graph-cross-legend"><i/>跨节关系</span></div>
      </div>
      <aside className="graph-inspector" aria-label="知识点与原文依据">
        <div className="graph-inspector-heading"><span className="eyebrow">EXPLORE & DISCOVER</span><h2>知识索引</h2><p>选择一个圆点，循着关系深入理解。</p></div>
        <label className="graph-search"><Search size={16}/><input aria-label="搜索知识点" placeholder="搜索知识点或别名" value={query} onChange={event => setQuery(event.target.value)}/></label>
        {(query || !item) && <div className="graph-search-results"><span>{query ? `找到 ${matches.length} 个知识点` : '选择知识点，查看解释与原文'}</span>
          {(query ? matches : graph.nodes.filter(n => graph.overviewNodeIds.includes(n.id))).map(n => <button key={n.id} onClick={() => locate(n)}><i style={{ background: colors[n.kind] }}/>{n.label}<small>{n.kind}</small></button>)}
          {query && !matches.length && <p>没有找到对应知识点，可以尝试教材中的其他名称。</p>}
        </div>}
        {item && <section className="graph-item-detail" aria-live="polite"><span className="eyebrow">{node ? `${node.kind}${node.core ? ' · 核心知识' : ''}` : '知识关系'}</span>
          <h2>{node ? node.label : edgeName(edge!)}</h2>
          {node && onLearn && <button className="text-button" onClick={() => onLearn(node.sections.find(s => graph.module.sections.includes(s)) || '', node.label)}>学习这个知识点</button>}
          {node && node.aliases.length > 0 && <p className="graph-aliases">别名：{node.aliases.join('、')}</p>}
          <p className="graph-description">{item.description}</p><p className="graph-item-sections">{item.sections.map(sectionLabel).join(' · ')}</p>
          <h3><BookOpen size={14}/>原文依据 <span>{item.sources.length}</span></h3>
          <div className="graph-evidence">{item.sources.map((source, i) => <article key={`${source.sourceId}:${i}`}><blockquote>{source.quote}</blockquote><button className="source-chip" onClick={() => onOpen(source, graph)}><BookOpen size={12}/>书内 {source.printedPage} 页 · {sectionLabel(source.section)}</button></article>)}</div>
          {related.length > 0 && <div className="graph-related"><h3>相关关系</h3>{related.map(e => <button key={e.id} onClick={() => select({ kind: 'edge', id: e.id })}>{edgeName(e)}</button>)}</div>}
        </section>}
      </aside>
    </div>
    <details className="graph-generation-summary"><summary>生成摘要与内容范围 <ChevronDown size={15}/></summary>
      <p>处理 {graph.processedSources} 段可用正文，排除 {graph.excludedSources} 段疑义或未复核内容。生成于 {new Date(graph.createdAt).toLocaleString('zh-CN')}。</p>
      {graph.sections.map(section => <section key={section.name}><h3>{sectionLabel(section.name)} <small>{section.sourceCount} 段正文 · {section.excludedCount} 段排除</small></h3>
        {section.summaries.length ? section.summaries.map((text, i) => <p key={i}>{text}</p>) : <p>本节没有可用正文，未生成知识点。</p>}</section>)}
      {graph.notes.length > 0 && <section><h3>提取说明</h3>{graph.notes.map((note, i) => <div key={i}><p>{sectionLabel(note.section)}：{note.reason}</p>
        <div className="sources">{note.sources?.map((source, j) => <button key={j} className="source-chip" onClick={() => onOpen(source, graph)}><BookOpen size={12}/>书内 {source.printedPage} 页 · {sectionLabel(source.section)}</button>)}</div>
      </div>)}</section>}
      <p>每个知识点和关系均保留教材摘录。引用匹配校验用于核对来源与文字，关系含义仍应结合原文理解。</p>
    </details>
  </>;
}

import { useAccount } from './AccountContext';

export function KnowledgeGraphPanel({ moduleId, modules, onChapter, onOpen, focusTopic, focusSection, onLearn }: {
  moduleId: string; modules: CourseModule[]; onChapter: (id: string) => void; onOpen: (source: Source, graph: KnowledgeGraph) => void;
  focusTopic?: string; focusSection?: string; onLearn?: (section: string, topic: string) => void;
}) {
  const canManage = useAccount().user?.role === 'admin';
  const [data, setData] = useState<KnowledgeGraphView>(), [error, setError] = useState(''), [sending, setSending] = useState(false);
  const module = modules.find(m => m.id === moduleId);
  const refresh = useCallback(async () => { const result = await api<KnowledgeGraphView>(`/api/knowledge-graphs/${encodeURIComponent(moduleId)}`); setData(current => ({ ...result,
    graph: current?.graph?.id === result.graph?.id ? current?.graph : result.graph })); setError(''); }, [moduleId]);
  useEffect(() => { let active = true; void refresh().catch(e => { if (active) setError(e.message); }); return () => { active = false; }; }, [refresh]);
  const running = data?.job && !['completed', 'failed'].includes(data.job.status);
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => { void refresh().catch(e => setError(e.message)); }, 2000);
    return () => clearInterval(timer);
  }, [running, refresh]);
  async function generate(retry = false) {
    setSending(true); setError('');
    try { await api(`/api/knowledge-graphs/${encodeURIComponent(moduleId)}`, retry ? { retryJobId: data?.job?.id } : {}); await refresh(); }
    catch (e) { setError((e as Error).message); } finally { setSending(false); }
  }
  return <section className="knowledge-graph-panel">
    <header className="graph-header"><div><span className="eyebrow">CHAPTER KNOWLEDGE MAP</span><h1>知识图谱<span>把知识连起来。</span></h1><p>从章节概览出发，沿着关系理解知识，回到原文核对。</p></div>
      {canManage && <button className="primary" disabled={sending || !!running || !module} onClick={() => void generate()}>{sending || running ? <LoaderCircle size={16} className="spin"/> : data?.graph ? <RotateCcw size={16}/> : <Network size={16}/>}{data?.graph ? '重新生成图谱' : '生成知识图谱'}</button>}</header>
    <div className="graph-chapter-bar"><label><BookOpen size={16}/><select aria-label="图谱章节" value={moduleId} onChange={e => onChapter(e.target.value)}>{modules.map(m => <option key={m.id} value={m.id}>{m.chapter} {m.title}</option>)}</select></label>
      {data?.graph && <span className="graph-chapter-stats"><span><b>{data.graph.nodes.length}</b> 个知识点</span><i/><span><b>{data.graph.edges.length}</b> 条关系</span><CheckCircle2 size={15} aria-label="图谱已生成"/></span>}</div>
    {error && <div className="error-banner" role="alert">{error}<button className="text-button" onClick={() => void refresh().catch(e => setError(e.message))}>重新加载</button></div>}
    {data?.stale && <div className="graph-stale" role="status">教材已更新，需要重新生成。当前展示上一次成功的图谱，引用来自生成时保留的教材版本。</div>}
    {data?.job && (data.job.status !== 'completed' || !data.graph) && <div className={`graph-job ${data.job.status}`} role="status">
      <div>{running ? <LoaderCircle size={19} className="spin"/> : data.job.status === 'completed' ? <CheckCircle2 size={19}/> : <RotateCcw size={19}/>}<strong>{data.job.message}</strong>
        {canManage && data.job.status === 'failed' && <button className="text-button" disabled={sending} onClick={() => void generate(data.canRetry)}>{data.canRetry ? '继续重试' : '按最新教材生成'}</button>}</div>
      <progress aria-label="章节知识提取进度" value={data.job.completedBatches} max={data.job.totalBatches}/>
      <p>{data.job.completedBatches} / {data.job.totalBatches} 批 · 已处理 {data.job.processedSources} / {data.job.totalSources} 段正文{running ? ' · 离开页面后仍会继续，刷新可恢复进度' : ''}{running && data.graph ? ' · 完成后更新下方图谱' : ''}</p>
      <details><summary>小节处理进度</summary><ul>{data.job.sections.map(section => <li key={section.name}>{sectionLabel(section.name)}<span>{section.totalBatches ? `${section.completedBatches} / ${section.totalBatches} 批` : '无可用正文'} · 排除 {section.excludedCount} 段</span></li>)}</ul></details>
    </div>}
    {data?.graph ? <GraphExplorer key={data.graph.id} graph={data.graph} onOpen={onOpen} focusTopic={focusTopic} focusSection={focusSection} onLearn={onLearn}/> : data ? <div className="graph-empty"><Network size={52} strokeWidth={1}/><h2>{running ? '正在连接本章知识' : '为这一章建立知识地图'}</h2><p>{running ? '完整处理各小节后，知识点与有原文依据的关系将在这里展示。' : '生成整章知识点与关系，支持按节展开、搜索与原文追溯。'}</p>{canManage && !running && !data.job && <button className="primary" disabled={sending || !module} onClick={() => void generate()}>生成本章图谱</button>}</div> : !error && <p className="graph-loading"><LoaderCircle size={18} className="spin"/>正在读取章节图谱……</p>}
  </section>;
}
