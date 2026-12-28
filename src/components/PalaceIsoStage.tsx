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
  const topCorner: [number, number] = [ISO_ORIGIN_X, ISO_ORIGIN_Y]
  const rightCorner: [number, number] = [
    ISO_ORIGIN_X + gridW * (ISO_TILE_W / 2),
    ISO_ORIGIN_Y + gridW * (ISO_TILE_H / 2),
  ]
  const bottomCorner: [number, number] = [
    ISO_ORIGIN_X + (gridW - gridH) * (ISO_TILE_W / 2),
    ISO_ORIGIN_Y + (gridW + gridH) * (ISO_TILE_H / 2),
  ]
  const leftCorner: [number, number] = [
    ISO_ORIGIN_X - gridH * (ISO_TILE_W / 2),
    ISO_ORIGIN_Y + gridH * (ISO_TILE_H / 2),
  ]

  const wallTopCorner: [number, number] = [topCorner[0], topCorner[1] - ISO_WALL_H]
  const wallLeftTop: [number, number] = [leftCorner[0], leftCorner[1] - ISO_WALL_H]
  const wallRightTop: [number, number] = [rightCorner[0], rightCorner[1] - ISO_WALL_H]

  // 左墙落地观景窗四边形
  const winOuter: [number, number][] = [
    leftWallPt(0.22, 138),
    leftWallPt(0.64, 138),
    leftWallPt(0.64, 34),
    leftWallPt(0.22, 34),
  ]
  const winInner: [number, number][] = [
    leftWallPt(0.245, 132),
    leftWallPt(0.615, 132),
    leftWallPt(0.615, 40),
    leftWallPt(0.245, 40),
  ]
  const winMidTop = leftWallPt(0.43, 132)
  const winMidBottom = leftWallPt(0.43, 40)
  const winMidRight = leftWallPt(0.245, 86)
  const winMidLeft = leftWallPt(0.615, 86)

  // 中央地毯（覆盖 gx: 3..7, gy: 3..7）
  const rugPts: [number, number][] = [
    [ISO_ORIGIN_X + (3 - 3) * (ISO_TILE_W / 2), ISO_ORIGIN_Y + (3 + 3) * (ISO_TILE_H / 2)],
    [ISO_ORIGIN_X + (7 - 3) * (ISO_TILE_W / 2), ISO_ORIGIN_Y + (7 + 3) * (ISO_TILE_H / 2)],
    [ISO_ORIGIN_X + (7 - 7) * (ISO_TILE_W / 2), ISO_ORIGIN_Y + (7 + 7) * (ISO_TILE_H / 2)],
    [ISO_ORIGIN_X + (3 - 7) * (ISO_TILE_W / 2), ISO_ORIGIN_Y + (3 + 7) * (ISO_TILE_H / 2)],
  ]
  const rugInnerPts: [number, number][] = [
    [ISO_ORIGIN_X + (3.28 - 3.28) * (ISO_TILE_W / 2), ISO_ORIGIN_Y + (3.28 + 3.28) * (ISO_TILE_H / 2)],
    [ISO_ORIGIN_X + (6.72 - 3.28) * (ISO_TILE_W / 2), ISO_ORIGIN_Y + (6.72 + 3.28) * (ISO_TILE_H / 2)],
    [ISO_ORIGIN_X + (6.72 - 6.72) * (ISO_TILE_W / 2), ISO_ORIGIN_Y + (6.72 + 6.72) * (ISO_TILE_H / 2)],
    [ISO_ORIGIN_X + (3.28 - 6.72) * (ISO_TILE_W / 2), ISO_ORIGIN_Y + (3.28 + 6.72) * (ISO_TILE_H / 2)],
  ]

  // 检查场景里有多少盏点亮的落地灯，用于整体温暖氛围提亮
  const litLampCount = useMemo(
    () => items.filter((it) => it.item_type === 'lamp' && it.skin_id !== 'off').length,
    [items]
  )

  // 合并家具与学伴立牌一起做画家算法排序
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

  return (
    <div
      className="palace-iso-stage"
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
            <stop offset="0%" stopColor="#ffdfa0" stopOpacity="0.48" />
            <stop offset="48%" stopColor="#f5be67" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#f5be67" stopOpacity="0" />
          </radialGradient>
          {/* 灯罩周围光晕 */}
          <radialGradient id="lamp-warm-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#fff4cf" stopOpacity="0.58" />
            <stop offset="55%" stopColor="#f2be6b" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#f2be6b" stopOpacity="0" />
          </radialGradient>
          {/* 发光灯罩渐变 */}
          <linearGradient id="lamp-shade-lit" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#f7dca4" />
            <stop offset="100%" stopColor="#fff4d6" />
          </linearGradient>
          {/* 窗外天空渐变 */}
          <linearGradient id="palace-window-sky" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor={palette.windowSkyTop} />
            <stop offset="100%" stopColor={palette.windowSkyBottom} />
          </linearGradient>
          {/* 窗户投射到地板的柔光 */}
          <linearGradient id="palace-window-beam" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop
              offset="0%"
              stopColor={
                palette.windowEffect === 'sunbeams'
                  ? '#ffe39e'
                  : palette.windowEffect === 'cyber'
                    ? '#5ec2b7'
                    : '#b7d4ff'
              }
              stopOpacity={palette.windowEffect === 'sunbeams' ? '0.26' : '0.14'}
            />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
          <clipPath id="palace-window-clip">
            <polygon points={polyStr(winInner)} />
          </clipPath>
          <clipPath id="palace-standee-clip">
            <rect x="-17" y="-58" width="34" height="44" rx="8" />
          </clipPath>
        </defs>

        {/* 微缩立体地台底部环境阴影 */}
        <polygon
          points={polyStr([
            [topCorner[0], topCorner[1] + ISO_SLAB_H + 14],
            [rightCorner[0] + 8, rightCorner[1] + ISO_SLAB_H + 14],
            [bottomCorner[0], bottomCorner[1] + ISO_SLAB_H + 20],
            [leftCorner[0] - 8, leftCorner[1] + ISO_SLAB_H + 14],
          ])}
          fill="rgba(0, 0, 0, 0.42)"
        />

        {/* 左后墙 & 右后墙 */}
        <polygon
          points={polyStr([wallTopCorner, topCorner, leftCorner, wallLeftTop])}
          fill={palette.wallLeft}
          stroke={palette.wallTrim}
          strokeWidth="1.2"
        />
        <polygon
          points={polyStr([wallTopCorner, wallRightTop, rightCorner, topCorner])}
          fill={palette.wallRight}
          stroke={palette.wallTrim}
          strokeWidth="1.2"
        />

        {/* 墙角立柱折痕 & 踢脚线护墙板 */}
        <line
          x1={wallTopCorner[0]}
          y1={wallTopCorner[1]}
          x2={topCorner[0]}
          y2={topCorner[1]}
          stroke="rgba(0,0,0,0.28)"
          strokeWidth="2"
        />
        <polygon
          points={polyStr([
            leftWallPt(0, 14),
            leftWallPt(1, 14),
            leftCorner,
            topCorner,
          ])}
          fill={palette.wallTrim}
          opacity="0.82"
        />
        <polygon
          points={polyStr([
            rightWallPt(0, 14),
            rightWallPt(1, 14),
            rightCorner,
            topCorner,
          ])}
          fill={palette.wallTrim}
          opacity="0.68"
        />

        {/* 右墙护墙饰条 */}
        {[0.25, 0.5, 0.75].map((t) => {
          const [x1, y1] = rightWallPt(t, 14)
          const [x2, y2] = rightWallPt(t, ISO_WALL_H - 12)
          return (
            <line
              key={`rpanel-${t}`}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke="rgba(255,255,255,0.06)"
              strokeWidth="1"
            />
          )
        })}

        {/* 左墙观景窗（随 4 套主题实时切换星空/斜阳/飘雪/极光） */}
        <g>
          <polygon points={polyStr(winOuter)} fill={palette.wallTrim} stroke="rgba(0,0,0,0.35)" strokeWidth="1" />
          <polygon points={polyStr(winInner)} fill="url(#palace-window-sky)" />
          <g clipPath="url(#palace-window-clip)">
            {palette.windowEffect === 'stars' && (
              <>
                <circle cx="298" cy="130" r="8" fill="#f7de9c" opacity="0.92" />
                <circle cx="301.5" cy="127.5" r="7" fill={palette.windowSkyTop} />
                {[
                  [222, 178, 1.5],
                  [240, 152, 1.1],
                  [258, 165, 1.6],
                  [274, 140, 1.2],
                  [296, 175, 1.3],
                  [232, 206, 1.2],
                  [268, 198, 1.4],
                  [310, 158, 1.1],
                ].map(([sx, sy, sr], idx) => (
                  <circle
                    key={idx}
                    cx={sx}
                    cy={sy}
                    r={sr}
                    fill="#fff7db"
                    className="palace-window-twinkle"
                    style={{ animationDelay: `${idx * 0.45}s` }}
                  />
                ))}
              </>
            )}
            {palette.windowEffect === 'sunbeams' && (
              <>
                <circle cx="295" cy="138" r="14" fill="#fff3c4" opacity="0.88" />
                <polygon points="190,230 245,180 290,205 330,175 330,260 190,260" fill="#d9c6a3" opacity="0.45" />
                <line x1="210" y1="150" x2="320" y2="225" stroke="#fff6d6" strokeWidth="14" opacity="0.22" />
                <line x1="245" y1="125" x2="340" y2="195" stroke="#fff6d6" strokeWidth="10" opacity="0.18" />
              </>
            )}
            {palette.windowEffect === 'snow' && (
              <>
                <polygon points="190,248 250,215 330,200 330,265 190,265" fill="#d6e4f2" opacity="0.48" />
                {[
                  [218, 168],
                  [238, 194],
                  [254, 154],
                  [272, 182],
                  [292, 146],
                  [308, 176],
                  [228, 224],
                  [266, 212],
                  [300, 202],
                ].map(([sx, sy], idx) => (
                  <circle
                    key={idx}
                    cx={sx}
                    cy={sy}
                    r={idx % 2 === 0 ? 2.1 : 1.5}
                    fill="#ffffff"
                    opacity="0.86"
                    className="palace-window-snow"
                    style={{ animationDelay: `${idx * 0.35}s` }}
                  />
                ))}
              </>
            )}
            {palette.windowEffect === 'cyber' && (
              <>
                <path
                  d="M190,196 Q240,145 278,162 T335,126"
                  fill="none"
                  stroke="#5ec2b7"
                  strokeWidth="12"
                  opacity="0.32"
                />
                <path
                  d="M190,215 Q245,170 288,182 T335,148"
                  fill="none"
                  stroke="#818cf8"
                  strokeWidth="8"
                  opacity="0.28"
                />
                <line x1="200" y1="226" x2="325" y2="164" stroke="#5ec2b7" strokeWidth="0.9" opacity="0.45" />
                <line x1="200" y1="240" x2="325" y2="178" stroke="#5ec2b7" strokeWidth="0.7" opacity="0.35" />
              </>
            )}
          </g>
          {/* 窗棂十字格 */}
          <line
            x1={winMidTop[0]}
            y1={winMidTop[1]}
            x2={winMidBottom[0]}
            y2={winMidBottom[1]}
            stroke={palette.wallTrim}
            strokeWidth="3"
          />
          <line
            x1={winMidRight[0]}
            y1={winMidRight[1]}
            x2={winMidLeft[0]}
            y2={winMidLeft[1]}
            stroke={palette.wallTrim}
            strokeWidth="3"
          />
        </g>

        {/* 立体地板厚度（左右前侧断面） */}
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

        {/* 10×10 木质地板拼花地砖（交互点击与悬停层） */}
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
                fill = dragConflict ? 'rgba(229, 98, 98, 0.55)' : 'rgba(94, 194, 183, 0.45)'
                stroke = dragConflict ? '#f87171' : '#5ec2b7'
                strokeW = 1.8
              } else if (isHover && !occupied) {
                fill = movingMode ? 'rgba(94, 194, 183, 0.38)' : 'rgba(230, 184, 115, 0.32)'
                stroke = movingMode ? '#5ec2b7' : '#e6b873'
                strokeW = 1.4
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

        {/* 中央复古编织地毯（不拦截地板点击） */}
        <g pointerEvents="none">
          <polygon
            points={polyStr(rugPts)}
            fill={palette.rugMain}
            stroke={palette.rugBorder}
            strokeWidth="2.2"
            opacity="0.88"
          />
          <polygon
            points={polyStr(rugInnerPts)}
            fill="none"
            stroke={palette.rugBorder}
            strokeWidth="1"
            strokeDasharray="4 3"
            opacity="0.7"
          />
        </g>

        {/* 窗户投射到地板的柔和光束 */}
        <polygon
          points={polyStr([
            leftWallPt(0.24, 0),
            leftWallPt(0.62, 0),
            [leftWallPt(0.62, 0)[0] + 150, leftWallPt(0.62, 0)[1] + 75],
            [leftWallPt(0.24, 0)[0] + 150, leftWallPt(0.24, 0)[1] + 75],
          ])}
          fill="url(#palace-window-beam)"
          pointerEvents="none"
        />

        {/* 若房间内有开着的落地灯，为地板叠加一层极淡暖意 */}
        {litLampCount > 0 && (
          <polygon
            points={polyStr([topCorner, rightCorner, bottomCorner, leftCorner])}
            fill="rgba(246, 198, 112, 0.06)"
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
              {/* 亚克力木质底座 */}
              <ellipse cx="0" cy="1.5" rx="13" ry="5.8" fill="#8b6240" stroke="#e6b873" strokeWidth="1" />
              {/* 亚克力透明立牌外框 */}
              <rect
                x="-19"
                y="-60"
                width="38"
                height="48"
                rx="9"
                fill="rgba(255, 250, 240, 0.9)"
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
              {/* 顶部柔和对话泡泡 */}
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
