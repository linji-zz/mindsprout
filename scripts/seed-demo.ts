/** Local, textbook-backed demonstration data. Never calls a model or changes shared course assets. */
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { Accounts } from '../server/accounts.ts';
import { CourseAgent, type AgentResult } from '../server/agent.ts';
import { AssistantStore } from '../server/assistant.ts';
import { dataDir, root } from '../server/config.ts';
import { EvidenceLibrary } from '../server/evidence.ts';
import { LearningStore } from '../server/store.ts';
import { StudyService, addDays, dateInZone } from '../server/study.ts';
import { answerSchema, feedbackSchema, questionSchema, type Mode, type PrivateQuestion, type RunOptions, type Trace } from '../shared/types.ts';
import type { StudyPlan, StudyResource, StudyRun, StudyTask, StudyTopic } from '../shared/study.ts';
import { z } from 'zod';

type Item = [prompt: string, answer: string, distractor: string, explanation: string];
type Lesson = {
  module: string; section: string; name: string; label: string;
  needles: string[]; summary: string; contrast: string; application: string;
  questions: Item[]; variant: Item;
};
export const lessons: Lesson[] = [
  {
    module:'food-nutrients', section:'蛋白质', name:'蛋白质', label:'蛋白质：从氨基酸到组织修复',
    needles:['组成蛋白质的基本单位','组织更新和修补'],
    summary:'蛋白质由氨基酸组成，是细胞、组织和器官的重要组成部分。学习时先区分基本单位、结构连接与生理功能，再把组织修复放回整体营养背景。',
    contrast:'氨基酸是基本单位，肽链和蛋白质属于不同结构层次；不能把蛋白质简单等同于某一种氨基酸。',
    application:'复习顺序：氨基酸 → 肽链 → 蛋白质 → 组织更新与修补。用自己的话串联这条概念链。',
    questions:[['组成蛋白质的基本单位是什么？','氨基酸','葡萄糖','教材明确说明蛋白质的基本单位是氨基酸。'],['蛋白质在组织更新中的主要作用是什么？','提供组织更新与修补的原料','只用于贮存脂肪','蛋白质是组织更新和修补的主要原料。'],['氨基酸形成肽链涉及哪种过程？','脱水缩合','光合作用','氨基酸通过脱水缩合形成肽链。'],['请用一句话区分氨基酸与蛋白质。','氨基酸是组成蛋白质的基本单位，蛋白质由一条或多条多肽链折叠而成。','二者完全相同。','应区分基本单位与由多肽链构成的大分子。'],['为什么学习组织修复时需要关注蛋白质？','因为蛋白质是组织的重要组成部分，也是组织更新和修补的主要原料。','因为蛋白质与组织无关。','回答需同时指出组织组成与修补原料两方面。']],
    variant:['一张概念卡把“蛋白质的基本单位”写成葡萄糖，应改为什么？','氨基酸','脂肪酸','用结构层次判断：蛋白质的基本单位是氨基酸。'],
  },
  {
    module:'food-nutrients', section:'碳水化合物', name:'单糖', label:'碳水化合物：单糖与分类',
    needles:['单糖（','双糖（'],
    summary:'单糖是不能被水解的最简单的碳水化合物，双糖由两个单糖分子组成。先理解基本单位，再学习更复杂的类别。',
    contrast:'不要凭甜味判断分类。分类依据是结构与生理功能，葡萄糖、果糖和半乳糖属于单糖。',
    application:'先写出单糖与双糖两栏，再把葡萄糖、果糖、半乳糖放入单糖一栏，把蔗糖、乳糖放入双糖一栏。',
    questions:[['以下哪种物质属于单糖？','葡萄糖','蔗糖','葡萄糖是教材列出的单糖。'],['单糖的关键定义特点是什么？','不能被水解的最简单的碳水化合物','必须由许多个糖单位组成','识别定义关键词“不能被水解”。'],['双糖由几个单糖分子组成？','两个','十个以上','教材将双糖定义为两个单糖分子组成的物质。'],['请列出教材介绍的三种主要单糖。','葡萄糖、果糖、半乳糖。','葡萄糖。','完整列举三种，而不是仅举一个例子。'],['请举出两种双糖并说明与单糖的区别。','蔗糖和乳糖属于双糖，由两个单糖分子组成；单糖不能再被水解。','越甜越属于多糖。','回答应包括例子和组成层次。']],
    variant:['复习表中把果糖放入双糖，应将它移到哪一栏？','单糖','多糖','果糖与葡萄糖、半乳糖同属单糖。'],
  },
  {
    module:'food-nutrients', section:'脂类', name:'脂类', label:'脂类：脂肪和类脂的边界',
    needles:['脂类（lipid）','类脂主要包括'],
    summary:'脂类是脂肪和类脂的总称。脂肪又称甘油三酯，由甘油与脂肪酸组成；类脂包括磷脂和固醇类。',
    contrast:'“脂类”是总称，“脂肪”只是其中一类。把磷脂全部称作甘油三酯，会混淆类别与成员。',
    application:'画出两层分类：脂类 → 脂肪／类脂；类脂 → 磷脂、固醇类。再检查生物膜相关概念。',
    questions:[['脂类是下列哪两类物质的总称？','脂肪和类脂','蛋白质和糖原','教材用总称与分类说明脂类概念。'],['脂肪的另一个名称是什么？','甘油三酯','磷脂','脂肪又称甘油三酯。'],['下列哪项属于类脂？','磷脂','葡萄糖','磷脂和固醇类属于类脂。'],['请解释为什么“脂类等于脂肪”不准确。','脂类包含脂肪和类脂，脂肪仅是脂类的一部分。','它们是完全相同的词。','应明确总称与子类的关系。'],['请写出甘油三酯的组成。','由一分子甘油与三分子脂肪酸结合而成。','由氨基酸组成。','区分脂肪的组成与蛋白质的基本单位。']],
    variant:['一位同学把“磷脂”和“甘油三酯”列为完全相同的物质，哪项分类正确？','磷脂属于类脂，甘油三酯属于脂肪','二者都属于单糖','用脂类的上下位分类纠正混淆。'],
  },
  {
    module:'food-nutrients', section:'膳食纤维', name:'膳食纤维', label:'膳食纤维：消化部位与分类',
    needles:['膳食纤维（','根据其溶解性不同'],
    summary:'膳食纤维在小肠不能被消化吸收，在大肠可部分或全部发酵。教材按溶解性区分可溶性与不可溶性膳食纤维。',
    contrast:'“不能被小肠消化吸收”不等于“在整个消化道完全没有变化”。学习时同时标出部位与过程。',
    application:'用两列笔记记录：小肠—消化吸收；大肠—发酵。再给两种溶解性类别各举一个教材例子。',
    questions:[['膳食纤维在小肠的主要特点是什么？','不能被消化吸收','全部快速转化为葡萄糖吸收','定义中明确限制了部位。'],['膳食纤维在大肠可发生什么过程？','部分或全部发酵','合成为蛋白质','发酵与小肠消化吸收不能混为一谈。'],['按溶解性可将膳食纤维分为哪两类？','可溶性和不可溶性','单糖和双糖','分类维度是溶解性。'],['请解释“膳食纤维完全不会被肠道利用”的问题。','教材说明其可在大肠部分或全部发酵，不能把小肠不能消化吸收推广到整个肠道。','因为它一定全部在小肠吸收。','答案应同时点出部位与发酵过程。'],['请各举一种可溶性与不可溶性膳食纤维。','可溶性如植物果胶，不可溶性如纤维素。','只知道果胶。','应覆盖两种类别和对应实例。']],
    variant:['概念卡写着“小肠不能消化吸收，所以大肠也不发生任何变化”，应如何纠正？','大肠可发生部分或全部发酵','大肠可把所有纤维直接变成氨基酸','先区分小肠与大肠，再区分消化吸收与发酵。'],
  },
  {
    module:'chapter-04', section:'能量代谢', name:'能量的贮存形式', label:'能量代谢：能量来源与贮存',
    needles:['人体的能量主要来源','图示为能量转化'],
    summary:'教材指出人体能量主要来源于食物中的碳水化合物和脂肪。进食是周期性的，而能量消耗连续发生，因此体内需要贮存一定能源物质。',
    contrast:'蛋白质是机体的合成材料，不是生理条件下的主要供能物质。不能把饥饿时的能源变化直接当成正常生理条件的描述。',
    application:'沿原图梳理“氧化分解—转移—贮存—利用”，并分别写出摄入与消耗的时间特点。',
    questions:[['正常生理条件下，教材指出人体能量主要来源于什么？','食物中的碳水化合物和脂肪','只来自蛋白质','区分主要能源与合成材料。'],['人体需要贮存能源物质的原因是什么？','进食周期性而消耗连续性','能量消耗只在吃饭时发生','摄入与消耗的时间特点不同。'],['生理条件下，蛋白质主要被描述为什么？','机体的合成材料','唯一的主要供能物质','教材指出蛋白质不是生理条件下主要供能物质。'],['请解释进食与能量消耗在时间上的差别。','进食是周期性的，而能量消耗连续不断，所以需要能源贮存。','只在吃饭时消耗能量。','同时解释两种时间特点及贮存意义。'],['请举出原图中两种能量利用活动。','肌肉收缩和神经传导，也可列合成代谢、生长、主动吸收或分泌。','只有食物变甜。','按照原图利用环节举例。']],
    variant:['复习卡称“只有进食时才消耗能量”，应如何纠正？','能量消耗连续发生，进食是周期性的','停止进食后不会消耗能源','围绕摄入与消耗时间特点判断。'],
  },
  {
    module:'chapter-06', section:'营养三级诊断', name:'第一级诊断：营养筛查', label:'营养筛查：风险识别不是完整诊断',
    needles:['营养筛查（','是否需要以及如何实施营养治疗'],
    summary:'营养筛查是在全部患者中快速识别需要营养治疗患者的过程，着重发现营养风险。是否需要以及如何实施营养治疗仍需进一步营养评估。',
    contrast:'筛查阳性提示需要后续评估，不能把一个快速筛查结果直接当作对所有后果的综合判断。',
    application:'用两个动词记流程：筛查识别风险 → 评估进一步判断，特别区分风险发现与治疗决策。',
    questions:[['营养筛查首先关注什么？','快速识别营养风险','直接替代全部综合评价','筛查重在快速识别风险。'],['营养筛查属于营养三级诊断的哪一级？','第一级','第三级','第一级为营养筛查。'],['筛查后是否需要实施营养治疗应如何判断？','进行进一步营养评估','只凭筛查立即完成全部决定','教材保留后续评估环节。'],['请概括营养筛查的目的与特点。','在全部患者中快速识别需要营养治疗者，发现是否存在营养风险或营养不良。','只评估一种食物。','回答需包含对象、速度与风险识别目标。'],['为什么不能把筛查结果直接当作治疗决策？','筛查侧重快速风险识别，是否需要及如何实施治疗还应进一步营养评估。','因为所有筛查都没有意义。','指出风险识别与治疗决策的边界。']],
    variant:['教学案例中某患者营养筛查阳性，哪种学习理解正确？','需要进一步评估，筛查不等于完整综合评价','已完成所有诊断与治疗决策','此处演示诊断层次的概念边界。'],
  },
  {
    module:'chapter-08', section:'五阶梯营养治疗', name:'第一阶梯：膳食+营养教育', label:'五阶梯治疗：膳食与营养教育',
    needles:['第一阶梯：膳食','营养教育包括'],
    summary:'教材把膳食与营养教育放在第一阶梯，强调膳食优先。营养教育包括营养咨询、膳食指导和膳食调整。',
    contrast:'第一阶梯并非只发一张食谱；营养教育也是组成部分。教材对不能经口摄食者有例外，不能省略适用边界。',
    application:'制作学习清单：咨询、指导、调整；再标记经口摄食条件。演示案例只用于理解教材流程。',
    questions:[['五阶梯营养治疗的第一阶梯是什么？','膳食与营养教育','全肠外营养','先明确阶梯顺序。'],['哪项属于营养教育的内容？','膳食指导','仅记录仪器编号','教材列出咨询、指导及调整。'],['第一阶梯“首选”表述需保留哪项例外？','不能经口摄食的患者','所有能经口摄食者','保留原文适用条件。'],['请列出营养教育的三项具体内容。','营养咨询、膳食指导、膳食调整。','只有发食谱。','完整列出三项活动。'],['为什么第一阶梯不能被概括成“只吃普通饭”？','它同时包含膳食与营养教育，后者需要咨询、指导与调整，并应考虑经口摄食条件。','因为完全没有教育内容。','需点出教育与适用条件。']],
    variant:['某学习清单只写“安排膳食”，要完整表达第一阶梯还应加入什么？','营养教育','直接跳至全肠外营养','第一阶梯是膳食与营养教育的组合。'],
  },
  {
    module:'chapter-10', section:'口服营养补充', name:'ONS', label:'ONS：补充膳食的不足',
    needles:['ONS 产品形式','高能量密度、小容量'],
    summary:'教材列出的ONS产品形式包括口服液体、乳冻剂、固体和粉剂，类型可以是全营养配方或非全营养配方。学习时应同时辨认途径、形式和产品类型。',
    contrast:'ONS的“补充”不等于所有情境中完全取代日常膳食；也不能把经口服与静脉输注混淆。',
    application:'三格记忆卡：制剂—FSMP；途径—经口服；用途—补充膳食不足。结合原页检查定义。',
    questions:[['教材列出的ONS产品形式包括哪项？','口服液体、乳冻剂、固体和粉剂','只有静脉注射剂','应按教材列举产品形式。'],['ONS产品类型可以是哪项？','全营养配方或非全营养配方','所有产品类型完全相同','产品形式与配方类型是不同维度。'],['多数患者适用的通用型制剂对应哪类FSMP？','全营养型FSMP','只能使用任意非食品溶液','教材将通用型制剂与全营养型FSMP对应。'],['请举出两种ONS产品形式并说明类型维度。','形式如口服液体、粉剂；产品类型可以为全营养或非全营养配方。','只知道喝东西。','需区分形式与配方类型。'],['需要补充特定营养素时，教材列出的组件型制剂对应什么类型？','非全营养型FSMP，适用于补充特定营养素。','所有组件型制剂都是完全相同的全营养配方。','按教材制剂选择段落区分不同产品类型。']],
    variant:['一张表把ONS的途径填写为静脉，应改为什么？','经口服','肌内注射','ONS是口服营养补充。'],
  },
  {
    module:'chapter-16', section:'营养不良', name:'营养不良定义的三个阶段', label:'营养不良：定义内涵的演变',
    needles:['营养不良定义的三个阶段','特指三大宏量营养素'],
    summary:'教材介绍营养不良定义经历三个阶段。早期强调营养不足，随后纳入营养过剩，再到教材介绍的第三阶段聚焦能量及宏量营养素相关不足。',
    contrast:'不同历史阶段的术语范围并不完全一致。答题必须说明采用的定义背景，不能把某一阶段的内涵套用于全部年代。',
    application:'建立时间线：营养不足 → 营养不足与营养过剩 → 聚焦能量和宏量营养素；与营养紊乱概念分开。',
    questions:[['教材描述营养不良定义经历几个阶段？','三个阶段','一个阶段','这是一条定义演变的学习线索。'],['早期定义首先强调什么？','营养不足','只有营养过剩','第一阶段强调营养不足。'],['第二阶段在营养不足之外加入了什么内涵？','营养过剩','只有食物口感','第二阶段扩展了定义范围。'],['为什么讨论营养不良时应说明定义背景？','教材介绍的不同历史阶段内涵不同，需说明范围，避免混用。','所有年代定义完全一致。','评价术语时需保留历史语境。'],['请概括教材第三阶段定义的主要范围。','聚焦能量及宏量营养素摄入不足、吸收或利用障碍导致的状态。','仅依据一道菜的口味。','应点出能量和宏量营养素及相关障碍。']],
    variant:['两张复习卡分别来自不同定义阶段而范围不同，优先如何核对？','核对各自历史阶段与术语内涵','直接认定所有描述都相同','用定义背景理解差异。'],
  },
  {
    module:'chapter-20', section:'高糖血症与糖尿病', name:'糖代谢状态分类与糖尿病代谢特征', label:'糖尿病代谢特征：胰岛素与慢性高血糖',
    needles:['胰岛素在调节葡萄糖','慢性高血糖是糖尿病'],
    summary:'胰岛素在葡萄糖稳态中起关键作用。教材将慢性高血糖作为糖尿病代谢特征，同时指出可涉及多种营养物质代谢异常。',
    contrast:'不能把糖尿病理解为仅有“吃糖多少”一个因素，也不应从单次演示回答推导真实患者的诊断。',
    application:'概念图：胰岛素分泌不足或作用缺陷 → 葡萄糖稳态异常；再连接碳水化合物、脂肪和蛋白质代谢。',
    questions:[['教材指出糖尿病的代谢特征是什么？','慢性高血糖','所有营养物质代谢始终正常','识别教材明确表述。'],['哪种激素在葡萄糖稳态调节中起关键作用？','胰岛素','仅靠食物甜味','教材强调胰岛素作用。'],['糖尿病相关代谢异常是否仅涉及碳水化合物？','还可涉及蛋白质、脂肪、水和电解质','完全不影响其他代谢','避免把疾病代谢范围过度简化。'],['请概括教材介绍的胰岛素相关异常。','胰岛素分泌绝对或相对不足和／或作用缺陷，可引起代谢异常。','只与某一餐是否吃甜食有关。','需覆盖分泌与作用两个方面。'],['“我觉得可能与代谢有关”能否完整回答代谢机制问题？','不能，需要明确说明胰岛素分泌或作用异常及相关代谢改变。','我觉得可能与代谢有关。','此题演示证据不足的回答需待确认，不将模糊回答当作已掌握。']],
    variant:['复习卡仅写“糖尿病只涉及糖代谢”，应如何修改？','还可涉及蛋白质、脂肪、水和电解质代谢','所有代谢都不受影响','依据教材避免把代谢特征缩窄。'],
  },
];

