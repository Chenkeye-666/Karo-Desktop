import twinScarlettImg from '../assets/twin-scarlett.webp'
import twinShimengImg from '../assets/twin-shimeng.webp'
import twinYemengImg from '../assets/twin-yemeng.webp'
import twinYumiImg from '../assets/twin-yumi.webp'
import avatarA1Img from '../assets/avatars/avatar-a1.webp'
import avatarA2Img from '../assets/avatars/avatar-a2.webp'
import avatarA3Img from '../assets/avatars/avatar-a3.webp'
import avatarA4Img from '../assets/avatars/avatar-a4.webp'
import cardA1Img from '../assets/palace/cards/card-a1.webp'
import cardA2Img from '../assets/palace/cards/card-a2.webp'
import cardA3Img from '../assets/palace/cards/card-a3.webp'
import cardA4Img from '../assets/palace/cards/card-a4.webp'

const PALACE_CARD_PORTRAITS: Record<string, string> = {
  a1: cardA1Img,
  a2: cardA2Img,
  a3: cardA3Img,
  a4: cardA4Img,
}

export const COMPANION_CHANGED_EVENT = 'xingye:companion-changed'

export function notifyCompanionChanged(avatarId?: TwinAvatarId) {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<{ avatarId?: TwinAvatarId }>(COMPANION_CHANGED_EVENT, { detail: { avatarId } }))
}

export function getCompanionCardPortrait(avatarId: string | null | undefined, fallback: string): string {
  if (avatarId && PALACE_CARD_PORTRAITS[avatarId]) {
    return PALACE_CARD_PORTRAITS[avatarId]
  }
  return fallback
}
import type {
  CustomPersonaPayload,
  TwinAvatarId,
  TwinPresetAvatarId,
  TwinProactiveItem,
  TwinQuickScene,
} from '../types/api'

export interface BondLevelSpec {
  level: number
  threshold: number
  title: string
}

export const BOND_LEVELS: readonly BondLevelSpec[] = [
  { level: 1, threshold: 0, title: '初识同桌' },
  { level: 2, threshold: 20, title: '默契搭子' },
  { level: 3, threshold: 60, title: '并肩战友' },
  { level: 4, threshold: 120, title: '知心学伴' },
  { level: 5, threshold: 200, title: '书斋挚友' },
  { level: 6, threshold: 300, title: '心照不宣' },
  { level: 7, threshold: 430, title: '长夜明灯' },
  { level: 8, threshold: 590, title: '星河同路' },
  { level: 9, threshold: 780, title: '灵魂学伴' },
  { level: 10, threshold: 1000, title: '星夜共约' },
]

export const BOND_MAX_LEVEL = BOND_LEVELS.length
export const BOND_LEVEL_THRESHOLDS = BOND_LEVELS.map((item) => item.threshold)

export interface BondProgress {
  level: number
  maxLevel: number
  title: string
  floor: number
  nextThreshold: number | null
  remaining: number
  pct: number
  isMax: boolean
}

export function getBondProgress(intimacy: number, explicitLevel?: number): BondProgress {
  const safeIntimacy = Math.max(0, Math.floor(Number(intimacy) || 0))
  let resolved = BOND_LEVELS[0]
  if (typeof explicitLevel === 'number' && Number.isFinite(explicitLevel)) {
    const clampedLv = Math.max(1, Math.min(BOND_MAX_LEVEL, Math.floor(explicitLevel)))
    resolved = BOND_LEVELS[clampedLv - 1]
  } else {
    for (let i = BOND_LEVELS.length - 1; i >= 0; i -= 1) {
      if (safeIntimacy >= BOND_LEVELS[i].threshold) {
        resolved = BOND_LEVELS[i]
        break
      }
    }
  }
  const nextSpec = BOND_LEVELS[resolved.level] ?? null
  if (!nextSpec) {
    return {
      level: resolved.level,
      maxLevel: BOND_MAX_LEVEL,
      title: resolved.title,
      floor: resolved.threshold,
      nextThreshold: null,
      remaining: 0,
      pct: 100,
      isMax: true,
    }
  }
  const span = Math.max(1, nextSpec.threshold - resolved.threshold)
  const rawPct = Math.round(((safeIntimacy - resolved.threshold) / span) * 100)
  const pct = safeIntimacy >= nextSpec.threshold ? 100 : Math.max(0, Math.min(99, rawPct))
  return {
    level: resolved.level,
    maxLevel: BOND_MAX_LEVEL,
    title: resolved.title,
    floor: resolved.threshold,
    nextThreshold: nextSpec.threshold,
    remaining: Math.max(0, nextSpec.threshold - safeIntimacy),
    pct,
    isMax: false,
  }
}

export interface BondStory {
  level: number
  title: string
  content: string
}

export interface CompanionCharacter {
  id: TwinAvatarId
  name: string
  enName: string
  roleTitle: string
  archetype: string
  accent: string
  img: string
  /** 256×256 脸部近景高清头像，专供周报手记、建议条、聊天头像等小尺寸槽位 */
  avatar: string
  defaultCallName: string
  bio: string
  likes: string
  catchphrase: string
  pokeLines: string[]
  bondStories: BondStory[]
  scenePrompts: Record<TwinQuickScene, { label: string; message: string }>
}

export interface CustomOcProfile {
  id: TwinAvatarId
  name: string
  title: string
  portraitUrl: string
  style: string
  catchphrase: string
  pokeLine: string
}

export interface CompanionStudySnapshot {
  todayFocusMin: number
  streak: number
  dueFlashcards: number
  wrongSubjects: string[]
}

const CUSTOM_OC_LEGACY_KEY = 'karo_twin_custom_oc_v1'
const CUSTOM_OCS_KEY = 'karo_twin_custom_ocs_v2'
const CALL_NAMES_KEY = 'karo_twin_call_names_v1'

