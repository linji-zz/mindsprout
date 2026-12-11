import { useCallback, useContext, useEffect, useRef, useState, type ComponentType, type FormEvent } from 'react';
import {
  Sprout, BookOpen, ClipboardCheck, CalendarDays,
  ScanSearch, ArrowUp, ArrowUpRight, ChevronRight, Plus, Clock3, Check, X,
  MessageSquare, MessageCircleQuestion, Sparkles, FileText, ChevronDown, RotateCcw, LoaderCircle,
  Bookmark, Target, CheckCircle2, ArrowRight, Menu, AlertCircle, Network, Home, Search, Settings, LogOut, Trophy,
} from 'lucide-react';
import { modeLabels, skillLabels, modes, type Answer, type CourseInfo, type CourseCatalog, type Feedback, type LearningSession,
  type LearningEvent, type Mode, type PublicQuiz, type SessionDetail, type Source, type Trace } from '../shared/types';
import { api, ApiError, streamLearning } from './api';
import { CollectionsProvider } from './CollectionsContext';
import { CollectionHub } from './CollectionHub';
import { CollectionHome } from './CollectionHome';
import './collections.css';
import { LearningActivity, LiveAnswer, type LiveRun } from './LearningActivity';
import { ThinkingContext, ThinkingPanel, useThinking } from './Thinking';
import { applyThinkingProgress, finishThinking } from '../shared/thinking';
import { SpeechButton, SpeechContext, SettingsPanel, useSpeech } from './Speech';
import { RevealContext, RevealText } from './RevealText';
import { ImportPanel } from './ImportPanel';
import { EvidenceDialog } from './EvidenceDialog';
import { KnowledgeGraphPanel } from './KnowledgeGraphPanel';
import { Workbench } from './Workbench';
import { BrandMark } from './NutritionArt';
import { ChapterArt } from './ChapterArt';
import { ThemeSwitcher } from './Theme';
import { ChapterNavigator } from './ChapterNavigator';
import { LearningRecords, type RecordChange } from './LearningRecords';
import { ContentReviewDashboard } from './ContentReviewPanel';
import { AssistantWidget } from './AssistantWidget';
import { availableAssistantDestinations, type AssistantDestination } from '../shared/assistant-guide';
import type { Workbench as BookData } from '../shared/workbench';
import './workbench.css';
import type { KnowledgeGraph } from '../shared/knowledge-graph';
import './knowledge-graph.css';
import { scopedStorage, useAccount } from './AccountContext';
import { AccountPanel, AdminUsers } from './AccountPanel';
import { StudyWorkspace } from './StudyWorkspace';
import { ResourceButtons, ResourceEditor, type ResourceDraft, studyChanged } from './StudyResources';
import type { StudyDashboard, StudyTopic, StudyTask, StudyResource } from '../shared/study';
import { dueRevisionCount } from './revision-model';
import './learning-typography.css';
import { InquiryProgress, InquiryView } from './InquiryView';
import { SocraticWorkspace } from './SocraticWorkspace';
import type { ExplorationGraph } from '../shared/exploration';

type Icon = ComponentType<{ size?: number; strokeWidth?: number; className?: string }>;
const icons: Record<Mode, Icon> = { 'course-qa': MessageSquare, 'step-by-step': FileText, 'key-points': Bookmark, 'self-test': ClipboardCheck, 'error-diagnosis': Target, socratic: MessageCircleQuestion };
const descriptions: Record<Mode, string> = { 'course-qa': '把疑问问明白', 'step-by-step': '一步一步理解', 'key-points': '搭建知识结构', 'self-test': '检验学得怎么样', 'error-diagnosis': '找到下一步方向', socratic: '循着追问，自己想明白' };
const starters: Record<Mode, string> = {
  'course-qa': '蛋白质有哪些核心概念？请依据教材解释。',
  'step-by-step': '请一步一步讲解蛋白质，从基本概念开始。',
  'key-points': '帮我梳理蛋白质这一节的重点和易混点。',
  'self-test': '请围绕蛋白质出5道自测题。',
  'error-diagnosis': '请根据我已提交的作答，分析可能的错因并给出复习建议。',
  socratic: '请围绕蛋白质开启启思对话，每次只问一个问题，引导我自己理解。',
};
const stamp = (time: string) => new Date(time).toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' });

