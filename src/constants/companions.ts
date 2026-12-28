import twinHizukiImg from '../assets/twin-hizuki.jpg'
import twinMioImg from '../assets/twin-mio.jpg'
import twinRinImg from '../assets/twin-rin.jpg'
import twinYuzukiImg from '../assets/twin-yuzuki.jpg'
import type { CustomPersonaPayload, TwinAvatarId, TwinPresetAvatarId, TwinProactiveItem, TwinQuickScene } from '../types/api'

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
    name: '霜月 凛',
    enName: 'Shimotsuki Rin',
    roleTitle: '傲娇冰山学委',
    archetype: '严厉督促 · 嘴硬心软',
    accent: '#78b7f5',
    img: twinRinImg,
    defaultCallName: '笨蛋同桌',
    bio: '年级常年稳居前列的冷面学委，笔记工整得像印刷品。虽然嘴上总嫌弃你粗心拖延，却每次都会默默帮你把易错点标好红线。',
    likes: '深夜冰美式、银质发卡、工整的推导草稿纸',
    catchphrase: '别误会，我只是不想看你倒在这么简单的地方而已。',
    pokeLines: [
      '喂……突然戳我干什么？有这功夫不如多算两道题！',
      '……别靠这么近啦，我刚才帮你划的重点你看完了吗？',
      '哼，再戳我我可真把你手机没收了哦。',
      '干嘛？想求夸奖吗……好啦，今天坐得住这点，姑且算你及格。',
      '手别乱动！不过……要是真的学累了，休息五分钟我也不会说你。',
      '真是拿你没办法……怎么每次都像长不大的小孩一样。',
    ],
    bondStories: [
      {
        level: 1,
        title: 'Lv.1 · 同桌协议',
        content: '她把一本贴满标签的错题本推到你桌角，面无表情地说：“顺手多印了一份，别自作多情。”',
      },
      {
        level: 2,
        title: 'Lv.2 · 晚自习的纸条',
        content: '连续一周按时打卡后，你的草稿纸边悄悄多了一张小字便签：“这周专注很稳，明天继续。”',
      },
      {
        level: 3,
        title: 'Lv.3 · 偏心的温可可',
        content: '降温的夜晚她提前多带了一杯热可可，别过脸递给你：“买一送一的，你不喝就浪费了。”',
      },
      {
        level: 4,
        title: 'Lv.4 · 星夜共约',
        content: '窗外下起细雪，她难得轻声说：“不管考场有多难，至少在书桌前，我会一直陪你走完最后一步。”',
      },
    ],
    scenePrompts: {
      scold: { label: '求骂醒', message: '我又开始走神摸鱼不想学了，快骂醒我！' },
      comfort: { label: '学不动求哄', message: '今天好累，完全学不进去，有点撑不住了…' },
      plan: { label: '拆今晚任务', message: '帮我把接下来 2 小时的复习拆成最稳的 3 步吧。' },
      quiz: { label: '抽查我', message: '快出一道题抽查一下我最近的薄弱知识点！' },
      chat: { label: '聊五分钟', message: '休息五分钟，陪我随便聊聊吧。' },
    },
  },
  {
    id: 'a2',
    name: '浅川 柚希',
    enName: 'Asakawa Yuzuki',
    roleTitle: '治愈元气青梅',
    archetype: '温暖哄学 · 情绪满格',
    accent: '#f0b66d',
    img: twinYuzukiImg,
    defaultCallName: '同桌',
    bio: '从小一起长大的暖阳同桌，笑起来眼睛弯成月牙。总能敏锐察觉你什么时候开始焦虑，并用最温柔的小约定带你重新找到手感。',
    likes: '蜂蜜柚子茶、午后斜阳、贴满贴纸的手账本',
    catchphrase: '学不进去没关系呀，我们就只看 5 分钟好不好？',
    pokeLines: [
      '嘿嘿，怎么啦？是不是需要充电抱抱才能继续写题呀～',
      '抓到一只偷偷戳同桌的小懒虫！罚你先喝一口温水！',
      '呀，别戳脸啦会笑场的～今天已经很努力了哦！',
      '嗯嗯，我一直在听呢，不管遇到什么卡壳都可以告诉我呀。',
      '戳一下 +10 点元气值！现在是不是感觉有动力一点啦？',
      '如果觉得累了，我们就把目标缩成小小的一块好不好～',
    ],
    bondStories: [
      {
        level: 1,
        title: 'Lv.1 · 靠窗的座位',
        content: '午后阳光洒在课桌上，她把半块柠檬糖递过来：“先吃颗糖再翻书，会甜一点的！”',
      },
      {
        level: 2,
        title: 'Lv.2 · 五分钟约定',
        content: '她发明了专属你们的暗号：只要你说“启动不了”，她就陪你一起只学五分钟，绝不加码。',
      },
      {
        level: 3,
        title: 'Lv.3 · 进步收藏夹',
        content: '你无意间看到她的手账本里，记满了你每一次连签和攻克难题的日期，旁边都画着小星星。',
      },
      {
        level: 4,
        title: 'Lv.4 · 晴空同路人',
        content: '她笑着对你伸出小指：“等这场考试结束，我们去吃最甜的草莓圣代庆祝，说好了哦！”',
      },
    ],
    scenePrompts: {
      scold: { label: '拉我回书桌', message: '我又在刷手机拖延了，快把我拉回书桌前！' },
      comfort: { label: '求哄哄', message: '今天效率好低，觉得自己好笨，求安慰…' },
      plan: { label: '拆小目标', message: '帮我把今晚的学习拆成毫无压力的小目标吧！' },
      quiz: { label: '快问快答', message: '来一轮轻松的快问快答抽查我吧！' },
      chat: { label: '摸鱼闲聊', message: '刚学完一轮，陪我轻松聊五分钟吧～' },
    },
  },
  {
    id: 'a3',
    name: '黑羽 澪',
    enName: 'Kuroha Mio',
    roleTitle: '深夜图书馆魔女',
    archetype: '奇幻比喻 · 深夜陪跑',
    accent: '#a992f5',
    img: twinMioImg,
    defaultCallName: '契约者',
    bio: '栖居在星夜藏书室深处的观星魔女，把公式叫做“禁忌咒文”，把错题称为“需要驯服的星灵”。越是寂静的深夜，她的灵感越璀璨。',
    likes: '黄铜星盘、旧羊皮笔记、雨夜阁楼的烛火',
    catchphrase: '深夜的星光正盛，让我为你解开这道咒文的真意吧。',
    pokeLines: [
      '哦呀？触碰魔女的斗篷可是要支付一道推导题作为代价的。',
      '星盘显示你此刻的专注力正在波动……需要我施放「静心结界」吗？',
      '嘻嘻，契约者，你的指尖有点凉呢，深夜学习记得披件外套。',
      '嘘——仔细听，书页翻动的声音就是知识在向你低语哦。',
      '被你戳散的星尘，一会儿要靠一轮番茄钟才能重新聚拢回来呢。',
      '不管多晚的书桌，只要星灯还亮着，你就不是一个人在战斗。',
    ],
    bondStories: [
      {
        level: 1,
        title: 'Lv.1 · 午夜藏书室的邂逅',
        content: '你在星夜下推开书斋的门，提着黄铜灯的她轻声微笑：“欢迎加入今夜的观星研习。”',
      },
      {
        level: 2,
        title: 'Lv.2 · 封印之书',
        content: '她教你把每一道错题都看作被封印的魔兽：“弄懂它弱点的那一刻，它就会变成你的助力。”',
      },
      {
        level: 3,
        title: 'Lv.3 · 双子星灯',
        content: '每当你深夜独自坚持时，她总会在桌角为你点亮第二盏暖灯，让枯燥的推演变得不再孤单。',
      },
      {
        level: 4,
        title: 'Lv.4 · 永恒星图',
        content: '她在羊皮卷扉页写下你的名字：“这段并肩熬过的星夜，早已刻进我们的观测日志里。”',
      },
    ],
    scenePrompts: {
      scold: { label: '驱散怠惰', message: '怠惰迷雾吞噬我了，快用魔法把我拽回书桌！' },
      comfort: { label: '星灯安抚', message: '感觉魔力见底了，今晚好疲惫，陪我缓一缓吧…' },
      plan: { label: '规划星图', message: '帮我规划今晚 2 小时的学习星图和推进顺序吧。' },
      quiz: { label: '咒文试炼', message: '给我来一道概念试炼，考考我记牢了没有！' },
      chat: { label: '深夜闲谈', message: '夜深了，陪我聊几句轻松的话题吧。' },
    },
  },
  {
    id: 'a4',
    name: '雾岛 绯月',
    enName: 'Kirishima Hizuki',
    roleTitle: '慵懒知性御姐',
    archetype: '从容稳心 · 高效拿捏',
    accent: '#e08b7e',
    img: twinHizukiImg,
    defaultCallName: '小朋友',
    bio: '总坐在深夜咖啡馆暖灯下的高年级前辈，举止从容又带点温柔戏谑。最擅长在你慌乱内耗时一语点醒，帮你把精力花在刀刃上。',
    likes: '手冲曼特宁、暖色台灯、雨天爵士乐',
    catchphrase: '急什么，深呼吸一下，我帮你把今晚最值钱的三件事挑出来。',
    pokeLines: [
      '嗯？小朋友，戳前辈是想讨杯咖啡，还是想偷懒呀？',
      '好啦好啦，别绷着脸了，过来坐会儿，把节奏重新拿回手里。',
      '哎呀，这副委屈表情可骗不过我哦——说说看，卡在哪一题了？',
      '手挺不老实嘛。行吧，允许你合法摸鱼三分钟，时间到就开工。',
      '看你这么认真，我都想奖励你一首今晚最温柔的爵士了。',
      '慢慢来其实最快，前辈我什么时候看走眼过？',
    ],
    bondStories: [
      {
        level: 1,
        title: 'Lv.1 · 靠角暖灯',
        content: '她把咖啡馆最安静的角落让给你一半，笑道：“一个人熬夜太闷，搭个伴吧。”',
      },
      {
        level: 2,
        title: 'Lv.2 · 抓大放小的课',
        content: '她看着你密密麻麻的待办清单，轻轻划掉一半：“精力和咖啡一样，要留给最提神的那几口。”',
      },
      {
        level: 3,
        title: 'Lv.3 · 专属保留位',
        content: '不管你几点推门进来，那盏黄铜台灯下永远留着温热的杯子和属于你的空位。',
      },
      {
        level: 4,
        title: 'Lv.4 · 默契如昔',
        content: '她托腮看着已经游刃有余的你，轻笑出声：“看吧，当初那个总爱慌张的小朋友，现在也独当一面了。”',
      },
    ],
    scenePrompts: {
      scold: { label: '前辈督促', message: '前辈，我又拖延摸鱼了，给我下个最后通牒吧！' },
      comfort: { label: '降压稳心', message: '最近压力好大，心好慌，帮我稳稳节奏吧…' },
      plan: { label: '挑最高优先级', message: '帮我理清今晚性价比最高的 3 件事吧。' },
      quiz: { label: '前辈抽查', message: '前辈来抽查一下我，看看我是不是真懂了。' },
      chat: { label: '咖啡馆闲聊', message: '歇口气，陪我聊几分钟放松一下吧。' },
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
    // 平滑迁移旧版单 OC 数据，不丢失用户已有设定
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
  const next = exists
    ? list.map((item) => (item.id === normalized.id ? normalized : item))
    : [...list, normalized]
  return next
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
      img: matched.portraitUrl || twinMioImg,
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
        { level: 4, title: 'Lv.4 · 星夜共约', content: '你们已经成为彼此最信赖的学习搭档。' },
      ],
      scenePrompts: {
        scold: { label: '催我开工', message: '我又拖延了，按你的性格催我立刻开工！' },
        comfort: { label: '求安慰', message: '今天好累学不进去，哄哄我吧…' },
        plan: { label: '拆今晚任务', message: '帮我把接下来的复习拆成清晰的小步骤吧。' },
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
      return `都这个点了还在书桌前啊，${callName}。${todayFocusMin > 0 ? `今天已经专注 ${todayFocusMin} 分钟够扎实了，` : ''}收个尾早点睡，明天效率才高。`
    }
    if (todayFocusMin >= 45) {
      return `哼，今天已经稳稳专注 ${todayFocusMin} 分钟了嘛，${callName}。${wrongSubjects[0] ? `顺便提醒你，${wrongSubjects[0]}的错题别攒着不看。` : '保持住这个手感。'}`
    }
    if (dueFlashcards > 0) {
      return `${callName}，智脑里还有 ${dueFlashcards} 张闪卡到期了。先花五分钟清完，再开新一轮番茄钟吧。`
    }
    return isMorning
      ? `早安，${callName}。趁上午脑子清醒，先挑最硬的一科啃下来吧。`
      : `来了啊，${callName}。今天打算从哪一科开刀？先把计划说给我听听。`
  }

  if (char.id === 'a2') {
    if (isLateNight) {
      return `哇，${callName} 这么晚还在努力呀～${todayFocusMin > 0 ? `今天都攒了 ${todayFocusMin} 分钟专注啦，` : ''}记得别熬太晚，早点休息哦！`
    }
    if (streak >= 2) {
      return `${callName} 已经连续打卡 ${streak} 天啦，超厉害的！今天我们也轻松开启一小轮好不好？`
    }
    if (todayFocusMin > 0) {
      return `刚才那 ${todayFocusMin} 分钟辛苦啦，${callName}～要不要喝口水歇两分钟，或者我陪你聊聊接下来的小目标？`
    }
    return `嗨，${callName}！今天状态怎么样呀？就算不想学也没关系，我们可以先从 5 分钟起步哦～`
  }

  if (char.id === 'a3') {
    if (isLateNight) {
      return `星夜最深的时候，也是灵感最清澈的时刻呢，${callName}。${todayFocusMin > 0 ? `今夜你已点亮 ${todayFocusMin} 分钟的星火，` : ''}不过魔力耗尽前记得去梦乡补给哦。`
    }
    if (wrongSubjects[0]) {
      return `${callName}，封印之书里「${wrongSubjects[0]}」的星灵还在躁动呢。今晚要不要一起去驯服它们？`
    }
    if (dueFlashcards > 0) {
      return `观测到 ${dueFlashcards} 枚记忆碎片正在等待唤醒，${callName}。要顺手去闪卡里巩固一下吗？`
    }
    return `欢迎回到星夜书斋，${callName}。今晚想解开哪一页禁忌咒文呢？`
  }

  if (char.id === 'a4') {
    if (isLateNight) {
      return `这么晚还亮着台灯呀，${callName}？${todayFocusMin > 0 ? `今天 ${todayFocusMin} 分钟已经很漂亮了，` : ''}别把自己熬垮了，收个尾就去睡吧。`
    }
    if (todayFocusMin >= 60) {
      return `今天已经专注 ${todayFocusMin} 分钟了，节奏拿捏得很稳嘛，${callName}。来歇口气，顺手复盘一下收获？`
    }
    return `坐吧，${callName}。${dueFlashcards > 0 ? `今天有 ${dueFlashcards} 张到期闪卡，` : ''}告诉我你现在最头疼哪一科，我帮你理顺优先级。`
  }

  return `${callName}，欢迎回来！${todayFocusMin > 0 ? `今天已经专注 ${todayFocusMin} 分钟啦，` : ''}随时可以和我聊聊你的学习计划。`
}