const preview = process.argv.includes('--preview');
const sourceCredentialsPath = path.join(root, 'Key/演示账号.txt');
const reportDir = path.join(root, 'artifacts', preview ? 'demo-account-preview' : 'demo-account');
const credentialsPath = preview ? path.join(reportDir,'credentials.txt') : sourceCredentialsPath;
const manifestPath = path.join(reportDir, 'manifest.json');
const sourceDatabasePath = path.join(dataDir, 'learning.sqlite');
const databasePath = preview ? path.join(reportDir,'preview.sqlite') : sourceDatabasePath;
const anchor = process.env.DEMO_DATE || dateInZone(new Date(), 'Asia/Hong_Kong');
assert.match(anchor, /^\d{4}-\d{2}-\d{2}$/);
const at = (offset: number, hour = 10) => `${addDays(anchor, offset)}T${String(hour).padStart(2,'0')}:00:00+08:00`;
const library = new EvidenceLibrary();

function evidence(lesson: Lesson) {
  return lesson.needles.map(needle => {
    const chunk = library.index.chunks.find(c => c.moduleId === lesson.module && c.section === lesson.section && c.usable && !c.retired && c.text.includes(needle));
    assert(chunk, `缺少教材依据：${lesson.label} / ${needle}`);
    const start = Math.max(0, chunk.text.indexOf(needle) - 30);
    return {sourceId:chunk.id, quote:chunk.text.slice(start, start + 480)};
  });
}
const references = lessons.map(evidence);
// Each row supplies plausible but incorrect alternatives for a specific concept.
const alternatives: Record<string, string[][]> = {
  '蛋白质':[['葡萄糖','脂肪酸','核苷酸'],['作为主要的脂肪贮存形式','构成肝糖原的基本单位','单独承担全部机体供能'],['水解成单糖','酯化形成甘油三酯','直接连接为糖原']],
  '单糖':[['蔗糖','乳糖','麦芽糖'],['由两个单糖组成','由十个以上单糖组成','属于蛋白质的基本单位'],['一个','三个','十个以上']],
  '脂类':[['蛋白质和糖原','甘油和氨基酸','维生素与矿物质'],['磷脂','胆固醇','糖原'],['葡萄糖','甘油三酯','氨基酸']],
  '膳食纤维':[['全部快速吸收为葡萄糖','全部消化为氨基酸','全部消化为脂肪酸'],['合成为蛋白质','直接构成肝糖原','全部转化为单糖吸收'],['单糖和双糖','脂肪和类脂','宏量和微量矿物质']],
  '能量的贮存形式':[['只来自蛋白质','只来自维生素','主要来自水和矿物质'],['摄入与消耗都只发生在进餐时','能量消耗只在睡眠时发生','摄入与消耗始终同步停止'],['唯一的主要供能物质','体内唯一的能源贮存形式','只能用于维持体温']],
  '第一级诊断：营养筛查':[['直接完成全部综合评价','直接确定所有治疗剂量','只调查一种食物的口味'],['第二级','第三级','五阶梯治疗的第五级'],['只凭筛查立即完成治疗决定','不再需要了解营养状态','仅通过菜谱名称确定']],
  '第一阶梯：膳食+营养教育':[['全肠外营养','部分肠内营养与部分肠外营养','全肠内营养'],['仅记录仪器编号','只提供静脉通路护理','仅安排一次体温测量'],['所有能经口摄食者','全部接受营养咨询者','所有准备阅读教材者']],
  'ONS':[['只有静脉注射剂','只有肌内注射剂','只有鼻饲管路器械'],['所有产品只有一种配方','只能是无营养素配方','只能按静脉输注形式分类'],['非食品的任意溶液','仅含单一营养素的组件型制剂','仅供静脉输注的肠外营养液']],
  '营养不良定义的三个阶段':[['一个阶段','两个阶段','五个阶段'],['只有营养过剩','只讨论微量元素过量','只有体重过高'],['只有食物口感','只有食物烹饪方式','只有膳食摄入时间']],
  '糖代谢状态分类与糖尿病代谢特征':[['所有营养物质代谢始终正常','仅有短暂味觉改变','完全不涉及葡萄糖稳态'],['只由食物甜味决定','只由膳食纤维决定','完全不受激素调节'],['只影响碳水化合物且不影响其他代谢','仅影响食物气味感知','只改变维生素颜色']],
};
export function question(lesson: Lesson, topic: StudyTopic, index: number, variant = false): PrivateQuestion {
  const item = variant ? lesson.variant : lesson.questions[index % 5];
  const [prompt, correct, wrong, explanation] = item;
  const single = variant || index < 3;
  const keys = ['A','B','C','D'] as const, key = keys[index % 4];
  const pool=[wrong,...(alternatives[lesson.name]?.[variant?0:index]||alternatives[lesson.name]?.[0]||[])];
  const incorrect=[...new Set(pool.filter(v=>v!==correct))].slice(0,3);
  assert(incorrect.length===3,`缺少有效干扰项：${prompt}`);
  const options = {} as {A:string;B:string;C:string;D:string};
  options[key]=correct;
  keys.filter(k=>k!==key).forEach((k,i)=>{options[k]=incorrect[i];});
  const citations = evidence(lesson);
  const value = questionSchema.parse({type:single?'single':'short', topic:topic.name, prompt, ...(single?{options}:{}), answer:single?key:correct, rubric:[correct], explanation, citations});
  library.validate(citations); library.validateTeachingContent({questions:[value]});
  return value;
}

