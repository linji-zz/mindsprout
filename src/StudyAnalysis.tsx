import { useId, useState, type ReactNode } from 'react';
import { ArrowUpRight, BarChart3, BookOpen, CheckCheck, ChevronDown, ChevronLeft, ChevronRight, CircleHelp, ListFilter, Target, TrendingUp } from 'lucide-react';
import type { StudyAnalysis as AnalysisData, StudyTopic, TopicAnalysis } from '../shared/study';
import { ResourceButtons } from './StudyResources';
import { filterAnalysisRows, performanceLabels, performanceStates, rate, scopeAnalysis, topicState, type Performance, type TopicState } from './study-analysis-model';
import './study-analysis.css';

type Props = { analysis: AnalysisData; onTopic: (topic: StudyTopic) => void; busy: boolean; onAssociate: (questionId: string, topicId: string) => void };
const count = (value: number) => value.toLocaleString('zh-CN');
const percent = (value: number | undefined) => value === undefined ? '—' : `${value}%`;
const colors: Record<Performance, string> = { stable: '#2d7056', practicing: '#96ad78', weak: '#bd8059', insufficient: '#c9cec1' };
const pageSize = 20;

function PanelHeading({ number, title, subtitle, children }: { number: string; title: string; subtitle: string; children?: ReactNode }) {
  return <header className="an-panel-heading"><div><span className="an-kicker">{number}</span><h2>{title}</h2><p>{subtitle}</p></div>{children}</header>;
}

function TrendChart({ trend }: { trend: { date: string; completed: number }[] }) {
  const maximum = Math.max(0, ...trend.map(day => day.completed));
  const ceiling = Math.max(4, Math.ceil(maximum / 4) * 4);
  const total = trend.reduce((sum, day) => sum + day.completed, 0);
  const activeDays = trend.filter(day => day.completed > 0).length;
  return <article className="an-panel an-trend-panel">
    <PanelHeading number="01 / LEARNING RHYTHM" title="让学习，留下连续的足迹" subtitle="最近 14 天 · 已完成任务与独立复习次数">
      <div className="an-chart-total"><strong>{count(total)}</strong><span>项完成记录</span></div>
    </PanelHeading>
    <div className="an-trend-chart" role="img" aria-label={`近十四天完成 ${total} 项，${activeDays} 天有完成记录，单日最高 ${maximum} 项。每日数值可在下方展开。`}>
      <div className="an-y-axis" aria-hidden="true">{[4, 3, 2, 1, 0].map(step => <span key={step}>{ceiling * step / 4}</span>)}</div>
      <div className="an-plot" aria-hidden="true">
        <div className="an-grid-lines">{[0, 1, 2, 3, 4].map(i => <i key={i} />)}</div>
        <div className="an-trend-columns">{trend.map((day, index) => <div className={`an-trend-column ${index === trend.length - 1 ? 'is-latest' : ''}`} key={day.date} title={`${day.date}：${day.completed} 项`}>
          <div className="an-bar-space"><div className="an-day-bar" style={{ height: `${day.completed / ceiling * 100}%` }}><span>{day.completed}</span></div></div>
          <time dateTime={day.date}>{day.date.slice(8)}</time>
        </div>)}</div>
      </div>
    </div>
    <div className="an-chart-footer"><span>{trend[0]?.date.replaceAll('-', '.')} — {trend.at(-1)?.date.replaceAll('-', '.')}</span><span><i className="an-dot" />{activeDays} 天有完成记录</span></div>
    <details className="an-chart-data"><summary>查看每日数据</summary><table><caption className="an-sr-only">近十四天完成记录</caption><thead><tr><th scope="col">日期</th><th scope="col">完成数</th></tr></thead><tbody>{trend.map(day => <tr key={day.date}><th scope="row">{day.date}</th><td>{day.completed} 项</td></tr>)}</tbody></table></details>
  </article>;
}