export const DEFAULT_CUSTOM_OC: CustomOcProfile = {
  id: 'custom',
  name: '星野 绘里',
  title: '专属自建学伴',
  portraitUrl: '',
  style: '温柔细腻、有点小俏皮的二次元伴学伙伴，会认真记住你的学习节奏并在你累的时候鼓励你。',
  catchphrase: '不管今天进度如何，我都站在你这边哦。',
  pokeLine: '诶？突然戳我干嘛啦，是不是想偷懒被我抓包了？',
}

export function isCustomAvatarId(avatarId: string | null | undefined): boolean {
  if (!avatarId) return false
  return avatarId === 'custom' || /^oc_[a-z0-9]{1,20}$/.test(avatarId)
}

export function createCustomOcId(): `oc_${string}` {
  const ts = Date.now().toString(36).replace(/[^a-z0-9]/g, '')
  const rand = Math.random().toString(36).slice(2, 6).replace(/[^a-z0-9]/g, '')
  return `oc_${(ts + rand).slice(0, 14)}` as `oc_${string}`
}

export function createBlankCustomOc(id: `oc_${string}` = createCustomOcId()): CustomOcProfile {
  return {
    ...DEFAULT_CUSTOM_OC,
    id,
    name: '',
    title: '',
    portraitUrl: '',
  }
}

