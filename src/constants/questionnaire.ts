import type { TwinPresetAvatarId, UserProfile } from '../types/api'

export interface QuestionOption {
  value: string
  label: string
  desc?: string
}

export interface QuestionDef {
  id: string
  sectionId: 'goal' | 'rhythm' | 'mindset' | 'vibe' | 'companion'
  section: string
  title: string
  hint: string
  type: 'single' | 'multi' | 'scale'
  quickCore?: boolean
  options?: QuestionOption[]
  scaleSteps?: Array<{ value: number; label: string }>
}

export interface QuestionSectionMeta {
  id: QuestionDef['sectionId']
  title: string
  subtitle: string
}

export const QUESTION_SECTIONS: QuestionSectionMeta[] = [
  { id: 'goal', title: '目标与阶段', subtitle: '明确主线方向与每天可投入的精力' },
  { id: 'rhythm', title: '专注与节奏', subtitle: '定制你的黄金学习时段与番茄钟长度' },
  { id: 'mindset', title: '情绪与激励', subtitle: '决定卡壳和低落时学伴该怎么接住你' },
  { id: 'vibe', title: '风格与氛围', subtitle: '匹配你最容易吸收资料的方式与沉浸感' },
  { id: 'companion', title: '痛点与陪伴', subtitle: '锁定最需要帮扶的环节与理想学伴角色' },
]

const opt = (value: string, label?: string, desc?: string): QuestionOption => ({
  value,
  label: label ?? value,
  ...(desc ? { desc } : {}),
})