function SourceButton({ source, onOpen }: { source: Source; onOpen: (s: Source) => void }) {
  return <button className="source-chip" onClick={() => onOpen(source)} title="查看教材原文"><BookOpen size={12} />书内 {source.printedPage} 页<span>· {source.section}</span><ArrowUpRight size={12} /></button>;
}
function ContentBlocks({ blocks, sources, onOpen }: { blocks: Answer['blocks']; sources: Source[]; onOpen: (s: Source) => void }) {
  return <>{blocks.map((block, index) => <section className="answer-block" key={index}>
    <h4><RevealText>{block.heading}</RevealText></h4><RevealText markdown>{block.text}</RevealText>
    <div className="sources">{block.citations.map((ref, i) => {
      const source = sources.find(s => s.sourceId === ref.sourceId && s.quote === ref.quote);
      return source ? <SourceButton source={source} onOpen={onOpen} key={i} /> : null;
    })}</div>
  </section>)}</>;
}
function FeedbackView({ questionId, feedback, sources, expected, explanation, onOpen, onReview, trace }: { questionId: string; feedback: Feedback; sources: Source[]; expected?: string; explanation?: string; onOpen: (s: Source) => void; onReview: () => void; trace?: Trace }) {
  const label = { correct: '本题回答正确', partial: '已理解一部分，继续完善', incorrect: '一起看看这道题', uncertain: '需要进一步确认思路' }[feedback.verdict];
  return <div className={`feedback ${feedback.verdict}`}>
    <div className="feedback-heading"><CheckCircle2 size={19} /><strong>{label}</strong><span>{Math.round(feedback.score * 100)} / 100</span></div>
    {trace?.steps && <LearningActivity steps={trace.steps} startedAt={0} durationMs={trace.durationMs}/>}
    <ThinkingPanel thinking={trace?.thinking}/>
    {expected && <div className="expected"><span>参考答案</span><p><RevealText>{expected}</RevealText></p></div>}
    {explanation && <p className="muted"><RevealText>{explanation}</RevealText></p>}
    <ContentBlocks blocks={feedback.blocks} sources={sources} onOpen={onOpen} />
    {feedback.possibleCause && <p><b>可能原因：</b><RevealText>{feedback.possibleCause}</RevealText></p>}
    {feedback.followUp && <p><b>想一想：</b><RevealText>{feedback.followUp}</RevealText></p>}
    {feedback.nextPractice && <p><b>接下来：</b><RevealText>{feedback.nextPractice}</RevealText></p>}
    <SpeechButton target={{ kind: 'feedback', id: questionId }}/>
    <button className="text-button" onClick={onReview}>针对这个知识点继续学习 <ArrowRight size={14} /></button>
  </div>;
}
function QuizCard({ quiz, sessionId, busy, onSubmit, onOpen, onReview, freshQuestion }: { quiz: PublicQuiz; sessionId: string; busy: boolean; onSubmit: (id: string, answer: string) => Promise<void>; onOpen: (s: Source) => void; onReview: (topic: string) => void; freshQuestion?: string }) {
  const done = quiz.questions.filter(q => q.status === 'graded').length;
  const [position, setPosition] = useState(() => {
    const pending = quiz.questions.findIndex(question => question.status !== 'graded');
    return pending < 0 ? quiz.questions.length - 1 : pending;
  });
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const question = quiz.questions[position];
  const answer = question.submittedAnswer ?? drafts[question.id] ?? '';
  const current = quiz.questions.findIndex(q => q.status !== 'graded');
  const canSubmit = question.status !== 'graded' && position === current;
  const speech = useContext(SpeechContext);
  function selectQuestion(next: number) {
    const target = speech?.state.target;
    if (next !== position && target?.kind === 'feedback' && target.id === question.id) speech?.player.stop();
    setPosition(next);
  }
  return <div className="quiz-card">
    <div className="quiz-eyebrow"><ClipboardCheck size={16} />依据教材生成的自测<span>{done} / {quiz.questions.length} 已完成</span></div>
    <h3><RevealText>{quiz.title}</RevealText></h3>
    <div className="quiz-progress">{quiz.questions.map((q, i) => <button key={q.id} aria-label={`第${i + 1}题`} aria-current={i === position ? 'step' : undefined} className={`${i === position ? 'current' : ''} ${q.status === 'graded' ? 'done' : ''}`} onClick={() => selectQuestion(i)}>{q.status === 'graded' ? <Check size={14} /> : i + 1}</button>)}</div>
    <div className="question-body" key={question.id}>
    <div className="question-meta"><span>{question.type === 'single' ? '单选题' : '简答题'}</span><span>{question.topic}</span><span>第 {position + 1} 题</span></div>
    <h4 className="question-prompt"><RevealText>{question.prompt}</RevealText></h4><ResourceButtons target={{kind:'question',sessionId,itemId:question.id}} title={question.prompt}/>
    {question.type === 'single' ? <div className="options">{Object.entries(question.options || {}).map(([key, value]) => <button key={key} className={`option ${answer === key ? 'selected' : ''}`} disabled={busy || !!question.submittedAnswer || !canSubmit} onClick={() => setDrafts({ ...drafts, [question.id]: key })}><span>{key}</span>{value}{answer === key && <Check size={17} />}</button>)}</div>
      : <textarea className="short-answer" aria-label="简答题回答" placeholder="用自己的话说明思路……" value={answer} maxLength={4000} disabled={busy || !!question.submittedAnswer || !canSubmit} onChange={e => setDrafts({ ...drafts, [question.id]: e.target.value })} />}
    {question.status === 'failed' && <p className="inline-note"><AlertCircle size={15} />原始作答已保存，评分未完成。可以重试评分。</p>}
    {question.status === 'failed' && <ThinkingPanel thinking={question.trace?.thinking}/>}
    {question.status === 'grading' && <p className="inline-note"><LoaderCircle className="spin" size={15} />作答已保存，正在核对教材并生成反馈……</p>}
    {canSubmit && <div className="quiz-action"><span>提交后查看答案与教材解析</span><button className="primary" disabled={busy || !answer.trim()} onClick={() => void onSubmit(question.id, answer)}>{busy ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />}{question.status === 'failed' ? '重试评分' : '提交本题'}</button></div>}
    {!canSubmit && question.status !== 'graded' && <p className="muted">请先完成前面的题目，再提交本题。</p>}
    {question.feedback && <RevealContext.Provider value={freshQuestion === question.id}><FeedbackView questionId={question.id} feedback={question.feedback} sources={question.sources || []} expected={question.expectedAnswer} explanation={question.explanation} onOpen={onOpen} onReview={() => onReview(question.topic)} trace={question.trace}/></RevealContext.Provider>}
    {question.status === 'graded' && position < quiz.questions.length - 1 && <button className="primary next-question" onClick={() => selectQuestion(position + 1)}>下一题 <ArrowRight size={15} /></button>}
    {done === quiz.questions.length && <div className="quiz-complete"><CheckCircle2 size={19} /><div><strong>本轮自测已完成</strong><p>记录已保存，可以回顾每题反馈，或开始新一轮练习。</p></div></div>}
    </div>
  </div>;
}
function LearningApp({ onLogout }: { onLogout?: () => Promise<void> } = {}) {
  const { user } = useAccount();
  const localStorage = scopedStorage(user?.id || 'local');
  const admin = user?.role === 'admin';
  const [accountOpen, setAccountOpen] = useState(false), [usersOpen, setUsersOpen] = useState(false);
  const [textbook, setCourse] = useState<CourseInfo>();
  const [moduleId, setModuleId] = useState(() => localStorage.getItem('zhiyang-view') === 'graph' ? localStorage.getItem('zhiyang-graph-module') || 'chapter-01' : 'chapter-01');
  const [bookData, setBookData] = useState<BookData>();
  const [selectedSection, setSelectedSection] = useState('');
  const [focusPage, setFocusPage] = useState<number>();
  const [catalog, setCatalog] = useState<CourseCatalog>();
  const currentModule = textbook?.modules?.find(m => m.id === moduleId) || textbook?.module;
  const course = textbook && currentModule ? { ...textbook, module: currentModule,
    issues: (textbook.allIssues || textbook.issues).filter(i => i.pdfPage >= currentModule.pdfPages[0] && i.pdfPage <= currentModule.pdfPages[1]) } : undefined;
  const [sessions, setSessions] = useState<LearningSession[]>([]);
  const [revisionDue, setRevisionDue] = useState<number>();
  const [detail, setDetail] = useState<SessionDetail>();
  const [topic, setTopic] = useState('全章');
  const [mode, setMode] = useState<Mode | 'auto'>('auto');
  const [input, setInput] = useState('');
  const [bookQuery, setBookQuery] = useState('');
  const [searchDraft, setSearchDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  type View = 'overview' | 'learn' | 'socratic' | 'records' | 'imports' | 'graph' | 'reviews' | 'daily' | 'revision' | 'notebook' | 'analysis' | 'collections';
  const [explorationId, setExplorationId] = useState<string | undefined>(() => localStorage.getItem('zhiyang-exploration') || undefined);
  const [view, setView] = useState<View>(() => {
    const saved = localStorage.getItem('zhiyang-view');
    if (!saved && localStorage.getItem('zhiyang-session')) return 'learn';
    if (saved === 'wrong') return 'revision';
    return saved && ['overview', 'learn', 'socratic', 'records', 'graph', 'daily', 'revision', 'notebook', 'analysis', 'collections', ...(admin ? ['imports', 'reviews'] : [])].includes(saved) ? saved as View : 'overview';
  });
  const [source, setSource] = useState<Source>();
  const [graphSource, setGraphSource] = useState<{ source: Source; graph: KnowledgeGraph }>();
  const [mobileMenu, setMobileMenu] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [studyTopics, setStudyTopics] = useState<StudyTopic[]>([]);
  const [studyTask, setStudyTask] = useState<StudyTask>();
  const [resourceDraft, setResourceDraft] = useState<ResourceDraft>();
  useEffect(() => { const edit = (event: Event) => setResourceDraft((event as CustomEvent<ResourceDraft>).detail); window.addEventListener('mindsprout-resource-edit', edit); return () => window.removeEventListener('mindsprout-resource-edit', edit); }, []);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  const [health, setHealth] = useState<{ keyConfigured: boolean }>();
  const [run, setRun] = useState<LiveRun>();
  const [freshMessages, setFreshMessages] = useState<string[]>([]);
  const [freshQuestion, setFreshQuestion] = useState<string>();
  const [awayFromBottom, setAwayFromBottom] = useState(false);
  const speech = useSpeech();
  const thinking = useThinking();
  useEffect(() => { if (view !== 'learn' && view !== 'socratic') speech.player.stop(); }, [view, speech.player]);
  const following = useRef(true);
  const requestController = useRef<AbortController | null>(null);
  const textarea = useRef<HTMLTextAreaElement>(null), bottom = useRef<HTMLDivElement>(null);
  const closeSource = useCallback(() => setSource(undefined), []);
  const closeGraphSource = useCallback(() => setGraphSource(undefined), []);

  useEffect(() => () => requestController.current?.abort(), []);
  function onProgress(event: LearningEvent) {
    setRun(current => {
      if (!current) return current;
      if (event.type === 'thinking' || event.type === 'thinking-status') return { ...current, thinking: applyThinkingProgress(current.thinking, event) };
      if (event.type === 'step') return { ...current, steps: [...current.steps.filter(s => s.id !== event.step.id), event.step].sort((a, b) => a.startedAt - b.startedAt) };
      if (event.type === 'draft') return { ...current, phase: 'generating', draft: event.answer };
      if (event.type === 'reset') return { ...current, phase: event.reason, draft: undefined };
      if (event.type === 'verifying') return { ...current, phase: 'verifying' };
      if (event.type === 'complete') return { ...current, phase: 'completed', draft: undefined, steps: event.trace?.steps ?? current.steps, thinking: event.trace?.thinking ?? (current.thinking && finishThinking(current.thinking, 'completed')) };
      if (event.type === 'error') return { ...current, phase: 'failed', draft: undefined, thinking: current.thinking && finishThinking(current.thinking, event.code === 'CANCELLED' ? 'stopped' : 'failed'), steps: current.steps.map(s => s.status === 'running' ? { ...s, status: 'failed', durationMs: Date.now() - s.startedAt } : s) };
      return current;
    });
  }
  function failRun() {
    onProgress({ type: 'error', code: requestController.current?.signal.aborted ? 'CANCELLED' : 'CONNECTION', message: '' });
  }

  const refreshRevisionCount = useCallback(async () => {
    const dashboard = await api<StudyDashboard>('/api/study/dashboard');
    setRevisionDue(dueRevisionCount(dashboard));
  }, []);
  useEffect(() => {
    const listener = () => void refreshRevisionCount().catch(() => setRevisionDue(undefined));
    window.addEventListener('mindsprout-study-changed', listener);
    window.addEventListener('focus', listener);
    return () => { window.removeEventListener('mindsprout-study-changed', listener); window.removeEventListener('focus', listener); };
  }, [refreshRevisionCount]);
  async function refresh() {
    studyChanged();
    await Promise.all([
      api<{ sessions: LearningSession[] }>('/api/dashboard').then(data => setSessions(data.sessions)),
      api<BookData>('/api/workbench').then(setBookData),
      refreshRevisionCount().catch(() => setRevisionDue(undefined)),
    ]);
  }
  async function recordsChanged(change: RecordChange) {
    if (change.renamed) {
      const renamed = change.renamed;
      setSessions(current => current.map(session => session.id === renamed.id ? { ...session, ...renamed } : session));
      setDetail(current => current?.session.id === renamed.id ? { ...current, session: renamed } : current);
    }
    if (change.deletedIds) {
      const ids = new Set(change.deletedIds);
      setSessions(current => current.filter(session => !ids.has(session.id)));
      if (ids.has(localStorage.getItem('zhiyang-session') || '')) localStorage.removeItem('zhiyang-session');
      if (detail && ids.has(detail.session.id)) {
        speech.player.stop(); setDetail(undefined); setRun(undefined); setInput(''); setFreshMessages([]); setFreshQuestion(undefined);
      }
    }
    // The mutation has committed; a refresh failure must not offer to repeat deletion.
    await refresh().catch(cause => setError(`记录已更新，但统计刷新失败：${cause.message}`));
  }
  const refreshCatalog = useCallback(async () => {
    await Promise.all([
      api<CourseCatalog>('/api/catalog').then(setCatalog),
      api<CourseInfo>('/api/course').then(book => {
        setCourse(book);
        setModuleId(current => book.modules?.some(m => m.id === current) ? current : book.modules?.[0]?.id || book.module.id);
      }),
    ]);
  }, []);
  async function loadSession(id: string, restoring = false) {
    if (busy) return;
    speech.player.stop();
    try { const data = await api<SessionDetail>(`/api/sessions/${id}`);
      if (restoring && (!['learn','socratic'].includes(localStorage.getItem('zhiyang-view') || '') || localStorage.getItem('zhiyang-session') !== id)) return;
      const destination = data.explorations?.length || data.session.mode === 'socratic' ? 'socratic' : 'learn';
      following.current = true; setRun(undefined); setFreshMessages([]); setFreshQuestion(undefined); setDetail(data); setModuleId(data.session.moduleId || 'food-nutrients'); setSelectedSection(data.session.section || ''); setFocusPage(undefined); setTopic(data.session.topic); setMode(destination === 'socratic' ? 'socratic' : 'auto'); setView(destination); setError(''); localStorage.setItem('zhiyang-view', destination); localStorage.setItem('zhiyang-session', id); setMobileMenu(false); }
    catch (e) {
      if (restoring && (!['learn','socratic'].includes(localStorage.getItem('zhiyang-view') || '') || localStorage.getItem('zhiyang-session') !== id)) return;
      if (e instanceof ApiError && e.status === 404) {
        if (localStorage.getItem('zhiyang-session') === id) localStorage.removeItem('zhiyang-session');
        setDetail(current => current?.session.id === id ? undefined : current);
        setView('records'); localStorage.setItem('zhiyang-view', 'records');
        void refresh().catch(() => {});
      }
      setError((e as Error).message);
    }
  }
  useEffect(() => {
    const savedView = localStorage.getItem('zhiyang-view');
    if (savedView === 'wrong') localStorage.setItem('zhiyang-view', 'revision');
    const saved = localStorage.getItem('zhiyang-session');
    if (saved && !savedView) localStorage.setItem('zhiyang-view', 'learn');
    const work = [api<StudyTopic[]>('/api/study/topics').then(setStudyTopics), refreshCatalog(), api<{ keyConfigured: boolean }>('/api/health').then(setHealth), refresh()];
    if (saved && (!savedView || savedView === 'learn' || savedView === 'socratic')) work.push(loadSession(saved, true));
    for (const request of work) void request.catch(e => setError(e.message));
  }, []);
  const importing = catalog?.jobs.some(j => !['completed', 'failed'].includes(j.status));
  useEffect(() => {
    if (view !== 'imports' && !importing) return;
    const timer = window.setInterval(() => { void refreshCatalog().catch(e => setError(e.message)); }, 2000);
    return () => clearInterval(timer);
  }, [view, importing, refreshCatalog]);
  useEffect(() => {
    const scroll = () => {
      const distance = document.documentElement.scrollHeight - window.scrollY - window.innerHeight;
      following.current = distance < 180;
      setAwayFromBottom(!following.current);
    };
    window.addEventListener('scroll', scroll, { passive: true });
    return () => window.removeEventListener('scroll', scroll);
  }, []);
  useEffect(() => {
    const main = document.getElementById('main-content');
    if (!main || view !== 'learn') return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { if (following.current && detail?.messages.length) bottom.current?.scrollIntoView({ behavior: 'auto', block: 'end' }); });
    });
    observer.observe(main);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [view, detail?.session.id, detail?.messages.length, topic]);
  // Recover submitted work after a refresh while the server is still grading.
  const grading = detail?.quizzes.some(q => q.questions.some(question => question.status === 'grading'));
  useEffect(() => {
    if (!grading || busy || !detail) return;
    const timer = window.setInterval(() => { void api<SessionDetail>(`/api/sessions/${detail.session.id}`).then(setDetail).catch(() => {}); }, 2500);
    return () => clearInterval(timer);
  }, [grading, busy, detail?.session.id]);
  function newSession(newTopic = topic, sectionOverride?: string, chapterId = moduleId, pdfPage?: number) {
    if (busy) return;
    speech.player.stop();
    setRun(undefined); setFreshMessages([]); setFreshQuestion(undefined); following.current = true;
    setStudyTask(undefined); setDetail(undefined); setTopic(newTopic); setInput(''); setError(''); setMode('auto'); setView('learn'); setMobileMenu(false); localStorage.removeItem('zhiyang-session');
    const module = textbook?.modules?.find(m => m.id === chapterId);
    const section = sectionOverride ?? (module?.sections.includes(newTopic) ? newTopic : module?.topics?.find(t => t.names.includes(newTopic))?.section || '');
    setModuleId(chapterId); setSelectedSection(section); setFocusPage(pdfPage);
    void api('/api/workbench/visits', { moduleId: chapterId, section, topic: newTopic }).then(refresh).catch(e => setError(e.message));
    localStorage.setItem('zhiyang-view', 'learn');
  }
  function selectChapter(id: string) {
    if (busy) return;
    const module = textbook?.modules?.find(m => m.id === id);
    if (!module) return;
    if (view === 'socratic') newExploration(id, '全章', '');
    else newSession('全章', '', id);
  }
  function openGraph(id = moduleId) {
    if (busy) return;
    if (id !== moduleId) selectChapter(id);
    setView('graph'); setMobileMenu(false); setError('');
    localStorage.setItem('zhiyang-view', 'graph'); localStorage.setItem('zhiyang-graph-module', id);
  }
  async function send(event?: FormEvent, override?: string, forcedMode?: Mode) {
    event?.preventDefault(); const message = (override || input).trim();
    if (!message || busy || requestController.current) return;
    speech.player.stop();
    const controller = new AbortController(); requestController.current = controller;
    following.current = true;
    setRun({ phase: 'connecting', steps: [], startedAt: Date.now() });
    const destination = forcedMode === 'socratic' || mode === 'socratic' ? 'socratic' : 'learn';
    setBusy(true); setError(''); setView(destination); localStorage.setItem('zhiyang-view',destination); let id = detail?.session.id;
    try {
      if (!id) {
        const created = await api<SessionDetail>('/api/sessions', { topic, moduleId, section: selectedSection || (course?.module.sections.includes(topic) ? topic : undefined), mode: forcedMode || (mode === 'auto' ? 'course-qa' : mode) });
        id = created.session.id; setDetail(created); localStorage.setItem('zhiyang-session', id);
      }
      setInput('');
      setDetail(current => current ? { ...current, messages: [...current.messages, { id: 'optimistic', role: 'user', text: message, mode: forcedMode || (mode === 'auto' ? 'course-qa' : mode), createdAt: new Date().toISOString() }] } : current);
      const response = await streamLearning(`/api/sessions/${id}/messages`, { message, mode: forcedMode || mode, thinking: thinking.enabled }, onProgress, controller.signal);
      setFreshMessages(response.detail.messages.filter(m => m.role === 'assistant' && (m.quizId || m.mode === 'self-test')).slice(-1).map(m => m.id));
      setDetail(response.detail); setRun(undefined); void refresh().catch(() => {});
      if (response.detail.session.mode === 'socratic') { setMode('socratic'); setView('socratic'); localStorage.setItem('zhiyang-view','socratic'); }
      const spoken = response.detail.messages.at(-1);
      if ((spoken?.answer || spoken?.inquiry) && !spoken.error) speech.autoPlay({ sessionId: response.detail.session.id, kind: 'message', id: spoken.id });
    } catch (e) { failRun(); setError(controller.signal.aborted ? '已停止本次生成，学习记录已保留。' : (e as Error).message); setInput(message);
      if (id) await api<SessionDetail>(`/api/sessions/${id}`).then(data => {
        setDetail(data);
        const last = data.messages.at(-1);
        if (last?.error && last.id !== detail?.messages.at(-1)?.id && last.trace) setRun(undefined);
      }).catch(() => {});
      return false;
    }
    finally { requestController.current = null; setBusy(false); }
  }
  async function submit(id: string, answer: string) {
    if (busy || requestController.current) return;
    speech.player.stop();
    const controller = new AbortController(); requestController.current = controller;
    setFreshQuestion(undefined); setRun({ phase: 'connecting', steps: [], startedAt: Date.now() });
    setBusy(true); setError('');
    try { const response = await streamLearning(`/api/questions/${id}/answer`, { answer, thinking: thinking.enabled }, onProgress, controller.signal); setFreshQuestion(id); setDetail(response.detail); setRun(undefined); void refresh().catch(() => {});
      if (response.detail.quizzes.some(q => q.questions.some(question => question.id === id && question.status === 'graded' && question.feedback))) speech.autoPlay({ sessionId: response.detail.session.id, kind: 'feedback', id }); }
    catch (e) { failRun(); setError(controller.signal.aborted ? '已停止评分，原始作答已保留，可重试评分。' : (e as Error).message);
      if (detail) await api<SessionDetail>(`/api/sessions/${detail.session.id}`).then(data => {
        setDetail(data);
        if (data.quizzes.some(quiz => quiz.questions.some(question => question.id === id && question.status === 'failed' && question.trace))) setRun(undefined);
      }).catch(() => {});
    }
    finally { requestController.current = null; setBusy(false); }
  }
  async function changeView(next: typeof view, search = '') {
    if (busy) return;
    if (!admin && (next === 'reviews' || next === 'imports')) return;
    if (next === 'graph') { openGraph(); return; }
    if (next === 'socratic') {
      if (!detail?.explorations?.length && detail?.session.mode !== 'socratic') newExploration();
      else setMode('socratic');
    }
    if (next === 'learn' && (mode === 'socratic' || detail?.explorations?.length)) newSession();
    if (next === 'overview') { setBookQuery(search); setSearchDraft(search); }
    localStorage.setItem('zhiyang-view', next);
    setView(next); setMobileMenu(false);
    try { await Promise.all([refresh(), refreshCatalog()]); } catch (e) { setError((e as Error).message); }
  }
  function chooseExploration(id: string) { setExplorationId(id); localStorage.setItem('zhiyang-exploration',id); }
  function newExploration(chapterId = moduleId, nextTopic = topic, section = selectedSection) {
    if (busy) return;
    newSession(nextTopic, section, chapterId);
    setMode('socratic'); setView('socratic'); setExplorationId(undefined); localStorage.removeItem('zhiyang-exploration');
    localStorage.setItem('zhiyang-view','socratic');
  }
  async function navigateFromAssistant(target: AssistantDestination): Promise<boolean> {
    if (busy || !availableAssistantDestinations(user?.role).some(item => item.id === target)) return false;
    if (target === 'settings') setSettingsOpen(true);
    else if (target === 'account') setAccountOpen(true);
    else if (target === 'users') { setUsersOpen(true); setMobileMenu(false); }
    else if (target === 'textbook') { if (!course) return false; openTextbook(); }
    else if (target === 'search') {
      await changeView('overview');
      requestAnimationFrame(() => document.querySelector<HTMLInputElement>('input[aria-label="全书搜索"]')?.focus());
    } else await changeView(target);
    return true;
  }
  function selectMode(next: Mode) {
    setMode(next); setView('learn');
    setInput(starters[next].replaceAll('蛋白质', topic === '全章' ? '本章' : topic));
    textarea.current?.focus();
  }
  function review(reviewTopic: string) {
    setMode('step-by-step'); setInput(`请根据刚才的作答，逐步讲解${reviewTopic}，先从需要复习的知识点开始。`); textarea.current?.focus();
  }
  function openTextbook() {
    if (!course) return;
    const module = course.module, page = focusPage || bookData?.chapters.find(c => c.module.id === module.id)?.sections.find(s => s.name === (selectedSection || topic))?.pdfPage || module.pdfPages[0];
    setSource({ sourceId: '', quote: module.summary || `本章包括${module.sections.join('、')}。具体教学结论请查看对应原文摘录。`, title: course.title, edition: course.edition, section: `${module.chapter} ${module.title}`, pdfPage: page, printedPage: String(page - 20) });
  }
  const messages = detail?.messages || [];
  const currentSources = [...messages].reverse().find(m => m.sources?.length)?.sources || [];
  const activeSection = selectedSection || (course?.module.sections.includes(topic) ? topic : '');
  const sectionIndex = course?.module.sections.indexOf(activeSection) ?? -1;
  const chapterLabel = (id: string) => { const module = textbook?.modules?.find(m => m.id === id); return module ? `${module.chapter} ${module.title}` : '原有章节'; };
  const chapterCoverage = bookData?.chapters.find(c => c.module.id === moduleId);
  const visitedSections = chapterCoverage?.sections.filter(s => s.viewed > 0).length || 0;
  const sectionCount = course?.module.sections.length || 0;
  const chapterNumber = Math.max(1, (textbook?.modules?.findIndex(m => m.id === moduleId) ?? 0) + 1);
  const latestSession = sessions.find(s => s.moduleId === moduleId && !s.inquiry && s.mode !== 'socratic');
  const viewNames = { overview: '全书总览', learn: course?.module.title || '开始学习', socratic: '启思对话', records: '学习记录', graph: '知识图谱', reviews: '图表与公式复核', imports: '教材导入', daily: '学习计划', revision: '复习中心', notebook: '笔记与收藏', analysis: '学习分析', collections: '成就与收藏' };
  const revisionChapters = (textbook?.modules || (currentModule ? [currentModule] : [])).map(module => ({ id: module.id, label: `${module.chapter} ${module.title}` }));
  function startSelfTest(chapterId: string) {
    if (busy || !revisionChapters.some(chapter => chapter.id === chapterId)) return;
    newSession('全章', '', chapterId);
    setMode('self-test'); setInput(`请围绕${chapterLabel(chapterId)}出5道自测题。`);
  }
  const currentStudyTopic = studyTopics.find(t => t.moduleId === moduleId && t.name === topic && (!selectedSection || t.section === selectedSection));
  function openStudyTopic(item: StudyTopic, task?: StudyTask, read = false) {
    newSession(item.name, item.section, item.moduleId, item.page); setStudyTask(task);
    if (read && textbook) setSource({ sourceId:'',quote:`${item.section} · ${item.name}`,title:textbook.title,edition:textbook.edition,section:item.section,pdfPage:item.page,printedPage:String(item.page-20) });
  }
  function openStudyResource(resource: StudyResource) {
    const target = resource.target;
    if (target.kind === 'topic') { const item = studyTopics.find(t => t.id === target.topicId); if (item) openStudyTopic(item); }
    else if (target.sessionId) void loadSession(target.sessionId);
    else if (target.page && textbook) {
      if (target.versionId && target.versionKind === 'graph') { void api<import('../shared/types').ChapterReading>(`/api/knowledge-graphs/versions/${target.versionId}/reading`).then(reading => { setGraphSource({source: target.source || {sourceId:'',quote:resource.body,title:textbook.title,edition:textbook.edition,section:reading.module.title,pdfPage:target.page!,printedPage:String(target.page!-20)},graph:{id:target.versionId!,module:reading.module} as KnowledgeGraph}); }).catch(e=>setError(e.message)); }
      else setSource(target.source || {sourceId:'',quote:resource.body,title:textbook.title,edition:textbook.edition,section:resource.title,pdfPage:target.page,printedPage:String(target.page-20),reviewVersionId:target.versionKind==='review'?target.versionId:undefined});
    }
  }
  async function finishStudyTask() {
    if (!studyTask) return;
    try { await api(`/api/study/tasks/${studyTask.id}`, {status:'done'}); setStudyTask(undefined); studyChanged(); await changeView('daily'); } catch(e) { setError((e as Error).message); }
  }
  function continueLearning() {
    if (latestSession && (!activeSection || latestSession.section === activeSection || latestSession.topic === topic)) void loadSession(latestSession.id);
    else selectMode('step-by-step');
  }

  function renderConversation(graph?: ExplorationGraph) {
    const start = graph ? Math.max(0, messages.findIndex(m => m.id === graph.id) - 1) : 0;
    const index = detail?.explorations?.findIndex(g => g.id === graph?.id) ?? -1;
    const next = graph && index >= 0 ? detail?.explorations?.[index + 1] : undefined;
    const end = next ? Math.max(start, messages.findIndex(m => m.id === next.id) - 1) : messages.length;
    const shown = messages.slice(start, end);
    return <div className="messages">{shown.map(message => <div key={message.id} className={`message ${message.role}`}>
              {message.role === 'assistant' && <div className="assistant-label"><span><Sprout size={16} /></span>知芽 <small>{modeLabels[message.mode]}</small>{message.sources?.length ? <em><Check size={11} />附教材依据</em> : null}</div>}
              {message.role === 'assistant' && message.trace && <LearningActivity steps={message.trace.steps || [{ id: 'skill', kind: 'skill', name: skillLabels[message.trace.skill], status: 'completed', startedAt: 0, durationMs: message.trace.durationMs }]} phase={message.error ? 'failed' : 'completed'} startedAt={0} durationMs={message.trace.durationMs}/>}
              {message.role === 'assistant' && message.mode !== 'socratic' && <ThinkingPanel thinking={message.trace?.thinking}/>}
              <RevealContext.Provider value={freshMessages.includes(message.id)}>
              {message.role === 'user' ? <div className="user-bubble">{message.text}</div> : message.error ? <div className="message-error"><AlertCircle size={16} />{message.text}</div> : message.graphTask ? <div className="graph-chat-task"><p>{message.text}</p><button className="primary" onClick={() => openGraph(message.graphTask!.moduleId)}><Network size={16}/>查看章节图谱与进度</button></div> : message.quizId ? <QuizCard sessionId={detail!.session.id} quiz={detail!.quizzes.find(q => q.id === message.quizId)!} busy={busy || !!grading} onSubmit={submit} onOpen={setSource} onReview={review} freshQuestion={freshQuestion}/> : message.inquiry ? <InquiryView inquiry={message.inquiry} sources={message.sources || []} onOpen={setSource}/> : message.answer ? <div className="answer-content"><h3><RevealText>{message.answer.title}</RevealText></h3><ContentBlocks blocks={message.answer.blocks} sources={message.sources || []} onOpen={setSource} />{message.answer.notice && <p className="answer-notice"><RevealText>{message.answer.notice}</RevealText></p>}{message.answer.checkQuestion && <div className="check-question"><MessageSquare size={17}/><div><strong>确认一下你的理解</strong><p><RevealText>{message.answer.checkQuestion}</RevealText></p></div></div>}</div> : <p>{message.text}</p>}
              </RevealContext.Provider>
              {message.role === 'assistant' && !message.error && detail && <ResourceButtons target={{kind:'message',sessionId:detail.session.id,itemId:message.id}} title={message.answer?.title || message.text.slice(0,100)} body={message.text}/>}
              {message.role === 'assistant' && (message.answer || message.inquiry) && !message.error && !message.quizId && !message.graphTask && <SpeechButton target={{ kind: 'message', id: message.id }}/>} 
            </div>)}</div>;
  }

  return <ThinkingContext.Provider value={thinking}><SpeechContext.Provider value={{ ...speech, sessionId: detail?.session.id }}><div className="app-shell">
    {mobileMenu && <button className="sidebar-scrim" aria-label="关闭导航" onClick={() => setMobileMenu(false)} />}
    <aside className={`sidebar ${mobileMenu ? 'open' : ''}`}>
      <a className="brand" href="/" aria-label="知芽 MindSprout 首页" onClick={e => { e.preventDefault(); void changeView('overview'); }}><div className="brand-mark"><BrandMark/></div><div><strong>知芽</strong><small>MindSprout</small></div></a>
      <nav className="main-nav" aria-label="主导航"><button className={view === 'overview' ? 'active' : ''} aria-current={view === 'overview' ? 'page' : undefined} onClick={() => void changeView('overview')}><Home size={21}/>全书总览</button>
        <div className="nav-group-title">学习与练习</div>
        <button className={view === 'learn' ? 'active' : ''} aria-label="学习工作台" aria-current={view === 'learn' ? 'page' : undefined} onClick={() => void changeView('learn')}><MessageSquare size={21} />开始学习<span className="nav-dot" /></button>
        <button className={view === 'socratic' ? 'active' : ''} aria-current={view === 'socratic' ? 'page' : undefined} onClick={() => void changeView('socratic')}><MessageCircleQuestion size={21}/>启思对话</button>
        <button className={view === 'graph' ? 'active' : ''} aria-current={view === 'graph' ? 'page' : undefined} onClick={() => openGraph()}><Network size={21}/>知识图谱</button>
        <button className={view === 'daily' ? 'active' : ''} aria-current={view === 'daily' ? 'page' : undefined} onClick={() => void changeView('daily')}><CalendarDays size={19}/>学习计划</button>
        <button className={view === 'revision' ? 'active' : ''} aria-current={view === 'revision' ? 'page' : undefined} onClick={() => void changeView('revision')}><RotateCcw size={19}/>复习中心{Boolean(revisionDue) && <span className="count" aria-label={`${revisionDue} 项到期待复习`}>{revisionDue}</span>}</button>
        <div className="nav-group-title">我的积累</div>
        <button className={view === 'collections' ? 'active' : ''} aria-current={view === 'collections' ? 'page' : undefined} onClick={() => void changeView('collections')}><Trophy size={19}/>成就与收藏</button>
        <button className={view === 'notebook' ? 'active' : ''} aria-current={view === 'notebook' ? 'page' : undefined} onClick={() => void changeView('notebook')}><Bookmark size={19}/>笔记与收藏</button>
        <button className={view === 'records' ? 'active' : ''} aria-current={view === 'records' ? 'page' : undefined} onClick={() => void changeView('records')}><Clock3 size={18} />学习记录</button>
        <button className={view === 'analysis' ? 'active' : ''} aria-current={view === 'analysis' ? 'page' : undefined} onClick={() => void changeView('analysis')}><Target size={19}/>学习分析</button>
        {admin && <><div className="nav-group-title">教材工具与管理</div>
        <button className={`nav-secondary ${view === 'reviews' ? 'active' : ''}`} aria-current={view === 'reviews' ? 'page' : undefined} onClick={() => void changeView('reviews')}><ScanSearch size={18}/>图表与公式复核</button><button className={`nav-secondary ${view === 'imports' ? 'active' : ''}`} aria-current={view === 'imports' ? 'page' : undefined} onClick={() => void changeView('imports')}><Plus size={18}/>教材导入{importing && <LoaderCircle size={13} className="spin"/>}</button>
        <button className="nav-secondary account-nav" onClick={() => { setUsersOpen(true); setMobileMenu(false); }}><Settings size={18}/>账号管理</button></>}
      </nav>
      <button className="new-session" onClick={() => view === 'socratic' ? newExploration() : newSession()} disabled={busy}><Plus size={16} />{view === 'socratic' ? '新建探索' : '开始新的学习'}</button>
      <div className="sidebar-divider" />
      <div className="sidebar-heading">我的课程<BookOpen size={14} /></div>
      <button className="course-card" onClick={openTextbook}><div className="book-cover"><span>临床<br />营养学</span><div /><small>人民卫生出版社</small></div><div><strong>临床营养学</strong><p>2024 年 · 第 1 版</p><span>正在学习 <ChevronRight size={12} /></span></div></button>
      <label className="chapter-label chapter-select"><select aria-label="切换教材章节" value={moduleId} disabled={busy || !course} onChange={e => selectChapter(e.target.value)}>{(textbook?.modules || (course ? [course.module] : [])).map(m => <option value={m.id} key={m.id}>{m.chapter} {m.title}</option>)}</select><ChevronDown size={13}/></label>
      <details className="sidebar-chapter-details"><summary>本章小节</summary><nav className="sections" aria-label="教材章节"><button className={`whole-chapter ${topic === '全章' ? 'active' : ''}`} disabled={busy} onClick={() => newSession('全章', '')}><BookOpen size={13}/>全章学习</button>{(course?.module.sections || []).map((item, index) => <button key={item} className={activeSection === item ? 'active' : ''} disabled={busy} onClick={() => newSession(item)}><span className="section-number">{String(index + 1).padStart(2, '0')}</span><span>{item}</span>{topic === item && <span className="section-dot" />}</button>)}</nav></details>
      <div className="sidebar-footer"><div className="student-avatar">{user?.displayName.slice(0, 1) || '学'}</div><div><strong>{user?.displayName || '我的学习空间'}</strong><span><i />{admin ? '管理员' : '个人学习空间'}</span></div><button className="icon-button" aria-label="我的账号" onClick={() => setAccountOpen(true)}><Settings size={16}/></button></div>
    </aside>

    <div className="workspace">
      <header className="topbar"><button className="mobile-toggle icon-button" aria-label="打开导航" aria-expanded={mobileMenu} onClick={() => setMobileMenu(true)}><Menu size={21} /></button><div className="breadcrumb"><button aria-label="返回全书总览" onClick={() => void changeView('overview')}><Home size={16}/></button><ChevronRight size={13}/><span>临床营养学</span><ChevronRight size={13} /><strong>{viewNames[view]}</strong></div><div className="topbar-right"><form className="topbar-search" role="search" onSubmit={e => { e.preventDefault(); void changeView('overview', searchDraft.trim()); }}><Search size={18}/><input aria-label="搜索教材" placeholder="搜索章节、知识点或教材原文" maxLength={160} value={searchDraft} onChange={e => setSearchDraft(e.target.value)}/><kbd>↵</kbd></form><button className="icon-button" aria-label="打开教材" onClick={openTextbook}><BookOpen size={21} /></button><ThemeSwitcher/><button className="settings-trigger" aria-label="打开设置" aria-haspopup="dialog" aria-expanded={settingsOpen} onClick={() => setSettingsOpen(true)}><Settings size={20}/></button>{onLogout && <button className="access-exit" onClick={() => void onLogout()}><LogOut size={16}/>退出账号</button>}<button className="profile-button" aria-label="打开我的账号" onClick={() => setAccountOpen(true)}>{user?.displayName.slice(0, 1) || '学'}</button></div></header>
      <div className={`workspace-grid view-${view} ${view === 'learn' && !messages.length ? 'chapter-landing' : ''} ${view !== 'learn' ? 'wide-workspace' : ''} ${view === 'graph' ? 'graph-workspace' : ['overview', 'reviews'].includes(view) ? 'book-workspace' : ''}`}><main className="main-content" id="main-content" key={`${view}:${view === 'learn' ? detail?.session.id || topic : ''}`}>
        {error && <div className="error-banner" role="alert"><AlertCircle size={18} /><span>{error}</span><button className="icon-button" aria-label="关闭错误提示" onClick={() => setError('')}><X size={16} /></button></div>}
        {health && !health.keyConfigured && <div className="error-banner"><AlertCircle size={18} />模型密钥尚未配置，请按启动说明完成服务端设置。</div>}
        {view === 'overview' && <CollectionHome disabled={busy} onOpen={() => void changeView('collections')}/>}
        {view === 'collections' ? <CollectionHub/> : view === 'socratic' ? <SocraticWorkspace chapters={textbook?.modules || (course ? [course.module] : [])} moduleId={moduleId} topic={topic} detail={detail} selectedId={explorationId} onSelectId={chooseExploration} busy={busy}
          onScope={(id,name,section) => newExploration(id,name,section || '')} onNew={() => newExploration()} onResume={(id,graphId) => { chooseExploration(graphId); void loadSession(id); }}
          onSend={message => send(undefined,message,'socratic')} onDetail={setDetail} onOpen={setSource} renderConversation={renderConversation}
          activity={run && <div className="live-run"><LearningActivity steps={run.steps} phase={run.phase} startedAt={run.startedAt}/>{busy && <button className="text-button stop-generation" onClick={() => requestController.current?.abort()}><X size={13}/>停止生成</button>}</div>}/>
          : ['daily','revision','notebook','analysis'].includes(view) ? <StudyWorkspace key={view} view={view as 'daily'|'revision'|'notebook'|'analysis'} onTopic={openStudyTopic} onSession={data=>void loadSession(data.session.id)} onReadResource={openStudyResource} chapters={revisionChapters} currentModuleId={moduleId} onSelfTest={startSelfTest}/> : view === 'overview' ? <Workbench data={bookData} sessions={sessions} disabled={busy} query={bookQuery} onQueryChange={value => { setBookQuery(value); setSearchDraft(value); }} onSelect={(id, section, name, page) => newSession(name, section, id, page)} onResume={id => void loadSession(id)} onGraph={openGraph} onRead={openTextbook}/> : view === 'reviews' ? admin && <ContentReviewDashboard modules={textbook?.modules || []} onRead={(id, page) => { const module = textbook?.modules?.find(m => m.id === id); if (module && textbook) setSource({ sourceId: '', quote: `${module.chapter} ${module.title} · 本页图表与公式复核结果见原页下方。`, title: textbook.title, edition: textbook.edition, section: module.title, pdfPage: page, printedPage: String(page - 20) }); }}/> : view === 'graph' ? <KnowledgeGraphPanel key={moduleId} moduleId={moduleId} modules={textbook?.modules || (course ? [course.module] : [])} onChapter={openGraph} focusTopic={topic} focusSection={activeSection} onLearn={(section, name) => newSession(name, section)} onOpen={(source, graph) => setGraphSource({ source, graph })}/> : view === 'imports' ? admin && <ImportPanel catalog={catalog} refresh={refreshCatalog} onLearn={selectChapter}/> : view === 'learn' ? <>
          {(studyTask || currentStudyTopic) && <div className="study-task-banner">{studyTask && <strong>{studyTask.title}</strong>}{currentStudyTopic && <ResourceButtons target={{kind:'topic',topicId:currentStudyTopic.id}} title={currentStudyTopic.name}/>}<button onClick={() => void changeView('daily')}>回到每日任务</button>{studyTask && ['read','learn'].includes(studyTask.kind) ? <button onClick={() => void finishStudyTask()}>完成当前任务</button> : currentStudyTopic && <button onClick={() => { void api(`/api/study/topics/${currentStudyTopic.id}/complete`, {}).then(()=>{studyChanged();setError('');void changeView('revision');}).catch(e=>setError(e.message)); }}>确认已学，安排复习</button>}</div>}
          {!messages.length ? <>
            <ChapterNavigator chapters={textbook?.modules || (course ? [course.module] : [])} chapterId={moduleId} disabled={busy || !course} onSelect={selectChapter}>
            <section className="hero chapter-hero">
              <span className="chapter-watermark" aria-hidden="true">{String(chapterNumber).padStart(2, '0')}</span>
              <div className="hero-copy"><div className="eyebrow">{course?.module.chapter || '开启新章'}</div><h1>{course?.module.title || '临床营养学'}</h1><span className="heading-rule"/><p>{course?.module.summary || '沿着教材的脉络，认识食物与营养。通过讲解、练习与复习，逐步建立自己的知识体系。'}</p><div className="hero-tags"><span><BookOpen size={13}/>{course?.module.chapter} · {course?.module.title}</span><span>{sectionCount} 个知识主题</span></div><div className="chapter-focus"><span>当前学习</span><strong title={topic === '全章' ? '全章学习' : topic}>{topic === '全章' ? '全章学习' : topic}</strong></div><button className="primary continue-learning" disabled={busy || !course} onClick={continueLearning}>{latestSession ? '继续学习' : '开始学习'}<ArrowRight size={21}/></button></div>
              <ChapterArt moduleId={moduleId} className="chapter-illustration"/>
            </section>
            </ChapterNavigator>
            <div className="section-title learning-method-title"><div><span className="tiny-line"/><h2>以适合自己的方式，读懂每一节</h2></div><span>五种方式 · 同一份教材依据</span></div>
            <div className="mode-grid">{modes.filter(m => m !== 'socratic').map((item, index) => { const ModeIcon = icons[item]; return <button className={`mode-card mode-${index} ${mode === item ? 'selected' : ''}`} key={item} onClick={() => selectMode(item)}><div className="mode-icon"><ModeIcon size={21} strokeWidth={1.65} /></div><strong>{modeLabels[item]}</strong><span>{descriptions[item]}</span><ArrowUpRight className="mode-arrow" size={15}/></button>; })}</div>
            <div className="learning-reference-row"><section><h2>最近学习</h2>{latestSession ? <button className="recent-learning-link" onClick={() => void loadSession(latestSession.id)}><span className="reference-icon"><FileText size={23}/></span><span><strong>{latestSession.title}</strong><small>上次学习 · {latestSession.topic}</small></span><time>{stamp(latestSession.updatedAt)}</time><ChevronRight size={17}/></button> : <button className="recent-learning-link" onClick={() => textarea.current?.focus()}><span className="reference-icon"><Sprout size={24}/></span><span><strong>让今天，成为一个新的开始</strong><small>从一个知识点开始，留下你的学习足迹</small></span><ArrowRight size={17}/></button>}</section><section className="reference-textbook"><h2>教材依据</h2><div><div className="book-cover"><span>临床<br/>营养学</span><BrandMark/><small>人民卫生出版社</small></div><span><strong>《{course?.title || '临床营养学'}》</strong><small>人民卫生出版社</small></span><button onClick={openTextbook}>查看原页<ArrowUpRight size={15}/></button></div></section></div>
            <button className="chapter-graph-entry" onClick={() => openGraph()}><Network size={18}/><span><strong>本章知识图谱</strong>查看概念之间的联系，沿原文复习</span><ArrowUpRight size={16}/></button>
            <div className="suggestions"><span><Sparkles size={14} />试着问问</span>{[`${topic}有哪些核心概念？`, '帮我梳理这一节的重点', '出几道题检验一下'].map(text => <button key={text} onClick={() => setInput(text)}>{text}<ArrowUpRight size={12} /></button>)}</div>
          </> : <>
            <div className="conversation-header"><div><span className="eyebrow">YOUR LEARNING SESSION</span><h1>{detail?.session.title}</h1></div><span className="session-step">{modeLabels[detail!.session.mode]}{detail!.session.step > 0 ? ` · 第 ${detail!.session.step} 步` : ''}</span></div>
            {detail?.session.inquiry && (mode === 'socratic' || (mode === 'auto' && detail.session.mode === 'socratic')) && <InquiryProgress state={detail.session.inquiry}/>}
            {renderConversation()}
          </>}
          {run && <div className="live-run"><LearningActivity steps={run.steps} phase={run.phase} startedAt={run.startedAt}/><ThinkingPanel thinking={run.thinking} live={busy}/>{busy && <button className="text-button stop-generation" onClick={() => requestController.current?.abort()}><X size={13}/>停止生成</button>}</div>}
          {run?.draft && <LiveAnswer answer={run.draft} phase={run.phase}/>}
          {awayFromBottom && messages.length > 0 && <button className="return-to-latest" onClick={() => { following.current = true; setAwayFromBottom(false); bottom.current?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'end' }); }}><ChevronDown size={14}/>回到最新内容</button>}
          <form className={`composer ${busy ? 'is-busy' : ''}`} onSubmit={send}>
            {(mode === 'socratic' || (mode === 'auto' && detail?.session.mode === 'socratic')) && <p className="composer-inquiry-note">启思对话每次只问一个问题。需要直接讲解时，可主动切换为课程答疑或分步讲解。</p>}
            <textarea ref={textarea} aria-label="学习问题" value={input} maxLength={4000} placeholder={mode === 'socratic' ? '说说你的想法和理由；还不确定也可以直接说明……' : `关于${topic}，有什么想了解的？`} disabled={busy} onChange={e => setInput(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }}/>
            <div className="composer-bottom"><div><span className="scope-chip"><BookOpen size={13}/>{topic}</span><label className="mode-select"><Sparkles size={13}/><select aria-label="学习方式" value={mode} disabled={busy} onChange={e => setMode(e.target.value as Mode | 'auto')}><option value="auto">自动选择方式</option>{modes.filter(m => m !== 'socratic').map(m => <option value={m} key={m}>{modeLabels[m]}</option>)}</select></label></div><button className="send-button" type="submit" aria-label="发送学习问题" disabled={busy || !input.trim()}>{busy ? <LoaderCircle className="spin" size={18}/> : <ArrowUp size={19}/>}</button></div>
          </form>
          <div className="composer-note"><BookOpen size={12}/>回答依据指定教材 · 点击引用可查阅原文<span>Enter 发送 / Shift + Enter 换行</span></div><div ref={bottom}/>
        </> : <section className="records-view"><span className="eyebrow">YOUR LEARNING JOURNEY</span><h1>每一步，都留下记录。</h1><p className="view-intro">把每一次提问、理解与练习，连成自己的学习历程。</p>
          <LearningRecords sessions={sessions} chapters={(textbook?.modules || []).map(m => ({id:m.id,label:`${m.chapter} ${m.title}`}))} disabled={busy} chapterLabel={chapterLabel} onOpen={id => void loadSession(id)} onStart={() => newSession()} onChanged={recordsChanged}/>
        </section>}
      </main>

      {view === 'learn' && <aside className="learning-panel"><section className="chapter-directory"><div className="directory-heading"><h2>本章目录</h2><span>共 {sectionCount} 节</span></div><nav aria-label="本章小节目录"><button className={topic === '全章' ? 'active' : ''} disabled={busy} onClick={() => newSession('全章', '')}><span className="directory-marker"/><span className="directory-number">序</span><strong>全章导读</strong><ChevronRight size={16}/></button>{course?.module.sections.map((section, i) => <button key={section} className={activeSection === section ? 'active' : ''} disabled={busy} aria-current={activeSection === section ? 'page' : undefined} onClick={() => newSession(section)}><span className="directory-marker"/><span className="directory-number">{String(i + 1).padStart(2, '0')}</span><strong>{section}</strong><ChevronRight size={16}/></button>)}</nav><div className="chapter-progress"><div><span>学习足迹</span><strong>{visitedSections}<small> / {sectionCount} 节已浏览</small></strong></div><progress aria-label="本章小节浏览进度" value={visitedSections} max={Math.max(1, sectionCount)}/><p>循序渐进，每一小步都算数。</p></div></section><div className="panel-title"><span>当前知识主题</span><span className="panel-dot"/></div><section className="current-topic"><span className="eyebrow">CURRENT FOCUS</span><div className="focus-icon"><Sprout size={25} strokeWidth={1.5}/></div><span className="topic-number">{topic === '全章' ? '全章学习' : sectionIndex >= 0 ? `小节 ${String(sectionIndex + 1).padStart(2, '0')}` : '知识点学习'}</span><h2>{topic}</h2><p>{course?.module.chapter} · {course?.module.title}{activeSection && topic !== activeSection ? ` · ${activeSection}` : ''}</p><label className="topic-picker"><span>切换知识主题</span><select aria-label="切换知识主题" disabled={busy} value={activeSection && topic !== activeSection && topic !== '全章' ? JSON.stringify([activeSection, topic]) : topic} onChange={e => { if (e.target.value.startsWith('[')) { const [section, name] = JSON.parse(e.target.value); newSession(name, section); } else newSession(e.target.value); }}><option>全章</option>{course?.module.sections.map(item => <optgroup key={item} label={item}><option value={item}>{item}</option>{course.module.topics?.find(t => t.section === item)?.names.filter(name => name !== item).map(name => <option key={name} value={JSON.stringify([item, name])}>{name}</option>)}</optgroup>)}</select><ChevronDown size={13}/></label>{course?.module.topics?.find(t => t.section === activeSection)?.names.map(name => <button className="knowledge-tag" disabled={busy} onClick={() => newSession(name, activeSection)} key={name}>{name}</button>)}</section>
        <section className="learning-path"><h3>循序渐进地学习<span>LEARNING PATH</span></h3><div className={`path-item ${messages.some(m => m.answer?.blocks.length) ? 'complete' : 'current'}`}><span>01</span><div><strong>理解核心概念</strong><p>提问、讲解，建立知识结构</p></div></div><div className={`path-item ${detail?.quizzes.length ? 'complete' : ''}`}><span>02</span><div><strong>检验自己的理解</strong><p>通过自测，发现易混知识点</p></div></div><div className={`path-item ${detail?.quizzes.some(q => q.questions.some(x => x.feedback)) ? 'complete' : ''}`}><span>03</span><div><strong>回顾与巩固</strong><p>结合反馈，有针对性地复习</p></div></div></section>
        <section className="textbook-panel"><div className="small-section-title"><BookOpen size={16}/><h3>本次教材依据</h3></div><strong>《{course?.title || '临床营养学'}》</strong><p>{course?.authors}<br/>人民卫生出版社 · {course?.edition}</p><div className="page-range"><FileText size={14}/><span>书内第 {course ? course.module.pdfPages[0] - 20 : '—'}–{course ? course.module.pdfPages[1] - 20 : '—'} 页</span></div>{currentSources.length > 0 && <div className="recent-sources">{currentSources.slice(0, 3).map((s, i) => <SourceButton source={s} onOpen={setSource} key={i}/>)}</div>}<button onClick={openTextbook}>查阅教材原文 <ArrowUpRight size={14}/></button></section>
        <div className="learning-tip"><Target size={18}/><p>试着先用自己的话解释一个概念，再用教材核对。理解，比记住答案更进一步。</p></div>
        <details className="source-issues"><summary>教材阅读说明 <ChevronDown size={12}/></summary><p>以下包含教材疑义与初次导入标记。图表和公式的最新复核结果可在原页下方查看；仍未解决的项目暂停用于教学和判分。</p>{course?.issues.map(issue => <button key={issue.id} onClick={() => setSource({ sourceId: '', quote: issue.message, title: course.title, edition: course.edition, section: issue.kind, pdfPage: issue.pdfPage, printedPage: issue.printedPage })}>{issue.kind} · 书内 {issue.printedPage} 页 <ArrowUpRight size={12}/></button>)}</details>
      </aside>}</div>
      <footer className="workspace-footer"><span>知芽 · 在理解中成长</span><span>以教材为依据，以学习为中心</span></footer>
    </div>
    <AssistantWidget context={course && (view === 'learn' || view === 'graph') ? { moduleId, section: activeSection || undefined, topic } : undefined} contextLabel={course ? `${course.module.chapter} ${course.module.title}` : undefined}
      location={{ page: usersOpen ? 'users' : accountOpen ? 'account' : settingsOpen ? 'settings' : source || graphSource ? 'textbook' : view, moduleId: course?.module.id }}
      navigationBusy={busy} onNavigate={navigateFromAssistant}/>
    {resourceDraft && <ResourceEditor key={resourceDraft.resource?.id || `${resourceDraft.kind}:${resourceDraft.target.kind}:${resourceDraft.target.page || resourceDraft.target.itemId || ''}`} draft={resourceDraft} onClose={() => setResourceDraft(undefined)}/>}
    {settingsOpen && <SettingsPanel onClose={closeSettings}/>}
    {accountOpen && <AccountPanel onClose={() => setAccountOpen(false)}/>}
    {usersOpen && admin && <AdminUsers onClose={() => setUsersOpen(false)}/>}
    {graphSource && <EvidenceDialog textbookSha={textbook?.sha256} key={graphSource.graph.id + graphSource.source.sourceId} source={graphSource.source} module={graphSource.graph.module} versionId={graphSource.graph.id} onClose={closeGraphSource}/>}
    {source && <EvidenceDialog textbookSha={textbook?.sha256} key={`${source.sourceId}:${source.pdfPage}`} source={source} scope={!source.sourceId && !source.reviewVersionId ? 'book' : 'chapter'} module={(textbook?.modules || (course ? [course.module] : [])).find(m => source.pdfPage >= m.pdfPages[0] && source.pdfPage <= m.pdfPages[1])} onClose={closeSource}/>}
  </div></SpeechContext.Provider></ThinkingContext.Provider>;
}

export default function App(props: { onLogout?: () => Promise<void> } = {}) {
  const { user } = useAccount();
  return <CollectionsProvider key={user?.id || 'local'}><LearningApp {...props}/></CollectionsProvider>;
}
