import type { PalaceItem } from '../types/api'
import { detectWallPlacement, isoToScreen } from '../utils/palaceIso'

interface PalaceFurnitureSpriteProps {
  item: PalaceItem
  selected: boolean
  isTourFocus?: boolean
  isDragging?: boolean
  onPointerDown: (e: React.PointerEvent, item: PalaceItem) => void
  onDoubleClick?: (item: PalaceItem) => void
}

/**
 * 2.5D 等距立体家具精灵渲染器：
 * - 每件家具自带真实地面投影、3 面光影立体几何与贴墙朝向
 * - 书架会按 item.books 真实在 3 层书格中“长出”对应数量的彩色精装实体书脊
 * - 落地灯支持 skin_id='lit' 真实发光（在地板与相邻区域投射暖黄径向光晕）
 * - 挂画贴墙时自动 30° 挂在墙上，放到中庭则自动变成木质画架
 * - 4 款成就纪念摆件（小雪海豹 / 黄金星象仪 / 复古留声机 / 星辰奖杯）各有专属微缩雕塑
 */
export function PalaceFurnitureSprite({
  item,
  selected,
  isTourFocus = false,
  isDragging = false,
  onPointerDown,
  onDoubleClick,
}: PalaceFurnitureSpriteProps) {
  const { x, y } = isoToScreen(item.grid_x, item.grid_y)
  const wallSide = detectWallPlacement(item.grid_x, item.grid_y)
  const books = item.books || []
  const hasKnowledge = books.length > 0 || item.link_type !== 'none'
  const isLitLamp = item.item_type === 'lamp' && item.skin_id !== 'off'

  const renderRewardSculpture = () => {
    if (item.skin_id === 'reward_seal') {
      // 小雪海豹玩偶（圆润绒毛质感 + 小鳍 + 尾巴 + 红围巾垂尾 + 丝绒圆坐垫）
      return (
        <g>
          <ellipse cx="0" cy="5" rx="19" ry="9.5" fill="rgba(0,0,0,0.34)" />
          {/* 复古绯红丝绒坐垫（带金色滚边） */}
          <ellipse cx="0" cy="2.5" rx="16.5" ry="8.2" fill="#8b2b33" stroke="#d8a862" strokeWidth="1.1" />
          <ellipse cx="0" cy="0.5" rx="14.5" ry="6.8" fill="#ab3b44" />
          {/* 翘起的小海豹尾巴 */}
          <path d="M9,-4 Q17,-6 15,-11 Q11,-9 8,-7 Z" fill="#eaf0f7" stroke="#b9c6d6" strokeWidth="0.9" />
          {/* 软萌圆滚滚白海豹身体（带腹部柔和阴影） */}
          <ellipse cx="1" cy="-6.5" rx="12.5" ry="8.2" fill="#f9fbfe" stroke="#b8c5d4" strokeWidth="1" />
          <path d="M-9,-3 Q1,2 11,-3 Q9,1 1,1.5 Q-7,1 -9,-3 Z" fill="#dde6f0" opacity="0.7" />
          {/* 两侧可爱小鳍 */}
          <ellipse cx="-8.5" cy="-3.5" rx="4.2" ry="2.2" fill="#f2f6fb" stroke="#b8c5d4" strokeWidth="0.85" transform="rotate(24 -8.5 -3.5)" />
          <ellipse cx="7.5" cy="-2.2" rx="4.2" ry="2.2" fill="#f2f6fb" stroke="#b8c5d4" strokeWidth="0.85" transform="rotate(-18 7.5 -2.2)" />
          {/* 小圆脑袋 */}
          <circle cx="-4.5" cy="-14.5" r="7.4" fill="#ffffff" stroke="#b8c5d4" strokeWidth="1" />
          {/* 红针织围巾与小垂尾 */}
          <path d="M-10.2,-10.2 Q-4.5,-6.6 1.8,-9.8" stroke="#c93e3e" strokeWidth="3.1" fill="none" strokeLinecap="round" />
          <path d="M-2,-8.2 L0.5,-3.2 L3.4,-4.2 L0.8,-9.2 Z" fill="#b83232" stroke="#852020" strokeWidth="0.6" />
          {/* 水灵二次元黑豆眼 + 高光 + 小粉腮红 + 猫咪嘴 */}
          <circle cx="-7.3" cy="-15.2" r="1.45" fill="#232a36" />
          <circle cx="-7.7" cy="-15.7" r="0.48" fill="#ffffff" />
          <circle cx="-1.9" cy="-15.2" r="1.45" fill="#232a36" />
          <circle cx="-2.3" cy="-15.7" r="0.48" fill="#ffffff" />
          <ellipse cx="-9.1" cy="-13.2" rx="1.6" ry="1.0" fill="#f7a8b8" opacity="0.75" />
          <ellipse cx="-0.1" cy="-13.2" rx="1.6" ry="1.0" fill="#f7a8b8" opacity="0.75" />
          <ellipse cx="-4.6" cy="-13.9" rx="1.15" ry="0.8" fill="#3a4352" />
          <path d="M-6.1,-12.5 Q-4.6,-11.4 -4.6,-13.1 Q-4.6,-11.4 -3.1,-12.5" fill="none" stroke="#4a5568" strokeWidth="0.85" strokeLinecap="round" />
        </g>
      )
    }

    if (item.skin_id === 'reward_orrery') {
      // 黄金星象仪（会发光的轨道球）
      return (
        <g>
          <ellipse cx="0" cy="4" rx="17" ry="8.5" fill="rgba(0,0,0,0.36)" />
          <circle cx="0" cy="-24" r="36" fill="url(#lamp-warm-glow)" opacity="0.55" pointerEvents="none" />
          {/* 黄铜底座 */}
          <polygon points="0,-4 12,2 0,8 -12,2" fill="#9a7234" stroke="#e6b873" strokeWidth="0.8" />
          <rect x="-2" y="-18" width="4" height="17" fill="#c7974a" />
          {/* 立体轨道环 */}
          <ellipse cx="0" cy="-28" rx="15" ry="6" fill="none" stroke="#e8c27a" strokeWidth="1.4" transform="rotate(-18 0 -28)" />
          <ellipse cx="0" cy="-28" rx="15" ry="6" fill="none" stroke="#8cb8f0" strokeWidth="1.2" transform="rotate(24 0 -28)" />
          <circle cx="0" cy="-28" r="4.8" fill="#ffd984" />
          <circle cx="11" cy="-31" r="2.2" fill="#7fd3c8" />
          <circle cx="-10" cy="-23" r="1.9" fill="#e88ca8" />
        </g>
      )
    }

    if (item.skin_id === 'reward_gramophone') {
      // 复古黄铜留声机
      return (
        <g>
          <ellipse cx="0" cy="4" rx="19" ry="9.5" fill="rgba(0,0,0,0.38)" />
          {/* 胡桃木琴箱 */}
          <polygon points="0,-12 16,-4 0,4 -16,-4" fill="#8b5a34" />
          <polygon points="-16,-4 0,4 0,12 -16,4" fill="#6d4323" />
          <polygon points="16,-4 0,4 0,12 16,4" fill="#523018" />
          {/* 黑胶唱片 */}
          <ellipse cx="0" cy="-5" rx="9" ry="4.5" fill="#181c26" stroke="#475066" strokeWidth="0.8" />
          <ellipse cx="0" cy="-5" rx="2.5" ry="1.2" fill="#e6b873" />
          {/* 黄铜大喇叭 */}
          <path d="M5,-8 C12,-14 14,-25 4,-33" stroke="#b8873d" strokeWidth="3.2" fill="none" strokeLinecap="round" />
          <ellipse cx="-2" cy="-34" rx="11" ry="7" fill="#e6b873" stroke="#9d6d29" strokeWidth="1" transform="rotate(-24 -2 -34)" />
          <ellipse cx="-3" cy="-34" rx="7" ry="4.5" fill="#9e6d26" transform="rotate(-24 -3 -34)" />
        </g>
      )
    }

    if (item.skin_id === 'reward_trophy') {
      // 星辰荣誉奖杯
      return (
        <g>
          <ellipse cx="0" cy="5" rx="16" ry="8" fill="rgba(0,0,0,0.36)" />
          <polygon points="0,-4 11,1 0,6 -11,1" fill="#3a2c20" />
          <polygon points="-11,1 0,6 0,12 -11,7" fill="#2a1f16" />
          <polygon points="11,1 0,6 0,12 11,7" fill="#1d150f" />
          <rect x="-2.2" y="-14" width="4.4" height="14" fill="#d9a64e" />
          <path d="M-11,-32 H11 L8,-16 Q0,-12 -8,-16 Z" fill="#f3c96b" stroke="#b37f2c" strokeWidth="1" />
          <path d="M-10,-28 C-16,-28 -16,-19 -8,-19" fill="none" stroke="#e6b873" strokeWidth="2" />
          <path d="M10,-28 C16,-28 16,-19 8,-19" fill="none" stroke="#e6b873" strokeWidth="2" />
          <polygon points="0,-29 1.6,-25 5.8,-25 2.4,-22.5 3.6,-18.5 0,-21 -3.6,-18.5 -2.4,-22.5 -5.8,-25 -1.6,-25" fill="#fff8e0" />
        </g>
      )
    }
    return null
  }

  const renderFurnitureBody = () => {
    const reward = renderRewardSculpture()
    if (reward) return reward

    switch (item.item_type) {
      case 'bookshelf': {
        // 2.5D 立体三层胡桃木书架：原始几何正面向右下（贴左墙），贴右墙时水平翻转朝左下
        const flip = wallSide === 'right-wall' ? -1 : 1
        const shelfClipId = `palace-shelf-cavity-${item.id}`
        // 严格限定在柜腔内壁 x ∈ [-6.5, 18.5] 中，紧贴层板斜率 (dx, dy = -0.5*dx) 排列，并做内腔裁切绝不穿模！
        const renderTierBooks = (tierIdx: number, shelfBaseYAtX0: number) => {
          const tierBooks = books.slice(tierIdx * 4, tierIdx * 4 + 4)
          return tierBooks.map((b, slotIdx) => {
            const bw = 5.0
            const bx = -5.8 + slotIdx * 5.8
            // 沿层板斜面计算书底精确落点，确保稳稳踩在层板上
            const by = shelfBaseYAtX0 - bx * 0.5
            const bh = 12.2 + ((b.id + slotIdx) % 3) * 1.1
            const col = b.spine_color || '#2b6cb0'
            return (
              <g key={b.id}>
                {/* 书脊与书背内折阴影 */}
                <polygon
                  points={`${bx},${by} ${bx + bw},${by - bw * 0.5} ${bx + bw},${by - bw * 0.5 - bh} ${bx},${by - bh}`}
                  fill={col}
                  stroke="rgba(16,10,6,0.48)"
                  strokeWidth="0.65"
                />
                {/* 书顶米白书页 */}
                <polygon
                  points={`${bx},${by - bh} ${bx + bw},${by - bw * 0.5 - bh} ${bx + bw - 2.4},${by - bw * 0.5 - 1.2 - bh} ${bx - 2.4},${by - 1.2 - bh}`}
                  fill="#f3e9d2"
                />
                {/* 烫金书脊装饰带 */}
                <line
                  x1={bx + 0.7}
                  y1={by - bh + 3.2}
                  x2={bx + bw - 0.7}
                  y2={by - bw * 0.5 - bh + 3.2}
                  stroke="#f3d285"
                  strokeWidth="0.9"
                  opacity="0.88"
                />
              </g>
            )
          })
        }

        return (
          <g transform={`scale(${flip}, 1)`}>
            <defs>
              {/* 内腔精准裁切框：确保书本永远规规矩矩嵌在木柜框内部，绝不穿出侧板或顶板 */}
              <clipPath id={shelfClipId}>
                <polygon points="-7,2.5 19,-10.5 19,-74.5 -7,-61.5" />
              </clipPath>
            </defs>
            {/* 落地阴影 */}
            <polygon points="0,12 28,-2 4,-14 -24,0" fill="rgba(0,0,0,0.36)" />
            {/* 左侧厚板（暗面） */}
            <polygon points="-22,-2 -10,4 -10,-62 -22,-68" fill="#4e3422" stroke="#2d1c11" strokeWidth="0.9" />
            {/* 正面柜腔背板（深胡桃木阴影） */}
            <polygon points="-10,4 22,-12 22,-78 -10,-62" fill="#281a11" />
            {/* 三层木质层板底托 */}
            <polygon points="-10,-16 21,-31.5 14,-35 -10,-23" fill="#765134" />
            <polygon points="-10,-37 21,-52.5 14,-56 -10,-44" fill="#765134" />
            <polygon points="-10,-58 21,-73.5 14,-77 -10,-65" fill="#765134" />
            {/* 柜内真实藏书（被精准裁切并凹嵌在立柱后方，彻底告别穿模！） */}
            <g clipPath={`url(#${shelfClipId})`}>
              {renderTierBooks(0, -42.5)}
              {renderTierBooks(1, -21.5)}
              {renderTierBooks(2, -1.5)}
            </g>
            {/* 层板前缘木条（画在书本前面，增强书本真正放在格内的立体景深） */}
            <polyline points="-7,-17.5 19,-30.5" stroke="#8d6442" strokeWidth="2.1" />
            <polyline points="-7,-38.5 19,-51.5" stroke="#8d6442" strokeWidth="2.1" />
            <polyline points="-7,2.5 19,-10.5" stroke="#8d6442" strokeWidth="2.4" />
            {/* 柜体前立柱边框（遮挡柜腔左右边缘） */}
            <polygon points="-10,4 -6.8,2.4 -6.8,-63.6 -10,-62" fill="#7a5335" stroke="#3b2416" strokeWidth="0.6" />
            <polygon points="18.8,-10.4 22,-12 22,-78 18.8,-76.4" fill="#68452c" stroke="#3b2416" strokeWidth="0.6" />
            {/* 顶板（亮面，最后盖顶） */}
            <polygon points="-22,-68 10,-84 22,-78 -10,-62" fill="#8b6240" stroke="#533722" strokeWidth="0.9" />
            <polyline points="-22,-68 -10,-62 22,-78" fill="none" stroke="#a67c52" strokeWidth="1.2" />
          </g>
        )
      }

      case 'lamp': {
        // 真落地暖光台灯：底座稳稳落在地板上，开灯时大面积柔和暖光洒在周围地板上！
        return (
          <g>
            {/* 真实地板暖光漫射光晕（开灯时点亮周围地板） */}
            {isLitLamp && (
              <>
                <ellipse
                  cx="0"
                  cy="2"
                  rx="68"
                  ry="34"
                  fill="url(#lamp-floor-pool)"
                  pointerEvents="none"
                />
                <circle
                  cx="0"
                  cy="-48"
                  r="42"
                  fill="url(#lamp-warm-glow)"
                  pointerEvents="none"
                />
              </>
            )}
            {/* 落地投影 */}
            <ellipse cx="0" cy="4" rx="14" ry="7" fill="rgba(0,0,0,0.36)" />
            {/* 黄铜圆底座（紧贴地面） */}
            <ellipse cx="0" cy="2" rx="11.5" ry="5.8" fill="#8b6633" stroke="#593f1d" strokeWidth="0.9" />
            <ellipse cx="0" cy="0.5" rx="9" ry="4.4" fill="#c79a52" />
            {/* 细长金属灯杆 */}
            <line x1="0" y1="0" x2="0" y2="-46" stroke="#b88a44" strokeWidth="3" strokeLinecap="round" />
            <line x1="-0.7" y1="-2" x2="-0.7" y2="-45" stroke="#f0d08a" strokeWidth="0.9" opacity="0.7" />
            {/* 灯泡柔光点 */}
            {isLitLamp && <circle cx="0" cy="-42" r="4.5" fill="#fff7d6" />}
            {/* 立体灯罩 */}
            <path
              d="M-14,-44 L-9,-60 C-4,-62.5 4,-62.5 9,-60 L14,-44 C7,-40.5 -7,-40.5 -14,-44 Z"
              fill={isLitLamp ? 'url(#lamp-shade-lit)' : '#5d6575'}
              stroke={isLitLamp ? '#c99346' : '#3d4352'}
              strokeWidth="1"
            />
            <ellipse
              cx="0"
              cy="-60"
              rx="9"
              ry="3.2"
              fill={isLitLamp ? '#f5dca4' : '#4a505e'}
            />
            {/* 拉绳开关 */}
            <line x1="5" y1="-42" x2="5" y2="-33" stroke="#e6b873" strokeWidth="0.9" />
            <circle cx="5" cy="-32" r="1.6" fill="#e6b873" />
          </g>
        )
      }

      case 'desk': {
        // 2.5D 立体实木书桌 + 桌面上摊开的真书与茶杯：贴左墙朝右下，贴右墙翻转朝左下
        const flip = wallSide === 'right-wall' ? -1 : 1
        return (
          <g transform={`scale(${flip}, 1)`}>
            <polygon points="0,16 32,0 0,-16 -32,0" fill="rgba(0,0,0,0.34)" />
            {/* 四条桌腿 */}
            <line x1="-24" y1="-1" x2="-24" y2="-22" stroke="#4a311f" strokeWidth="3.2" />
            <line x1="0" y1="11" x2="0" y2="-10" stroke="#5c3d26" strokeWidth="3.5" />
            <line x1="24" y1="-1" x2="24" y2="-22" stroke="#3c2617" strokeWidth="3.2" />
            {/* 右侧抽屉柜 */}
            <polygon points="4,-8 25,-18.5 25,-1 4,9.5" fill="#5b3d27" stroke="#362214" strokeWidth="0.8" />
            <line x1="7" y1="-3" x2="22" y2="-10.5" stroke="#362214" strokeWidth="0.8" />
            <circle cx="14.5" cy="-9.5" r="1.4" fill="#e6b873" />
            <circle cx="14.5" cy="-1.5" r="1.4" fill="#e6b873" />
            {/* 桌面厚度 */}
            <polygon points="-28,-18 0,-4 0,-9 -28,-23" fill="#6b482e" />
            <polygon points="28,-18 0,-4 0,-9 28,-23" fill="#533621" />
            {/* 桌面顶面（暖胡桃木） */}
            <polygon points="0,-37 28,-23 0,-9 -28,-23" fill="#9a6e48" stroke="#634229" strokeWidth="1" />
            {/* 桌面上摊开的真实精装笔记书 */}
            <polygon points="-10,-25 0,-30 10,-25 0,-20" fill="#f7efde" stroke="#cbb896" strokeWidth="0.8" />
            <line x1="0" y1="-30" x2="0" y2="-20" stroke="#c8b08a" strokeWidth="0.9" />
            {hasKnowledge && (
              <polygon points="-8,-25 0,-29 8,-25 0,-21" fill="rgba(230,184,115,0.28)" />
            )}
            {/* 桌角热茶杯 */}
            <ellipse cx="14" cy="-23" rx="3.4" ry="1.8" fill="#e9eef5" stroke="#9ea8b8" strokeWidth="0.6" />
            <rect x="10.8" y="-27" width="6.4" height="4.2" rx="1.5" fill="#f4efe6" stroke="#b5a894" strokeWidth="0.6" />
            <ellipse cx="14" cy="-27" rx="3.2" ry="1.5" fill="#a8683a" />
          </g>
        )
      }

      case 'box': {
        // 2.5D 立体木质记忆宝箱（放入书/错题后箱盖微开并透出柔金书页）
        return (
          <g>
            <ellipse cx="0" cy="6" rx="22" ry="11" fill="rgba(0,0,0,0.36)" />
            {/* 箱体底面与两侧 */}
            <polygon points="-18,-3 0,6 0,-11 -18,-20" fill="#7d5333" stroke="#472d1a" strokeWidth="0.9" />
            <polygon points="18,-3 0,6 0,-11 18,-20" fill="#5e3d24" stroke="#3c2414" strokeWidth="0.9" />
            {/* 黄铜包角与锁扣 */}
            <rect x="-2" y="-12" width="4" height="5" rx="1" fill="#e6b873" />
            {/* 装有知识时箱口微启透出彩色书卷 */}
            {hasKnowledge ? (
              <>
                <polygon points="0,-29 18,-20 0,-11 -18,-20" fill="#2c1d13" />
                {/* 露出几本彩色知识书卷 */}
                <polygon points="-10,-19 -2,-23 3,-20 -5,-16" fill="#2f855a" />
                <polygon points="-2,-21 7,-25 12,-22 3,-18" fill="#c05621" />
                <polygon points="-6,-17 3,-21 8,-18 -1,-14" fill="#e6b873" />
                {/* 掀开的箱盖 */}
                <polygon points="-18,-20 0,-29 18,-20 14,-34 -4,-43 -22,-34" fill="#9a6b44" stroke="#5b3b22" strokeWidth="0.9" />
              </>
            ) : (
              <polygon points="0,-29 18,-20 0,-11 -18,-20" fill="#9a6b44" stroke="#5b3b22" strokeWidth="0.9" />
            )}
          </g>
        )
      }

      case 'frame': {
        // 靠墙时沿对应墙面精确等距角度（右墙 \ 斜率，左墙 / 斜率）紧贴挂在墙上；放中庭则立在木质画架上！
        if (wallSide === 'right-wall') {
          return (
            <g transform="translate(15, -54)">
              <polygon points="-16,-8 16,8 16,-24 -16,-40" fill="rgba(0,0,0,0.28)" transform="translate(-2, 3)" />
              <polygon points="-16,-8 16,8 16,-24 -16,-40" fill="#b78846" stroke="#6d4c20" strokeWidth="1.2" />
              <polygon points="-13,-9 13,4 13,-22 -13,-35" fill="#233252" />
              {/* 画内星空与弦月 */}
              <circle cx="-3" cy="-21" r="4.5" fill="#f6d58e" />
              <circle cx="-1" cy="-22.5" r="4" fill="#233252" />
              <polygon points="-11,-9 -3,-16 5,-5 12,-12 12,3 -11,-8" fill="#415a80" opacity="0.85" />
            </g>
          )
        }
        if (wallSide === 'left-wall') {
          return (
            <g transform="translate(-15, -54)">
              <polygon points="-16,8 16,-8 16,-40 -16,-24" fill="rgba(0,0,0,0.28)" transform="translate(2, 3)" />
              <polygon points="-16,8 16,-8 16,-40 -16,-24" fill="#b78846" stroke="#6d4c20" strokeWidth="1.2" />
              <polygon points="-13,4 13,-9 13,-35 -13,-22" fill="#1e2d4a" />
              <circle cx="4" cy="-21" r="4.5" fill="#f6d58e" />
              <circle cx="6" cy="-22.5" r="4" fill="#1e2d4a" />
              <polygon points="-11,2 -2,-11 6,-3 12,-14 12,-9 -11,3" fill="#3a5278" opacity="0.85" />
            </g>
          )
        }
        // 中庭立体画架
        return (
          <g>
            <ellipse cx="0" cy="6" rx="16" ry="8" fill="rgba(0,0,0,0.34)" />
            <line x1="-10" y1="6" x2="0" y2="-44" stroke="#7c5636" strokeWidth="2.4" />
            <line x1="10" y1="6" x2="0" y2="-44" stroke="#68462a" strokeWidth="2.4" />
            <line x1="0" y1="-2" x2="-4" y2="-36" stroke="#51351e" strokeWidth="2" />
            <rect x="-14" y="-39" width="28" height="22" rx="2" fill="#b78846" stroke="#6d4c20" strokeWidth="1" />
            <rect x="-11.5" y="-36.5" width="23" height="17" fill="#1e2d4a" />
            <circle cx="5" cy="-31" r="3" fill="#f6d58e" />
            <path d="M-11.5,-22 L-4,-30 L3,-24 L11.5,-29 L11.5,-19.5 L-11.5,-19.5 Z" fill="#46628a" />
          </g>
        )
      }

      case 'plant':
      default: {
        // 立体陶盆琴叶榕盆栽
        return (
          <g>
            <ellipse cx="0" cy="5" rx="16" ry="8" fill="rgba(0,0,0,0.35)" />
            {/* 陶土花盆 */}
            <path d="M-11,-12 L-8,2 C-4,5 4,5 8,2 L11,-12 Z" fill="#b96d49" stroke="#7a4228" strokeWidth="0.9" />
            <ellipse cx="0" cy="-12" rx="11.5" ry="5" fill="#463125" stroke="#c97d58" strokeWidth="1.4" />
            {/* 立体枝叶 */}
            <g className="palace-plant-sway">
              <path d="M0,-12 Q-2,-24 -10,-30" stroke="#3c6e47" strokeWidth="2" fill="none" />
              <path d="M0,-12 Q1,-28 9,-34" stroke="#3c6e47" strokeWidth="2" fill="none" />
              <path d="M0,-12 Q0,-30 -1,-42" stroke="#3c6e47" strokeWidth="2.2" fill="none" />
              <ellipse cx="-11" cy="-30" rx="8.5" ry="5" fill="#4d8f5c" transform="rotate(-24 -11 -30)" />
              <ellipse cx="10" cy="-34" rx="8.5" ry="5" fill="#5ba36b" transform="rotate(22 10 -34)" />
              <ellipse cx="-1" cy="-42" rx="7.5" ry="9.5" fill="#6ab579" />
              <ellipse cx="9" cy="-22" rx="7.5" ry="4.5" fill="#3f7d4e" transform="rotate(14 9 -22)" />
              <ellipse cx="-8" cy="-20" rx="7" ry="4.2" fill="#488757" transform="rotate(-18 -8 -20)" />
            </g>
          </g>
        )
      }
    }
  }

  const labelY =
    item.skin_id === 'reward_seal'
      ? -31
      : item.skin_id?.startsWith('reward_')
        ? -48
        : item.item_type === 'bookshelf'
          ? -90
          : item.item_type === 'lamp'
            ? -70
            : item.item_type === 'frame' && wallSide !== 'floor'
              ? -100
              : -50

  const rawLabel =
    item.name ||
    (item.item_type === 'bookshelf'
      ? '书架'
      : item.item_type === 'lamp'
        ? '落地灯'
        : item.item_type === 'desk'
          ? '书桌'
          : item.item_type === 'frame'
            ? '挂画'
            : item.item_type === 'plant'
              ? '绿植'
              : '记忆箱')
  const displayLabel = `${rawLabel.length > 8 ? `${rawLabel.slice(0, 7)}…` : rawLabel}${books.length > 0 ? ` · ${books.length}本` : ''}`
  const pillW = Math.max(66, Math.min(132, displayLabel.length * 11.5 + 18))

  return (
    <g
      transform={`translate(${x}, ${y})`}
      className={`palace-iso-furniture ${selected ? 'is-selected' : ''} ${isTourFocus ? 'is-tour' : ''} ${isDragging ? 'is-dragging' : ''}`}
      onPointerDown={(e) => onPointerDown(e, item)}
      onDoubleClick={(e) => {
        e.stopPropagation()
        onDoubleClick?.(item)
      }}
    >
      {/* 选中 / 巡游高亮地面光环 */}
      {(selected || isTourFocus) && (
        <polygon
          points="0,-17 34,0 0,17 -34,0"
          fill={isTourFocus ? 'rgba(94, 194, 183, 0.24)' : 'rgba(230, 184, 115, 0.24)'}
          stroke={isTourFocus ? '#5ec2b7' : '#f2c879'}
          strokeWidth="2"
        />
      )}

      {renderFurnitureBody()}

      {/* 藏书数量 / 锚点名称悬浮小牌（按字数自适应宽度，绝不截断半个词） */}
      {(selected || isTourFocus || books.length > 0) && (
        <g transform={`translate(0, ${labelY})`} pointerEvents="none">
          <rect
            x={-pillW / 2}
            y="-12"
            width={pillW}
            height="19"
            rx="9.5"
            fill="rgba(14, 18, 28, 0.84)"
            stroke={selected || isTourFocus ? '#e6b873' : 'rgba(255, 246, 232, 0.2)'}
            strokeWidth="1"
          />
          <text
            x="0"
            y="1"
            textAnchor="middle"
            fill="#f5efe4"
            fontSize="10"
            fontWeight="600"
          >
            {displayLabel}
          </text>
        </g>
      )}
    </g>
  )
}