// Only offline seed runs use this runner. The app continues to use its configured real agent.
class DemoAgent extends CourseAgent {
  active!: {lesson:Lesson; topic:StudyTopic};
  override async run<T>(mode:Mode, _id:string, _task:string, schema:z.ZodType<T>, _kind:string, options:RunOptions = {}):Promise<AgentResult<T>> {
    options.signal?.throwIfAborted();
    const contract = z.toJSONSchema(schema,{unrepresentable:'any'}) as {properties?:{questions?:{minItems?:number}}};
    const count = contract.properties?.questions?.minItems || 3;
    const {lesson,topic} = this.active;
    const questions = Array.from({length:count},(_,i)=>question(lesson,topic,i,count===1));
    // A three-question review contains both formats, as the normal service requests.
    if(count===3) questions[2]=question(lesson,topic,3);
    return {output:schema.parse({kind:'quiz',title:`${topic.name} · ${count===1?'错题变式':'巩固复测'}`,questions}), sources:library.validate(evidence(lesson)),trace:{skill:mode,tools:['demo_seed'],evidenceIds:evidence(lesson).map(r=>r.sourceId),durationMs:0}};
  }
}

function fingerprint(db: DatabaseSync, excludedId?:string) {
  const hash=createHash('sha256');
  for(const name of ['account_users','sessions','messages','quizzes','questions','attempts','visits','study_documents','study_session_topics','study_question_topics','assistant_sessions','assistant_messages']) {
    const rows=db.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all();
    if(!excludedId) hash.update(JSON.stringify([name,rows]));
    else {
      const sids=new Set(db.prepare('SELECT id FROM sessions WHERE user_id=?').all(excludedId).map(r=>r.id));
      const qids=new Set(db.prepare('SELECT z.id FROM quizzes z JOIN sessions s ON s.id=z.session_id WHERE s.user_id=?').all(excludedId).map(r=>r.id));
      const questionIds=new Set(db.prepare('SELECT q.id FROM questions q JOIN quizzes z ON z.id=q.quiz_id JOIN sessions s ON s.id=z.session_id WHERE s.user_id=?').all(excludedId).map(r=>r.id));
      const aids=new Set(db.prepare('SELECT id FROM assistant_sessions WHERE user_id=?').all(excludedId).map(r=>r.id));
      hash.update(JSON.stringify([name,rows.filter(r=>r.id!==excludedId && r.user_id!==excludedId && !sids.has(r.session_id) && !qids.has(r.quiz_id) && !questionIds.has(r.question_id) && !aids.has(r.session_id))]));
    }
  }
  return hash.digest('hex');
}