export const QUESTIONNAIRE: QuestionDef[] = [
  // 1. 目标与阶段（Q1-Q5）
  {
    id: 'Q1',
    sectionId: 'goal',
    section: '目标与阶段',
    title: '你现在正处在哪个人生/学习阶段？',
    hint: '帮助学伴对齐你的日常作息与语境',
    type: 'single',
    options: [
      opt('高中在读', '高中在读'),
      opt('大学本科在读', '大学本科'),
      opt('考研/考公备考', '脱产/全职备考'),
      opt('已工作在职提升', '在职进阶'),
      opt('其他', '自由探索 / 其他'),
    ],
  },
  {
    id: 'Q2',
    sectionId: 'goal',
    section: '目标与阶段',
    title: '你的主修专业或核心学科方向是？',
    hint: '用于调整解题拆解与复习建议的侧重点',
    type: 'single',
    options: [
      opt('理工科'),
      opt('经管类'),
      opt('人文社科'),
      opt('医学与生命科学', '医学 / 生命科学'),
      opt('艺术与设计'),
      opt('其他', '跨学科 / 其他'),
    ],
  },
  {
    id: 'Q3',
    sectionId: 'goal',
    section: '目标与阶段',
    title: '这段时间你最想攻克的核心目标是？',
    hint: '学伴会在规划与提醒时围绕你的主线目标发力',
    type: 'single',
    quickCore: true,
    options: [
      opt('考研/升学', '考研 / 升学'),
      opt('考公/考编', '考公 / 考编'),
      opt('求职与技能提升', '技术实战 / 求职上岸'),
      opt('考证/语言考试', '考证 / 语言冲刺'),
      opt('日常课程作业', '校内绩点 / 课程作业'),
      opt('长期自我提升', '长期精进与兴趣深造'),
    ],
  },
  {
    id: 'Q4',
    sectionId: 'goal',
    section: '目标与阶段',
    title: '距离下一个关键节点（考试 / 面试 / 截止日）大概还有多久？',
    hint: '决定任务拆解偏冲刺型还是长期稳健型',
    type: 'single',
    options: [
      opt('1个月内', '1 个月内（极限冲刺）'),
      opt('3个月内', '3 个月内（强化攻坚）'),
      opt('半年内', '半年内（稳步推进）'),
      opt('1年左右', '1 年左右（长线打底）'),
      opt('1年以上或长期', '长期坚持（不设硬截止）'),
    ],
  },
  {
    id: 'Q5',
    sectionId: 'goal',
    section: '目标与阶段',
    title: '理想状态下，你每天打算投入多少专注时长？',
    hint: '让每日节奏目标贴合现实，不给你画大饼',
    type: 'single',
    options: [
      opt('不足1小时', '不到 1 小时（轻度保持）'),
      opt('1-2小时', '1–2 小时（见缝插针）'),
      opt('2-4小时', '2–4 小时（稳定主力）'),
      opt('4-6小时', '4–6 小时（高强度推进）'),
      opt('6小时以上', '6 小时以上（全速冲刺）'),
    ],
  },

  // 2. 专注与节奏（Q6-Q11）
  {
    id: 'Q6',
    sectionId: 'rhythm',
    section: '专注与节奏',
    title: '一天里你头脑最清醒、效率最高的黄金时段是？',
    hint: '最难的硬骨头适合排在这个时间段',
    type: 'single',
    quickCore: true,
    options: [
      opt('清晨', '清晨早起'),
      opt('上午', '上午黄金档'),
      opt('下午', '午后时光'),
      opt('晚上', '夜间高效'),
      opt('深夜', '深夜静谧党'),
      opt('不固定', '看状态随缘'),
    ],
  },
  {
    id: 'Q7',
    sectionId: 'rhythm',
    section: '专注与节奏',
    title: '你一口气能稳稳专注多久而不走神？',
    hint: '帮助学伴为你推荐合适的专注单轮时长',
    type: 'single',
    quickCore: true,
    options: [
      opt('15分钟以内', '15 分钟内（超短起手）'),
      opt('25分钟左右', '25 分钟（经典番茄钟）'),
      opt('45分钟左右', '45 分钟（标准一节课）'),
      opt('1小时左右', '1 小时（深度心流）'),
      opt('1小时以上', '1 小时以上（超长待机）'),
    ],
  },
  {
    id: 'Q8',
    sectionId: 'rhythm',
    section: '专注与节奏',
    title: '面对一天的待办任务，你平时怎么安排执行？',
    hint: '决定学伴是给你列精确时间表还是给 3 件小事清单',
    type: 'single',
    options: [
      opt('列详细计划并执行', '列详细清单并严格推进'),
      opt('列计划但常调整', '列大概框架，按状态弹性微调'),
      opt('想到什么做什么', '随兴开干，想到啥学啥'),
      opt('靠截止日期驱动', 'DDL 临近时爆发力拉满'),
      opt('基本不计划', '很少列计划，需要人带节奏'),
    ],
  },
  {
    id: 'Q9',
    sectionId: 'rhythm',
    section: '专注与节奏',
    title: '老实打个分：你觉得自己现在的「拖延指数」有几颗星？',
    hint: '越高越适合用 5 分钟极简启动法和趣味小赌约破冰',
    type: 'scale',
    quickCore: true,
    scaleSteps: [
      { value: 1, label: '1 · 说到做到' },
      { value: 2, label: '2 · 偶尔摸鱼' },
      { value: 3, label: '3 · 看心情启动' },
      { value: 4, label: '4 · 经常拖延' },
      { value: 5, label: '5 · 严重拖延' },
    ],
  },
  {
    id: 'Q10',
    sectionId: 'rhythm',
    section: '专注与节奏',
    title: '哪种环境声音最能帮你沉下心？',
    hint: '对应专注圣殿的白噪音与背景音选择',
    type: 'single',
    options: [
      opt('绝对安静', '完全静音'),
      opt('轻音乐/白噪音', '雨声 / 炉火 / 轻音乐'),
      opt('有人一起学的氛围', '自习室陪伴感'),
      opt('咖啡馆等背景人声', '咖啡馆轻微白噪'),
      opt('户外自然环境', '山风 / 海浪自然声'),
    ],
  },
  {
    id: 'Q11',
    sectionId: 'rhythm',
    section: '专注与节奏',
    title: '你平时习惯怎么沉淀笔记与知识？（可多选）',
    hint: '用于智脑知识库与复盘方式建议',
    type: 'multi',
    options: [
      opt('手写笔记'),
      opt('电子文档', 'Markdown / 电子文档'),
      opt('思维导图'),
      opt('拍照/截图存档', '截图 / 拍照存档'),
      opt('录音', '语音记录'),
      opt('几乎不做笔记', '较少记笔记'),
    ],
  },

  // 3. 情绪与激励（Q12-Q17）
  {
    id: 'Q12',
    sectionId: 'mindset',
    section: '情绪与激励',
    title: '学到脑子发木时，你最喜欢怎么给自己回血？',
    hint: '休息提醒时学伴会按你的方式劝你放松',
    type: 'single',
    options: [
      opt('独处放空', '安静发会儿呆'),
      opt('找朋友聊天', '找人聊两句'),
      opt('运动', '起身拉伸 / 运动'),
      opt('刷手机娱乐', '看视频 / 打把游戏'),
      opt('睡一觉', '闭眼小憩一会'),
    ],
  },
  {
    id: 'Q13',
    sectionId: 'mindset',
    section: '情绪与激励',
    title: '遇到死活推不出来的难题，你的第一反应通常是？',
    hint: '决定解题引导时先给提示还是直接拆步骤',
    type: 'single',
    options: [
      opt('立刻查资料搜答案', '马上查资料看解析'),
      opt('先自己再想一会儿', '先自己死磕一会儿'),
      opt('问同学老师', '习惯找人讨论点拨'),
      opt('烦躁想跳过', '容易心烦想直接跳过'),
      opt('先放着等会再说', '先标记放着稍后回头看'),
    ],
  },
  {
    id: 'Q14',
    sectionId: 'mindset',
    section: '情绪与激励',
    title: '某天计划崩了或模考没考好，你一般多久能缓过来？',
    hint: '低落时决定学伴放缓节奏的力度',
    type: 'single',
    options: [
      opt('很快调整继续', '很快复盘翻篇'),
      opt('低落一阵但能恢复', '难过一阵就能自己缓过来'),
      opt('自责很久', '容易内耗自责挺久'),
      opt('想找人倾诉', '很需要找人吐槽安慰'),
      opt('摆烂逃避', '会想暂时逃避不想看书'),
    ],
  },
  {
    id: 'Q15',
    sectionId: 'mindset',
    section: '情绪与激励',
    title: '压力变大时，你的真实状态更像哪一种？',
    hint: '帮学伴判断该给你加压还是减压',
    type: 'single',
    quickCore: true,
    options: [
      opt('越压越有动力', '越有压力越兴奋'),
      opt('压力适中才发挥', '适度紧张效率最高'),
      opt('容易焦虑失眠', '压力大了容易焦虑内耗'),
      opt('会逃避拖延', '越怕越不想开始'),
      opt('表面平静内心紧张', '表面淡定其实心里绷很紧'),
    ],
  },
  {
    id: 'Q16',
    sectionId: 'mindset',
    section: '情绪与激励',
    title: '如果学伴或工具提醒你「该去学习啦」，你的真实感受是？',
    hint: '直接控制学伴督促时的措辞轻重',
    type: 'single',
    options: [
      opt('被催更有动力', '就需要有人盯，越催越动'),
      opt('有点用但别太频繁', '轻提醒有用，但别一直刷屏'),
      opt('会反感逆反', '被强催反而逆反不想学'),
      opt('无所谓', '看情况，无所谓'),
      opt('反而更焦虑', '一被催就更焦虑'),
    ],
  },
  {
    id: 'Q17',
    sectionId: 'mindset',
    section: '情绪与激励',
    title: '哪种鼓励方式最能瞬间戳中你、让你愿意立刻坐回书桌？',
    hint: '决定学伴核心对话语气与推荐角色',
    type: 'single',
    quickCore: true,
    options: [
      opt('温柔鼓励', '温柔夸夸与暖心安抚'),
      opt('直接鞭策', '毒舌/傲娇式直接点醒'),
      opt('理性分析讲道理', '一针见血讲清逻辑利害'),
      opt('用数据和进步说话', '看专注时长与可视化进度'),
      opt('陪伴式默默支持', '不催不吵，安静陪在旁边'),
    ],
  },

  // 4. 风格与氛围（Q18-Q21）
  {
    id: 'Q18',
    sectionId: 'vibe',
    section: '风格与氛围',
    title: '哪种形式的内容最容易让你秒懂记住？（可多选）',
    hint: '学伴讲概念与出闪卡时会优先使用你顺手的形式',
    type: 'multi',
    options: [
      opt('图文图表', '结构图 / 表格对比'),
      opt('文字阅读', '精炼文字梳理'),
      opt('视频动画讲解', '动态演示 / 直观举例'),
      opt('动手做题', '边练题边悟'),
      opt('听别人讲', '像聊天一样讲给我听'),
      opt('口诀联想', '顺口溜 / 场景联想'),
    ],
  },
  {
    id: 'Q19',
    sectionId: 'vibe',
    section: '风格与氛围',
    title: '你最想在哪种沉浸场景里开启晚间自习？',
    hint: '对应专注圣殿的默认场景氛围倾向',
    type: 'single',
    options: [
      opt('星空图书馆', '静谧星空书房'),
      opt('海边书桌', '海风听浪书桌'),
      opt('森林树屋', '窗外落雪 / 森林木屋'),
      opt('日式教室', '放学后的动漫教室'),
      opt('未来科技舱', '极简冷调空间'),
      opt('复古暖灯书房', '雨夜暖灯书桌'),
    ],
  },
  {
    id: 'Q20',
    sectionId: 'vibe',
    section: '风格与氛围',
    title: '你更偏爱哪种气场的二次元学伴？',
    hint: '为你精准匹配「星页」四位默认学伴',
    type: 'single',
    options: [
      opt('可爱治愈', '软萌治愈（如柳木诗梦）'),
      opt('元气活泼', '俏皮元气（如柳木叶梦）'),
      opt('冷峻酷感', '清冷傲娇（如斯卡蕾特）'),
      opt('温柔知性', '腹黑温柔学姐（如鸿纱由美）'),
      opt('清爽帅气', '利落干练风'),
      opt('简约中性', '安静克制风'),
    ],
  },
  {
    id: 'Q21',
    sectionId: 'vibe',
    section: '风格与氛围',
    title: '长时间看屏幕学习时，你偏爱哪种配色氛围？',
    hint: '可在「设置 → 通用与 AI」随时切换浅色/深色主题',
    type: 'single',
    options: [
      opt('暖色棕黄', '纸感暖白 / 琥珀暖光'),
      opt('深色模式', '护眼深色沉浸'),
      opt('冷色蓝紫', '清透雪夜蓝紫'),
      opt('自然绿', '清新松林绿'),
      opt('浅色明亮', '清爽高对比亮色'),
    ],
  },

  // 5. 痛点与陪伴（Q22-Q25）
  {
    id: 'Q22',
    sectionId: 'companion',
    section: '痛点与陪伴',
    title: '目前觉得最容易掉链子、需要重点攻克的领域？（可多选）',
    hint: '写入长期学习画像，抽查与复盘时重点照顾',
    type: 'multi',
    options: [
      opt('数学与逻辑推导'),
      opt('理科计算'),
      opt('编程技术', '编程 / 工程实战'),
      opt('语言与记忆背诵', '英语 / 记忆背诵'),
      opt('写作表达'),
      opt('暂时都还行', '目前均衡，暂时都还行'),
    ],
  },
  {
    id: 'Q23',
    sectionId: 'companion',
    section: '痛点与陪伴',
    title: '整个学习链路里，你觉得最难跨过去的一道坎是？',
    hint: '决定学伴优先帮你解决「启动 / 专注 / 坚持 / 复盘」哪一环',
    type: 'single',
    quickCore: true,
    options: [
      opt('开始之前启动难', '打开书桌前的启动阻力'),
      opt('被手机分心', '学着学着忍不住摸手机'),
      opt('遇到难题', '一卡壳就心态崩'),
      opt('长时间坚持', '三分钟热度难持久'),
      opt('复习巩固', '学过就忘不爱复盘'),
      opt('计划易执行难', '计划很满但执行打折'),
    ],
  },
  {
    id: 'Q24',
    sectionId: 'companion',
    section: '痛点与陪伴',
    title: '当你走神或停滞不前时，希望学伴怎么介入？',
    hint: '定制主动小纸条与督促提醒的触发方式',
    type: 'single',
    options: [
      opt('温和提示', '轻声提醒，拉我回到当下'),
      opt('立刻提醒拉回', '立刻抓包，干脆利落叫停摸鱼'),
      opt('用目标后果提醒', '用我的核心目标点醒我'),
      opt('先让我休息再叫我', '先让我歇 5 分钟再重新开工'),
      opt('不用提醒', '免打扰，我自己找你再说'),
    ],
  },
  {
    id: 'Q25',
    sectionId: 'companion',
    section: '痛点与陪伴',
    title: '你最希望「星页」里的 AI 学伴对你来说像什么角色？',
    hint: '塑造日常聊天里的关系站位',
    type: 'single',
    quickCore: true,
    options: [
      opt('并肩的同学', '并肩奋斗的同桌'),
      opt('懂你的朋友', '懂情绪也懂目标的挚友'),
      opt('督促的老师', '严格盯进度的督学前辈'),
      opt('理性的教练', '拆解规划的策略教练'),
      opt('理想中的自己', '自律从容的理想投影'),
    ],
  },
]