function ComparisonChart({ first, retest, uncertain }: { first: { correct: number; total: number }; retest: { correct: number; total: number }; uncertain: number }) {
  return <article className="an-panel an-comparison-panel">
    <PanelHeading number="02 / PRACTICE & REVIEW" title="从第一次作答，到再次巩固" subtitle="累计有效评分 · 首次练习与复习／复测分别统计" />
    <div className="an-comparison-bars">{[{ label: '首次练习', sample: first, kind: 'first' }, { label: '复习／复测', sample: retest, kind: 'retest' }].map(({ label, sample, kind }) => <div className={`an-rate-row ${kind}`} key={kind}>
      <div><span>{label}</span><strong>{percent(rate(sample))}</strong></div>
      <div className="an-rate-track" role="img" aria-label={`${label}：${sample.correct} / ${sample.total} 题正确${sample.total ? `，正确率 ${rate(sample)}%` : '，暂无有效评分'}`}><span style={{ width: `${rate(sample) ?? 0}%` }} /></div>
      <p><b>{sample.correct}</b> / {sample.total} 题正确{sample.total === 0 && <span> · 暂无有效评分</span>}</p>
    </div>)}</div>
    <p className="an-method-note"><CircleHelp size={14} aria-hidden="true" /><span>正确率按作答样本计算。两组题目与样本量可能不同，不直接代表学习提升。{uncertain > 0 && <>另有 {uncertain} 题评分待确认，未计入正确率。</>}</span></p>
  </article>;
}

function DistributionChart({ distribution, total, onSelect }: { distribution: { state: Performance; count: number }[]; total: number; onSelect: (state: Performance) => void }) {
  const circumference = 2 * Math.PI * 70;
  let offset = 0;
  const label = distribution.map(item => `${performanceLabels[item.state]} ${item.count} 个`).join('，');
  return <article className="an-panel an-distribution-panel">
    <PanelHeading number="03 / KNOWLEDGE LANDSCAPE" title="理解，正在哪个阶段" subtitle="有学习活动的知识点 · 点击分类查看明细" />
    <div className="an-distribution-body"><svg className="an-donut" viewBox="0 0 200 200" role="img" aria-label={total ? `共 ${total} 个知识点：${label}` : '暂无学习活动，尚不能判断知识点表现'}>
      <circle cx="100" cy="100" r="70" fill="none" stroke="#eff1e9" strokeWidth="17" />
      {distribution.map(item => {
        const length = total ? item.count / total * circumference : 0;
        const start = offset; offset += length;
        return length > 0 && <circle key={item.state} cx="100" cy="100" r="70" fill="none" stroke={colors[item.state]} strokeWidth="17" strokeDasharray={`${length} ${circumference - length}`} strokeDashoffset={-start} transform="rotate(-90 100 100)" />;
      })}
      <text x="100" y="100" className="an-donut-value">{count(total)}</text><text x="100" y="123" className="an-donut-label">有学习活动</text>
    </svg><div className="an-distribution-legend">{distribution.map(item => <button type="button" key={item.state} aria-label={`查看${performanceLabels[item.state]}的 ${item.count} 个知识点`} onClick={() => onSelect(item.state)}>
      <i style={{ background: colors[item.state] }} /><span>{performanceLabels[item.state]}</span><strong>{item.count}</strong><small>{total ? Math.round(item.count / total * 100) : 0}%</small><ArrowUpRight size={14} aria-hidden="true" />
    </button>)}</div></div>
    <p className="an-small-note">少于 3 个有效样本记为样本不足；阅读完成与近期稳定分别统计。</p>
  </article>;
}

function TopicSamples({ row }: { row: TopicAnalysis }) {
  return <><span>{row.first.correct}/{row.first.total}<small>{row.first.total ? `${rate(row.first)}% 正确` : '暂无有效评分'}</small></span><span>{row.retest.correct}/{row.retest.total}<small>{row.retest.total ? `${rate(row.retest)}% 正确` : '暂无有效评分'}</small></span></>;
}

