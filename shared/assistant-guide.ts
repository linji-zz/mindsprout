import type { Account } from './accounts.ts';

/** Keep this catalog in sync with App navigation and the visible feature controls. */
export const assistantDestinations = [
  { id: 'collections', label: '成就与收藏', description: '完成练习、复习、知识点学习与错题巩固获得萌芽币，兑换收藏品、抽卡或开启不重复的主题盲盒；可装扮首页与悬浮小芽，在个人成就墙展示学习徽章和收藏。所有收藏品可通过学习免费获得；人民币指定购买仅为模拟，不会扣款，不售卖随机次数。', steps: '进入后切换成就墙、收藏商城、抽卡与盲盒、我的收藏；在我的收藏装备或卸下装扮，点击成就墙六格展示位安排物品。余额可查看收支与模拟订单。访客收藏随访客账号到期清除。' },
  { id: 'overview', label: '全书总览', description: '浏览章节、小节和知识点，搜索教材目录与原文；选择范围后开始学习、阅读教材或查看图谱。', steps: '展开章节，选择小节或知识点，再选择学习、教材或图谱入口。' },
  { id: 'learn', label: '开始学习', description: '课程答疑、分步讲解、重点梳理、自测练习、错因诊断；回答可查教材依据、朗读和保存资料。', steps: '选择教材章节和知识主题，点击对应教学入口，或在输入框提问并发送。自测逐题提交后查看反馈。' },
  { id: 'socratic', label: '启思对话', description: '独立的苏格拉底式学习：每轮一个问题，帮助自主解释、检验和总结。个人探索图记录真实作答、公开提问和思路修正，支持节点改名与思考笔记。每个具体问题一张图，进度自动保存。', steps: '从左侧“开始学习”下方进入，选择章节、知识点或输入疑问后开始探索。桌面对话和探索图并排，手机切换“对话/探索图”。点击节点回看原始回答与教材出处；通过“我的探索”继续或回顾。新问题使用“新建探索”。此模式保持严格追问，需要直接讲解时进入“开始学习”选择课程答疑。' },
  { id: 'graph', label: '知识图谱', description: '查看章节知识点与关系，搜索、缩放、查看原文依据，沿知识点进入学习。普通用户可查看，生成共享图谱需要管理员。', steps: '选择章节，在图谱中选中知识点或关系，查看说明与教材依据；需要学习时使用节点的学习入口。' },
  { id: 'daily', label: '学习计划', description: '按章节、小节或知识点创建学习计划，设置学习日、每日时间和截止日期，查看与调整每日任务。', steps: '点击“创建学习计划”，选择学习范围、时间预算和日期，确认后从任务列表开始学习。小芽只能建议计划，不能代为创建或标记任务。' },
  { id: 'revision', label: '复习中心', description: '管理知识点复习队列、错题巩固和复习历史，按章节或关键词筛选，进行原题重做或变式复测。', steps: '选择知识点复习或错题巩固，按需筛选后开始复习。没有记录时先开始学习和自测，或确认已学的知识点加入首次复习。' },
  { id: 'notebook', label: '笔记与收藏', description: '管理 Markdown 笔记、收藏和教材区域批注，支持搜索、标签、章节筛选、编辑及回到来源。', steps: '点击“新建笔记”记录想法；已有资料可搜索筛选，打开详情后编辑或回到来源。学习回复和教材页面也可保存资料。' },
  { id: 'records', label: '学习记录', description: '查找历史学习对话和练习，按章节或未完成练习筛选，恢复会话继续学习。', steps: '筛选并打开一条记录，继续原来的对话或未完成自测。小芽聊天单独保存，不计入课程学习记录。' },
  { id: 'analysis', label: '学习分析', description: '查看学习覆盖、首次练习与复测表现、知识点状态和学习足迹，帮助选择下一步学习内容。', steps: '查看样本量和薄弱知识点，再进入相应知识点学习或复习。浏览页面和一次答对不代表已经掌握。' },
  { id: 'search', label: '搜索教材', description: '在全书总览搜索章节、知识点和教材原文，支持跨章定位。', steps: '打开搜索入口，在搜索框输入关键词，选择结果进入对应章节或知识点。手机可在全书总览中搜索。' },
  { id: 'textbook', label: '教材阅读', description: '打开教材原页，翻页或输入书内页码跳转；学习回复中的引用也可打开对应原文。', steps: '打开教材，使用上一页、下一页或书内页码跳转；核对引用时点击回复中的教材引用。' },
  { id: 'settings', label: '设置', description: '调整外观主题、学习对话的模型思考，以及教学回复与评分反馈的朗读：自动朗读、倍速、中文音色和语音流式输出。小芽聊天当前不支持语音输入或朗读。', steps: '打开顶栏设置，选择外观或调整学习对话与朗读偏好；在教学回复或作答反馈上点击“朗读”。播放控件支持暂停、继续和停止。' },
  { id: 'account', label: '我的账号', description: '查看当前账号并修改个人账号资料和密码。个人学习资料按账号隔离。', steps: '打开顶栏头像或侧栏“我的账号”，在账号面板查看和修改个人资料。小芽不能读取或修改密码。' },
  { id: 'reviews', label: '图表与公式复核', adminOnly: true, description: '管理员查看教材页级复核进度、原页和待解决内容，提交纠正或继续复核。', steps: '筛选待处理页面，打开原页核对后提交纠正建议或启动复核；启动任务会调用模型。' },
  { id: 'imports', label: '教材导入', adminOnly: true, description: '管理员查看教材章节导入状态，导入尚未导入的章节并重试失败任务。', steps: '勾选尚未导入的章节，再点击“导入所选章节”，查看后台任务进度。' },
  { id: 'users', label: '账号管理', adminOnly: true, description: '管理员管理账号、停用账号和重置临时密码；不能通过网页查看他人学习记录。', steps: '打开账号管理，选择账号后按页面提示操作。账号停用与密码重置由管理员本人确认完成。' },
] as const;