const LEGACY_AVATAR_NAMES = ['星空学者', '海边同桌', '森林伙伴']

export function filterCleanProactive(items: TwinProactiveItem[]): TwinProactiveItem[] {
  const seenScenes = new Set<string>()
  const seenContent = new Set<string>()
  const result: TwinProactiveItem[] = []
  for (const item of items) {
    const combined = `${item.title} ${item.content}`
    if (LEGACY_AVATAR_NAMES.some((old) => combined.includes(old))) continue
    const sceneKey = (item.scene || '').trim()
    const contentKey = `${item.title}|${item.content}`
    if ((sceneKey && seenScenes.has(sceneKey)) || seenContent.has(contentKey)) continue
    if (sceneKey) seenScenes.add(sceneKey)
    seenContent.add(contentKey)
    result.push(item)
    if (result.length >= 2) break
  }
  return result
}

const PROACTIVE_SCENE_VOICE: Record<
  TwinPresetAvatarId,
  Record<string, { title: string; content: (callName: string) => string }>
> = {
  a1: {
    welcome: {
      title: '新同桌报到',
      content: (c) => `哼，从今天起由我来监督你，${c}。有卡壳的题或拖延症犯了，直接把草稿拿过来。`,
    },
    care_crushed: {
      title: '先歇一会儿',
      content: (c) => `……今天状态不好就别硬扛了，${c}。喝口温水缓口气，我不会催你的。`,
    },
    encourage_anxious: {
      title: '别慌，一步步来',
      content: (c) => `卡住很正常，${c}，别一个人闷头急。挑最顺手的一小步拿过来，我帮你拆。`,
    },
    celebrate_happy: {
      title: '干得不错嘛',
      content: (c) => `……姑且夸你一句，${c}，最近手感挺稳。趁热顺手记两行关键思路，别明天又忘。`,
    },
    check_in: {
      title: '人跑哪去了？',
      content: (c) => `两天没见你来问问题了，${c}，没偷懒吧？有卡点就赶紧拿过来。`,
    },
  },
  a2: {
    welcome: {
      title: '柚希来陪你啦～',
      content: (c) => `嗨呀 ${c}，以后就在这方书桌一起学习吧！想聊计划或者学不动求哄，随时喊我哦～`,
    },
    care_crushed: {
      title: '辛苦啦，先抱抱',
      content: (c) => `累了就安心停下来歇一会儿呀，${c}，喝口热茶放空两分钟，我一直陪着你～`,
    },
    encourage_anxious: {
      title: '深呼吸一下～',
      content: (c) => `遇到难题不要着急呀 ${c}，我们只看眼前这一小块，慢慢热身就好啦！`,
    },
    celebrate_happy: {
      title: '状态超棒呀！',
      content: (c) => `${c} 最近这波进步好明显！趁手感正热，花两分钟回顾一下刚搞定的思路吧～`,
    },
    check_in: {
      title: '好久不见呀～',
      content: (c) => `${c} 这两天节奏怎么样？如果想理一理小目标，随时来找我聊天哦！`,
    },
  },
  a3: {
    welcome: {
      title: '星夜契约已成',
      content: (c) => `欢迎来到午夜藏书室，${c}。无论多晦涩的难题，我都会陪你一点点解开它的星图。`,
    },
    care_crushed: {
      title: '星灯为你留着',
      content: (c) => `魔力见底的时候就该收起典籍好好休息，${c}。今晚什么都不用想，先缓一缓吧。`,
    },
    encourage_anxious: {
      title: '迷雾会散开的',
      content: (c) => `别被眼前的咒文吓到了，${c}。把它拆成两段一点点看，星图很快就会清晰。`,
    },
    celebrate_happy: {
      title: '星火正盛',
      content: (c) => `漂亮的炼成，${c}！趁灵感还在，把刚才的思路记进笔记里封存起来吧。`,
    },
    check_in: {
      title: '书桌的星灯亮着',
      content: (c) => `好一阵子没来藏书室了，${c}。若遇到新的谜题，随时推门进来。`,
    },
  },
  a4: {
    welcome: {
      title: '暖灯为你留好了',
      content: (c) => `坐吧，${c}，以后备考路上我陪你稳住节奏。随时可以过来聊聊优先级，或者单纯歇口气。`,
    },
    care_crushed: {
      title: '慢一点没关系',
      content: (c) => `别把自己绷这么紧呀，${c}。先靠着歇会儿喝口温饮，等你缓过来我们再慢慢来。`,
    },
    encourage_anxious: {
      title: '稳住节奏就好',
      content: (c) => `心慌的时候最忌讳贪多，${c}。挑一件最有把握的小事顺顺手，节奏就回来了。`,
    },
    celebrate_happy: {
      title: '节奏拿捏得很稳',
      content: (c) => `我就知道你可以的，${c}。顺手做个简短复盘就能把这份手感牢牢锁住。`,
    },
    check_in: {
      title: '来喝杯咖啡吗',
      content: (c) => `这两天进展还顺利吗，${c}？要是觉得乱，过来我帮你理顺一下。`,
    },
  },
}

/** 按当前学伴人设与专属称呼实时渲染小纸条，避免切换角色时文案串台 */
export function resolveProactiveNote(
  char: CompanionCharacter,
  callName: string,
  item: TwinProactiveItem
): { id: number; title: string; content: string; scene: string } {
  const safeCall = callName.trim() || char.defaultCallName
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
      return { id: item.id, scene: item.scene, title: matched.title, content: matched.content }
    }
    return { id: item.id, scene: item.scene, title: item.title, content: item.content }
  }

  const presetNotes = PROACTIVE_SCENE_VOICE[char.id as TwinPresetAvatarId]
  const matched = presetNotes?.[item.scene]
  if (matched) {
    return {
      id: item.id,
      scene: item.scene,
      title: matched.title,
      content: matched.content(safeCall),
    }
  }
  return { id: item.id, scene: item.scene, title: item.title, content: item.content }
}
