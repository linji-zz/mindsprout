export const rarityOrder = ['common', 'rare', 'epic', 'legendary'] as const;
export type Rarity = typeof rarityOrder[number];
export type EquipSlot = 'hat' | 'companion' | 'background';
export type CollectionSlot = EquipSlot | 'display';
export const collectionThemeIds = ['forest', 'space', 'ocean', 'starlight', 'candy', 'coral', 'snow', 'clockwork'] as const;
export type ThemeId = typeof collectionThemeIds[number];
export const rarityLabels: Record<Rarity, string> = { common: '普通', rare: '稀有', epic: '史诗', legendary: '传说' };
export const slotLabels: Record<CollectionSlot, string> = { hat: '头饰', companion: '背包挂饰', background: '背景', display: '展示藏品' };
const collectionArtVersion = '20261031-explorer';
export const collectionImage = (id: string) => `/collections/${id}.webp?v=${collectionArtVersion}`;
export const rarityPrices: Record<Rarity, number> = { common: 100, rare: 300, epic: 800, legendary: 1500 };
export const cashPrices: Partial<Record<Rarity, number>> = { rare: 3, epic: 8, legendary: 15 };
export const rarityWeights: Record<Rarity, number> = { common: 60, rare: 30, epic: 9, legendary: 1 };
export const collectionThemes = [
  // Keep the saved theme and item IDs so existing collections and equipment carry over.
  { id: 'forest' as const, name: '晨露花园', description: '收集一滴晨露，让好奇心慢慢发芽。', color: '#648d43' },
  { id: 'space' as const, name: '云端书屋', description: '把书页翻向云端，收藏每一份新知。', color: '#528b8b' },
  { id: 'ocean' as const, name: '琉光工坊', description: '让灵感折射成光，把探索装进口袋。', color: '#a17caa' },
  { id: 'starlight' as const, name: '星河旅站', description: '搭上星光的小列车，让好奇心驶向更远的地方。', color: '#8278b5' },
  { id: 'candy' as const, name: '糖果小镇', description: '把每一点进步，收藏成一颗甜甜的小惊喜。', color: '#c17f99' },
  { id: 'coral' as const, name: '珊瑚海湾', description: '潜入清亮的海湾，捡起一份又一份新发现。', color: '#4a9fa5' },
  { id: 'snow' as const, name: '雪境营地', description: '在温柔的雪光里，点亮认真前行的小小勇气。', color: '#7896b8' },
  { id: 'clockwork' as const, name: '发条城堡', description: '转动小小的齿轮，让想法在一次次尝试中成形。', color: '#ad8d63' },
];
export interface Collectible { id: string; name: string; description: string; theme: ThemeId; rarity: Rarity; slot: CollectionSlot; image: string; price: number; cashPrice?: number }
const names = {
  forest: ['晨露叶环', '露珠种子', '晨露小径', '森林之心'],
  space: ['书页发饰', '口袋小书', '云端书庭', '星辰水晶'],
  ocean: ['琉光护目镜', '棱镜挂饰', '琉光小工坊', '深海珍珠'],
};
const descriptions = {
  forest: ['把清晨的露珠，轻轻别在嫩叶旁。', '挂在背包上的一颗小种子，装着慢慢长大的愿望。', '沿着晨露小径，走进留给小芽的花园。', '透明绿心中，一株新芽正悄悄生长。'],
  space: ['把一页空白书页，别成新的灵感。', '随身带一本小书，让好奇心一路相伴。', '让云朵托起书庭，给探索留一个温柔角落。', '藏在书页与云朵间的一颗清亮星光。'],
  ocean: ['把晶莹的小镜片推上额顶，准备下一次发现。', '挂在肩带旁的小棱镜，收藏灵感折射的颜色。', '在琉光小工坊，把每个想法慢慢打磨成形。', '由琉璃花瓣轻托，珍藏一颗温润的探索之珠。'],
};
const suffixes = ['hat', 'companion', 'background', 'treasure'];
const slots: CollectionSlot[] = ['hat', 'companion', 'background', 'display'];
const originalCollectibles: Collectible[] = (['forest', 'space', 'ocean'] as const).flatMap(theme => rarityOrder.map((rarity, index) => ({
  id: `${theme}-${suffixes[index]}`, name: names[theme][index], description: descriptions[theme][index],
  theme, rarity, slot: slots[index], image: collectionImage(`${theme}-${suffixes[index]}`),
  price: rarityPrices[rarity], cashPrice: cashPrices[rarity],
})));
// Each new series has four headbands, three charms, two stages and one display treasure.
const expansionSpecs: { theme: ThemeId; items: [string, string, string, Rarity, CollectionSlot][] }[] = [
  { theme: 'starlight', items: [
    ["star-hat","星砂发箍","把一颗小星星戴在额前，准备出发去探索。","common","hat"],
    ["moon-hat","弯月发箍","月牙轻轻靠在发箍上，陪你守住安静的专注。","common","hat"],
    ["comet-hat","彗尾发箍","留住一道轻盈的彗尾，让灵感从头顶划过。","common","hat"],
    ["orbit-hat","星环发箍","绕着小行星转一圈，再发现一个新问题。","common","hat"],
    ["ticket-companion","星轨车票","把通往新知的车票，悄悄挂在背包边。","rare","companion"],
    ["rocket-companion","迷你火箭","一枚口袋里的小火箭，载着好奇心慢慢升空。","rare","companion"],
    ["bottle-companion","星尘瓶","收集沿途的微光，把今天的发现装进小瓶。","rare","companion"],
    ["platform-background","月台微光","空着的星河月台，正等你开启下一段旅程。","epic","background"],
    ["observatory-background","星穹观测台","在安静的观测台上，为每一个问题找到坐标。","epic","background"],
    ["treasure","银河罗盘","转动流光的罗盘，找到属于自己的探索方向。","legendary","display"],
  ] },
  { theme: 'candy', items: [
    ["mint-hat","薄荷发箍","一抹清凉的薄荷绿，为新的学习日提提神。","common","hat"],
    ["caramel-hat","焦糖发箍","把温柔的焦糖色，戴成今天的小小奖励。","common","hat"],
    ["berry-hat","莓果发箍","红红的小莓果，为认真努力的你添一点甜。","common","hat"],
    ["sugar-hat","糖霜发箍","轻轻一圈糖霜，圈住今天闪亮的好心情。","common","hat"],
    ["lollipop-companion","旋糖挂饰","一圈一圈的旋糖，像慢慢积累起来的进步。","rare","companion"],
    ["pudding-companion","奶糖布丁","把一份软软的甜蜜，留在随身的小角落。","rare","companion"],
    ["jar-companion","彩糖罐","攒下一粒粒彩糖，也攒下每一次小小收获。","rare","companion"],
    ["plaza-background","糖霜广场","走进甜甜的广场，让休息也成为成长的一部分。","epic","background"],
    ["bakery-background","奶油烘焙屋","在奶油色的小屋前，等一份刚出炉的灵感。","epic","background"],
    ["treasure","甜梦水晶盒","晶莹的小盒子里，珍藏着努力之后的甜梦。","legendary","display"],
  ] },
  { theme: 'coral', items: [
    ["shell-hat","贝壳发箍","让一枚小贝壳，陪你听见知识海洋的回声。","common","hat"],
    ["coral-hat","珊枝发箍","圆润的小珊枝，记录着向上生长的好奇心。","common","hat"],
    ["wave-hat","浪花发箍","把一朵轻轻的浪花，戴成出发时的勇气。","common","hat"],
    ["starfish-hat","海星发箍","五角小海星，陪你从不同方向寻找答案。","common","hat"],
    ["jellyfish-companion","水母铃","透明的小水母，轻轻摇出海湾里的灵感。","rare","companion"],
    ["conch-companion","回声海螺","把听过的问题装进海螺，慢慢等到答案。","rare","companion"],
    ["anchor-companion","珊湾船锚","一个小小的锚，稳稳留住今天学会的东西。","rare","companion"],
    ["garden-background","珊瑚浅庭","在清澈的浅庭里，给探索留一片安静的空地。","epic","background"],
    ["pier-background","潮汐栈桥","沿着海湾栈桥，把每一步发现带向远方。","epic","background"],
    ["treasure","潮汐宝匣","海水般清亮的宝匣，收藏一颗发光的探索之心。","legendary","display"],
  ] },
  { theme: 'snow', items: [
    ["snowflake-hat","雪晶发箍","别上一枚小雪晶，让思绪变得清亮起来。","common","hat"],
    ["icicle-hat","冰芽发箍","晶亮的小冰芽，也有慢慢长大的耐心。","common","hat"],
    ["aurora-hat","极光发箍","把柔柔的极光，系在每一次新发现旁。","common","hat"],
    ["pine-hat","雪松发箍","一枝小雪松，在安静的时光里陪你坚持。","common","hat"],
    ["lantern-companion","暖雪提灯","一盏温暖的小灯，照亮还没弄懂的地方。","rare","companion"],
    ["sled-companion","雪橇挂饰","小雪橇装着今天的收获，轻轻滑向明天。","rare","companion"],
    ["globe-companion","口袋雪景","把一片安静的雪景，收进透明的小圆球。","rare","companion"],
    ["camp-background","雪松营地","松枝与灯光之间，留着属于你的温暖位置。","epic","background"],
    ["lake-background","冰湖夜色","冰湖映着柔光，让新的想法慢慢浮现。","epic","background"],
    ["treasure","极光雪晶灯","将一束极光封存在雪晶中，照亮漫长的探索。","legendary","display"],
  ] },
  { theme: 'clockwork', items: [
    ["gear-hat","齿轮发箍","戴上圆圆的小齿轮，启动今天的思考。","common","hat"],
    ["key-hat","金钥发箍","一把小金钥匙，等你打开新的知识之门。","common","hat"],
    ["spring-hat","弹簧发箍","给灵感一点弹力，轻轻跃过眼前的小难题。","common","hat"],
    ["crown-hat","发条小冠","把坚持转成发条，为每一次尝试加一点力。","common","hat"],
    ["owl-companion","机械鸮挂饰","一枚安静的小机械鸮，守着背包里的新发现。","rare","companion"],
    ["watch-companion","口袋时计","收好一点一滴的时间，也收好一点一滴的进步。","rare","companion"],
    ["winder-companion","发条钥匙","转动小小的钥匙，给下一次探索攒满动力。","rare","companion"],
    ["courtyard-background","齿轮中庭","在齿轮轻转的中庭里，把零散想法拼成答案。","epic","background"],
    ["tower-background","钟塔露台","站上钟塔的小露台，看看今天又向前走了多远。","epic","background"],
    ["treasure","时光发条心","透明的发条心中，每一次转动都珍藏着努力。","legendary","display"],
  ] },
];
export const collectibles: Collectible[] = [
  ...originalCollectibles,
  ...expansionSpecs.flatMap(({ theme, items }) => items.map(([suffix, name, description, rarity, slot]) => ({
    id: `${theme}-${suffix}`, name, description, theme, rarity, slot,
    image: collectionImage(`${theme}-${suffix}`), price: rarityPrices[rarity], cashPrice: cashPrices[rarity],
  }))),
];
export type LearningMetric = 'practice' | 'review' | 'wrong' | 'topics' | 'days';
export interface AchievementDefinition { id: string; name: string; description: string; metric: LearningMetric; target: number; reward: number; image: string }
const badge = (id: string, name: string, metric: LearningMetric, target: number, reward: number, description: string): AchievementDefinition => ({
  id, name, metric, target, reward, description, image: collectionImage(`badge-${metric}`),
});
export const achievementDefinitions = [
  badge('practice-1', '第一步的小勇气', 'practice', 1, 100, '首次完成一组练习'),
  badge('practice-10', '练习小能手', 'practice', 10, 100, '累计完成 10 组练习'),
  badge('practice-50', '笃行的力量', 'practice', 50, 200, '累计完成 50 组练习'),
  badge('review-1', '温故知新', 'review', 1, 50, '首次完成一组复习'),
  badge('review-10', '记忆的花园', 'review', 10, 100, '累计完成 10 组复习'),
  badge('wrong-1', '跨过小山丘', 'wrong', 1, 50, '解决第一道错题'),
  badge('wrong-10', '难题探险家', 'wrong', 10, 100, '累计解决 10 道错题'),
  badge('topics-10', '新知萌芽', 'topics', 10, 50, '累计标记 10 个知识点已学'),
  badge('topics-30', '枝繁叶茂', 'topics', 30, 100, '累计标记 30 个知识点已学'),
  badge('days-3', '三日小约定', 'days', 3, 50, '累计 3 天完成练习或复习'),
  badge('days-7', '七日有所得', 'days', 7, 100, '累计 7 天完成练习或复习'),
  badge('days-30', '慢慢长大的你', 'days', 30, 200, '累计 30 天完成练习或复习'),
];
export interface InventoryItem { itemId: string; acquiredAt: string; source: string }
export interface UnlockedAchievement { id: string; unlockedAt: string }
export interface RewardTransaction { id: string; amount: number; label: string; createdAt: string }
export interface CollectionOrder { id: string; kind: 'coins' | 'mock' | 'draw' | 'box'; cost: number; itemIds: string[]; createdAt: string }
export interface CollectionState {
  balance: number; dailyEarned: number; dailyLimit: number; day: string;
  inventory: InventoryItem[]; achievements: UnlockedAchievement[];
  metrics: Record<LearningMetric, number>; equipment: Partial<Record<EquipSlot, string>>;
  showcase: (string | null)[]; pity: { epic: number; legendary: number };
  transactions: RewardTransaction[]; orders: CollectionOrder[]; revision: number;
}
export interface DrawResult { itemId: string; duplicate: boolean; refund: number; guaranteed?: 'epic' | 'legendary' }
export interface CollectionActionResult { state: CollectionState; results?: DrawResult[] }
export const DRAW_COST = 100, BOX_COST = 400, DAILY_LIMIT = 100;
