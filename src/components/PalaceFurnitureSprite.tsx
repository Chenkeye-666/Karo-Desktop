import bookshelfEmptyImg from '../assets/palace/sprites/bookshelf-empty.webp'
import bookshelfFullImg from '../assets/palace/sprites/bookshelf-full.webp'
import bookshelfHalfImg from '../assets/palace/sprites/bookshelf-half.webp'
import boxImg from '../assets/palace/sprites/box.webp'
import clayBookshelfEmptyImg from '../assets/palace/sprites/clay/bookshelf-empty.webp'
import clayBookshelfFullImg from '../assets/palace/sprites/clay/bookshelf-full.webp'
import clayBookshelfHalfImg from '../assets/palace/sprites/clay/bookshelf-half.webp'
import clayBoxImg from '../assets/palace/sprites/clay/box.webp'
import clayDeskImg from '../assets/palace/sprites/clay/desk.webp'
import clayFrameEaselImg from '../assets/palace/sprites/clay/frame-easel.webp'
import clayLampImg from '../assets/palace/sprites/clay/lamp.webp'
import clayPlantImg from '../assets/palace/sprites/clay/plant.webp'
import clayRewardGramophoneImg from '../assets/palace/sprites/clay/reward-gramophone.webp'
import clayRewardOrreryImg from '../assets/palace/sprites/clay/reward-orrery.webp'
import clayRewardSealImg from '../assets/palace/sprites/clay/reward-seal.webp'
import clayRewardTrophyImg from '../assets/palace/sprites/clay/reward-trophy.webp'
import cupheadBookshelfEmptyImg from '../assets/palace/sprites/cuphead/bookshelf-empty.webp'
import cupheadBookshelfFullImg from '../assets/palace/sprites/cuphead/bookshelf-full.webp'
import cupheadBookshelfHalfImg from '../assets/palace/sprites/cuphead/bookshelf-half.webp'
import cupheadBoxImg from '../assets/palace/sprites/cuphead/box.webp'
import cupheadDeskImg from '../assets/palace/sprites/cuphead/desk.webp'
import cupheadFrameEaselImg from '../assets/palace/sprites/cuphead/frame-easel.webp'
import cupheadLampImg from '../assets/palace/sprites/cuphead/lamp.webp'
import cupheadPlantImg from '../assets/palace/sprites/cuphead/plant.webp'
import cupheadRewardGramophoneImg from '../assets/palace/sprites/cuphead/reward-gramophone.webp'
import cupheadRewardOrreryImg from '../assets/palace/sprites/cuphead/reward-orrery.webp'
import cupheadRewardSealImg from '../assets/palace/sprites/cuphead/reward-seal.webp'
import cupheadRewardTrophyImg from '../assets/palace/sprites/cuphead/reward-trophy.webp'
import deskImg from '../assets/palace/sprites/desk.webp'
import frameEaselImg from '../assets/palace/sprites/frame-easel.webp'
import lampImg from '../assets/palace/sprites/lamp.webp'
import plantImg from '../assets/palace/sprites/plant.webp'
import rewardGramophoneImg from '../assets/palace/sprites/reward-gramophone.webp'
import rewardOrreryImg from '../assets/palace/sprites/reward-orrery.webp'
import rewardSealImg from '../assets/palace/sprites/reward-seal.webp'
import rewardTrophyImg from '../assets/palace/sprites/reward-trophy.webp'
import {
  getBaseRewardSkin,
  getFurnitureSkinPack,
  isLampLit,
} from '../constants/palaceSkins'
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
 * 2.5D 手绘家具与纪念摆件精灵渲染器：
 * - 全部 6 类家具与 4 款成就摆件均使用透明底高清手绘 WebP 贴图，与 4 套手绘书房无缝融为一体
 * - 书架采用「空 / 半满 / 满载」3 态贴图，随柜内真实藏书数量自然切换，彻底告别穿模
 * - 落地灯支持 skin_id='lit'/'off' 真实物理开灯（地板暖光漫射 + 灯罩提亮）与关灯暗态
 * - 挂画靠墙时自动沿墙面 30° 挂在墙上，放中庭则展示手绘实木画架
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
  const skinPack = getFurnitureSkinPack(item.skin_id)
  const isCuphead = skinPack === 'cuphead'
  const isClay = skinPack === 'clay'
  const baseReward = getBaseRewardSkin(item.skin_id)
  const isLitLamp = isLampLit(item)

  const pickSprite = (classicSrc: string, cupheadSrc: string, claySrc: string) =>
    isClay ? claySrc : isCuphead ? cupheadSrc : classicSrc

  const renderRewardSculpture = () => {
    if (baseReward === 'reward_seal') {
      return (
        <g>
          <ellipse cx="0" cy="6" rx="22" ry="10.5" fill="rgba(0,0,0,0.34)" />
          <image
            href={pickSprite(rewardSealImg, cupheadRewardSealImg, clayRewardSealImg)}
            x="-26"
            y={isClay ? '-36' : '-33'}
            width="52"
            height={isClay ? '46' : '42'}
            preserveAspectRatio="xMidYMid meet"
          />
        </g>
      )
    }

    if (baseReward === 'reward_orrery') {
      return (
        <g>
          <ellipse cx="0" cy="6" rx="19" ry="9.5" fill="rgba(0,0,0,0.36)" />
          <circle cx="0" cy="-36" r="34" fill="url(#lamp-warm-glow)" opacity="0.48" pointerEvents="none" />
          <image
            href={pickSprite(rewardOrreryImg, cupheadRewardOrreryImg, clayRewardOrreryImg)}
            x="-27"
            y="-61"
            width="54"
            height="70"
            preserveAspectRatio="xMidYMax meet"
          />
        </g>
      )
    }

    if (baseReward === 'reward_gramophone') {
      const flip = wallSide === 'right-wall' ? -1 : 1
      return (
        <g transform={`scale(${flip}, 1)`}>
          <ellipse cx="0" cy="6" rx="20" ry="10" fill="rgba(0,0,0,0.36)" />
          <image
            href={pickSprite(rewardGramophoneImg, cupheadRewardGramophoneImg, clayRewardGramophoneImg)}
            x="-22.5"
            y="-57"
            width="45"
            height="68"
            preserveAspectRatio="xMidYMid meet"
          />
        </g>
      )
    }

    if (baseReward === 'reward_trophy') {
      return (
        <g>
          <ellipse cx="0" cy="6" rx="18" ry="9" fill="rgba(0,0,0,0.35)" />
          <image
            href={pickSprite(rewardTrophyImg, cupheadRewardTrophyImg, clayRewardTrophyImg)}
            x="-21"
            y="-50"
            width="42"
            height="60"
            preserveAspectRatio="xMidYMid meet"
          />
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
        // 贴图正面向右下（贴左墙），贴右墙时镜像翻转朝左下
        const flip = wallSide === 'right-wall' ? -1 : 1
        // 3 态手绘书架（三套皮肤均完整具备 0 本空柜 / 1~5 本半满 / 6~12 本满载，100% 零穿模）
        const shelfSrc =
          books.length === 0
            ? pickSprite(bookshelfEmptyImg, cupheadBookshelfEmptyImg, clayBookshelfEmptyImg)
            : books.length <= 5
              ? pickSprite(bookshelfHalfImg, cupheadBookshelfHalfImg, clayBookshelfHalfImg)
              : pickSprite(bookshelfFullImg, cupheadBookshelfFullImg, clayBookshelfFullImg)

        const shelfW = isClay ? '78.5' : isCuphead ? '73.05' : '64'
        const shelfX = isClay ? '-39.25' : isCuphead ? '-36.52' : '-32'
        const shelfY = isClay ? '-92' : '-95'
        const shelfH = isClay ? '106' : '110'

        return (
          <g transform={`scale(${flip}, 1)`}>
            <polygon points="0,15 30,0 2,-14 -28,1" fill="rgba(0,0,0,0.34)" />
            <image
              href={shelfSrc}
              x={shelfX}
              y={shelfY}
              width={shelfW}
              height={shelfH}
              preserveAspectRatio="xMidYMid meet"
            />
          </g>
        )
      }

      case 'lamp': {
        return (
          <g>
            {/* 隐形热区：确保细长灯杆周围的单击与双击都能稳稳命中 */}
            <rect x="-20" y="-82" width="40" height="92" fill="transparent" />
            {/* 开灯时：柔和暖黄光晕洒满周围木地板 + 灯罩柔光 */}
            {isLitLamp && (
              <>
                <ellipse
                  cx="0"
                  cy="4"
                  rx="74"
                  ry="37"
                  fill="url(#lamp-floor-pool)"
                  pointerEvents="none"
                />
                <circle
                  cx="0"
                  cy="-58"
                  r="42"
                  fill="url(#lamp-warm-glow)"
                  opacity="0.78"
                  pointerEvents="none"
                />
              </>
            )}
            <ellipse cx="0" cy="5.5" rx="15" ry="7.5" fill="rgba(0,0,0,0.36)" pointerEvents="none" />
            <image
              href={pickSprite(lampImg, cupheadLampImg, clayLampImg)}
              x="-16"
              y="-79"
              width="32"
              height="88"
              preserveAspectRatio="xMidYMid meet"
              style={
                isLitLamp
                  ? { filter: 'brightness(1.06) drop-shadow(0 0 6px rgba(255, 224, 150, 0.35))' }
                  : { filter: 'brightness(0.66) saturate(0.74)' }
              }
            />
          </g>
        )
      }

      case 'desk': {
        // 书桌贴图按等距网格精确校准：四条桌腿保持严格垂直，单格宽度对齐 34px 步长，多张书桌连排成笔直长桌零错位
        const flip = wallSide === 'left-wall' ? -1 : 1
        return (
          <g transform={`scale(${flip}, 1)`}>
            <polygon
              points={
                isClay
                  ? '-21.2,-4.7 -9.4,-10.5 21.2,4.7 9.4,10.5'
                  : '-23.3,-3.2 -7.2,-11.5 23.3,3.2 7.2,11.4'
              }
              fill="rgba(0,0,0,0.32)"
              pointerEvents="none"
            />
            <image
              href={pickSprite(deskImg, cupheadDeskImg, clayDeskImg)}
              x={isClay ? '-25.02' : '-26.9'}
              y={isClay ? '-35.52' : '-37.2'}
              width={isClay ? '49.85' : '53.33'}
              height={isClay ? '46.35' : '49'}
              preserveAspectRatio="none"
            />
          </g>
        )
      }

      case 'box': {
        const flip = wallSide === 'right-wall' ? -1 : 1
        return (
          <g transform={`scale(${flip}, 1)`}>
            <ellipse cx="0" cy="7" rx="24" ry="12" fill="rgba(0,0,0,0.35)" />
            <image
              href={pickSprite(boxImg, cupheadBoxImg, clayBoxImg)}
              x="-28"
              y="-42"
              width="56"
              height="55"
              preserveAspectRatio="xMidYMid meet"
            />
          </g>
        )
      }

      case 'frame': {
        // 靠墙时沿对应墙面精确等距角度（右墙 \ 斜率，左墙 / 斜率）紧贴挂在墙上；放中庭则立在手绘木质画架上！
        if (wallSide === 'right-wall') {
          return (
            <g transform="translate(15, -54)">
              <polygon points="-16,-8 16,8 16,-24 -16,-40" fill="rgba(0,0,0,0.28)" transform="translate(-2, 3)" />
              <polygon points="-16,-8 16,8 16,-24 -16,-40" fill="#c7954a" stroke="#5d3f18" strokeWidth="1.2" />
              <polygon points="-13,-9 13,4 13,-22 -13,-35" fill="#233252" />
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
              <polygon points="-16,8 16,-8 16,-40 -16,-24" fill="#c7954a" stroke="#5d3f18" strokeWidth="1.2" />
              <polygon points="-13,4 13,-9 13,-35 -13,-22" fill="#1e2d4a" />
              <circle cx="4" cy="-21" r="4.5" fill="#f6d58e" />
              <circle cx="6" cy="-22.5" r="4" fill="#1e2d4a" />
              <polygon points="-11,2 -2,-11 6,-3 12,-14 12,-9 -11,3" fill="#3a5278" opacity="0.85" />
            </g>
          )
        }
        return (
          <g>
            <ellipse cx="0" cy="7" rx="18" ry="9" fill="rgba(0,0,0,0.34)" />
            <image
              href={pickSprite(frameEaselImg, cupheadFrameEaselImg, clayFrameEaselImg)}
              x="-22"
              y="-70"
              width="44"
              height="82"
              preserveAspectRatio="xMidYMid meet"
            />
          </g>
        )
      }

      case 'plant':
      default: {
        return (
          <g>
            <ellipse cx="0" cy="6.5" rx="17" ry="8.5" fill="rgba(0,0,0,0.34)" />
            <g className="palace-plant-sway">
              <image
                href={pickSprite(plantImg, cupheadPlantImg, clayPlantImg)}
                x="-24"
                y="-65"
                width="48"
                height="76"
                preserveAspectRatio="xMidYMid meet"
              />
            </g>
          </g>
        )
      }
    }
  }

  const labelY =
    baseReward === 'reward_seal'
      ? -38
      : baseReward === 'reward_orrery'
        ? -66
        : baseReward === 'reward_gramophone'
          ? -63
          : baseReward === 'reward_trophy'
            ? -56
            : item.item_type === 'bookshelf'
              ? -102
              : item.item_type === 'lamp'
                ? -86
                : item.item_type === 'desk'
                  ? -46
                  : item.item_type === 'box'
                    ? -48
                    : item.item_type === 'frame'
                      ? wallSide !== 'floor'
                        ? -100
                        : -76
                      : -70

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
  const pillW = Math.max(66, Math.min(136, displayLabel.length * 11.5 + 18))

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
          pointerEvents="none"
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