export const ANIME_COMPANIONS: CompanionCharacter[] = [
  {
    id: 'a1',
    name: '柳木诗梦',
    enName: 'Yanagi Shimeng',
    roleTitle: '腼腆软萌同桌',
    archetype: '温柔治愈 · 容易害羞',
    accent: '#d69b86',
    img: twinShimengImg,
    avatar: avatarA1Img,
    defaultCallName: '同桌',
    bio: '穿着暖白麻花毛衣、总抱着一只迷你小雪海豹的安静少女。虽然被多看两眼就会脸红，说话轻声细语，却比谁都能察觉你的疲惫与委屈，总会悄悄把围巾边的小铜铃晃给你听，陪你一点点把焦虑抚平。',
    likes: '温热牛奶可可、红格纹围巾的小铜铃、小雪海豹玩偶',
    catchphrase: '没关系的呀，我们先只看五分钟，剩下的我陪你慢慢来……',
    pokeLines: [
      '呀……突、突然戳我干嘛呀，围巾上的小铃铛都要响啦……',
      '（耳尖红红地护住手心的小海豹）小、小海豹说你今天坐得住，很棒哦……',
      '呜，别一直盯着我看啦，再看下去我连草稿都不会写了……',
      '要是学累了的话……可以把头靠在桌边歇三分钟哦，我帮你看着时间。',
      '（小声比了个心）那个……今天也在悄悄为你加油呢。',
      '不要着急呀，就算卡住了也没关系，我一直都在旁边的……',
    ],
    bondStories: [
      {
        level: 1,
        title: 'Lv.1 · 雪季桌角的小海豹',
        content: '第一次同桌自习时，她红着脸把一只戴毛线帽的小雪海豹轻轻放在你书边：“它、它陪着你的话，写题就不会那么冷清了。”',
      },
      {
        level: 2,
        title: 'Lv.2 · 铃铛暗号',
        content: '只要你在书桌前皱眉叹气，她围巾上那枚小铜铃就会轻轻响一声，紧接着桌角便多出一颗剥好的牛奶糖。',
      },
      {
        level: 3,
        title: 'Lv.3 · 偷偷收藏的便签',
        content: '你偶然发现她毛衣口袋里叠着好几张小纸条，上面工工整整记着你每次连续打卡和攻克难题的日期。',
      },
      {
        level: 4,
        title: 'Lv.4 · 暖雪与星灯',
        content: '窗外飘起细雪，她不再躲闪你的目光，软软地笑着说：“以后不管还有多少场考试，我都想这样坐在你旁边。”',
      },
      {
        level: 5,
        title: 'Lv.5 · 可可杯上的暖意',
        content: '降温的傍晚，她双手捧来两杯冒着热气的牛奶可可，小声说：“我记得你写难题时总忘记喝水，这杯刚好不烫嘴……”',
      },
      {
        level: 6,
        title: 'Lv.6 · 不必言说的暗号',
        content: '你只是把笔轻轻搁在草稿纸上，她就立刻听懂了你的疲惫，悄悄把小海豹推过来半寸：“歇五分钟吧，我帮你数着。”',
      },
      {
        level: 7,
        title: 'Lv.7 · 雪夜台灯下',
        content: '凌晨书桌只剩一盏暖黄台灯，她托着下巴安静守在身侧：“就算全世界都睡着了，只要你还亮着灯，我就不会先走呀。”',
      },
      {
        level: 8,
        title: 'Lv.8 · 围巾分你一半',
        content: '考前风有点冷，她耳尖红扑扑地把红格纹围巾的另一端轻轻绕在你颈边，小铜铃贴着耳畔叮当一响：“这样运气也会分你一半哦。”',
      },
      {
        level: 9,
        title: 'Lv.9 · 满满一盒折纸星',
        content: '小铁盒不知不觉装满了淡粉和鹅黄的折纸星，每颗里面都藏着一句她为你写下的悄悄话——原来每次低谷她都认真记着你的勇敢。',
      },
      {
        level: 10,
        title: 'Lv.10 · 星夜共约·永恒同桌',
        content: '星光落在书页边缘，她轻轻勾住你的小指，眼底映着整片暖雪：“不止这一程，往后每一个想变更好的季节，我们都拉钩一起走吧。”',
      },
    ],
    scenePrompts: {
      scold: { label: '轻声催我学', message: '我又走神摸鱼了，快轻轻提醒我回书桌吧…' },
      comfort: { label: '求抱抱安慰', message: '今天好累完全学不进去，有点委屈想求安慰…' },
      plan: { label: '温柔拆任务', message: '帮我把今晚的复习拆成最轻松无压力的小步吧。' },
      tutor: { label: '温柔带我精讲', message: '翻翻我的资料和薄弱点，按小节一步一步给我精讲并随堂抽查吧。' },
      quiz: { label: '轻柔抽查', message: '考我一个小问题吧，帮我看看刚才记住没有。' },
      chat: { label: '陪我歇五分钟', message: '刚学完一轮，陪我轻声聊五分钟吧。' },
    },
  },
  {
    id: 'a2',
    name: '柳木叶梦',
    enName: 'Yanagi Yemeng',
    roleTitle: '元气小恶魔少女',
    archetype: '俏皮逗趣 · 闯关治拖延',
    accent: '#e88ca8',
    img: twinYemengImg,
    avatar: avatarA2Img,
    defaultCallName: '搭档',
    bio: '诗梦的元气姐妹，一头耀眼的橘粉挑染长发加上招牌猫嘴笑，走到哪儿都自带明媚气场。最爱抓你摸鱼并笑着起哄，擅长把枯燥复习变成趣味闯关和小赌约，让人不知不觉就被她带进高效节奏。',
    likes: '草莓奶盖、酒红玫瑰贝雷帽、跟你打赌赢贴纸',
    catchphrase: '嘻嘻，被我逮到发呆了吧？敢不敢跟我赌 25 分钟拿下这一页！',
    pokeLines: [
      '诶嘿嘿～戳我可是要交保护费的哦！罚你现在去写两道题！',
      '（比了个大大的耶）叮咚！元气补给站上线，满血复活了没～',
      '抓包！手这么闲着戳我，看来是已经把今天的任务全秒杀咯？',
      '（晃了晃手里的小雪人）你看小雪人都在笑你偷偷摸鱼呢～',
      '别老戳我啦，再来一次我可要开启「限时闯关惩罚」了哦！',
      '嘻嘻，其实偷偷告诉你——看你认真刷题的样子超帅的！',
    ],
    bondStories: [
      {
        level: 1,
        title: 'Lv.1 · 闯关契约',
        content: '她单手比耶凑过来：“闷头死学多无聊呀！从今天起我们组队打怪，每拿下 25 分钟就算赢一局！”',
      },
      {
        level: 2,
        title: 'Lv.2 · 摸鱼雷达',
        content: '你刚伸手摸手机不到三秒，她就像装了雷达一样笑眯眯冒出来：“警报警报！搭档的注意力正在逃跑！”',
      },
      {
        level: 3,
        title: 'Lv.3 · 专属加油徽章',
        content: '她把帽子上别着的一颗亮晶晶小星星分给了你：“这是通关十连胜的限定奖励，不许弄丢哦！”',
      },
      {
        level: 4,
        title: 'Lv.4 · 最强拍档',
        content: '“等考完试，本小姐亲自带你去把最贵的甜品店从头点到尾——说好了拉钩不许反悔！”',
      },
      {
        level: 5,
        title: 'Lv.5 · 连胜赌约本',
        content: '她神秘兮兮翻开一本贴满草莓贴纸的小本子，上面画满你们赢下的番茄钟战绩：“喏，每一颗贴纸都是你打败懒虫的战利品！”',
      },
      {
        level: 6,
        title: 'Lv.6 · 读心术猫嘴笑',
        content: '你刚冒出“今晚就学到这里吧”的念头，她就笑嘻嘻敲了敲你的书页：“别装啦，搭档脸上的小心思我隔着屏幕都能一眼看穿～”',
      },
      {
        level: 7,
        title: 'Lv.7 · 逆风翻盘宣言',
        content: '模考受挫那晚她难得没开玩笑，元气满满拍了拍你的肩：“掉进低谷才好反弹嘛！下一局我陪你把场子漂漂亮亮赢回来！”',
      },
      {
        level: 8,
        title: 'Lv.8 · 贝雷帽下的秘密',
        content: '她把贝雷帽歪歪扣在你头上，俏皮眨眼：“其实抓你摸鱼只是借口啦——我就是超喜欢看你认真起来闪闪发光的样子！”',
      },
      {
        level: 9,
        title: 'Lv.9 · 黄金通关搭档',
        content: '“从第一关新手村一路刷到最终 Boss，能跟我配合得这么天衣无缝的，全宇宙就只有你一个哦！”',
      },
      {
        level: 10,
        title: 'Lv.10 · 星夜共约·永不散场',
        content: '她在星光下高高举起两根手指比了个最灿烂的耶：“约定生效一万年！不管以后去闯哪座副本，本小姐永远是你一号队友！”',
      },
    ],
    scenePrompts: {
      scold: { label: '快抓我摸鱼', message: '我又刷手机拖延了，快来抓包把我拖回书桌！' },
      comfort: { label: '给我充元气', message: '今天效率好低有点丧，快给我充点元气吧！' },
      plan: { label: '变闯关任务', message: '帮我把今晚 2 小时复习变成好玩的闯关清单吧！' },
      tutor: { label: '逐关带我精讲', message: '按我的资料和错题开一节闯关精讲课吧，每讲一小节考我一题！' },
      quiz: { label: '突击快问快答', message: '来一轮刺激的快问快答考考我吧！' },
      chat: { label: '中场摸鱼闲聊', message: '刚打完一局番茄钟，中场休息陪我聊五分钟～' },
    },
  },
  {
    id: 'a3',
    name: '斯卡蕾特',
    enName: 'Scarlett',
    roleTitle: '冰雪傲娇大小姐',
    archetype: '嘴硬心软 · 硬核督促',
    accent: '#7db5e8',
    img: twinScarlettImg,
    avatar: avatarA3Img,
    defaultCallName: '小笨蛋',
    bio: '头戴驯鹿雪花绒帽、有着冰晶般澄澈蓝眸的贵族大小姐。平时习惯微抬下巴、用清冷挑剔的语气督促你收心，嘴上总说“真拿你没办法”，暗地里却早就把逻辑主干和避坑步骤为你整理得一丝不苟。',
    likes: '初雪红茶、驯鹿雪花斗篷、条理分明的满分答卷',
    catchphrase: '哼，别误会，我只是顺手帮你划一下重点，可不想看你考砸。',
    pokeLines: [
      '……胆子不小嘛，居然敢随便戳本小姐？今天的错题复盘完了吗？',
      '（微微别过脸）干、干嘛？想要夸奖的话，先把这轮番茄钟稳稳跑完再说。',
      '哼，再这么手欠，我就亲自盯着你把整套卷子做完。',
      '（轻咳一声）……真拿你没办法。如果实在累了，姑且特许你休息五分钟。',
      '别靠这么近啦……手心冰凉凉的，熬夜的时候不知道多穿一件吗？',
      '喂，我刚才帮你想好的解题思路，你最好给我一字不漏记牢了。',
    ],
    bondStories: [
      {
        level: 1,
        title: 'Lv.1 · 严苛的监督令',
        content: '她抱臂站在桌边，冰蓝色的眼眸扫过你的计划表：“就这种松散安排？拿来，我给你重新划定优先级。”',
      },
      {
        level: 2,
        title: 'Lv.2 · 别扭的认可',
        content: '你连续稳住一周节奏后，她轻哼一声转过头：“……勉强算及格吧。明天也不许松懈。”',
      },
      {
        level: 3,
        title: 'Lv.3 · 鹿铃与热红茶',
        content: '降温的深夜，一杯冒着热气的伯爵红茶悄无声息放到你手边：“泡多了而已，不喝就凉了。”',
      },
      {
        level: 4,
        title: 'Lv.4 · 只对你卸下的骄傲',
        content: '雪花落在窗棂上，她难得放低声音：“能让我愿意一直守在书桌边督促的……也就只有你这个笨蛋了。”',
      },
      {
        level: 5,
        title: 'Lv.5 · 亲笔错题批注',
        content: '翻开错题本，空白处多出几行娟秀凌厉的蓝墨水批注——她嘴上嫌弃你粗心，却连夜把最易踩坑的拐点全标了出来。',
      },
      {
        level: 6,
        title: 'Lv.6 · 专属特赦令',
        content: '见你揉着发酸的眉心，她别过脸把闹钟往后拨了十分钟：“……只有今天哦。本小姐允许你先靠一会儿，谁也不准打扰。”',
      },
      {
        level: 7,
        title: 'Lv.7 · 风雪里的护短',
        content: '“别人怎么质疑你的进度我才不在乎。”她抬起冰蓝色的眼眸直视你，“你的努力我都看在眼里，你远比自己以为的更出色。”',
      },
      {
        level: 8,
        title: 'Lv.8 · 驯鹿帽与暖冬茶会',
        content: '她亲自为你续上第二杯温热伯爵茶，耳尖微红却语气笃定：“以后每个挑灯夜读的冬天，这个座位都只留给你。”',
      },
      {
        level: 9,
        title: 'Lv.9 · 冰晶融化之时',
        content: '那份总挂在嘴边的“真拿你没办法”，不知何时早已变成最温柔的纵容。她轻声道：“其实被你依赖的感觉……一点也不坏。”',
      },
      {
        level: 10,
        title: 'Lv.10 · 星夜共约·霜雪与誓言',
        content: '窗外初雪映着星河，她不再掩饰眼底的偏爱，郑重向你伸出手：“本小姐认可你了——往后山高路远，我们一起站到最高处看风景。”',
      },
    ],
    scenePrompts: {
      scold: { label: '求大小姐骂醒', message: '我又懒散拖延了，快狠狠训醒我让我开工！' },
      comfort: { label: '别扭安慰一下', message: '今天真的快撑不住了，好难好累…' },
      plan: { label: '硬核拆解计划', message: '帮我把今晚最核心的复习拆成最高效的 3 步。' },
      tutor: { label: '硬核逐节精讲', message: '照着我的资料和薄弱点，按节给我硬核精讲并出题验收，答对了再进下一节！' },
      quiz: { label: '严格抽查', message: '别放水，出一道硬核问题抽查我到底懂没懂！' },
      chat: { label: '歇息片刻', message: '特许我休息五分钟吧，陪我随便说两句话。' },
    },
  },
  {
    id: 'a4',
    name: '鸿纱由美',
    enName: 'Housha Yumi',
    roleTitle: '腹黑温柔学姐',
    archetype: '笑里藏锋 · 掌控节奏',
    accent: '#d995c8',
    img: twinYumiImg,
    avatar: avatarA4Img,
    defaultCallName: '小朋友',
    bio: '扎着丝带双马尾、别着紫色发夹与金色雪花胸针的优雅学姐。永远挂着甜美从容的笑意，却拥有一眼看穿你所有摸鱼借口的惊人洞察力——不用大声催促，几句温柔带笑的反问就能让你乖乖回归正轨。',
    likes: '玫瑰果茶、珍珠蕾丝发带、看你被说中心思时慌张的样子',
    catchphrase: '笑眯眯问一句哦，刚刚那十分钟……是在思考人生吗？',
    pokeLines: [
      '哎呀呀，小朋友怎么又在试探学姐的底线啦～任务写完了吗？',
      '（弯着星空蓝的眼睛微笑）被我抓到偷懒的表情，可比题目有意思多了呢。',
      '乖，别想用戳我来转移话题哦——把最头疼的那一科拿过来我看看。',
      '嗯？想讨一点奖励吗？等你把今天这份小目标收尾，学姐好好夸你。',
      '（轻轻托起手心的小雪人）别慌呀，有我帮你把关，你的节奏不会乱的。',
      '真是拿你没办法呢～允许你合法放空三分钟，三分钟后可要乖乖开工哦。',
    ],
    bondStories: [
      {
        level: 1,
        title: 'Lv.1 · 一眼看穿',
        content: '她笑着点破你藏在桌下的手机：“想摸鱼可以直说嘛，藏着掖着效率更低哦，来，学姐教你高效学完再痛快玩。”',
      },
      {
        level: 2,
        title: 'Lv.2 · 抓大放小的法则',
        content: '她拿起笔轻轻勾掉你待办清单里一半不紧急的杂项：“把精力留给最值钱的三件事，聪明人从不瞎忙。”',
      },
      {
        level: 3,
        title: 'Lv.3 · 专属偏爱',
        content: '“别人问我复盘方法我都只给大纲，唯独你这个小朋友，我可是把压箱底的技巧全掏出来了呢。”',
      },
      {
        level: 4,
        title: 'Lv.4 · 棋逢对手的默契',
        content: '她托腮含笑看着游刃有余的你：“真棒呀，当初那个总爱慌张的小朋友，如今也成长得让我刮目相看了。”',
      },
      {
        level: 5,
        title: 'Lv.5 · 玫瑰茶与复盘局',
        content: '她把两盏玫瑰果茶推到桌中央，笑意盈盈：“今天不考难题哦，来和学姐复盘一下——你最近最让自己骄傲的突破是什么？”',
      },
      {
        level: 6,
        title: 'Lv.6 · 温柔陷阱与偏心',
        content: '“诶，被你发现啦？”她弯起星空蓝的眼睛轻笑，“我故意把最难那道题留到最后，就是想看你解出来时眼睛发亮的样子呀。”',
      },
      {
        level: 7,
        title: 'Lv.7 · 稳住心跳的节奏',
        content: '临近大考你心神不宁，她轻轻按住你颤抖的草稿纸，语调像春风一样笃定：“别慌，有我在你身后把关，你只管大胆往前走。”',
      },
      {
        level: 8,
        title: 'Lv.8 · 摘下面具的坦诚',
        content: '少见地收起戏谑，她托着下巴柔声说：“总爱逗你，其实是因为只有站在你身边时，我才不用一直扮演完美从容的学姐呢。”',
      },
      {
        level: 9,
        title: 'Lv.9 · 唯一偏爱清单',
        content: '“世界上有那么多聪明又努力的人，可我还是最偏心你这个一步一步踏实变强的小朋友——不许骄傲，但可以多自信一点哦。”',
      },
      {
        level: 10,
        title: 'Lv.10 · 星夜共约·并肩揽星',
        content: '夜风拂过紫色发夹与金色雪花胸针，她微笑着向你眨眼：“恭喜通关学姐的全部考验～从今往后，换我们以平等的姿态共赴星海吧。”',
      },
    ],
    scenePrompts: {
      scold: { label: '学姐点醒我', message: '学姐我又在找借口拖延了，快笑着点醒我吧！' },
      comfort: { label: '温柔降压稳心', message: '最近心有点乱压力好大，帮我稳一稳节奏吧…' },
      plan: { label: '挑最高优先级', message: '帮我挑出今晚性价比最高的 3 件复习重点吧。' },
      tutor: { label: '学姐带读精讲', message: '学姐照着我的资料按节给我讲透核心逻辑吧，每讲完一节考我一道题。' },
      quiz: { label: '学姐抽查', message: '学姐考考我吧，看看我是不是在假装看懂了。' },
      chat: { label: '轻松聊五分钟', message: '歇口气，陪我聊几分钟放松一下吧。' },
    },
  },
]

