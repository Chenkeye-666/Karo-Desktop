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
      // 小雪海豹玩偶（座垫 + 软萌白色雪海豹）
      return (
        <g>
          <ellipse cx="0" cy="4" rx="18" ry="9" fill="rgba(0,0,0,0.34)" />
          {/* 红色格子坐垫 */}
          <ellipse cx="0" cy="1" rx="16" ry="8" fill="#a83b3b" stroke="#f0d5b8" strokeWidth="1" />
          {/* 小海豹身体 */}
          <ellipse cx="0" cy="-7" rx="13" ry="9" fill="#f7f9fc" stroke="#cfd8e3" strokeWidth="0.9" />
          <circle cx="-4" cy="-14" r="7.5" fill="#ffffff" stroke="#cfd8e3" strokeWidth="0.9" />
          {/* 可爱五官与红围巾 */}
          <path d="M-9,-10 Q-4,-7 2,-10" stroke="#c74343" strokeWidth="2.4" fill="none" strokeLinecap="round" />
          <circle cx="-6.8" cy="-14.5" r="1.1" fill="#2c3440" />
          <circle cx="-1.8" cy="-14.5" r="1.1" fill="#2c3440" />
          <circle cx="-8.2" cy="-12.5" r="1.4" fill="#f6b2be" opacity="0.7" />
          <circle cx="-0.4" cy="-12.5" r="1.4" fill="#f6b2be" opacity="0.7" />
          <circle cx="-4.3" cy="-13.2" r="0.9" fill="#4a5568" />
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
        // 将柜内最多 12 本真书分配到 3 层（每层 4 本），实时渲染彩色精装书脊！
        const renderTierBooks = (tierIdx: number, baseY: number) => {
          const tierBooks = books.slice(tierIdx * 4, tierIdx * 4 + 4)
          return tierBooks.map((b, slotIdx) => {
            const bx = -14 + slotIdx * 7.2
            const by = baseY - slotIdx * 3.5
            const bh = 11 + ((b.id + slotIdx) % 3) * 1.4
            const col = b.spine_color || '#2b6cb0'
            return (
              <g key={b.id}>
                {/* 立体书脊与顶页 */}
                <polygon
                  points={`${bx},${by} ${bx + 5.6},${by - 2.8} ${bx + 5.6},${by - 2.8 - bh} ${bx},${by - bh}`}
                  fill={col}
                  stroke="rgba(0,0,0,0.35)"
                  strokeWidth="0.6"
                />
                {/* 书顶白纸页 */}
                <polygon
                  points={`${bx},${by - bh} ${bx + 5.6},${by - 2.8 - bh} ${bx + 2.6},${by - 4.4 - bh} ${bx - 3},${by - 1.6 - bh}`}
                  fill="#f4ead5"
                />
                {/* 烫金装饰线 */}
                <line
                  x1={bx + 0.8}
                  y1={by - bh + 3}
                  x2={bx + 4.8}
                  y2={by - 2.8 - bh + 3}
                  stroke="#f3d285"
                  strokeWidth="0.9"
                  opacity="0.85"
                />
              </g>
            )
          })
        }

        return (
          <g transform={`scale(${flip}, 1)`}>
            {/* 落地阴影 */}
            <polygon points="0,12 28,-2 4,-14 -24,0" fill="rgba(0,0,0,0.36)" />
            {/* 左侧厚板（暗面） */}
            <polygon points="-22,-2 -10,4 -10,-62 -22,-68" fill="#4e3422" stroke="#2d1c11" strokeWidth="0.9" />
            {/* 正面柜腔背板（深胡桃木阴影） */}
            <polygon points="-10,4 22,-12 22,-78 -10,-62" fill="#2c1d13" />
            {/* 顶板（亮面） */}
            <polygon points="-22,-68 10,-84 22,-78 -10,-62" fill="#8b6240" stroke="#533722" strokeWidth="0.9" />
            {/* 三层木质层板 */}
            <polygon points="-10,-15 21,-30.5 14,-34 -10,-22" fill="#7a5436" />
            <polygon points="-10,-36 21,-51.5 14,-55 -10,-43" fill="#7a5436" />
            <polygon points="-10,-57 21,-72.5 14,-76 -10,-64" fill="#7a5436" />
            {/* 柜内真实藏书（按实际 books 数量长出来！） */}
            {renderTierBooks(0, -40)}
            {renderTierBooks(1, -19)}
            {renderTierBooks(2, 2)}
            {/* 柜体前立柱边框 */}
            <polygon points="-10,4 -7,2.5 -7,-63.5 -10,-62" fill="#775134" />
            <polygon points="19,-10.5 22,-12 22,-78 19,-76.5" fill="#68452c" />
            {/* 顶部装饰线 */}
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
    item.item_type === 'bookshelf'
      ? -88
      : item.item_type === 'lamp'
        ? -70
        : item.item_type === 'frame' && wallSide !== 'floor'
          ? -100
          : -54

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

      {/* 藏书数量 / 锚点名称悬浮小牌 */}
      {(selected || isTourFocus || books.length > 0) && (
        <g transform={`translate(0, ${labelY})`} pointerEvents="none">
          <rect
            x="-42"
            y="-12"
            width="84"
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
            {(item.name || (item.item_type === 'bookshelf' ? '书架' : item.item_type === 'lamp' ? '落地灯' : '锚点')).slice(0, 5)}
            {books.length > 0 ? ` · ${books.length}本` : ''}
          </text>
        </g>
      )}
    </g>
  )
}