export function StudyAnalysis({ analysis, onTopic, busy, onAssociate }: Props) {
  const [moduleId, setModule] = useState(''), [section, setSection] = useState('');
  const [detailsOpen, setDetailsOpen] = useState(false), [range, setRange] = useState<'active' | 'all'>('active');
  const [state, setState] = useState<TopicState | 'all'>('all'), [query, setQuery] = useState('');
  const [sort, setSort] = useState<'priority' | 'recent' | 'chapter'>('priority'), [page, setPage] = useState(1);
  const regionId = useId(), detailId = useId();
  const scoped = scopeAnalysis(analysis, moduleId, section);
  const chapters = [...new Map(analysis.topics.map(row => [row.topic.moduleId, row.topic.chapter])).entries()];
  const sections = [...new Set(analysis.topics.filter(row => !moduleId || row.topic.moduleId === moduleId).map(row => row.topic.section))];
  const rows = filterAnalysisRows(scoped.rows, { range, state, query, sort });
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize)), currentPage = Math.min(page, pageCount);
  const visibleRows = rows.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const stable = scoped.distribution.find(item => item.state === 'stable')!.count, weak = scoped.distribution.find(item => item.state === 'weak')!.count;
  const totalSamples = scoped.first.total + scoped.retest.total;
  const activeChapters = scoped.chapters.filter(chapter => chapter.active > 0);
  const chapterMaximum = Math.max(1, ...activeChapters.map(chapter => chapter.active));
  const unlinked = analysis.unlinked.filter(question => !moduleId || question.moduleId === moduleId);
  const selectChapter = (id: string) => { setModule(id); setSection(''); setPage(1); };
  const openCategory = (category: Performance) => {
    setState(category); setRange('active'); setQuery(''); setPage(1); setDetailsOpen(true);
    requestAnimationFrame(() => document.getElementById(detailId)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' }));
  };
  const actions = (row: TopicAnalysis) => <div className="an-topic-actions" role="group" aria-label={`${row.topic.name}的操作`}><button type="button" aria-label={`学习知识点：${row.topic.name}`} onClick={() => onTopic(row.topic)}>去学习<ArrowUpRight size={13} aria-hidden="true" /></button><ResourceButtons target={{ kind: 'topic', topicId: row.topic.id }} title={row.topic.name} /></div>;
  return <div className="analysis-dashboard" aria-label="学习分析看板">
    <div className="an-toolbar"><div className="an-scope-title"><span className="an-scope-icon"><BarChart3 size={19} aria-hidden="true" /></span><div><strong>学习表现总览</strong><span>累计练习表现 / 近 14 天学习足迹</span></div></div>
      <div className="an-scope-filters"><label>教材章节<select aria-label="个人学习章节筛选" value={moduleId} onChange={event => selectChapter(event.target.value)}><option value="">全部章节</option>{chapters.map(([id, name]) => <option value={id} key={id}>{name}</option>)}</select></label>
        <label>小节<select aria-label="学习分析小节筛选" value={section} onChange={event => { setSection(event.target.value); setPage(1); }}><option value="">全部小节</option>{sections.map(name => <option key={name}>{name}</option>)}</select></label>
        {(moduleId || section) && <button type="button" className="an-reset" onClick={() => { selectChapter(''); }}>重置范围</button>}</div>
    </div>
    <div className="an-metrics">
      {[{ label: '累计有效作答', value: totalSamples, unit: '题', note: '首次练习与复习／复测', icon: <CheckCheck size={19} /> }, { label: '有练习依据', value: scoped.practiced, unit: '知识点', note: `${count(scoped.learned)} 个已学 · 当前范围 ${count(scoped.rows.length)} 个`, icon: <BookOpen size={19} /> }, { label: '近期表现稳定', value: stable, unit: '知识点', note: '有效样本与复测证据共同支持', icon: <TrendingUp size={19} /> }, { label: '需要加强', value: weak, unit: '知识点', note: '有效作答正确率低于 60%', icon: <Target size={19} /> }].map((metric, index) => <article className={`an-metric an-metric-${index}`} key={metric.label}><div><span>{metric.label}</span><i aria-hidden="true">{metric.icon}</i></div><strong>{count(metric.value)}<small>{metric.unit}</small></strong><p>{metric.note}</p></article>)}
    </div>
    <div className="an-grid"><TrendChart trend={scoped.trend} /><ComparisonChart first={scoped.first} retest={scoped.retest} uncertain={scoped.uncertain} /><DistributionChart distribution={scoped.distribution} total={scoped.active.length} onSelect={openCategory} />
      <article className="an-panel an-chapters-panel"><PanelHeading number="04 / CHAPTER PERSPECTIVE" title="把知识，放回教材的脉络" subtitle="活跃章节对比 · 色条长度表示有学习活动的知识点数量" />
        {activeChapters.length ? <div className="an-chapter-list">{activeChapters.map(chapter => <div className="an-chapter-row" key={chapter.id}><div className="an-chapter-row-heading"><button type="button" onClick={() => selectChapter(chapter.id)} aria-label={`筛选章节：${chapter.name}`}>{chapter.name}<ArrowUpRight size={13} aria-hidden="true" /></button><span><b>{chapter.active}</b> / {count(chapter.total)} 个有活动</span></div><div className="an-chapter-track" role="img" aria-label={`${chapter.name}：${chapter.distribution.map(item => `${performanceLabels[item.state]} ${item.count} 个`).join('，')}`}>{chapter.distribution.filter(item => item.count).map(item => <span key={item.state} style={{ width: `${item.count / chapterMaximum * 100}%`, background: colors[item.state] }} />)}</div></div>)}</div> : <div className="an-empty-chart"><BookOpen size={28} aria-hidden="true" /><p>这一范围还没有学习活动</p><span>阅读一个知识点并完成练习后，在这里查看章节表现。</span></div>}
        <div className="an-inline-legend">{performanceStates.map(item => <span key={item}><i style={{ background: colors[item] }} />{performanceLabels[item]}</span>)}</div>
      </article>
    </div>
    <div className="an-coverage-note"><BookOpen size={17} aria-hidden="true" /><p>当前范围 <strong>{count(scoped.rows.length)}</strong> 个知识点，<strong>{count(scoped.active.length)}</strong> 个有学习活动，<strong>{count(scoped.rows.length - scoped.active.length)}</strong> 个尚无活动。图中表现分布聚焦已有活动；尚无活动与样本不足分别展示。</p></div>
    <details id={detailId} className="an-details" open={detailsOpen} onToggle={event => setDetailsOpen(event.currentTarget.open)}>
      <summary aria-controls={regionId}><span className="an-details-icon"><ListFilter size={19} aria-hidden="true" /></span><span><strong>知识点明细</strong><small>展开查看样本、表现与最近练习记录</small></span><span className="an-details-count">{scoped.active.length} 个有学习活动</span><ChevronDown size={18} aria-hidden="true" /></summary>
      {detailsOpen && <div id={regionId} className="an-details-body">
        <div className="an-detail-filters"><label>显示范围<select aria-label="知识点显示范围" value={range} onChange={event => { const next = event.target.value as typeof range; setRange(next); if (next === 'active' && state === 'unseen') setState('all'); setPage(1); }}><option value="active">有学习活动</option><option value="all">全部知识点</option></select></label>
          <label>表现分类<select aria-label="知识点表现筛选" value={state} onChange={event => { const next = event.target.value as typeof state; setState(next); if (next === 'unseen') setRange('all'); setPage(1); }}><option value="all">全部表现</option>{performanceStates.map(item => <option value={item} key={item}>{performanceLabels[item]}</option>)}<option value="unseen">尚无学习活动</option></select></label>
          <label className="an-search">搜索知识点<input type="search" value={query} placeholder="搜索知识点名称或小节" onChange={event => { setQuery(event.target.value); setPage(1); }} /></label>
          <label>排序<select aria-label="知识点排序" value={sort} onChange={event => { setSort(event.target.value as typeof sort); setPage(1); }}><option value="priority">优先巩固</option><option value="recent">最近练习</option><option value="chapter">教材顺序</option></select></label>
        </div>
        <div className="an-results-meta" role="status">共 {count(rows.length)} 个知识点{rows.length > 0 && <> · 显示 {(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, rows.length)}</>}</div>
        {visibleRows.length > 0 ? <><div className="study-table-wrap an-desktop-table"><table className="study-table"><caption className="an-sr-only">筛选后的知识点学习表现明细</caption><thead><tr><th scope="col">知识点</th><th scope="col">首次练习</th><th scope="col">复习／复测</th><th scope="col">表现依据</th><th scope="col">最近练习</th><th scope="col">操作</th></tr></thead><tbody>{visibleRows.map(row => <tr key={row.topic.id}><th scope="row"><strong>{row.topic.name}</strong><small>{row.topic.section} · {row.learned ? '已学' : '待学'}</small></th><td>{row.first.correct}/{row.first.total}<small>{percent(rate(row.first))}</small></td><td>{row.retest.correct}/{row.retest.total}<small>{percent(rate(row.retest))}</small></td><td><span className={`an-status ${topicState(row)}`}>{performanceLabels[topicState(row)]}</span>{(row.uncertain > 0 || row.pending > 0) && <small>{row.uncertain} 待确认 · {row.pending} 作答处理中</small>}</td><td><time>{row.lastDate?.slice(0, 10) || '暂无'}</time></td><td>{actions(row)}</td></tr>)}</tbody></table></div>
          <ul className="an-mobile-topics">{visibleRows.map(row => <li key={row.topic.id}><header><div><h3>{row.topic.name}</h3><p>{row.topic.section} · {row.learned ? '已学' : '待学'}</p></div><span className={`an-status ${topicState(row)}`}>{performanceLabels[topicState(row)]}</span></header><div className="an-mobile-samples"><div className="an-mobile-sample-labels"><span>首次练习</span><span>复习／复测</span></div><div className="an-mobile-sample-values"><TopicSamples row={row} /></div></div><p className="an-mobile-date">最近练习 {row.lastDate?.slice(0, 10) || '暂无'}{row.uncertain > 0 && <> · {row.uncertain} 题待确认</>}{row.pending > 0 && <> · {row.pending} 作答处理中</>}</p>{actions(row)}</li>)}</ul>
          <nav className="an-pagination" aria-label="知识点明细分页"><span>第 {currentPage} / {pageCount} 页 · 每页 {pageSize} 项</span><div><button type="button" aria-label="上一页知识点" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={15} aria-hidden="true" />上一页</button><button type="button" aria-label="下一页知识点" disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)}>下一页<ChevronRight size={15} aria-hidden="true" /></button></div></nav>
        </> : <div className="an-empty-chart"><ListFilter size={25} aria-hidden="true" /><p>没有符合筛选条件的知识点</p><button type="button" onClick={() => { setRange('all'); setState('all'); setQuery(''); setPage(1); }}>查看当前范围全部知识点</button></div>}
        <p className="an-small-note">阅读完成仅代表学习覆盖。近期稳定需至少 3 个有效样本、至少 2 个复测样本且累计正确率不低于 85%。部分正确计入有效样本，按未完全正确处理。</p>
      </div>}
    </details>
    {unlinked.length > 0 && <details className="an-unlinked"><summary>历史未关联题目 · {unlinked.length} 题（关联后纳入对应知识点统计）</summary><div className="an-unlinked-list">{unlinked.slice(0, 50).map(question => <article key={question.questionId}><h3>{question.prompt}</h3><p>原主题：{question.topic}</p><label>关联同章知识点<select disabled={busy} value="" onChange={event => { if (event.target.value) onAssociate(question.questionId, event.target.value); }}><option value="">请选择知识点</option>{analysis.topics.filter(row => row.topic.moduleId === question.moduleId && (!section || row.topic.section === section)).map(row => <option key={row.topic.id} value={row.topic.id}>{row.topic.section} · {row.topic.name}</option>)}</select></label></article>)}</div></details>}
    {!scoped.active.length && <div className="an-onboarding"><BookOpen size={20} aria-hidden="true" /><div><strong>第一份学习记录，从一个知识点开始。</strong><p>完成阅读或练习后，图表会逐步呈现你的学习足迹。</p></div>{scoped.rows[0] && <button type="button" onClick={() => onTopic(scoped.rows[0].topic)}>开始学习<ArrowUpRight size={15} aria-hidden="true" /></button>}</div>}
  </div>;
}