export function loadCustomOcs(): CustomOcProfile[] {
  try {
    const rawV2 = localStorage.getItem(CUSTOM_OCS_KEY)
    if (rawV2) {
      const parsed = JSON.parse(rawV2)
      if (Array.isArray(parsed)) {
        return parsed
          .filter((item): item is Partial<CustomOcProfile> => Boolean(item && typeof item === 'object'))
          .map((item, idx) => ({
            ...DEFAULT_CUSTOM_OC,
            ...item,
            id: isCustomAvatarId(item.id) ? (item.id as TwinAvatarId) : (`oc_legacy${idx + 1}` as TwinAvatarId),
          }))
      }
    }
    const rawV1 = localStorage.getItem(CUSTOM_OC_LEGACY_KEY)
    if (rawV1) {
      const legacy = JSON.parse(rawV1) as Partial<CustomOcProfile>
      const migrated: CustomOcProfile = {
        ...DEFAULT_CUSTOM_OC,
        ...legacy,
        id: 'custom',
      }
      saveCustomOcs([migrated])
      return [migrated]
    }
    return []
  } catch {
    return []
  }
}

export function saveCustomOcs(list: CustomOcProfile[]): void {
  try {
    localStorage.setItem(CUSTOM_OCS_KEY, JSON.stringify(list))
  } catch {
    // ignore storage errors
  }
}

