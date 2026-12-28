import { useCallback, useMemo, useRef, useState } from 'react'
import type { PalaceItem, PalaceRoomTheme } from '../types/api'
import {
  ISO_ORIGIN_X,
  ISO_ORIGIN_Y,
  ISO_SLAB_H,
  ISO_TILE_H,
  ISO_TILE_W,
  ISO_VIEW_H,
  ISO_VIEW_W,
  ISO_WALL_H,
  isoTileDiamondPoints,
  isoToScreen,
  resolvePalaceTheme,
  screenToIso,
  sortPalaceItemsByDepth,
} from '../utils/palaceIso'
import { PalaceFurnitureSprite } from './PalaceFurnitureSprite'

export interface PalaceCompanionStandee {
  name: string
  portrait: string
  greeting: string
}

interface PalaceIsoStageProps {
  theme: PalaceRoomTheme | string | undefined
  gridW: number
  gridH: number
  items: PalaceItem[]
  selectedId: number | null
  tourFocusId?: number | null
  movingMode?: boolean
  placingLabel?: string
  companion?: PalaceCompanionStandee | null
  showCompanion?: boolean
  onSelectItem: (item: PalaceItem | null) => void
  onPlaceAtTile: (gx: number, gy: number) => void
  onMoveItem: (item: PalaceItem, gx: number, gy: number) => void
  onDoubleClickItem: (item: PalaceItem) => void
}

interface DragState {
  item: PalaceItem
  startClientX: number
  startClientY: number
  moved: boolean
  targetTile: { gx: number; gy: number } | null
}

function leftWallPt(t: number, h: number): [number, number] {
  return [ISO_ORIGIN_X - t * 10 * (ISO_TILE_W / 2), ISO_ORIGIN_Y + t * 10 * (ISO_TILE_H / 2) - h]
}

function rightWallPt(t: number, h: number): [number, number] {
  return [ISO_ORIGIN_X + t * 10 * (ISO_TILE_W / 2), ISO_ORIGIN_Y + t * 10 * (ISO_TILE_H / 2) - h]
}

function floorPt(gx: number, gy: number): [number, number] {
  return [
    ISO_ORIGIN_X + (gx - gy) * (ISO_TILE_W / 2),
    ISO_ORIGIN_Y + (gx + gy) * (ISO_TILE_H / 2),
  ]
}

function polyStr(pts: [number, number][]): string {
  return pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
}