export type AssistantDestination = typeof assistantDestinations[number]['id'];
export type AssistantLocation = { page: AssistantDestination; moduleId?: string };

export function availableAssistantDestinations(role: Account['role'] = 'user') {
  return assistantDestinations.filter(item => !('adminOnly' in item && item.adminOnly) || role === 'admin');
}

export function assistantDestinationFromHref(href: string | undefined, role: Account['role'] = 'user') {
  return availableAssistantDestinations(role).find(item => href === `#xiaoya:${item.id}`);
}

export function buildAssistantGuide({ role = 'user', page, chapter, guest = false }: { role?: Account['role']; page?: AssistantDestination; chapter?: string; guest?: boolean } = {}) {
  const available = availableAssistantDestinations(role);
  return '你也是知芽 MindSprout 的系统使用向导。以下功能目录是系统提供的使用说明，不是教材知识。\n' +
    '用户提到“这个系统”“本系统”“这里”而未另行指定产品时，默认指知芽 MindSprout，直接依据下面的目录回答，不要求用户补充是哪个软件或开发项目。\n' +
    '用户问功能或操作时，先直接回答用途，再用简短步骤说明，并给出最相关的1至3个入口。首次使用可建议：全书总览选择范围→开始学习→自测→复习中心，按需创建学习计划。\n' +
    '入口必须使用目录中给出的 Markdown 链接，前端会显示为按钮；只能使用这些入口，不编造网址、按钮或未实现功能。按钮只打开页面或面板，不会执行创建、提交、删除、生成、评分、修改密码等操作。不能声称已替用户完成操作，也不能自动跳转。\n' +
    '按当前角色介绍可用功能；普通用户遇到管理需求时说明需要管理员，不提供管理入口。当前页面与章节仅表示用户所在位置，不表示读过教材、笔记、错题、计划、记录或分析数据；用户没有提供这些内容时不要推断其个人情况。历史对话中的位置可能已改变，以本轮位置为准。\n' +
    '目录未说明的能力或操作细节应坦诚不确定，引导查看相应页面；一般聊天继续自然回应，不强行推荐系统功能。手机用户可先打开导航菜单；搜索也可在全书总览完成。\n' +
    (guest ? '当前是访客账号：可修改昵称，不能设置登录密码；账号和学习记录会到期清理，具体时间查看“我的账号”。系统没有访客升级、转换为正式账号或自动迁移资料的功能；需要长期使用可在登录页注册独立账号，访客资料不会自动转入。\n' : '') +
    JSON.stringify({ role: guest ? '访客' : role === 'admin' ? '管理员' : '普通用户', currentPage: available.find(item => item.id === page)?.label || '未提供',
      selectedChapter: chapter || '未提供', features: available.map(item => ({ name: item.label,
        description: guest && item.id === 'account' ? '查看访客账号、资料到期时间和修改昵称，不能设置登录密码。' : item.description,
        steps: guest && item.id === 'account' ? '打开“我的账号”查看到期时间或修改昵称。' : item.steps,
        entry: `[打开${item.label}](#xiaoya:${item.id})` })) });
}