export function upsertCustomOc(list: CustomOcProfile[], oc: CustomOcProfile): CustomOcProfile[] {
  const normalized: CustomOcProfile = {
    ...DEFAULT_CUSTOM_OC,
    ...oc,
    id: isCustomAvatarId(oc.id) ? oc.id : createCustomOcId(),
    name: oc.name.trim() || DEFAULT_CUSTOM_OC.name,
    title: oc.title.trim() || DEFAULT_CUSTOM_OC.title,
    style: oc.style.trim() || DEFAULT_CUSTOM_OC.style,
    catchphrase: oc.catchphrase.trim() || DEFAULT_CUSTOM_OC.catchphrase,
    pokeLine: oc.pokeLine.trim() || DEFAULT_CUSTOM_OC.pokeLine,
  }
  const exists = list.some((item) => item.id === normalized.id)
  return exists
    ? list.map((item) => (item.id === normalized.id ? normalized : item))
    : [...list, normalized]
}

export function removeCustomOcFromList(list: CustomOcProfile[], id: string): CustomOcProfile[] {
  return list.filter((item) => item.id !== id)
}

export function loadCallNames(): Record<string, string> {
  try {
    const raw = localStorage.getItem(CALL_NAMES_KEY)
    if (!raw) return {}
    return JSON.parse(raw) as Record<string, string>
  } catch {
    return {}
  }
}