export function PalaceIsoStage({
  theme,
  gridW,
  gridH,
  items,
  selectedId,
  tourFocusId = null,
  movingMode = false,
  placingLabel = '物品',
  companion = null,
  showCompanion = true,
  onSelectItem,
  onPlaceAtTile,
  onMoveItem,
  onDoubleClickItem,
}: PalaceIsoStageProps) {
  const svgRef = useRef<SVGSVGElement | null>(null)
  const [hoverTile, setHoverTile] = useState<{ gx: number; gy: number } | null>(null)
  const [dragState, setDragState] = useState<DragState | null>(null)

  const palette = useMemo(() => resolvePalaceTheme(theme), [theme])
  const sortedItems = useMemo(() => sortPalaceItemsByDepth(items), [items])

  const slotMap = useMemo(() => {
    const map = new Map<string, PalaceItem>()
    for (const it of items) {
      map.set(`${it.grid_x},${it.grid_y}`, it)
    }
    return map
  }, [items])

  // 为入驻学伴立牌找一个不遮挡家具的温馨角落（优先中央地毯边缘）
  const standeeTile = useMemo(() => {
    if (!showCompanion || !companion) return null
    const preferred: [number, number][] = [
      [5, 5],
      [4, 5],
      [5, 4],
      [6, 5],
      [5, 6],
      [4, 4],
      [3, 5],
      [6, 6],
      [2, 7],
      [7, 2],
    ]
    for (const [gx, gy] of preferred) {
      if (gx < gridW && gy < gridH && !slotMap.has(`${gx},${gy}`)) {
        return { gx, gy }
      }
    }
    return null
  }, [showCompanion, companion, slotMap, gridW, gridH])

  const clientToSvgPoint = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current
    if (!svg) return null
    const ctm = svg.getScreenCTM()
    if (!ctm) return null
    const pt = svg.createSVGPoint()
    pt.x = clientX
    pt.y = clientY
    const res = pt.matrixTransform(ctm.inverse())
    return { x: res.x, y: res.y }
  }, [])

  const handleSvgPointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      const pt = clientToSvgPoint(e.clientX, e.clientY)
      if (!pt) return
      const tile = screenToIso(pt.x, pt.y, gridW, gridH)
      setHoverTile(tile)

      if (dragState) {
        const dist = Math.hypot(e.clientX - dragState.startClientX, e.clientY - dragState.startClientY)
        if (dist > 6 || dragState.moved) {
          setDragState((prev) => (prev ? { ...prev, moved: true, targetTile: tile } : null))
        }
      }
    },
    [clientToSvgPoint, dragState, gridW, gridH]
  )

  const handleSvgPointerUp = useCallback(() => {
    if (!dragState) return
    const { item, moved, targetTile } = dragState
    setDragState(null)

    if (!moved) {
      onSelectItem(item)
      return
    }
    if (!targetTile) return
    if (targetTile.gx === item.grid_x && targetTile.gy === item.grid_y) {
      onSelectItem(item)
      return
    }
    const occupied = slotMap.get(`${targetTile.gx},${targetTile.gy}`)
    if (!occupied) {
      onMoveItem(item, targetTile.gx, targetTile.gy)
    }
  }, [dragState, onMoveItem, onSelectItem, slotMap])

  const handleFurniturePointerDown = useCallback((e: React.PointerEvent, item: PalaceItem) => {
    if (e.button !== 0) return
    e.stopPropagation()
    try {
      ;(e.currentTarget as Element).setPointerCapture?.(e.pointerId)
    } catch {
      // ignore synthetic capture failures
    }
    setDragState({
      item,
      startClientX: e.clientX,
      startClientY: e.clientY,
      moved: false,
      targetTile: { gx: item.grid_x, gy: item.grid_y },
    })
  }, [])

  const handleTileClick = useCallback(
    (gx: number, gy: number) => {
      if (dragState?.moved) return
      const existing = slotMap.get(`${gx},${gy}`)
      if (existing) {
        onSelectItem(existing)
        return
      }
      onPlaceAtTile(gx, gy)
    },
    [dragState?.moved, onPlaceAtTile, onSelectItem, slotMap]
  )

  // 房间几何基准顶点（10×10 网格外缘）
  const topCorner = floorPt(0, 0)
  const rightCorner = floorPt(gridW, 0)
  const bottomCorner = floorPt(gridW, gridH)
  const leftCorner = floorPt(0, gridH)

  const wallTopCorner: [number, number] = [topCorner[0], topCorner[1] - ISO_WALL_H]
  const wallLeftTop: [number, number] = [leftCorner[0], leftCorner[1] - ISO_WALL_H]
  const wallRightTop: [number, number] = [rightCorner[0], rightCorner[1] - ISO_WALL_H]

  // 左墙立体凹槽观景窗（cyber_lab 更宽更全景）
  const winT1 = palette.id === 'cyber_lab' ? 0.16 : 0.21
  const winT2 = palette.id === 'cyber_lab' ? 0.72 : 0.65
  const winHTop = palette.id === 'cyber_lab' ? 142 : 140
  const winHBot = 36

  const winOuter: [number, number][] = [
    leftWallPt(winT1, winHTop),
    leftWallPt(winT2, winHTop),
    leftWallPt(winT2, winHBot),
    leftWallPt(winT1, winHBot),
  ]
  const winInner: [number, number][] = [
    leftWallPt(winT1 + 0.025, winHTop - 6),
    leftWallPt(winT2 - 0.025, winHTop - 6),
    leftWallPt(winT2 - 0.025, winHBot + 6),
    leftWallPt(winT1 + 0.025, winHBot + 6),
  ]
  // 3D 窗框内壁厚度（窗洞深度）与突出窗台
  const winRevealRight: [number, number][] = [
    leftWallPt(winT1 + 0.025, winHTop - 6),
    leftWallPt(winT1 + 0.055, winHTop - 9),
    leftWallPt(winT1 + 0.055, winHBot + 9),
    leftWallPt(winT1 + 0.025, winHBot + 6),
  ]
  const winSillTop: [number, number][] = [
    leftWallPt(winT1 - 0.015, winHBot + 2),
    leftWallPt(winT2 + 0.015, winHBot + 2),
    [leftWallPt(winT2 + 0.015, winHBot + 2)[0] + 10, leftWallPt(winT2 + 0.015, winHBot + 2)[1] + 5],
    [leftWallPt(winT1 - 0.015, winHBot + 2)[0] + 10, leftWallPt(winT1 - 0.015, winHBot + 2)[1] + 5],
  ]
  const winSillFront: [number, number][] = [
    [leftWallPt(winT2 + 0.015, winHBot + 2)[0] + 10, leftWallPt(winT2 + 0.015, winHBot + 2)[1] + 5],
    [leftWallPt(winT1 - 0.015, winHBot + 2)[0] + 10, leftWallPt(winT1 - 0.015, winHBot + 2)[1] + 5],
    [leftWallPt(winT1 - 0.015, winHBot - 4)[0] + 10, leftWallPt(winT1 - 0.015, winHBot - 4)[1] + 5],
    [leftWallPt(winT2 + 0.015, winHBot - 4)[0] + 10, leftWallPt(winT2 + 0.015, winHBot - 4)[1] + 5],
  ]

  const winMidT = (winT1 + winT2) / 2
  const winMidH = (winHTop + winHBot) / 2
  const winMidTop = leftWallPt(winMidT, winHTop - 6)
  const winMidBottom = leftWallPt(winMidT, winHBot + 6)
  const winMidRight = leftWallPt(winT1 + 0.025, winMidH)
  const winMidLeft = leftWallPt(winT2 - 0.025, winMidH)

  // 中央地毯（覆盖 gx: 3..7, gy: 3..7）
  const rugPts = [floorPt(3, 3), floorPt(7, 3), floorPt(7, 7), floorPt(3, 7)]
  const rugInnerPts = [floorPt(3.26, 3.26), floorPt(6.74, 3.26), floorPt(6.74, 6.74), floorPt(3.26, 6.74)]
  const rugCenterPts = [floorPt(4.3, 4.3), floorPt(5.7, 4.3), floorPt(5.7, 5.7), floorPt(4.3, 5.7)]

  const litLampCount = useMemo(
    () => items.filter((it) => it.item_type === 'lamp' && it.skin_id !== 'off').length,
    [items]
  )

  const standeeDepth = standeeTile ? standeeTile.gx + standeeTile.gy : -1
  const itemsBehindStandee = standeeTile
    ? sortedItems.filter((it) => it.grid_x + it.grid_y <= standeeDepth)
    : sortedItems
  const itemsInFrontOfStandee = standeeTile
    ? sortedItems.filter((it) => it.grid_x + it.grid_y > standeeDepth)
    : []

  const dragConflict =
    dragState?.moved &&
    dragState.targetTile &&
    (() => {
      const occ = slotMap.get(`${dragState.targetTile.gx},${dragState.targetTile.gy}`)
      return Boolean(occ && occ.id !== dragState.item.id)
    })()

  // 渲染 4 套主题专属的墙面建筑材质与高处装饰（绝不遮挡贴墙摆放的家具）
  const renderThemeWallArchitecture = () => {
    if (palette.id === 'snow_cabin') {
      // 北欧原木叠墙：水平等距原木缝 + 屋顶横梁 + 暖光串联小灯泡 + 北欧木星挂饰
      const logHeights = [22, 38, 54, 70, 86, 102, 118, 134, 150]
      const fairyBulbs = [0.12, 0.24, 0.36, 0.48, 0.6, 0.72, 0.84].map((t, i) => {
        const sag = Math.sin((i / 6) * Math.PI) * 14
        return rightWallPt(t, 148 - sag)
      })
      const starPos = rightWallPt(0.5, 112)
      return (
        <g pointerEvents="none">
          {logHeights.map((h) => {
            const l1 = leftWallPt(0, h)
            const l2 = leftWallPt(1, h)
            const r1 = rightWallPt(0, h)
            const r2 = rightWallPt(1, h)
            return (
              <g key={`log-${h}`}>
                <line x1={l1[0]} y1={l1[1]} x2={l2[0]} y2={l2[1]} stroke="rgba(28, 16, 8, 0.42)" strokeWidth="1.4" />
                <line x1={l1[0]} y1={l1[1] - 1.5} x2={l2[0]} y2={l2[1] - 1.5} stroke="rgba(255, 222, 178, 0.1)" strokeWidth="1" />
                <line x1={r1[0]} y1={r1[1]} x2={r2[0]} y2={r2[1]} stroke="rgba(22, 12, 6, 0.46)" strokeWidth="1.4" />
                <line x1={r1[0]} y1={r1[1] - 1.5} x2={r2[0]} y2={r2[1] - 1.5} stroke="rgba(255, 218, 170, 0.08)" strokeWidth="1" />
              </g>
            )
          })}
          {/* 右墙顶部暖色串联灯串 */}
          <path
            d={`M ${fairyBulbs.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' L ')}`}
            fill="none"
            stroke="#3a2617"
            strokeWidth="1.3"
          />
          {fairyBulbs.map(([bx, by], idx) => (
            <g key={`bulb-${idx}`}>
              <circle cx={bx} cy={by + 3} r="13" fill="url(#palace-sconce-glow)" opacity="0.72" />
              <circle
                cx={bx}
                cy={by + 3}
                r="2.6"
                fill="#fff1be"
                className="palace-window-twinkle"
                style={{ animationDelay: `${idx * 0.35}s` }}
              />
            </g>
          ))}
          {/* 右墙高处北欧木星挂饰 */}
          <g transform={`translate(${starPos[0]}, ${starPos[1]})`}>
            <polygon
              points="0,-13 3.2,-4 12,-4 5,2 7.5,11 0,6 -7.5,11 -5,2 -12,-4 -3.2,-4"
              fill="#d9a566"
              stroke="#5c3b20"
              strokeWidth="1"
            />
            <circle cx="0" cy="0" r="2.2" fill="#fff3d1" />
          </g>
        </g>
      )
    }

    if (palette.id === 'cyber_lab') {
      // 极客星夜工坊：声学垂直格栅条 + 顶底双色护眼极光灯带 + 悬浮全息星轨看板
      const holoPts: [number, number][] = [
        rightWallPt(0.32, 140),
        rightWallPt(0.68, 140),
        rightWallPt(0.68, 96),
        rightWallPt(0.32, 96),
      ]
      const wavePts = [0.36, 0.42, 0.48, 0.54, 0.6, 0.64].map((t, i) =>
        rightWallPt(t, 114 + Math.sin(i * 1.45) * 9)
      )
      return (
        <g pointerEvents="none">
          {/* 右墙声学竖条格栅 */}
          {Array.from({ length: 14 }).map((_, i) => {
            const t = 0.08 + i * 0.065
            const p1 = rightWallPt(t, 16)
            const p2 = rightWallPt(t, ISO_WALL_H - 14)
            return (
              <line
                key={`slat-${i}`}
                x1={p1[0]}
                y1={p1[1]}
                x2={p2[0]}
                y2={p2[1]}
                stroke="rgba(255,255,255,0.055)"
                strokeWidth="2.4"
              />
            )
          })}
          {/* 顶部青紫极光 LED 灯带 */}
          <line
            x1={wallLeftTop[0]}
            y1={wallLeftTop[1] + 5}
            x2={wallTopCorner[0]}
            y2={wallTopCorner[1] + 5}
            stroke="#5ec2b7"
            strokeWidth="2.2"
            opacity="0.85"
          />
          <line
            x1={wallTopCorner[0]}
            y1={wallTopCorner[1] + 5}
            x2={wallRightTop[0]}
            y2={wallRightTop[1] + 5}
            stroke="#818cf8"
            strokeWidth="2.2"
            opacity="0.82"
          />
          {/* 底部微弱护眼踢脚线灯带 */}
          <line
            x1={leftCorner[0]}
            y1={leftCorner[1] - 3}
            x2={topCorner[0]}
            y2={topCorner[1] - 3}
            stroke="#5ec2b7"
            strokeWidth="1.4"
            opacity="0.55"
          />
          <line
            x1={topCorner[0]}
            y1={topCorner[1] - 3}
            x2={rightCorner[0]}
            y2={rightCorner[1] - 3}
            stroke="#818cf8"
            strokeWidth="1.4"
            opacity="0.5"
          />
          {/* 右墙高处悬浮玻璃全息星轨看板 */}
          <polygon
            points={polyStr(holoPts)}
            fill="rgba(16, 36, 56, 0.72)"
            stroke="#5ec2b7"
            strokeWidth="1.2"
          />
          <polyline
            points={polyStr(wavePts)}
            fill="none"
            stroke="#7be3d7"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          {wavePts.map(([wx, wy], idx) => (
            <circle key={idx} cx={wx} cy={wy} r="2" fill="#c7f9f2" />
          ))}
        </g>
      )
    }

    if (palette.id === 'warm_study') {
      // 午后宣纸书斋：半高橡木护墙板 + 宣纸山水挂轴 + 极简原木吊架与垂蔓绿萝
      const scrollPts: [number, number][] = [
        rightWallPt(0.22, 146),
        rightWallPt(0.4, 146),
        rightWallPt(0.4, 92),
        rightWallPt(0.22, 92),
      ]
      const shelfTop: [number, number][] = [
        rightWallPt(0.56, 114),
        rightWallPt(0.82, 114),
        [rightWallPt(0.82, 114)[0] - 9, rightWallPt(0.82, 114)[1] + 4.5],
        [rightWallPt(0.56, 114)[0] - 9, rightWallPt(0.56, 114)[1] + 4.5],
      ]
      const vasePos = rightWallPt(0.68, 120)
      return (
        <g pointerEvents="none">
          {/* 半高护墙木腰线 */}
          <polygon
            points={polyStr([leftWallPt(0, 56), leftWallPt(1, 56), leftCorner, topCorner])}
            fill={palette.wainscotFill}
            opacity="0.5"
          />
          <polygon
            points={polyStr([rightWallPt(0, 56), rightWallPt(1, 56), rightCorner, topCorner])}
            fill={palette.wainscotFill}
            opacity="0.45"
          />
          <line
            x1={leftWallPt(0, 56)[0]}
            y1={leftWallPt(0, 56)[1]}
            x2={leftWallPt(1, 56)[0]}
            y2={leftWallPt(1, 56)[1]}
            stroke={palette.wallTrim}
            strokeWidth="2.4"
          />
          <line
            x1={rightWallPt(0, 56)[0]}
            y1={rightWallPt(0, 56)[1]}
            x2={rightWallPt(1, 56)[0]}
            y2={rightWallPt(1, 56)[1]}
            stroke={palette.wallTrim}
            strokeWidth="2.4"
          />
          {/* 右墙高处水墨宣纸挂轴 */}
          <polygon points={polyStr(scrollPts)} fill="#fbf6ec" stroke="#b69870" strokeWidth="1.2" />
          <line
            x1={scrollPts[0][0] - 2}
            y1={scrollPts[0][1] - 1}
            x2={scrollPts[1][0] + 2}
            y2={scrollPts[1][1] + 1}
            stroke="#7d5938"
            strokeWidth="3"
          />
          <line
            x1={scrollPts[3][0] - 2}
            y1={scrollPts[3][1] - 1}
            x2={scrollPts[2][0] + 2}
            y2={scrollPts[2][1] + 1}
            stroke="#7d5938"
            strokeWidth="3"
          />
          {/* 挂轴内青绿远山与印章 */}
          <polygon
            points={polyStr([
              rightWallPt(0.24, 102),
              rightWallPt(0.3, 120),
              rightWallPt(0.34, 111),
              rightWallPt(0.38, 124),
              rightWallPt(0.39, 102),
            ])}
            fill="#6d8f82"
            opacity="0.65"
          />
          <circle cx={rightWallPt(0.27, 134)[0]} cy={rightWallPt(0.27, 134)[1]} r="2.2" fill="#c04b3e" opacity="0.82" />
          {/* 极简原木吊架 + 青瓷小花瓶 */}
          <polygon points={polyStr(shelfTop)} fill="#a87c51" stroke="#785332" strokeWidth="0.9" />
          <ellipse cx={vasePos[0] - 3} cy={vasePos[1] + 2} rx="4.5" ry="6.5" fill="#5e9487" />
          <path
            d={`M ${vasePos[0] - 3},${vasePos[1] - 4} Q ${vasePos[0] + 6},${vasePos[1] - 12} ${vasePos[0] + 11},${vasePos[1] + 6}`}
            fill="none"
            stroke="#4b7d59"
            strokeWidth="1.5"
          />
          <circle cx={vasePos[0] + 8} cy={vasePos[1] - 2} r="2.6" fill="#5fa06f" />
          <circle cx={vasePos[0] + 11} cy={vasePos[1] + 5} r="2.3" fill="#4f8d5f" />
        </g>
      )
    }

    // library（星夜藏书室）：古典护墙暗纹框 + 黄铜双烛壁灯 + 复古黄铜天文挂钟
    const sconcePos = rightWallPt(0.25, 118)
    const clockPos = rightWallPt(0.62, 120)
    return (
      <g pointerEvents="none">
        {/* 古典深胡桃木半高护墙板 */}
        <polygon
          points={polyStr([leftWallPt(0, 52), leftWallPt(1, 52), leftCorner, topCorner])}
          fill={palette.wainscotFill}
          opacity="0.66"
        />
        <polygon
          points={polyStr([rightWallPt(0, 52), rightWallPt(1, 52), rightCorner, topCorner])}
          fill={palette.wainscotFill}
          opacity="0.6"
        />
        <line
          x1={leftWallPt(0, 52)[0]}
          y1={leftWallPt(0, 52)[1]}
          x2={leftWallPt(1, 52)[0]}
          y2={leftWallPt(1, 52)[1]}
          stroke={palette.wallTrimLight}
          strokeWidth="1.8"
          opacity="0.7"
        />
        <line
          x1={rightWallPt(0, 52)[0]}
          y1={rightWallPt(0, 52)[1]}
          x2={rightWallPt(1, 52)[0]}
          y2={rightWallPt(1, 52)[1]}
          stroke={palette.wallTrimLight}
          strokeWidth="1.8"
          opacity="0.65"
        />
        {/* 护墙嵌入式矩形木框装饰 */}
        {[0.12, 0.42, 0.72].map((t) => (
          <polygon
            key={`wain-${t}`}
            points={polyStr([
              rightWallPt(t, 44),
              rightWallPt(t + 0.22, 44),
              rightWallPt(t + 0.22, 20),
              rightWallPt(t, 20),
            ])}
            fill="none"
            stroke="rgba(230, 184, 115, 0.22)"
            strokeWidth="1"
          />
        ))}
        {/* 黄铜暖光壁灯 */}
        <g transform={`translate(${sconcePos[0]}, ${sconcePos[1]})`}>
          <circle cx="0" cy="-4" r="34" fill="url(#palace-sconce-glow)" opacity="0.75" />
          <ellipse cx="0" cy="4" rx="4.5" ry="6" fill="#8f6834" stroke="#e6b873" strokeWidth="0.9" />
          <path d="M-7,-2 Q0,6 7,-2" fill="none" stroke="#d4a45a" strokeWidth="1.6" />
          <rect x="-8.5" y="-10" width="3" height="8" rx="1" fill="#f7efe2" />
          <rect x="5.5" y="-10" width="3" height="8" rx="1" fill="#f7efe2" />
          <circle cx="-7" cy="-12" r="2.3" fill="#ffe49e" className="palace-window-twinkle" />
          <circle cx="7" cy="-12" r="2.3" fill="#ffe49e" className="palace-window-twinkle" style={{ animationDelay: '0.6s' }} />
        </g>
        {/* 黄铜天文挂钟 */}
        <g transform={`translate(${clockPos[0]}, ${clockPos[1]}) skewY(26)`}>
          <circle cx="0" cy="0" r="14" fill="#182238" stroke="#d9aa5f" strokeWidth="2.2" />
          <circle cx="0" cy="0" r="10.5" fill="none" stroke="rgba(230,184,115,0.45)" strokeWidth="0.8" strokeDasharray="2 3" />
          <line x1="0" y1="0" x2="0" y2="-7.5" stroke="#f6d893" strokeWidth="1.4" strokeLinecap="round" />
          <line x1="0" y1="0" x2="5.5" y2="2" stroke="#e6b873" strokeWidth="1.2" strokeLinecap="round" />
          <circle cx="0" cy="0" r="1.8" fill="#ffe6a8" />
        </g>
      </g>
    )
  }

  // 漂浮的氛围微粒（提升画面呼吸感）
  const ambientMotes: [number, number, number][] = [
    [290, 275, 1.8],
    [356, 232, 1.4],
    [455, 260, 1.7],
    [525, 315, 1.3],
    [372, 342, 1.6],
    [470, 368, 1.5],
  ]

  return (
    <div
      className={`palace-iso-stage ${palette.isLightBackdrop ? 'is-light-theme' : ''}`}
      style={{
        background: `radial-gradient(circle at 50% 24%, ${palette.backdropTop} 0%, ${palette.backdropBottom} 100%)`,
      }}
    >
      <svg
        ref={svgRef}
        viewBox={`0 0 ${ISO_VIEW_W} ${ISO_VIEW_H}`}
        className="palace-iso-svg"
        onPointerMove={handleSvgPointerMove}
        onPointerUp={handleSvgPointerUp}
        onPointerLeave={() => {
          setHoverTile(null)
          if (dragState) setDragState(null)
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            onSelectItem(null)
          }
        }}
      >
        <defs>
          {/* 落地台灯地面暖光光晕 */}
          <radialGradient id="lamp-floor-pool" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#ffdfa0" stopOpacity="0.52" />
            <stop offset="48%" stopColor="#f5be67" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#f5be67" stopOpacity="0" />
          </radialGradient>
          {/* 灯罩周围光晕 */}
          <radialGradient id="lamp-warm-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#fff4cf" stopOpacity="0.62" />
            <stop offset="55%" stopColor="#f2be6b" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#f2be6b" stopOpacity="0" />
          </radialGradient>
          {/* 壁灯 / 串灯柔光 */}
          <radialGradient id="palace-sconce-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#ffe5a3" stopOpacity="0.58" />
            <stop offset="50%" stopColor="#f0b65c" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#f0b65c" stopOpacity="0" />
          </radialGradient>
          {/* 发光灯罩渐变 */}
          <linearGradient id="lamp-shade-lit" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#f7dca4" />
            <stop offset="100%" stopColor="#fff4d6" />
          </linearGradient>
          {/* 左右墙立体光影渐变 */}
          <linearGradient id="palace-wall-left-grad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={palette.wallLeftTop} />
            <stop offset="100%" stopColor={palette.wallLeft} />
          </linearGradient>
          <linearGradient id="palace-wall-right-grad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={palette.wallRightTop} />
            <stop offset="100%" stopColor={palette.wallRight} />
          </linearGradient>
          {/* 地板斜向微光泽 */}
          <linearGradient id="palace-floor-sheen" x1="18%" y1="15%" x2="82%" y2="85%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity={palette.isLightBackdrop ? '0.16' : '0.07'} />
            <stop offset="55%" stopColor="#ffffff" stopOpacity="0" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0.14" />
          </linearGradient>
          {/* 房间背景中心氛围光 */}
          <radialGradient id="palace-room-halo" cx="50%" cy="44%" r="48%">
            <stop offset="0%" stopColor={palette.backdropGlow} />
            <stop offset="100%" stopColor="rgba(0,0,0,0)" />
          </radialGradient>
          {/* 窗外天空渐变 */}
          <linearGradient id="palace-window-sky" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor={palette.windowSkyTop} />
            <stop offset="100%" stopColor={palette.windowSkyBottom} />
          </linearGradient>
          {/* 窗户投射到地板的柔光 */}
          <linearGradient id="palace-window-beam" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={palette.windowBeamColor} stopOpacity={palette.windowBeamOpacity} />
            <stop offset="65%" stopColor={palette.windowBeamColor} stopOpacity={palette.windowBeamOpacity * 0.32} />
            <stop offset="100%" stopColor={palette.windowBeamColor} stopOpacity="0" />
          </linearGradient>
          <clipPath id="palace-window-clip">
            <polygon points={polyStr(winInner)} />
          </clipPath>
          <clipPath id="palace-standee-clip">
            <rect x="-17" y="-58" width="34" height="44" rx="8" />
          </clipPath>
        </defs>

        {/* 背景氛围光晕 */}
        <ellipse cx="410" cy="255" rx="360" ry="210" fill="url(#palace-room-halo)" pointerEvents="none" />

        {/* 微缩立体地台底部环境阴影 */}
        <polygon
          points={polyStr([
            [topCorner[0], topCorner[1] + ISO_SLAB_H + 14],
            [rightCorner[0] + 10, rightCorner[1] + ISO_SLAB_H + 15],
            [bottomCorner[0], bottomCorner[1] + ISO_SLAB_H + 22],
            [leftCorner[0] - 10, leftCorner[1] + ISO_SLAB_H + 15],
          ])}
          fill={palette.isLightBackdrop ? 'rgba(84, 58, 32, 0.22)' : 'rgba(0, 0, 0, 0.46)'}
        />

        {/* 左后墙 & 右后墙（渐变立体受光） */}
        <polygon
          points={polyStr([wallTopCorner, topCorner, leftCorner, wallLeftTop])}
          fill="url(#palace-wall-left-grad)"
          stroke={palette.wallTrim}
          strokeWidth="1.2"
        />
        <polygon
          points={polyStr([wallTopCorner, wallRightTop, rightCorner, topCorner])}
          fill="url(#palace-wall-right-grad)"
          stroke={palette.wallTrim}
          strokeWidth="1.2"
        />

        {/* 墙角立体阴影折痕 + 顶部石膏/木质顶角线 */}
        <polygon
          points={polyStr([
            [wallTopCorner[0] - 10, wallTopCorner[1] + 5],
            wallTopCorner,
            topCorner,
            [topCorner[0] - 10, topCorner[1] + 5],
          ])}
          fill="rgba(0, 0, 0, 0.14)"
        />
        <polygon
          points={polyStr([
            wallTopCorner,
            [wallTopCorner[0] + 10, wallTopCorner[1] + 5],
            [topCorner[0] + 10, topCorner[1] + 5],
            topCorner,
          ])}
          fill="rgba(0, 0, 0, 0.18)"
        />
        <polygon
          points={polyStr([
            wallTopCorner,
            wallLeftTop,
            [wallLeftTop[0], wallLeftTop[1] + 8],
            [wallTopCorner[0], wallTopCorner[1] + 8],
          ])}
          fill={palette.wallTrim}
          opacity="0.9"
        />
        <polygon
          points={polyStr([
            wallTopCorner,
            wallRightTop,
            [wallRightTop[0], wallRightTop[1] + 8],
            [wallTopCorner[0], wallTopCorner[1] + 8],
          ])}
          fill={palette.wallTrim}
          opacity="0.78"
        />

        {/* 主题专属墙面建筑材质与高处装饰 */}
        {renderThemeWallArchitecture()}

        {/* 底部木质踢脚线 */}
        <polygon
          points={polyStr([leftWallPt(0, 12), leftWallPt(1, 12), leftCorner, topCorner])}
          fill={palette.wallTrim}
          opacity="0.88"
        />
        <polygon
          points={polyStr([rightWallPt(0, 12), rightWallPt(1, 12), rightCorner, topCorner])}
          fill={palette.wallTrim}
          opacity="0.76"
        />

        {/* 左墙 3D 凹槽观景窗 + 窗帘 + 四套主题实时风景 */}
        <g>
          {/* 外窗框 */}
          <polygon points={polyStr(winOuter)} fill={palette.wallTrim} stroke="rgba(0,0,0,0.34)" strokeWidth="1.1" />
          {/* 窗洞天空底色 */}
          <polygon points={polyStr(winInner)} fill="url(#palace-window-sky)" />
          {/* 窗洞右侧壁厚（强化 3D 凹进纵深感） */}
          <polygon points={polyStr(winRevealRight)} fill="rgba(0,0,0,0.28)" />

          <g clipPath="url(#palace-window-clip)">
            {palette.windowEffect === 'stars' && (
              <>
                {/* 星云银河斜带 */}
                <path
                  d="M175,235 Q250,180 340,125"
                  fill="none"
                  stroke="#6988d8"
                  strokeWidth="28"
                  opacity="0.16"
                />
                <circle cx="298" cy="134" r="14" fill="#ffe7a8" opacity="0.16" />
                <circle cx="298" cy="134" r="8.2" fill="#f9e1a4" opacity="0.95" />
                <circle cx="301.8" cy="131.5" r="7.2" fill={palette.windowSkyTop} />
                {[
                  [216, 178, 1.6],
                  [234, 152, 1.2],
                  [254, 165, 1.7],
                  [272, 138, 1.3],
                  [294, 178, 1.4],
                  [228, 208, 1.2],
                  [266, 198, 1.5],
                  [312, 158, 1.2],
                  [245, 224, 1.1],
                ].map(([sx, sy, sr], idx) => (
                  <circle
                    key={idx}
                    cx={sx}
                    cy={sy}
                    r={sr}
                    fill="#fff8e0"
                    className="palace-window-twinkle"
                    style={{ animationDelay: `${idx * 0.42}s` }}
                  />
                ))}
                {/* 远山剪影 */}
                <polygon points="180,255 235,215 282,228 335,196 335,270 180,270" fill="#0d1730" opacity="0.72" />
              </>
            )}

            {palette.windowEffect === 'sunbeams' && (
              <>
                <circle cx="294" cy="136" r="24" fill="#fff3c4" opacity="0.28" />
                <circle cx="294" cy="136" r="12" fill="#fff8de" opacity="0.92" />
                {/* 柔云 */}
                <ellipse cx="238" cy="164" rx="22" ry="7" fill="#ffffff" opacity="0.58" />
                <ellipse cx="252" cy="160" rx="14" ry="6" fill="#ffffff" opacity="0.62" />
                {/* 远山暖雾 */}
                <polygon points="180,240 242,188 286,210 335,176 335,265 180,265" fill="#d9c29b" opacity="0.52" />
                <polygon points="180,252 225,212 276,225 335,204 335,268 180,268" fill="#8ea88f" opacity="0.42" />
                {/* 百叶窗斜阳条纹 */}
                {[0, 1, 2, 3].map((idx) => {
                  const p1 = leftWallPt(winT1 + 0.02, winHTop - 10 - idx * 7)
                  const p2 = leftWallPt(winT2 - 0.02, winHTop - 10 - idx * 7)
                  return (
                    <line
                      key={idx}
                      x1={p1[0]}
                      y1={p1[1]}
                      x2={p2[0]}
                      y2={p2[1]}
                      stroke="#d5b382"
                      strokeWidth="2.2"
                      opacity="0.7"
                    />
                  )
                })}
                <line x1="205" y1="150" x2="322" y2="230" stroke="#fff5cf" strokeWidth="16" opacity="0.26" />
                <line x1="242" y1="126" x2="338" y2="198" stroke="#fff5cf" strokeWidth="11" opacity="0.22" />
              </>
            )}

            {palette.windowEffect === 'snow' && (
              <>
                {/* 远方雪松林剪影 */}
                <polygon points="185,250 245,212 335,198 335,270 185,270" fill="#c9dcf0" opacity="0.58" />
                {[212, 232, 256, 286, 308].map((tx, i) => {
                  const ty = 236 - i * 8
                  return (
                    <polygon
                      key={i}
                      points={`${tx},${ty - 24} ${tx - 9},${ty} ${tx + 9},${ty}`}
                      fill="#1f3652"
                      opacity="0.75"
                    />
                  )
                })}
                {/* 飘落多层雪花 */}
                {[
                  [206, 168],
                  [224, 198],
                  [240, 152],
                  [258, 182],
                  [276, 145],
                  [294, 174],
                  [312, 154],
                  [220, 224],
                  [262, 214],
                  [298, 202],
                ].map(([sx, sy], idx) => (
                  <circle
                    key={idx}
                    cx={sx}
                    cy={sy}
                    r={idx % 3 === 0 ? 2.4 : 1.6}
                    fill="#ffffff"
                    opacity="0.9"
                    className="palace-window-snow"
                    style={{ animationDelay: `${idx * 0.34}s` }}
                  />
                ))}
                {/* 玻璃边缘冰霜微光 */}
                <polygon points={polyStr(winInner)} fill="none" stroke="rgba(225, 242, 255, 0.45)" strokeWidth="6" />
              </>
            )}

            {palette.windowEffect === 'cyber' && (
              <>
                {/* 极光流动带 */}
                <path
                  d="M160,194 Q225,138 278,156 T355,112"
                  fill="none"
                  stroke="#5ec2b7"
                  strokeWidth="16"
                  opacity="0.34"
                />
                <path
                  d="M160,214 Q236,162 292,174 T355,134"
                  fill="none"
                  stroke="#818cf8"
                  strokeWidth="11"
                  opacity="0.3"
                />
                {/* 远方 lo-fi 城市天际线剪影 */}
                {[
                  [175, 232, 18, 45],
                  [196, 214, 16, 62],
                  [216, 222, 22, 50],
                  [242, 198, 18, 70],
                  [264, 206, 20, 60],
                  [288, 182, 22, 80],
                  [314, 194, 18, 65],
                ].map(([bx, by, bw, bh], i) => (
                  <g key={i}>
                    <rect x={bx} y={by} width={bw} height={bh} fill="#0a1224" opacity="0.88" />
                    <rect x={bx + 4} y={by + 7} width="3" height="3" fill={i % 2 === 0 ? '#5ec2b7' : '#f6c873'} opacity="0.82" />
                    <rect x={bx + 10} y={by + 15} width="3" height="3" fill="#818cf8" opacity="0.72" />
                  </g>
                ))}
              </>
            )}
          </g>

          {/* 窗棂十字格（cyber_lab 用极细现代黑框） */}
          <line
            x1={winMidTop[0]}
            y1={winMidTop[1]}
            x2={winMidBottom[0]}
            y2={winMidBottom[1]}
            stroke={palette.id === 'cyber_lab' ? '#19253b' : palette.wallTrim}
            strokeWidth={palette.id === 'cyber_lab' ? '2' : '3.2'}
          />
          {palette.id !== 'cyber_lab' && (
            <line
              x1={winMidRight[0]}
              y1={winMidRight[1]}
              x2={winMidLeft[0]}
              y2={winMidLeft[1]}
              stroke={palette.wallTrim}
              strokeWidth="3.2"
            />
          )}

          {/* 窗帘（library / warm_study / snow_cabin 两侧垂感窗帘） */}
          {palette.id !== 'cyber_lab' && (
            <g pointerEvents="none">
              <polygon
                points={polyStr([
                  leftWallPt(winT1 - 0.01, winHTop + 4),
                  leftWallPt(winT1 + 0.09, winHTop + 4),
                  leftWallPt(winT1 + 0.04, winHBot + 40),
                  leftWallPt(winT1 + 0.07, winHBot - 2),
                  leftWallPt(winT1 - 0.01, winHBot - 2),
                ])}
                fill={palette.curtainColor}
                stroke={palette.curtainShadow}
                strokeWidth="0.9"
                opacity="0.92"
              />
              <polygon
                points={polyStr([
                  leftWallPt(winT2 - 0.09, winHTop + 4),
                  leftWallPt(winT2 + 0.01, winHTop + 4),
                  leftWallPt(winT2 + 0.01, winHBot - 2),
                  leftWallPt(winT2 - 0.07, winHBot - 2),
                  leftWallPt(winT2 - 0.04, winHBot + 40),
                ])}
                fill={palette.curtainColor}
                stroke={palette.curtainShadow}
                strokeWidth="0.9"
                opacity="0.92"
              />
              {/* 窗帘顶杆 */}
              <line
                x1={leftWallPt(winT1 - 0.03, winHTop + 6)[0]}
                y1={leftWallPt(winT1 - 0.03, winHTop + 6)[1]}
                x2={leftWallPt(winT2 + 0.03, winHTop + 6)[0]}
                y2={leftWallPt(winT2 + 0.03, winHTop + 6)[1]}
                stroke={palette.wallTrimLight}
                strokeWidth="2.4"
                strokeLinecap="round"
              />
            </g>
          )}

          {/* 3D 凸出实木窗台 */}
          <polygon points={polyStr(winSillTop)} fill={palette.wallTrimLight} stroke="rgba(0,0,0,0.22)" strokeWidth="0.8" />
          <polygon points={polyStr(winSillFront)} fill={palette.wallTrim} />
          {/* 雪夜木屋窗台积雪点缀 */}
          {palette.id === 'snow_cabin' && (
            <polyline
              points={polyStr([leftWallPt(winT1 + 0.03, winHBot + 7), leftWallPt(winT2 - 0.03, winHBot + 7)])}
              fill="none"
              stroke="#eef6ff"
              strokeWidth="4"
              strokeLinecap="round"
              opacity="0.88"
            />
          )}
        </g>

        {/* 立体地板厚度断面 + 金属/木质镶边 */}
        <polygon
          points={polyStr([
            leftCorner,
            bottomCorner,
            [bottomCorner[0], bottomCorner[1] + ISO_SLAB_H],
            [leftCorner[0], leftCorner[1] + ISO_SLAB_H],
          ])}
          fill={palette.slabLeft}
        />
        <polygon
          points={polyStr([
            bottomCorner,
            rightCorner,
            [rightCorner[0], rightCorner[1] + ISO_SLAB_H],
            [bottomCorner[0], bottomCorner[1] + ISO_SLAB_H],
          ])}
          fill={palette.slabRight}
        />
        <polyline
          points={polyStr([
            [leftCorner[0], leftCorner[1] + 4],
            [bottomCorner[0], bottomCorner[1] + 4],
            [rightCorner[0], rightCorner[1] + 4],
          ])}
          fill="none"
          stroke={palette.slabAccent}
          strokeWidth="1.5"
          opacity="0.72"
        />

        {/* 10×10 地板拼花地砖（交互点击与悬停层） */}
        <g>
          {Array.from({ length: gridH }).map((_, gy) =>
            Array.from({ length: gridW }).map((__, gx) => {
              const isAlt = (gx + gy) % 2 === 0
              const isHover = hoverTile?.gx === gx && hoverTile?.gy === gy
              const isDragTarget =
                dragState?.moved &&
                dragState.targetTile?.gx === gx &&
                dragState.targetTile?.gy === gy
              const occupied = slotMap.has(`${gx},${gy}`)
              const pts = isoTileDiamondPoints(gx, gy)

              let fill = isAlt ? palette.floorA : palette.floorB
              let stroke = palette.floorStroke
              let strokeW = 0.7

              if (isDragTarget) {
                fill = dragConflict ? 'rgba(229, 98, 98, 0.55)' : 'rgba(94, 194, 183, 0.48)'
                stroke = dragConflict ? '#f87171' : '#5ec2b7'
                strokeW = 1.9
              } else if (isHover && !occupied) {
                fill = movingMode ? 'rgba(94, 194, 183, 0.4)' : 'rgba(230, 184, 115, 0.34)'
                stroke = movingMode ? '#5ec2b7' : '#e6b873'
                strokeW = 1.5
              }

              return (
                <polygon
                  key={`${gx}-${gy}`}
                  points={pts}
                  fill={fill}
                  stroke={stroke}
                  strokeWidth={strokeW}
                  style={{ cursor: occupied ? 'pointer' : 'crosshair' }}
                  onClick={() => handleTileClick(gx, gy)}
                >
                  <title>
                    {occupied
                      ? `${slotMap.get(`${gx},${gy}`)?.name || '家具'} (${gx},${gy})`
                      : movingMode
                        ? `点击移动到 (${gx},${gy})`
                        : `空位 (${gx},${gy}) · 点击放置${placingLabel}`}
                  </title>
                </polygon>
              )
            })
          )}
        </g>

        {/* 墙角地板接触阴影 + 柔和地板受光光泽 */}
        <polygon
          points={polyStr([topCorner, rightCorner, bottomCorner, leftCorner])}
          fill="url(#palace-floor-sheen)"
          pointerEvents="none"
        />
        <polyline
          points={polyStr([leftCorner, topCorner, rightCorner])}
          fill="none"
          stroke="rgba(0,0,0,0.28)"
          strokeWidth="3.2"
          pointerEvents="none"
        />

        {/* 中央主题编织地毯（多层织纹 + 流苏） */}
        <g pointerEvents="none">
          <polygon
            points={polyStr(rugPts)}
            fill={palette.rugMain}
            stroke={palette.rugBorder}
            strokeWidth="2.4"
            opacity="0.92"
          />
          <polygon
            points={polyStr(rugInnerPts)}
            fill={palette.rugInner}
            stroke={palette.rugBorder}
            strokeWidth="1.1"
            strokeDasharray={palette.id === 'cyber_lab' ? '8 4' : '4 3'}
            opacity="0.82"
          />
          <polygon
            points={polyStr(rugCenterPts)}
            fill="none"
            stroke={palette.rugBorder}
            strokeWidth="1.2"
            opacity="0.65"
          />
          {/* 地毯中心装饰纹章 */}
          <circle
            cx={floorPt(5, 5)[0]}
            cy={floorPt(5, 5)[1]}
            r="6.5"
            fill="none"
            stroke={palette.rugBorder}
            strokeWidth="1.2"
            opacity="0.7"
          />
        </g>

        {/* 窗户投射到地板的立体光束与窗格光斑 */}
        <g pointerEvents="none">
          <polygon
            points={polyStr([
              leftWallPt(winT1 + 0.02, 0),
              leftWallPt(winT2 - 0.02, 0),
              [leftWallPt(winT2 - 0.02, 0)[0] + 185, leftWallPt(winT2 - 0.02, 0)[1] + 92],
              [leftWallPt(winT1 + 0.02, 0)[0] + 185, leftWallPt(winT1 + 0.02, 0)[1] + 92],
            ])}
            fill="url(#palace-window-beam)"
          />
          {/* 午后宣纸书斋专属：地板上的斜阳窗格亮斑 */}
          {palette.windowEffect === 'sunbeams' && (
            <>
              <polygon
                points={polyStr([floorPt(1.2, 2.5), floorPt(2.9, 2.5), floorPt(2.9, 4.1), floorPt(1.2, 4.1)])}
                fill="#fff5cf"
                opacity="0.22"
              />
              <polygon
                points={polyStr([floorPt(1.2, 4.4), floorPt(2.9, 4.4), floorPt(2.9, 6.0), floorPt(1.2, 6.0)])}
                fill="#fff5cf"
                opacity="0.18"
              />
            </>
          )}
        </g>

        {/* 若房间内有开着的落地灯，为地板叠加一层温暖氛围光 */}
        {litLampCount > 0 && (
          <polygon
            points={polyStr([topCorner, rightCorner, bottomCorner, leftCorner])}
            fill="rgba(246, 198, 112, 0.07)"
            pointerEvents="none"
          />
        )}

        {/* 画家算法排序渲染：后排家具 */}
        {itemsBehindStandee.map((item) => (
          <PalaceFurnitureSprite
            key={item.id}
            item={item}
            selected={item.id === selectedId}
            isTourFocus={item.id === tourFocusId}
            isDragging={Boolean(dragState?.moved && dragState.item.id === item.id)}
            onPointerDown={handleFurniturePointerDown}
            onDoubleClick={onDoubleClickItem}
          />
        ))}

        {/* 入驻书房的学伴迷你立牌 */}
        {standeeTile && companion && (() => {
          const pos = isoToScreen(standeeTile.gx, standeeTile.gy)
          return (
            <g transform={`translate(${pos.x}, ${pos.y})`} pointerEvents="none">
              <ellipse cx="0" cy="4" rx="16" ry="7.5" fill="rgba(0,0,0,0.34)" />
              <ellipse cx="0" cy="1.5" rx="13" ry="5.8" fill="#8b6240" stroke="#e6b873" strokeWidth="1" />
              <rect
                x="-19"
                y="-60"
                width="38"
                height="48"
                rx="9"
                fill="rgba(255, 250, 240, 0.92)"
                stroke="#e6b873"
                strokeWidth="1.4"
              />
              <image
                href={companion.portrait}
                x="-17"
                y="-58"
                width="34"
                height="44"
                preserveAspectRatio="xMidYMin slice"
                clipPath="url(#palace-standee-clip)"
              />
              <g transform="translate(0, -72)">
                <rect
                  x="-54"
                  y="-14"
                  width="108"
                  height="20"
                  rx="10"
                  fill="rgba(16, 20, 32, 0.84)"
                  stroke="rgba(230, 184, 115, 0.5)"
                  strokeWidth="0.9"
                />
                <text x="0" y="-1" textAnchor="middle" fill="#f7efe2" fontSize="9.5" fontWeight="600">
                  {companion.name} · {companion.greeting}
                </text>
              </g>
            </g>
          )
        })()}

        {/* 画家算法排序渲染：前排家具 */}
        {itemsInFrontOfStandee.map((item) => (
          <PalaceFurnitureSprite
            key={item.id}
            item={item}
            selected={item.id === selectedId}
            isTourFocus={item.id === tourFocusId}
            isDragging={Boolean(dragState?.moved && dragState.item.id === item.id)}
            onPointerDown={handleFurniturePointerDown}
            onDoubleClick={onDoubleClickItem}
          />
        ))}

        {/* 漂浮光尘微粒 */}
        <g pointerEvents="none">
          {ambientMotes.map(([mx, my, mr], idx) => (
            <circle
              key={`mote-${idx}`}
              cx={mx}
              cy={my}
              r={mr}
              fill={palette.moteColor}
              className="palace-ambient-mote"
              style={{ animationDelay: `${idx * 0.7}s` }}
            />
          ))}
        </g>
      </svg>

      {/* 底部轻提示浮层 */}
      <div className="palace-iso-hud">
        <span>点击空地放家具 · 按住家具直接拖拽挪位 · 双击书架开柜翻书 · 双击台灯开关灯</span>
        {dragState?.moved && dragState.targetTile && (
          <span className={`palace-iso-drag-badge ${dragConflict ? 'conflict' : ''}`}>
            {dragConflict
              ? '该格已有其他家具，请换个空位'
              : `松手放到 (${dragState.targetTile.gx}, ${dragState.targetTile.gy})`}
          </span>
        )}
      </div>
    </div>
  )
}
