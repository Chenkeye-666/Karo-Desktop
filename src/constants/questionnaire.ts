export interface QuestionDef {
  id: string
  section: string
  title: string
  type: 'single' | 'multi' | 'scale'
  options?: string[]
  scaleLabels?: [string, string]
}

export const QUESTIONNAIRE: QuestionDef[] = [
  { id: 'Q1', section: 'A. 基础信息与目标', title: '目前所处的学习阶段？', type: 'single', options: ['高中在读', '大学本科在读', '考研/考公备考', '已工作在职提升', '其他'] },
  { id: 'Q2', section: 'A. 基础信息与目标', title: '专业或学科方向？', type: 'single', options: ['理工科', '经管类', '人文社科', '医学与生命科学', '艺术与设计', '其他'] },
  { id: 'Q3', section: 'A. 基础信息与目标', title: '当前最核心的学习目标？', type: 'single', options: ['考研/升学', '考公/考编', '求职与技能提升', '考证/语言考试', '日常课程作业', '长期自我提升'] },
  { id: 'Q4', section: 'A. 基础信息与目标', title: '距离目标节点大约还有多久？', type: 'single', options: ['1个月内', '3个月内', '半年内', '1年左右', '1年以上或长期'] },
  { id: 'Q5', section: 'A. 基础信息与目标', title: '每天计划投入的学习时长？', type: 'single', options: ['不足1小时', '1-2小时', '2-4小时', '4-6小时', '6小时以上'] },

  { id: 'Q6', section: 'B. 学习习惯与节奏', title: '一天中状态最好的学习时段？', type: 'single', options: ['清晨', '上午', '下午', '晚上', '深夜', '不固定'] },
  { id: 'Q7', section: 'B. 学习习惯与节奏', title: '单次能够保持高效专注的时长？', type: 'single', options: ['15分钟以内', '25分钟左右', '45分钟左右', '1小时左右', '1小时以上'] },
  { id: 'Q8', section: 'B. 学习习惯与节奏', title: '你通常如何制定和执行学习计划？', type: 'single', options: ['列详细计划并执行', '列计划但常调整', '想到什么做什么', '靠截止日期驱动', '基本不计划'] },
  { id: 'Q9', section: 'B. 学习习惯与节奏', title: '自评当前的拖延程度（1=极少拖延，5=严重拖延）', type: 'scale', scaleLabels: ['极少拖延', '严重拖延'] },
  { id: 'Q10', section: 'B. 学习习惯与节奏', title: '偏好的学习环境氛围？', type: 'single', options: ['绝对安静', '轻音乐/白噪音', '有人一起学的氛围', '咖啡馆等背景人声', '户外自然环境'] },
  { id: 'Q11', section: 'B. 学习习惯与节奏', title: '常用的笔记与整理方式？（可多选）', type: 'multi', options: ['手写笔记', '电子文档', '思维导图', '拍照/截图存档', '录音', '几乎不做笔记'] },

  { id: 'Q12', section: 'C. 性格与情绪', title: '学习累了时通常怎么恢复精力？', type: 'single', options: ['独处放空', '找朋友聊天', '运动', '刷手机娱乐', '睡一觉'] },
  { id: 'Q13', section: 'C. 性格与情绪', title: '做题卡壳时的第一反应？', type: 'single', options: ['立刻查资料搜答案', '先自己再想一会儿', '问同学老师', '烦躁想跳过', '先放着等会再说'] },
  { id: 'Q14', section: 'C. 性格与情绪', title: '遇到成绩或进度受挫后的恢复方式？', type: 'single', options: ['很快调整继续', '低落一阵但能恢复', '自责很久', '想找人倾诉', '摆烂逃避'] },
  { id: 'Q15', section: 'C. 性格与情绪', title: '面对考试压力时的状态？', type: 'single', options: ['越压越有动力', '压力适中才发挥', '容易焦虑失眠', '会逃避拖延', '表面平静内心紧张'] },
  { id: 'Q16', section: 'C. 性格与情绪', title: '被他人或软件催促学习时的感受？', type: 'single', options: ['被催更有动力', '有点用但别太频繁', '会反感逆反', '无所谓', '反而更焦虑'] },
  { id: 'Q17', section: 'C. 性格与情绪', title: '你最吃哪一种激励风格？', type: 'single', options: ['温柔鼓励', '直接鞭策', '理性分析讲道理', '用数据和进步说话', '陪伴式默默支持'] },

  { id: 'Q18', section: 'D. 学习风格与审美', title: '最容易吸收哪种形式的学习资料？（可多选）', type: 'multi', options: ['图文图表', '文字阅读', '视频动画讲解', '动手做题', '听别人讲', '口诀联想'] },
  { id: 'Q19', section: 'D. 学习风格与审美', title: '最喜欢的沉浸学习场景？', type: 'single', options: ['星空图书馆', '海边书桌', '森林树屋', '日式教室', '未来科技舱', '复古暖灯书房'] },
  { id: 'Q20', section: 'D. 学习风格与审美', title: '偏好的学伴形象风格？', type: 'single', options: ['可爱治愈', '清爽帅气', '温柔知性', '元气活泼', '冷峻酷感', '简约中性'] },
  { id: 'Q21', section: 'D. 学习风格与审美', title: '喜欢的界面色彩氛围？', type: 'single', options: ['冷色蓝紫', '暖色棕黄', '自然绿', '深色模式', '浅色明亮'] },

  { id: 'Q22', section: 'E. 弱点与陪伴需求', title: '目前感到最薄弱的学科方向？（可多选）', type: 'multi', options: ['数学与逻辑推导', '理科计算', '编程技术', '语言与记忆背诵', '写作表达', '暂时都还行'] },
  { id: 'Q23', section: 'E. 弱点与陪伴需求', title: '学习过程中最大的痛点环节？', type: 'single', options: ['开始之前启动难', '遇到难题', '长时间坚持', '复习巩固', '被手机分心', '计划易执行难'] },
  { id: 'Q24', section: 'E. 弱点与陪伴需求', title: '分心或停滞时希望学伴怎么提醒你？', type: 'single', options: ['立刻提醒拉回', '温和提示', '用目标后果提醒', '先让我休息再叫我', '不用提醒'] },
  { id: 'Q25', section: 'E. 弱点与陪伴需求', title: '希望 AI 学伴扮演什么角色？', type: 'single', options: ['并肩的同学', '督促的老师', '懂你的朋友', '理想中的自己', '理性的教练'] },
]