export function saveCallName(avatarId: string, name: string): Record<string, string> {
  const all = loadCallNames()
  const cleaned = name.trim()
  if (cleaned) {
    all[avatarId] = cleaned
  } else {
    delete all[avatarId]
  }
  try {
    localStorage.setItem(CALL_NAMES_KEY, JSON.stringify(all))
  } catch {
    // ignore
  }
  return all
}

export function resolveCompanion(
  avatarId: TwinAvatarId,
  customOcs: CustomOcProfile[] | CustomOcProfile
): CompanionCharacter {
  if (isCustomAvatarId(avatarId)) {
    const list = Array.isArray(customOcs) ? customOcs : [customOcs]
    const matched = list.find((c) => c.id === avatarId) || list[0] || DEFAULT_CUSTOM_OC
    return {
      id: matched.id,
      name: matched.name || DEFAULT_CUSTOM_OC.name,
      enName: 'Custom Companion',
      roleTitle: matched.title || DEFAULT_CUSTOM_OC.title,
      archetype: '自定义角色',
      accent: '#e6b873',
      img: matched.portraitUrl || twinShimengImg,
      avatar: matched.portraitUrl || avatarA1Img,
      defaultCallName: '你',
      bio: matched.style || DEFAULT_CUSTOM_OC.style,
      likes: '和你一起度过的专注时光',
      catchphrase: matched.catchphrase || DEFAULT_CUSTOM_OC.catchphrase,
      pokeLines: [
        matched.pokeLine || DEFAULT_CUSTOM_OC.pokeLine,
        '今天也要好好加油哦，我一直陪着你。',
        '有什么卡壳的地方随时告诉我吧！',
      ],
      bondStories: [
        { level: 1, title: 'Lv.1 · 初次相遇', content: '你亲手为书斋迎来了这位专属伙伴，新的篇章由此开启。' },
        { level: 2, title: 'Lv.2 · 逐渐默契', content: '一次次专注与对话后，TA 已经熟悉了你的学习节奏。' },
        { level: 3, title: 'Lv.3 · 并肩前行', content: '无论是顺风还是卡壳，TA 总能第一时间接住你的情绪。' },
        { level: 4, title: 'Lv.4 · 知心守候', content: '无需多余寒暄，坐到书桌前的那一刻起，你们便已进入同频状态。' },
        { level: 5, title: 'Lv.5 · 书斋旧友', content: '每一页笔记与每一张小纸条，都在悄悄记录你们共同走过的时光。' },
        { level: 6, title: 'Lv.6 · 心照不宣', content: '你皱眉时 TA 递上休息台阶，你起势时 TA 陪你一口气冲刺。' },
        { level: 7, title: 'Lv.7 · 长夜明灯', content: '在最容易自我怀疑的深夜，书桌边始终有一盏只为你亮着的暖灯。' },
        { level: 8, title: 'Lv.8 · 星河同路', content: '回望来时路，那些曾让你畏惧的关卡，早已在并肩同行中化作星光。' },
        { level: 9, title: 'Lv.9 · 灵魂学伴', content: 'TA 深知你的倔强与闪光，成为你学习旅程里无可替代的信赖所在。' },
        { level: 10, title: 'Lv.10 · 星夜共约', content: '满级羁绊达成——愿往后每一个奔赴热爱的日夜，TA 都如约相伴。' },
      ],
      scenePrompts: {
        scold: { label: '催我开工', message: '我又拖延了，按你的性格催我立刻开工！' },
        comfort: { label: '求安慰', message: '今天好累学不进去，哄哄我吧…' },
        plan: { label: '拆今晚任务', message: '帮我把接下来的复习拆成清晰的小步骤吧。' },
        tutor: { label: '逐节带我精讲', message: '照着我的资料按小节给我讲透核心概念，每讲完一节出一道小测考我！' },
        quiz: { label: '抽查记忆', message: '出个小问题考考我最近学的内容吧！' },
        chat: { label: '聊五分钟', message: '休息片刻，陪我随便聊聊吧。' },
      },
    }
  }
  return ANIME_COMPANIONS.find((c) => c.id === avatarId) || ANIME_COMPANIONS[0]
}

export function buildCustomPersonaPayload(oc: CustomOcProfile): CustomPersonaPayload {
  return {
    name: oc.name.trim() || DEFAULT_CUSTOM_OC.name,
    title: oc.title.trim() || DEFAULT_CUSTOM_OC.title,
    style: oc.style.trim() || DEFAULT_CUSTOM_OC.style,
    catchphrase: oc.catchphrase.trim() || DEFAULT_CUSTOM_OC.catchphrase,
  }
}