async function main() {
  if(preview && !existsSync(databasePath)) {
    mkdirSync(reportDir,{recursive:true});
    const source=new DatabaseSync(sourceDatabasePath,{readOnly:true});
    try {source.exec(`VACUUM INTO '${databasePath.replace(/'/g,"''")}'`);}finally{source.close();}
  }
  assert(existsSync(databasePath),'请先初始化本机管理员账号。');
  const originalCredentials=readFileSync(sourceCredentialsPath,'utf8');
  const username=originalCredentials.match(/用户名\s*[:：]\s*([^\r\n]+)/)?.[1].trim();
  assert(username,'账号文件缺少用户名。');
  // Preflight is read-only; even constructors that recover interrupted runs are deferred until after backup.
  const beforeDb=new DatabaseSync(databasePath,{readOnly:true});
  let before:string;
  try {
    const existing=beforeDb.prepare('SELECT id FROM account_users WHERE username=? COLLATE NOCASE').get(username);
    if(existing) {
      if(existsSync(manifestPath) && JSON.parse(readFileSync(manifestPath,'utf8')).userId===existing.id) {
        console.log('演示账号已准备完成，未重复添加或重置数据。详见 Key/演示账号.txt 与 artifacts/demo-account/manifest.json。'); return;
      }
      throw new Error('用户名已存在且未匹配本脚本清单；为保护已有用户，停止写入。');
    }
    assert(beforeDb.prepare('SELECT 1 FROM account_users LIMIT 1').get(),'请先初始化管理员。');
    assert(!beforeDb.prepare("SELECT 1 FROM attempts WHERE status='grading'").get(),'仍有评分运行中，请完成后再执行。');
    assert(!beforeDb.prepare("SELECT 1 FROM study_documents WHERE bucket='runs' AND json_extract(payload,'$.status')='generating'").get(),'仍有复测生成中，请完成后再执行。');
    assert(!beforeDb.prepare("SELECT 1 FROM assistant_messages WHERE json_extract(payload,'$.status')='generating'").get(),'小芽仍有生成中的消息。');
    before=fingerprint(beforeDb);
    mkdirSync(reportDir,{recursive:true});
    const backup=path.join(dataDir,'backups',`before-demo-${new Date().toISOString().replace(/[:.]/g,'-')}.sqlite`);
    mkdirSync(path.dirname(backup),{recursive:true});
    // VACUUM INTO includes committed WAL content in a consistent SQLite snapshot.
    beforeDb.exec(`VACUUM INTO '${backup.replace(/'/g,"''")}'`);
    writeFileSync(path.join(reportDir,'backup.json'),JSON.stringify({databasePath,backup,createdAt:new Date().toISOString()},null,2));
  } finally { beforeDb.close(); }

  const store=new LearningStore(databasePath), accounts=new Accounts(store.db), agent=new DemoAgent(library,store);
  let clock=new Date(at(-13));
  const study=new StudyService(store,library,agent,()=>clock);
  const assistant=new AssistantStore(store.db,()=>store.currentUserId);
  const password=`Sprout!${randomBytes(8).toString('base64url')}7`;
  const user=await accounts.register({username,password,displayName:'林知夏 · 演示学员'});
  // Persist the generated password immediately so an interrupted seed never strands a created account.
  writeFileSync(credentialsPath,`用户名：${username}\n密码：${password}\n显示名：${user.displayName}\n状态：演示数据准备中；如执行中断，请查看 artifacts/demo-account/backup.json。\n`,'utf8');
  const anchors:{lesson:Lesson;topic:StudyTopic;sessionId:string;messageId:string;questionIds:string[]}[]=[];
  const setDay=(offset:number)=>{clock=new Date(at(offset));};
  const put=(bucket:string,value:{id:string;[key:string]:unknown})=>store.db.prepare('INSERT INTO study_documents VALUES(?,?,?,?,?) ON CONFLICT(user_id,bucket,id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at').run(user.id,bucket,value.id,JSON.stringify(value),clock.toISOString());
  const backdate=(sid:string,offset:number)=>{
    const timestamp=new Date(at(offset)).toISOString();
    store.db.prepare('UPDATE sessions SET created_at=?,updated_at=? WHERE id=? AND user_id=?').run(timestamp,timestamp,sid,user.id);
    for(const row of store.db.prepare('SELECT id,payload FROM messages WHERE session_id=?').all(sid)) {
      const message=JSON.parse(String(row.payload)); message.createdAt=timestamp;
      store.db.prepare('UPDATE messages SET payload=?,created_at=? WHERE id=?').run(JSON.stringify(message),timestamp,row.id);
    }
    store.db.prepare('UPDATE quizzes SET created_at=? WHERE session_id=?').run(timestamp,sid);
    store.db.prepare('UPDATE attempts SET created_at=? WHERE question_id IN (SELECT q.id FROM questions q JOIN quizzes z ON q.quiz_id=z.id WHERE z.session_id=?)').run(timestamp,sid);
    store.db.prepare('UPDATE study_question_topics SET graded_at=? WHERE graded_at IS NOT NULL AND question_id IN (SELECT q.id FROM questions q JOIN quizzes z ON q.quiz_id=z.id WHERE z.session_id=?)').run(timestamp,sid);
    for(const run of study.list<StudyRun>('runs').filter(r=>r.sessionId===sid)) put('runs',{...run,createdAt:timestamp,...(run.status==='completed'?{completedAt:timestamp,completedDate:addDays(anchor,offset)}:{})});
  };
  const grade=(sid:string, verdicts:('correct'|'partial'|'incorrect'|'uncertain')[])=>{
    const session=store.getSession(sid), lesson=lessons.find(l=>l.module===session.moduleId && l.section===session.section)!;
    const sources=library.validate(evidence(lesson));
    const trace:Trace={skill:'self-test',tools:['demo_seed'],evidenceIds:sources.map(s=>s.sourceId),durationMs:0};
    const questions=store.quizzes(sid)[0].questions;
    for(let i=0;i<verdicts.length;i++) {
      const q=store.getQuestion(questions[i].id).question,v=verdicts[i];
      const answer=v==='correct'?q.answer:v==='partial'?'只记住了一个关键词，还没说明完整范围。':v==='uncertain'?'我觉得可能与代谢有关。':q.type==='single'?['A','B','C','D'].find(k=>k!==q.answer)!:'这两个概念完全相同，不需要区分。';
      store.beginAttempt(questions[i].id,answer);
      store.completeAttempt(questions[i].id,feedbackSchema.parse({kind:'feedback',verdict:v,score:v==='correct'?1:v==='partial'?0.5:0,blocks:[{heading:v==='correct'?'教材核对':'回到定义与边界',text:v==='correct'?q.explanation:`本次回答${v==='partial'?'遗漏关键范围':v==='uncertain'?'表述模糊，尚不能确认掌握':'混淆了核心概念'}。${q.explanation}`,citations:q.citations}],possibleCause:v==='correct'?'':'把概念关键词记住了，但未保留定义的范围与条件。',followUp:v==='correct'?'':lesson.contrast,nextPractice:v==='correct'?'隔天用不同表述再回答一次。':lesson.application}),sources,trace);
    }
  };
  try {
    await store.runAsUser(user.id,async()=>{
      study.updateSettings({minutes:60,weekdays:[0,1,2,3,4,5,6],timezone:'Asia/Hong_Kong'});
      const topics=study.topics();
      for(let i=0;i<lessons.length;i++) {
        const lesson=lessons[i], topic=topics.find(t=>t.moduleId===lesson.module&&t.section===lesson.section&&t.name===lesson.name);
        assert(topic,`教材知识点缺失：${lesson.name}`);
        const day=-13+i; setDay(day);
        const mode=(['course-qa','step-by-step','key-points','error-diagnosis'] as const)[i%4];
        const session=store.createSession(topic.name,mode,topic.moduleId,topic.section); study.bindSession(session.id,topic.id);
        store.db.prepare('UPDATE sessions SET title=? WHERE id=?').run(lesson.label,session.id);
        const citations=references[i], sources=library.validate(citations);
        const trace:Trace={skill:mode,tools:['demo_seed'],evidenceIds:citations.map(c=>c.sourceId),durationMs:0};
        const answer=answerSchema.parse({kind:'answer',title:lesson.label,insufficient:false,blocks:[{heading:'核心概念',text:lesson.summary,citations},{heading:'易混淆的边界',text:lesson.contrast,citations},{heading:'主动回忆练习',text:lesson.application,citations}],...(mode==='step-by-step'?{stepAction:'start',checkQuestion:lesson.questions[0][0]}:{})});
        library.validateTeachingContent(answer);
        store.addMessage(session.id,{role:'user',mode,text:`我正在复习《临床营养学》的${topic.section}，请帮我理解${topic.name}，尤其是容易混淆的地方。`});
        const message=store.addMessage(session.id,{role:'assistant',mode,text:'已按教材整理核心概念、易错点与主动回忆方法。',answer,sources,trace});
        store.addMessage(session.id,{role:'user',mode,text:`我之前的理解是“${lesson.questions[0][2]}”，这个理解漏掉了什么？`});
        store.addMessage(session.id,{role:'assistant',mode,text:'我们用原文核对这处概念边界。',answer:answerSchema.parse({kind:'answer',title:'纠正概念混淆',insufficient:false,blocks:[{heading:'核对结果',text:lesson.questions[0][3],citations},{heading:'用自己的话重述',text:`${lesson.contrast}\n\n${lesson.application}`,citations}],...(mode==='step-by-step'?{stepAction:'advance',checkQuestion:lesson.questions[3][0]}:{})}),sources,trace});
        if(mode==='step-by-step')store.updateSession(session.id,mode,2);
        backdate(session.id,day);
        const quizSession=store.createSession(topic.name,'self-test',topic.moduleId,topic.section); study.bindSession(quizSession.id,topic.id);
        store.db.prepare('UPDATE sessions SET title=? WHERE id=?').run(`${topic.name} · 五题自测${i===7?'（待继续）':''}`,quizSession.id);
        store.addMessage(quizSession.id,{role:'user',mode:'self-test',text:`请围绕${topic.name}出五道题，包含单选与简答，帮助我检查定义和应用边界。`});
        const quizId=store.createQuiz(quizSession.id,`${topic.name} · 定义、分类与应用`,Array.from({length:5},(_,j)=>question(lesson,topic,j)));
        store.addMessage(quizSession.id,{role:'assistant',mode:'self-test',text:'共五题，前三题单选、后两题简答。请逐题作答，提交后查看教材反馈。',quizId,sources,trace:{...trace,skill:'self-test'}});
        const pattern:('correct'|'partial'|'incorrect'|'uncertain')[][]=[['correct','correct','correct','correct','correct'],['correct','incorrect','correct','partial','correct'],['incorrect','correct','incorrect','partial','incorrect'],['correct','correct','incorrect','correct','partial'],['incorrect','correct','incorrect','incorrect','partial'],['correct','correct','correct','correct','correct'],['correct','incorrect','correct','partial','correct'],['correct','incorrect'],['correct','correct','incorrect','correct','partial'],['correct','incorrect','correct','partial','uncertain']];
        grade(quizSession.id,pattern[i]); backdate(quizSession.id,day);
        const questionIds=store.quizzes(quizSession.id)[0].questions.map(q=>q.id);
        anchors.push({lesson,topic,sessionId:session.id,messageId:message.id,questionIds});
        if(i!==7)study.completeTopic(topic.id);
        if(i!==7)put('learned',{id:topic.id,date:addDays(anchor,day),completedAt:new Date(at(day)).toISOString()});
        store.visit(topic.moduleId,topic.section,topic.name);
        store.db.prepare('UPDATE visits SET viewed_at=? WHERE user_id=? AND module_id=? AND section=? AND topic=?').run(new Date(at(day)).toISOString(),user.id,topic.moduleId,topic.section,topic.name);
      }
      // Demonstrate genuine run transitions: hooks, not fabricated analysis totals, produce the states.
      const run=async(index:number,kind:'review'|'original'|'variant',day:number,values:('correct'|'partial'|'incorrect')[],wrongId?:string)=>{
        setDay(day);const a=anchors[index]; agent.active={lesson:a.lesson,topic:a.topic};
        const detail=await study.startRun({kind,topicId:a.topic.id,...(wrongId?{wrongId}:{})});
        grade(detail.session.id,values);backdate(detail.session.id,day);return detail;
      };
      for(const [i,days] of [[0,[-9,-5]],[5,[-6,-2]]] as const)for(const day of days)await run(i,'review',day,['correct','correct','correct']);
      await run(1,'review',-2,['correct','incorrect','correct']);
      await run(2,'review',-1,['incorrect','partial','incorrect']);
      await run(3,'review',-3,['correct','correct','partial']);
      await run(4,'review',-2,['incorrect','correct','incorrect']);
      await run(6,'review',-1,['correct','correct','correct']);
      await run(8,'review',-1,['correct','incorrect','correct']);
      const wrongs=study.wrong();
      for(const [i,wrong] of wrongs.entries()) {study.enrollWrong(wrong.id,i%3!==2); if(i%3!==2)put('wrong',{id:wrong.id,enrolled:true,resolved:false,streak:0,due:addDays(anchor,i%4-1)});}
      const resolved=wrongs.find(w=>w.topicId===anchors[1].topic.id)!;
      const progressing=wrongs.find(w=>w.topicId===anchors[3].topic.id)!;
      assert(resolved&&progressing);
      await run(1,'original',-3,['correct'],resolved.id);
      await run(1,'variant',-2,['correct'],resolved.id);
      await run(1,'variant',-1,['correct'],resolved.id);
      await run(3,'variant',-1,['correct'],progressing.id);
      setDay(0);
      for(const [i,a] of anchors.entries()) {
        if(i===7)continue;
        const existing=study.get<{id:string;topicId:string;stage:number;due:string;paused:boolean}>('reviews',a.topic.id);
        study.reviewChange(existing.id,{due:addDays(anchor,[-1,0,0,1,2,7,3,0,1,4][i]),paused:i===8});
      }
      // Keep one ready review untouched so the presenter can immediately resume it.
      agent.active={lesson:anchors[2].lesson,topic:anchors[2].topic};
      const ready=await study.startRun({kind:'review',topicId:anchors[2].topic.id});
      store.db.prepare('UPDATE sessions SET title=? WHERE id=?').run('今日复习 · 脂类（可直接作答）',ready.session.id);
      const planTopics=[...anchors.map(a=>a.topic.id),...topics.filter(t=>t.moduleId==='food-nutrients'&&['EAA','可溶性膳食纤维','不饱和脂肪酸'].includes(t.name)).map(t=>t.id)];
      // Plans start 13 days ago; task transitions use service methods and a controlled study clock.
      setDay(-13);
      const plan=study.createPlan({title:'临床营养基础与应用 · 两周复习计划',topicIds:planTopics,minutes:60,weekdays:[0,1,2,3,4,5,6],timezone:'Asia/Hong_Kong',deadline:addDays(anchor,14)});
      put('plans',{...plan,createdAt:new Date(at(-13)).toISOString()});
      const planTasks=study.list<StudyTask>('tasks').filter(t=>t.planId===plan.id);
      // createPlan skips learned topics; add historical read/learn tasks explicitly with real lesson links.
      for(let day=-13;day<=0;day++) {
        setDay(day);const a=anchors[(day+13)%anchors.length];
        for(const kind of ['read','learn'] as const) {
          const id=randomUUID(); put('tasks',{id,planId:plan.id,topicId:a.topic.id,kind,title:`${kind==='read'?'阅读教材':'主动回忆'} · ${a.topic.name}`,date:addDays(anchor,day),originalDate:addDays(anchor,day),minutes:kind==='read'?5:10,status:'pending',sessionId:a.sessionId});
          const completed=study.changeTask(id,{status:'done'});
          put('tasks',{...completed,completedAt:clock.toISOString()});
          if(kind==='learn'&&a.topic.id===anchors[7].topic.id&&day===-6)put('learned',{id:a.topic.id,date:addDays(anchor,day),completedAt:clock.toISOString()});
        }
      }
      setDay(0);
      const pending=planTasks.filter(t=>t.status==='pending');
      pending.forEach((task,i)=>study.changeTask(task.id,{date:addDays(anchor,Math.floor(i/3)-1)}));
      const skip=pending.find(t=>t.kind==='read');if(skip)study.changeTask(skip.id,{status:'skipped'});
      const practice=pending.find(t=>t.kind==='practice'&&t.topicId===anchors[7].topic.id);
      if(practice) {
        agent.active={lesson:anchors[7].lesson,topic:anchors[7].topic};
        const detail=await study.startRun({kind:'practice',topicId:practice.topicId,taskId:practice.id});
        grade(detail.session.id,['correct','correct','correct']);backdate(detail.session.id,0);
      }
      const paused:StudyPlan={...plan,id:randomUUID(),title:'阶段一 · 营养素概念入门（已归档）',status:'archived',topicIds:anchors.slice(0,4).map(a=>a.topic.id),createdAt:new Date(at(-20)).toISOString()};
      put('plans',{...paused});
      // Rich personal resources with real textbook, question and conversation targets.
      for(const [i,a] of anchors.entries()) {
        const source=library.validate(evidence(a.lesson))[0];
        const base={moduleId:a.topic.moduleId,page:source.pdfPage,sha:library.metadata.sha256};
        study.saveResource({kind:'note',title:`${a.topic.name} · 定义与易错点`,body:`## 核心概念\n\n${a.lesson.summary}\n\n## 容易混淆\n\n${a.lesson.contrast}\n\n## 自我检查\n\n- [ ] ${a.lesson.questions[3][0]}\n- [ ] ${a.lesson.questions[4][0]}\n\n## 复习方法\n\n${a.lesson.application}\n\n> 这是用于产品演示的虚构学习笔记，依据当前教材整理。`,tags:['演示','概念笔记',a.lesson.section],target:{kind:'topic',topicId:a.topic.id},color:'yellow'});
        study.saveResource({kind:'bookmark',title:`教材原页 · ${a.lesson.section}`,body:`重点核对：${a.lesson.contrast}`,tags:['演示','原页',a.lesson.section],target:{kind:'page',...base},color:'green'});
        if(i<4) {
          const rect=source.bbox&&source.pageWidth&&source.pageHeight?[source.bbox[0]/source.pageWidth,source.bbox[1]/source.pageHeight,source.bbox[2]/source.pageWidth,source.bbox[3]/source.pageHeight]:null;
          assert(rect,'教材缺少原页坐标，不能伪造框选区域。');
          study.saveResource({kind:'annotation',title:`原文批注 · ${a.lesson.section}`,body:`${a.lesson.contrast}\n下次复习先看这段原文，再遮住笔记回答。`,tags:['演示','区域批注'],target:{kind:'page',...base,source,rect},color:i%2?'pink':'yellow'});
        }
        if(i<6)study.saveResource({kind:'bookmark',title:`引用收藏 · ${a.topic.name}`,body:a.lesson.summary,tags:['演示','教材证据'],target:{kind:'citation',...base,source},color:'green'});
        if(i<3) {
          study.saveResource({kind:'note',title:`答疑摘记 · ${a.topic.name}`,body:a.lesson.application,tags:['演示','对话摘记'],target:{kind:'message',sessionId:a.sessionId,itemId:a.messageId},color:'yellow'});
          const question=store.getQuestion(a.questionIds[1]);
          study.saveResource({kind:'bookmark',title:`题目收藏 · ${a.topic.name}`,body:`${question.question.prompt}\n复习时先说明理由，再选择答案。`,tags:['演示','题目'],target:{kind:'question',sessionId:question.sessionId,itemId:a.questionIds[1]},color:'pink'});
        }
      }
      const welcome=study.saveResource({kind:'note',title:'从这里开始 · 10分钟完整学习演示',body:'## 演示路线\n\n1. 查看今日任务与两周计划。\n2. 打开蛋白质答疑，核对教材引用与原页。\n3. 打开ONS五题自测，继续尚未回答的题目。\n4. 查看错题中的未解决、复测一次与已解决记录。\n5. 打开今日脂类复习，完成单选与简答。\n6. 查看笔记、收藏和原页区域批注。\n7. 查看14日趋势及知识点掌握情况。\n\n历史记录、作答和日期均为虚构演示数据；教材来源真实存在。',tags:['演示','使用指南'],target:{kind:'none'},color:'green'});
      const assistantSession=assistant.create();
      const messages=[['user','小芽，我想把临床营养复习从零散看书改为有计划学习，怎么安排？'],['assistant','可以从“营养素基础—营养筛查—营养治疗”三个层次梳理。先打开学习计划，再选一个知识点完成阅读、主动回忆和自测，最后回到错题与间隔复习。你已有两周演示计划，可从今日任务开始。'],['user','我总把脂类和脂肪混为一谈，有什么复习方法？'],['assistant','先看第二章对应原页，把“脂类”放在上层，下面分为“脂肪”和“类脂”。遮住笔记后解释这两个层次，再完成今日脂类复习。具体定义与依据请使用课程答疑并核对教材引用。'],['user','我在碳水化合物的错题上已经复测两次，怎样展示进步？'],['assistant','可在错题页查看跨日变式复测记录，再到学习分析对照首次与复测表现。演示数据包含已解决、复测一次和仍待巩固的记录，适合展示学习过程。']] as const;
      for(const [index,[role,text]] of messages.entries())assistant.save(assistantSession.id,{id:randomUUID(),role,text,status:'complete',createdAt:new Date(at(-1,10+index)).toISOString(),contextLabel:'演示学习规划 · 临床营养学'});
      setDay(0);
      const analysis=study.analysis(), dashboard=study.dashboard(), resources=study.resources();
      assert.equal(analysis.unlinked.length,0,'所有练习都应关联真实知识点');
      assert(resources.every(r=>r.sourceStatus==='available'),'资源来源必须可用');
      assert(analysis.trend.every(d=>d.completed>0),'14天趋势应有实际完成记录支持');
      const states=new Set(analysis.topics.map(t=>t.evidence));
      for(const state of ['weak','practicing','stable','insufficient'])assert(states.has(state as never),`缺少分析状态 ${state}`);
      assert(study.wrong().some(w=>w.resolved),'应有跨日两次变式正确后解决的错题');
      assert(study.wrong().some(w=>!w.resolved&&w.streak===1),'应有复测一次待巩固的错题');
      assert.equal(fingerprint(store.db,user.id),before,'已有用户的数据发生变化');
      const sessions=store.listSessions(), quizzes=sessions.flatMap(s=>store.quizzes(s.id)),questions=quizzes.flatMap(q=>q.questions);
      const counts={chapters:new Set(sessions.map(s=>s.moduleId)).size,topics:anchors.length,sessions:sessions.length,messages:sessions.reduce((n,s)=>n+store.messages(s.id).length,0),quizzes:quizzes.length,questions:questions.length,graded:questions.filter(q=>q.status==='graded').length,unanswered:questions.filter(q=>q.status==='unanswered').length,uncertain:questions.filter(q=>q.feedback?.verdict==='uncertain').length,wrong:study.wrong().length,resolved:study.wrong().filter(w=>w.resolved).length,plans:dashboard.plans.length,tasks:study.list('tasks').length,learned:dashboard.learned.length,reviews:dashboard.reviews.length,runs:dashboard.runs.length,notes:resources.filter(r=>r.kind==='note').length,bookmarks:resources.filter(r=>r.kind==='bookmark').length,annotations:resources.filter(r=>r.kind==='annotation').length,assistantMessages:messages.length};
      const manifest={version:1,userId:user.id,username,anchorDate:anchor,timezone:'Asia/Hong_Kong',createdAt:new Date().toISOString(),databasePath,syntheticHistory:true,counts,assistantSessionId:assistantSession.id,welcomeNoteId:welcome.id,readyReviewSessionId:ready.session.id,lessons:anchors.map(a=>({title:a.lesson.label,topicId:a.topic.id,moduleId:a.topic.moduleId,sessionId:a.sessionId,firstQuizSessionId:store.getQuestion(a.questionIds[0]).sessionId})),analysisStates:Object.fromEntries([...states].map(state=>[state,analysis.topics.filter(t=>t.evidence===state).length])),existingUserDataUnchanged:true};
      writeFileSync(manifestPath,JSON.stringify(manifest,null,2),'utf8');
      writeFileSync(path.join(reportDir,'verification.json'),JSON.stringify({verifiedAt:new Date().toISOString(),foreignKeyCheck:store.db.prepare('PRAGMA foreign_key_check').all(),integrity:store.db.prepare('PRAGMA integrity_check').all(),unlinkedQuestions:analysis.unlinked.length,resourcesAvailable:resources.length,trend:analysis.trend,counts,existingUserDataUnchanged:true},null,2),'utf8');
      const backup=JSON.parse(readFileSync(path.join(reportDir,'backup.json'),'utf8')).backup;
      writeFileSync(credentialsPath,`用户名：${username}\n密码：${password}\n显示名：${user.displayName}\n账号角色：普通用户\n登录地址：http://127.0.0.1:3000\n数据基准日期：${anchor}（Asia/Hong_Kong）\n\n本账号已准备完整中文演示数据。账号和密码均已通过应用认证验证。\n\n【启动】\n在 D:\\Zyy_Projectes\\PiForLearn 执行 npm start，打开上述地址后登录。\n若修改了前端源码，请先执行 npm run build。\n\n【数据规模】\n${JSON.stringify(counts,null,2)}\n\n【建议演示顺序：约10～15分钟】\n1. 学习计划：查看“临床营养基础与应用 · 两周复习计划”、今日任务、历史完成、未来安排和跳过任务。\n2. 课程答疑：打开“蛋白质：从氨基酸到组织修复”，展示多轮答疑、教材引用、原页定位。\n3. 五项教学：学习记录包含答疑、分步讲解、重点梳理、自测练习和错因诊断；分步记录可继续。\n4. 自测练习：打开“ONS · 五题自测（待继续）”，前两题已有评分，后三题可现场继续。\n5. 错题复习：比较未解决、变式复测一次和跨日两次变式正确后已解决的记录；原始回答保留。\n6. 今日复习：打开“今日复习 · 脂类（可直接作答）”，展示单选与简答及复习调度。\n7. 笔记收藏：搜索“演示”，展示概念笔记、教材原页、引用、对话摘记、题目收藏与四处真实区域批注。\n8. 学习分析：查看14日连续完成趋势，比较首次与复测，展示薄弱、练习中、稳定与证据不足状态。\n9. 教材与图谱：打开第二章与第六章，展示共享教材原页和既有知识图谱。\n10. 小芽助手：打开后自动恢复最近六条预置聊天，可继续提问学习规划。\n\n【说明】\n学习者、学习日期、作答、反馈和对话均为虚构演示内容，依据当前教材编写；没有批量调用在线模型。\n教材引用均验证为当前可用原文；未修改共享教材与管理员既有数据。\n历史日期为${addDays(anchor,-13)}至${anchor}，今日与逾期状态会随日期自然变化。\n单题保留评分待确认样例，不将其计为已掌握；暂未作答的题目可现场演示。\n现场继续教学、评分或小芽对话会使用项目现有模型配置与网络。\n\n【文件与恢复】\n数据清单：artifacts/demo-account/manifest.json\n校验报告：artifacts/demo-account/verification.json\n演示脚本：docs/演示账号与演示流程.md\n数据库备份：${backup}\n重复执行 npx tsx scripts/seed-demo.ts 会检测本账号并跳过，不会重复灌入或重置用户操作。\n备份恢复会影响数据库全部账号，请仅在确认需要整库回退且服务已停止时使用。\n`,'utf8');
      console.log(JSON.stringify({username,counts,manifestPath,existingUserDataUnchanged:true},null,2));
    });
    await accounts.login(username,password);
    assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(),[]);
    assert.equal(String(store.db.prepare('PRAGMA integrity_check').get()?.integrity_check),'ok');
  } finally { store.close(); }
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