const SAVED_ANSWERS_KEY = 'xingye_questionnaire_answers_v1'

export function loadSavedQuestionnaireAnswers(): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(SAVED_ANSWERS_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

export function saveQuestionnaireAnswers(answers: Record<string, unknown>): void {
  try {
    localStorage.setItem(SAVED_ANSWERS_KEY, JSON.stringify(answers))
  } catch {
    // ignore storage errors
  }
}

// 后端聚合标签 -> 原始答案的反向映射表（用于从已有服务端画像无损回填初始选项）
const REVERSE_SINGLE_MAP: Record<string, Record<string, string>> = {
  Q1: { 高中: '高中在读', 本科: '大学本科在读', 备考: '考研/考公备考', 在职: '已工作在职提升' },
  Q4: { '1m': '1个月内', '3m': '3个月内', '6m': '半年内', '1y': '1年左右', long: '1年以上或长期' },
  Q8: {
    计划型: '列详细计划并执行',
    弹性型: '列计划但常调整',
    随机型: '想到什么做什么',
    截止驱动: '靠截止日期驱动',
    无计划: '基本不计划',
  },
  Q12: {
    独处型: '独处放空',
    社交型: '找朋友聊天',
    运动型: '运动',
    娱乐型: '刷手机娱乐',
    休息型: '睡一觉',
  },
}

const PROCRASTINATION_TAG_TO_SCORE: Record<string, number> = {
  低拖延: 1,
  中拖延: 3,
  高拖延: 5,
}

/**
 * 若本地尚未保存过原始逐题作答（如新设备/旧库迁移后首次打开），
 * 从后端 `user_profile` 已落库的 5 类标签中尽可能精准反推出之前选过的答案，避免打开问卷一片空白。
 */
export function hydrateAnswersFromProfile(profile: UserProfile | null | undefined): Record<string, unknown> {
  if (!profile) return {}
  const allTags = new Set<string>([
    ...(profile.tags?.personality ?? profile.personality ?? []),
    ...(profile.tags?.habits ?? profile.habits ?? []),
    ...(profile.tags?.aesthetic ?? profile.aesthetic ?? []),
    ...(profile.tags?.weakness ?? profile.weakness ?? []),
    ...(profile.tags?.emotion_tendency ?? profile.emotion_tendency ?? []),
  ])
  if (allTags.size === 0) return {}

  const hydrated: Record<string, unknown> = {}
  for (const q of QUESTIONNAIRE) {
    if (q.id === 'Q9') {
      for (const [tag, score] of Object.entries(PROCRASTINATION_TAG_TO_SCORE)) {
        if (allTags.has(tag)) {
          hydrated.Q9 = score
          break
        }
      }
      continue
    }

    const revMap = REVERSE_SINGLE_MAP[q.id]
    if (revMap) {
      for (const [tag, origVal] of Object.entries(revMap)) {
        if (allTags.has(tag)) {
          hydrated[q.id] = origVal
          break
        }
      }
      if (hydrated[q.id]) continue
    }

    if (q.type === 'single' && q.options) {
      const hit = q.options.find((o) => allTags.has(o.value))
      if (hit) hydrated[q.id] = hit.value
    } else if (q.type === 'multi' && q.options) {
      const hits = q.options.map((o) => o.value).filter((v) => allTags.has(v))
      if (hits.length > 0) hydrated[q.id] = hits
    }
  }
  return hydrated
}

export interface CompanionRecommendation {
  avatarId: TwinPresetAvatarId
  name: string
  reason: string
}

export function recommendCompanionFromAnswers(
  answers: Record<string, unknown>,
  profile?: UserProfile | null
): CompanionRecommendation {
  const tags = new Set<string>([
    ...(profile?.tags?.personality ?? profile?.personality ?? []),
    ...(profile?.tags?.habits ?? profile?.habits ?? []),
    ...(profile?.tags?.aesthetic ?? profile?.aesthetic ?? []),
    ...(profile?.tags?.weakness ?? profile?.weakness ?? []),
    ...(profile?.tags?.emotion_tendency ?? profile?.emotion_tendency ?? []),
  ])

  const stylePref = String(answers.Q20 || '')
  const motive = String(answers.Q17 || '')
  const role = String(answers.Q25 || '')
  const proScore = Number(answers.Q9 || 0)

  if (stylePref === '冷峻酷感' || motive === '直接鞭策' || role === '督促的老师' || tags.has('鞭策型')) {
    return {
      avatarId: 'a3',
      name: '斯卡蕾特',
      reason: '你更吃干脆利落的督促与高标准拆解，傲娇又硬核的斯卡蕾特最能拉紧你的节奏。',
    }
  }
  if (stylePref === '元气活泼' || proScore >= 4 || answers.Q23 === '被手机分心' || tags.has('高拖延')) {
    return {
      avatarId: 'a2',
      name: '柳木叶梦',
      reason: '面对分心或启动拖延，爱打趣味小赌约的元气小恶魔柳木叶梦最擅长把学习变成闯关。',
    }
  }
  if (
    stylePref === '温柔知性' ||
    motive === '理性分析讲道理' ||
    motive === '用数据和进步说话' ||
    role === '理性的教练'
  ) {
    return {
      avatarId: 'a4',
      name: '鸿纱由美',
      reason: '你偏好清晰的逻辑与稳健掌控感，笑里藏锋、擅长排优先级的鸿纱由美学姐与你最合拍。',
    }
  }
  return {
    avatarId: 'a1',
    name: '柳木诗梦',
    reason: '你更适合低压力、循序渐进的暖心陪伴，软萌治愈的柳木诗梦会用「先看 5 分钟」接住你。',
  }
}