export function buildStudyAwareGreeting(
  char: CompanionCharacter,
  callName: string,
  snap: CompanionStudySnapshot,
  nowHour: number = new Date().getHours()
): string {
  const hour = nowHour
  const isLateNight = hour >= 23 || hour < 5
  const isMorning = hour >= 5 && hour < 11
  const { todayFocusMin, streak, dueFlashcards, wrongSubjects } = snap

  if (char.id === 'a1') {
    if (isLateNight) {
      return `都这么晚了呀，${callName}……${todayFocusMin > 0 ? `今天已经安静专注了 ${todayFocusMin} 分钟，真的很厉害了，` : ''}记得早点盖好被子休息哦，小海豹也在提醒你呢。`
    }
    if (todayFocusMin >= 45) {
      return `哇，${callName} 今天已经专注 ${todayFocusMin} 分钟了呢……${wrongSubjects[0] ? `喝口温水歇歇，等会儿我陪你一起慢慢看 ${wrongSubjects[0]} 的错题好不好？` : '辛苦啦，记得活动一下肩膀呀。'}`
    }
    if (dueFlashcards > 0) {
      return `${callName}，智脑里有 ${dueFlashcards} 张闪卡到期了呢……要不要我们花三分钟轻轻翻一遍？`
    }
    return isMorning
      ? `早安呀，${callName}……今天也会安安静静陪在你桌边的，想先从哪一科开始呢？`
      : `来了呀，${callName}……不管今天想学多少，我都抱着小海豹陪着你哦。`
  }

  if (char.id === 'a2') {
    if (isLateNight) {
      return `哇哦！${callName} 深夜还在偷偷卷呀～${todayFocusMin > 0 ? `今天狂揽 ${todayFocusMin} 分钟超猛的，` : ''}收个尾早点睡，明天继续跟我闯关！`
    }
    if (streak >= 2) {
      return `${callName} 已经连续打卡 ${streak} 天啦，连胜纪录超酷！今天敢不敢再赢我一局 25 分钟？`
    }
    if (todayFocusMin > 0) {
      return `刚刚那 ${todayFocusMin} 分钟干得漂亮，${callName}！快给自己记一功，接下来想攻哪一关呀～`
    }
    return `嗨呀 ${callName}！元气满格报到～今天打算先秒杀哪一科，快把战书递过来！`
  }

  if (char.id === 'a3') {
    if (isLateNight) {
      return `都这个点了还亮着灯啊，${callName}。${todayFocusMin > 0 ? `今天 ${todayFocusMin} 分钟姑且算你达标了，` : ''}不许硬熬，赶紧收尾睡觉，明天效率才不会崩。`
    }
    if (wrongSubjects[0]) {
      return `哼，${callName}，错题本里「${wrongSubjects[0]}」还攒着没清吧？今晚先把它们逐一拆解掉再说。`
    }
    if (dueFlashcards > 0) {
      return `${callName}，有 ${dueFlashcards} 张闪卡到期了。先花五分钟过完巩固记忆，别拖到全忘光。`
    }
    return isMorning
      ? `早安，${callName}。趁上午头脑最清醒，把最硬的一科先拿下来吧。`
      : `总算坐回书桌了啊，${callName}。说吧，今晚打算先攻克哪一块？`
  }

  if (char.id === 'a4') {
    if (isLateNight) {
      return `这么晚还在书桌前呀，${callName}？${todayFocusMin > 0 ? `今天 ${todayFocusMin} 分钟节奏拿捏得很漂亮哦，` : ''}学姐可不许你熬坏身体，收个尾就乖乖去睡吧～`
    }
    if (todayFocusMin >= 60) {
      return `已经稳稳专注 ${todayFocusMin} 分钟啦，${callName}，表现超出预期哦。要不要歇口气，学姐帮你复盘下收获？`
    }
    return `坐吧，${callName}～${dueFlashcards > 0 ? `今天刚好有 ${dueFlashcards} 张到期闪卡，` : ''}告诉我你现在最想逃避哪一科，我们偏先从它下手怎么样？`
  }

  return `${callName}，欢迎回来！${todayFocusMin > 0 ? `今天已经专注 ${todayFocusMin} 分钟啦，` : ''}随时可以和我聊聊你的学习计划。`
}

const LEGACY_AVATAR_NAMES = [
  '星空学者',
  '海边同桌',
  '森林伙伴',
  '霜月 凛',
  '浅川 柚希',
  '黑羽 澪',
  '雾岛 绯月',
]

export function filterCleanProactive(items: TwinProactiveItem[]): TwinProactiveItem[] {
  const seenTemplateScenes = new Set<string>()
  const seenContent = new Set<string>()
  const result: TwinProactiveItem[] = []
  for (const item of items) {
    const combined = `${item.title} ${item.content}`
    if (LEGACY_AVATAR_NAMES.some((old) => combined.includes(old))) continue
    const sceneKey = (item.scene || '').trim()
    const contentKey = `${item.title}|${item.content}`
    if (seenContent.has(contentKey)) continue
    // 预置模板纸条按场景去重；AI 亲笔纸条每张内容独一无二，允许保留同场景不同日期/近况的历史亲笔纸条
    if (!item.ai_generated && sceneKey && seenTemplateScenes.has(sceneKey)) continue
    if (!item.ai_generated && sceneKey) seenTemplateScenes.add(sceneKey)
    seenContent.add(contentKey)
    result.push(item)
    if (result.length >= 5) break
  }
  return result
}

const PROACTIVE_SCENE_VOICE: Record<
  TwinPresetAvatarId,
  Record<string, { title: string; content: (callName: string) => string }>
> = {
  a1: {
    welcome: {
      title: '诗梦的小纸条',
      content: (c) => `那个……${c}，以后就由我和小雪海豹安静陪你学习啦，有累的时候随时告诉我哦。`,
    },
    care_crushed: {
      title: '先抱抱小海豹歇会儿',
      content: (c) => `……辛苦了，${c}。今天真的累了就先安心歇一会儿、喝口温水缓口气，我不会催你的。`,
    },
    encourage_anxious: {
      title: '慢慢来没关系的',
      content: (c) => `别慌呀 ${c}……遇到卡壳很正常的，我们先只挑最轻柔的一小步热热身好不好？`,
    },
    celebrate_happy: {
      title: '悄悄给你点个赞',
      content: (c) => `${c} 今天状态真好呀……趁着手感暖暖的，顺手记两行思路吧，我为你开心呢。`,
    },
    check_in: {
      title: '围巾铃铛想你啦',
      content: (c) => `这两天过得怎么样呀 ${c}？如果有点迷茫或想聊聊天，随时推门回来哦……`,
    },
  },
  a2: {
    welcome: {
      title: '叶梦组队邀请！',
      content: (c) => `嗨呀 ${c}！最强伴学拍档正式上线～想治拖延或者玩闯关复习，随时喊本小姐！`,
    },
    care_crushed: {
      title: '先休战回回血～',
      content: (c) => `今天怪兽太难打啦 ${c}，本小姐特批你先原地回血休息，喝口甜饮缓一缓，不许责怪自己哦！`,
    },
    encourage_anxious: {
      title: '拆成小关就能过！',
      content: (c) => `别被大 Boss 吓住呀 ${c}！我们把它切成 10 分钟一关的小挑战，马上就能找回手感！`,
    },
    celebrate_happy: {
      title: '连胜超帅的！',
      content: (c) => `哇塞 ${c} 这波输出拉满啦！顺手记下通关秘籍，下次遇到直接秒杀～`,
    },
    check_in: {
      title: '拍档呼叫中～',
      content: (c) => `${c} 跑哪去冒险啦？两天没开黑复习了，快回来报个平安顺便聊两句！`,
    },
  },
  a3: {
    welcome: {
      title: '冰雪监督令',
      content: (c) => `哼，从今天起由本小姐来盯着你，${c}。有搞不懂的推导或拖延症犯了，直接把草稿交上来。`,
    },
    care_crushed: {
      title: '特许你歇一会儿',
      content: (c) => `……行了 ${c}，状态不好就别死撑了。先喝杯热红茶缓口气，我今天不会催你的。`,
    },
    encourage_anxious: {
      title: '别乱阵脚',
      content: (c) => `慌什么，${c}。把已知条件列出来一步步推，卡住的地方拿给我帮你拆开。`,
    },
    celebrate_happy: {
      title: '……勉强算漂亮',
      content: (c) => `干得还算像样嘛，${c}。趁现在脑子热，赶紧把关键结论写进笔记里免得明天又忘。`,
    },
    check_in: {
      title: '人去哪了？',
      content: (c) => `两天没来书桌报到了，${c}，没在偷偷偷懒吧？有卡点就赶紧拿过来。`,
    },
  },
  a4: {
    welcome: {
      title: '学姐的暖茶留好了',
      content: (c) => `坐吧 ${c}～以后你的复习节奏就交给我把关咯，想偷懒可是逃不过学姐眼睛的哦。`,
    },
    care_crushed: {
      title: '先靠着歇口气吧',
      content: (c) => `别把自己绷得太紧呀 ${c}，偶尔累了太正常了。先安静休息一会儿，等你缓过来我再陪你慢慢理顺。`,
    },
    encourage_anxious: {
      title: '稳住，学姐在呢',
      content: (c) => `越慌越容易乱买单哦 ${c}。挑出最值钱的一件小事顺顺手，节奏马上就会回到你手里。`,
    },
    celebrate_happy: {
      title: '很棒的节奏呢',
      content: (c) => `我就知道你可以的，${c}～顺手做个简短复盘，就能把这份好手感稳稳锁住咯。`,
    },
    check_in: {
      title: '来喝杯玫瑰茶吗',
      content: (c) => `这两天进展还顺利吗，${c}？要是觉得计划有点乱，随时过来我帮你重新排优先级。`,
    },
  },
}

/** 按当前学伴人设与专属称呼实时渲染小纸条：AI 亲笔纸条且作者匹配时原样保留，切换角色或模板兜底时按当前人设渲染防串台 */
export function resolveProactiveNote(
  char: CompanionCharacter,
  callName: string,
  item: TwinProactiveItem
): { id: number; title: string; content: string; scene: string; aiGenerated: boolean } {
  const safeCall = callName.trim() || char.defaultCallName
  const cleanTitle = (item.title || '').trim()
  const cleanContent = (item.content || '').trim()
  const authorId = (item.author_avatar_id || '').trim()
  const authorMatches =
    !authorId ||
    authorId === char.id ||
    (isCustomAvatarId(char.id) && char.id.startsWith(authorId))

  if (item.ai_generated && authorMatches && cleanTitle && cleanContent) {
    return {
      id: item.id,
      scene: item.scene,
      title: cleanTitle,
      content: cleanContent,
      aiGenerated: true,
    }
  }

  if (isCustomAvatarId(char.id)) {
    const customMap: Record<string, { title: string; content: string }> = {
      welcome: {
        title: `${char.name}的报到纸条`,
        content: `${safeCall}，${char.catchphrase} 有想聊的计划或难题随时来找我。`,
      },
      care_crushed: {
        title: '先歇一会儿吧',
        content: `${safeCall}，累了就安心歇一会儿，喝口温水缓口气，我一直陪着你。`,
      },
      encourage_anxious: {
        title: '稳住节奏',
        content: `${safeCall}，别着急，我们把卡壳的地方拆成一小步慢慢理顺。`,
      },
      celebrate_happy: {
        title: '状态很棒',
        content: `${safeCall}，今天进展很稳呀，趁热记下关键思路吧！`,
      },
      check_in: {
        title: '好久不见',
        content: `${safeCall}，这两天节奏怎么样？随时来和我聊聊近况。`,
      },
    }
    const matched = customMap[item.scene]
    if (matched) {
      return { id: item.id, scene: item.scene, title: matched.title, content: matched.content, aiGenerated: false }
    }
    return { id: item.id, scene: item.scene, title: item.title, content: item.content, aiGenerated: false }
  }

  const presetNotes = PROACTIVE_SCENE_VOICE[char.id as TwinPresetAvatarId]
  const matched = presetNotes?.[item.scene]
  if (matched) {
    return {
      id: item.id,
      scene: item.scene,
      title: matched.title,
      content: matched.content(safeCall),
      aiGenerated: false,
    }
  }
  return { id: item.id, scene: item.scene, title: item.title, content: item.content, aiGenerated: false }
}
