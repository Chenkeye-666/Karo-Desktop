import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Maximize2, Minimize2, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react'
import { isLampLit } from '../constants/palaceSkins'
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
  PALACE_MAX_ZOOM,
  PALACE_MIN_ZOOM,
  computeCameraViewBox,
  detectWallPlacement,
  isoSurfaceTextureMatrices,
  isoTileDiamondPoints,
  isoToScreen,
  resolveDragTile,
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

export interface PalaceCameraFocusTarget {
  x: number
  y: number
  zoom: number
  seq: number
}

interface PalaceIsoStageProps {
  theme: PalaceRoomTheme | string | undefined
  gridW: number
  gridH: number
  items: PalaceItem[]
  selectedId: number | null
  tourFocusId?: number | null
  movingMode?: boolean
  browseOnly?: boolean
  immersive?: boolean
  focusTarget?: PalaceCameraFocusTarget | null
  placingLabel?: string
  companion?: PalaceCompanionStandee | null
  showCompanion?: boolean
  onToggleImmersive?: () => void
  onSelectItem: (item: PalaceItem | null) => void
  onPlaceAtTile: (gx: number, gy: number) => void
  onMoveItem: (item: PalaceItem, gx: number, gy: number) => void
  onDragBlocked?: (occupant: PalaceItem, gx: number, gy: number) => void
  onDoubleClickItem: (item: PalaceItem) => void
}

interface DragState {
  item: PalaceItem
  pointerId: number
  startClientX: number
  startClientY: number
  moved: boolean
  targetTile: { gx: number; gy: number } | null
}

interface PanState {
  pointerId: number
  startClientX: number
  startClientY: number
  startPanX: number
  startPanY: number
  moved: boolean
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
  browseOnly = false,
  immersive = false,
  focusTarget = null,
  placingLabel = '物品',
  companion = null,
  showCompanion = true,
  onToggleImmersive,
  onSelectItem,
  onPlaceAtTile,
  onMoveItem,
  onDragBlocked,
  onDoubleClickItem,
}: PalaceIsoStageProps) {
  const svgRef = useRef<SVGSVGElement | null>(null)
  const justDraggedRef = useRef(false)
  const dragRef = useRef<DragState | null>(null)
  const panRef = useRef<PanState | null>(null)
  const [hoverTile, setHoverTile] = useState<{ gx: number; gy: number } | null>(null)
  const [dragState, setDragState] = useState<DragState | null>(null)
  const [isPanning, setIsPanning] = useState(false)

  const palette = useMemo(() => resolvePalaceTheme(theme), [theme])
  const wallH = palette.wallHeight ?? ISO_WALL_H
  const sortedItems = useMemo(() => sortPalaceItemsByDepth(items), [items])
  const textureMatrices = useMemo(() => isoSurfaceTextureMatrices(gridW, gridH, wallH), [gridW, gridH, wallH])

  // 房间几何基准顶点（10×10 网格外缘）
  const topCorner = floorPt(0, 0)
  const rightCorner = floorPt(gridW, 0)
  const bottomCorner = floorPt(gridW, gridH)
  const leftCorner = floorPt(0, gridH)

  const wallTopCorner: [number, number] = [topCorner[0], topCorner[1] - wallH]
  const wallLeftTop: [number, number] = [leftCorner[0], leftCorner[1] - wallH]
  const wallRightTop: [number, number] = [rightCorner[0], rightCorner[1] - wallH]

  // 动态适配挑高贴图墙面的基准 viewBox，确保 21:9 高画质墙面 0 拉伸变形
  const baseTopY = Math.min(0, Math.floor(ISO_ORIGIN_Y - wallH - 18))
  const baseBottomY = Math.max(ISO_VIEW_H, Math.ceil(bottomCorner[1] + ISO_SLAB_H + 22))
  const baseViewBoxH = baseBottomY - baseTopY
  const baseCenterX = ISO_VIEW_W / 2
  const baseCenterY = baseTopY + baseViewBoxH / 2

  // 丝滑 60fps 镜头状态（无损 SVG viewBox 推拉 + 漫游平移）
  const camCurrentRef = useRef({ zoom: 1, panX: 0, panY: 0 })
  const camTargetRef = useRef({ zoom: 1, panX: 0, panY: 0 })
  const camRafRef = useRef<number | null>(null)
  const [camState, setCamState] = useState({ zoom: 1, panX: 0, panY: 0 })

  const stepCameraAnim = useCallback(() => {
    const cur = camCurrentRef.current
    const tgt = camTargetRef.current
    const dz = tgt.zoom - cur.zoom
    const dx = tgt.panX - cur.panX
    const dy = tgt.panY - cur.panY
    if (Math.abs(dz) < 0.002 && Math.abs(dx) < 0.35 && Math.abs(dy) < 0.35) {
      camCurrentRef.current = { ...tgt }
      setCamState({ ...tgt })
      camRafRef.current = null
      return
    }
    const next = {
      zoom: cur.zoom + dz * 0.2,
      panX: cur.panX + dx * 0.2,
      panY: cur.panY + dy * 0.2,
    }
    camCurrentRef.current = next
    setCamState(next)
    camRafRef.current = window.requestAnimationFrame(stepCameraAnim)
  }, [])

  const animateCameraTo = useCallback(
    (zoom: number, panX: number, panY: number, immediate = false) => {
      const clamped = computeCameraViewBox(0, baseTopY, ISO_VIEW_W, baseViewBoxH, zoom, panX, panY)
      const next = { zoom: clamped.zoom, panX: clamped.panX, panY: clamped.panY }
      camTargetRef.current = next
      if (immediate) {
        if (camRafRef.current !== null) {
          window.cancelAnimationFrame(camRafRef.current)
          camRafRef.current = null
        }
        camCurrentRef.current = next
        setCamState(next)
        return
      }
      if (camRafRef.current === null) {
        camRafRef.current = window.requestAnimationFrame(stepCameraAnim)
      }
    },
    [baseTopY, baseViewBoxH, stepCameraAnim]
  )

  useEffect(() => {
    return () => {
      if (camRafRef.current !== null) {
        window.cancelAnimationFrame(camRafRef.current)
      }
    }
  }, [])

  // 进入/退出全屏沉浸入室时自动平滑推近/还原镜头（含首次挂载沉浸层时的柔和推镜入场动画）
  const hasMountedImmersiveRef = useRef(false)
  useEffect(() => {
    if (!hasMountedImmersiveRef.current) {
      hasMountedImmersiveRef.current = true
      if (immersive) {
        animateCameraTo(1.38, 0, 12)
      }
      return
    }
    if (immersive) {
      animateCameraTo(1.38, 0, 12)
    } else {
      animateCameraTo(1.0, 0, 0)
    }
  }, [immersive, animateCameraTo])

  // 漫步复习或点「拉近看它」时，镜头丝滑跟焦推近到目标家具前
  const lastFocusSeqRef = useRef<number | null>(null)
  useEffect(() => {
    if (!focusTarget || focusTarget.seq === lastFocusSeqRef.current) return
    lastFocusSeqRef.current = focusTarget.seq
    const targetPanX = focusTarget.x - baseCenterX
    const targetPanY = focusTarget.y - baseCenterY
    animateCameraTo(focusTarget.zoom, targetPanX, targetPanY)
  }, [focusTarget, baseCenterX, baseCenterY, animateCameraTo])

  const cameraBox = useMemo(
    () =>
      computeCameraViewBox(
        0,
        baseTopY,
        ISO_VIEW_W,
        baseViewBoxH,
        camState.zoom,
        camState.panX,
        camState.panY
      ),
    [baseTopY, baseViewBoxH, camState.zoom, camState.panX, camState.panY]
  )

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

  // 滚轮以鼠标光标为中心无损缩放镜头（阻止外层页面滚动）
  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const pt = clientToSvgPoint(e.clientX, e.clientY)
      const cur = camTargetRef.current
      const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14
      const nextZoom = Math.max(PALACE_MIN_ZOOM, Math.min(PALACE_MAX_ZOOM, cur.zoom * factor))
      if (Math.abs(nextZoom - cur.zoom) < 0.002) return
      if (nextZoom <= 1.02) {
        animateCameraTo(1.0, 0, 0)
        return
      }
      if (!pt) {
        animateCameraTo(nextZoom, cur.panX, cur.panY)
        return
      }
      // 缩放时让光标正下方的房间位置尽量锚定不动，推近体验更自然
      const curCenterX = baseCenterX + cur.panX
      const curCenterY = baseCenterY + cur.panY
      const ratio = 1 - cur.zoom / nextZoom
      const nextPanX = cur.panX + (pt.x - curCenterX) * ratio
      const nextPanY = cur.panY + (pt.y - curCenterY) * ratio
      animateCameraTo(nextZoom, nextPanX, nextPanY)
    }
    svg.addEventListener('wheel', onWheel, { passive: false })
    return () => svg.removeEventListener('wheel', onWheel)
  }, [animateCameraTo, baseCenterX, baseCenterY, clientToSvgPoint])

  const handleSvgPointerDown = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      // 正在拖家具或挪位时不抢占
      if (dragRef.current || movingMode) return
      const isSecondary = e.button === 1 || e.button === 2
      const canPanWithPrimary = e.button === 0 && (camCurrentRef.current.zoom > 1.03 || browseOnly)
      if (!isSecondary && !canPanWithPrimary) return

      panRef.current = {
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: camCurrentRef.current.panX,
        startPanY: camCurrentRef.current.panY,
        moved: false,
      }
    },
    [browseOnly, movingMode]
  )

  const handleSvgPointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      const currentPan = panRef.current
      if (currentPan) {
        const dist = Math.hypot(e.clientX - currentPan.startClientX, e.clientY - currentPan.startClientY)
        if (dist > 5 || currentPan.moved) {
          if (!currentPan.moved) {
            currentPan.moved = true
            setIsPanning(true)
            try {
              svgRef.current?.setPointerCapture?.(currentPan.pointerId)
            } catch {
              // ignore
            }
          }
          const svg = svgRef.current
          const rect = svg?.getBoundingClientRect()
          if (rect && rect.width > 0 && rect.height > 0) {
            const box = computeCameraViewBox(
              0,
              baseTopY,
              ISO_VIEW_W,
              baseViewBoxH,
              camCurrentRef.current.zoom,
              camCurrentRef.current.panX,
              camCurrentRef.current.panY
            )
            const scale = Math.max(box.w / rect.width, box.h / rect.height)
            const dxSvg = (e.clientX - currentPan.startClientX) * scale
            const dySvg = (e.clientY - currentPan.startClientY) * scale
            animateCameraTo(
              camCurrentRef.current.zoom,
              currentPan.startPanX - dxSvg,
              currentPan.startPanY - dySvg,
              true
            )
          }
        }
        return
      }

      const pt = clientToSvgPoint(e.clientX, e.clientY)
      if (!pt) return

      const currentDrag = dragRef.current
      if (currentDrag) {
        const dist = Math.hypot(e.clientX - currentDrag.startClientX, e.clientY - currentDrag.startClientY)
        if (dist > 5 || currentDrag.moved) {
          if (!currentDrag.moved) {
            // 仅在真正进入拖拽（位移 > 5px）后才由 <svg> 捕获指针，避免抢占家具自身的单击/双击事件
            try {
              svgRef.current?.setPointerCapture?.(currentDrag.pointerId)
            } catch {
              // ignore synthetic capture failures
            }
          }
          // 直接以光标所指位置映射地板格或墙面投影格：100% 所见即所得，前排后排全部可拖达
          const nextTile = resolveDragTile(pt.x, pt.y, gridW, gridH, wallH)
          const updated: DragState = { ...currentDrag, moved: true, targetTile: nextTile }
          dragRef.current = updated
          setHoverTile(nextTile)
          setDragState(updated)
        }
        return
      }

      const tile = screenToIso(pt.x, pt.y, gridW, gridH)
      setHoverTile(tile)
    },
    [animateCameraTo, baseTopY, baseViewBoxH, clientToSvgPoint, gridW, gridH, wallH]
  )

  const handleSvgPointerUp = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      const currentPan = panRef.current
      if (currentPan) {
        panRef.current = null
        if (currentPan.moved) {
          setIsPanning(false)
          try {
            svgRef.current?.releasePointerCapture?.(currentPan.pointerId)
          } catch {
            // ignore
          }
          justDraggedRef.current = true
          window.setTimeout(() => {
            justDraggedRef.current = false
          }, 60)
          return
        }
      }

      const currentDrag = dragRef.current
      if (!currentDrag) return
      dragRef.current = null
      const { item, moved, pointerId } = currentDrag

      if (!moved) {
        onSelectItem(item)
        return
      }

      try {
        svgRef.current?.releasePointerCapture?.(pointerId)
      } catch {
        // ignore if already released
      }
      setDragState(null)

      // 防止 pointerUp 紧接着触发下方地板 tile 的合成 click 误摆新家具
      justDraggedRef.current = true
      window.setTimeout(() => {
        justDraggedRef.current = false
      }, 60)

      // 松手瞬间重新用当前指针坐标计算落点，杜绝快速甩拖时的状态滞后
      const pt = clientToSvgPoint(e.clientX, e.clientY)
      const finalTile = pt ? resolveDragTile(pt.x, pt.y, gridW, gridH, wallH) : currentDrag.targetTile
      if (!finalTile) return
      if (finalTile.gx === item.grid_x && finalTile.gy === item.grid_y) {
        onSelectItem(item)
        return
      }
      const occupied = slotMap.get(`${finalTile.gx},${finalTile.gy}`)
      if (occupied && occupied.id !== item.id) {
        onDragBlocked?.(occupied, finalTile.gx, finalTile.gy)
        return
      }
      onMoveItem(item, finalTile.gx, finalTile.gy)
    },
    [clientToSvgPoint, gridW, gridH, onDragBlocked, onMoveItem, onSelectItem, slotMap, wallH]
  )

  const handleFurniturePointerDown = useCallback(
    (e: React.PointerEvent, item: PalaceItem) => {
      if (e.button !== 0 || movingMode) return
      e.stopPropagation()

      // 先仅记录待拖拽起点，不立即 setPointerCapture / setDragState，确保双击开关落地灯与双击开柜 100% 触发
      dragRef.current = {
        item,
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        moved: false,
        targetTile: { gx: item.grid_x, gy: item.grid_y },
      }
    },
    [movingMode]
  )

  const handleTileClick = useCallback(
    (gx: number, gy: number) => {
      if (dragRef.current?.moved || justDraggedRef.current) return
      const existing = slotMap.get(`${gx},${gy}`)
      if (existing) {
        if (movingMode) {
          onDragBlocked?.(existing, gx, gy)
          return
        }
        onSelectItem(existing)
        return
      }
      if (browseOnly && !movingMode) {
        onSelectItem(null)
        return
      }
      onPlaceAtTile(gx, gy)
    },
    [browseOnly, movingMode, onDragBlocked, onPlaceAtTile, onSelectItem, slotMap]
  )

  // 左墙立体凹槽观景窗
  const winT1 = 0.21
  const winT2 = 0.65
  const winHTop = 140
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
    () => items.filter((it) => isLampLit(it)).length,
    [items]
  )

  const standeeDepth = standeeTile ? standeeTile.gx + standeeTile.gy : -1
  const itemsBehindStandee = standeeTile
    ? sortedItems.filter((it) => it.grid_x + it.grid_y <= standeeDepth)
    : sortedItems
  const itemsInFrontOfStandee = standeeTile
    ? sortedItems.filter((it) => it.grid_x + it.grid_y > standeeDepth)
    : []

  const dragConflictItem =
    dragState?.moved && dragState.targetTile
      ? (() => {
          const occ = slotMap.get(`${dragState.targetTile.gx},${dragState.targetTile.gy}`)
          return occ && occ.id !== dragState.item.id ? occ : null
        })()
      : null
  const dragConflict = Boolean(dragConflictItem)
  const showPlacementGrid = Boolean(movingMode || dragState?.moved)

  const isCuphead = palette.id === 'cuphead_parlor'

  // 渲染 4 套主题专属的墙面建筑材质与高处装饰
  const renderThemeWallArchitecture = () => {
    if (palette.id === 'snow_cabin') {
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
                <line x1={l1[0]} y1={l1[1]} x2={l2[0]} y2={l2[1]} stroke="rgba(28, 16, 8, 0.44)" strokeWidth="1.5" />
                <line x1={l1[0]} y1={l1[1] - 1.5} x2={l2[0]} y2={l2[1] - 1.5} stroke="rgba(255, 222, 178, 0.12)" strokeWidth="1" />
                <line x1={r1[0]} y1={r1[1]} x2={r2[0]} y2={r2[1]} stroke="rgba(22, 12, 6, 0.48)" strokeWidth="1.5" />
                <line x1={r1[0]} y1={r1[1] - 1.5} x2={r2[0]} y2={r2[1] - 1.5} stroke="rgba(255, 218, 170, 0.09)" strokeWidth="1" />
              </g>
            )
          })}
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

    if (palette.id === 'cuphead_parlor') {
      // 二次元 × 1930s 茶杯头手绘绘本画室：
      // 奶油复古条纹壁纸 + 复古青绿护墙板（粗棕墨描边）+ 微笑复古太阳挂钟 + 爵士黄铜花苞壁灯 + 小茶杯画框
      const clockPos = rightWallPt(0.56, 122)
      const lampPos = rightWallPt(0.22, 118)
      const cupFramePts: [number, number][] = [
        rightWallPt(0.76, 138),
        rightWallPt(0.92, 138),
        rightWallPt(0.92, 98),
        rightWallPt(0.76, 98),
      ]
      const cupCenter = rightWallPt(0.84, 116)
      return (
        <g pointerEvents="none">
          {/* 复古奶油竖条纹壁纸 */}
          {Array.from({ length: 11 }).map((_, idx) => {
            const t = 0.08 + idx * 0.085
            const lp1 = leftWallPt(t, 56)
            const lp2 = leftWallPt(t, ISO_WALL_H - 10)
            const rp1 = rightWallPt(t, 56)
            const rp2 = rightWallPt(t, ISO_WALL_H - 10)
            return (
              <g key={`stripe-${idx}`}>
                <line x1={lp1[0]} y1={lp1[1]} x2={lp2[0]} y2={lp2[1]} stroke="rgba(180, 128, 66, 0.14)" strokeWidth="7" />
                <line x1={rp1[0]} y1={rp1[1]} x2={rp2[0]} y2={rp2[1]} stroke="rgba(170, 118, 56, 0.14)" strokeWidth="7" />
              </g>
            )
          })}

          {/* 复古青绿护墙板 + 1930s 墨线腰线 */}
          <polygon
            points={polyStr([leftWallPt(0, 56), leftWallPt(1, 56), leftCorner, topCorner])}
            fill={palette.wainscotFill}
            stroke="#4c3222"
            strokeWidth="1.8"
          />
          <polygon
            points={polyStr([rightWallPt(0, 56), rightWallPt(1, 56), rightCorner, topCorner])}
            fill="#477a6f"
            stroke="#4c3222"
            strokeWidth="1.8"
          />
          {/* 护墙复古圆角线条框 */}
          {[0.1, 0.38, 0.66].map((t) => (
            <polygon
              key={`cwain-${t}`}
              points={polyStr([
                rightWallPt(t, 47),
                rightWallPt(t + 0.22, 47),
                rightWallPt(t + 0.22, 18),
                rightWallPt(t, 18),
              ])}
              fill="rgba(255, 245, 215, 0.1)"
              stroke="#3b261a"
              strokeWidth="1.3"
            />
          ))}
          {/* 顶部复古波浪红金彩旗花边 */}
          <line
            x1={leftWallPt(0, 56)[0]}
            y1={leftWallPt(0, 56)[1]}
            x2={leftWallPt(1, 56)[0]}
            y2={leftWallPt(1, 56)[1]}
            stroke="#f4c766"
            strokeWidth="3.2"
          />
          <line
            x1={rightWallPt(0, 56)[0]}
            y1={rightWallPt(0, 56)[1]}
            x2={rightWallPt(1, 56)[0]}
            y2={rightWallPt(1, 56)[1]}
            stroke="#f4c766"
            strokeWidth="3.2"
          />

          {/* 右墙：爵士年代手绘黄铜花苞壁灯 */}
          <g transform={`translate(${lampPos[0]}, ${lampPos[1]})`}>
            <circle cx="0" cy="-2" r="32" fill="url(#palace-sconce-glow)" opacity="0.82" />
            <ellipse cx="0" cy="5" rx="5" ry="7" fill="#d99a44" stroke="#3b261a" strokeWidth="1.5" />
            <path d="M-2,2 Q8,-1 9,-10" fill="none" stroke="#3b261a" strokeWidth="2.4" strokeLinecap="round" />
            <path d="M2,-12 C6,-21 14,-21 17,-12 Z" fill="#fff1c4" stroke="#3b261a" strokeWidth="1.5" />
            <circle cx="9.5" cy="-11" r="3" fill="#ffdf7d" className="palace-window-twinkle" />
          </g>

          {/* 右墙：茶杯头风格微笑太阳复古挂钟（1930s rubber-hose 派眼与微笑） */}
          <g transform={`translate(${clockPos[0]}, ${clockPos[1]}) skewY(26)`}>
            {/* 太阳光芒刺 */}
            {Array.from({ length: 10 }).map((_, i) => (
              <polygon
                key={i}
                points="0,-22 3.2,-15 -3.2,-15"
                fill="#f0b643"
                stroke="#3b261a"
                strokeWidth="1.1"
                transform={`rotate(${i * 36})`}
              />
            ))}
            <circle cx="0" cy="0" r="14.5" fill="#fff5d6" stroke="#3b261a" strokeWidth="2" />
            {/* 经典 1930s 复古卡通派形眉眼 + 微笑 */}
            <ellipse cx="-4.5" cy="-2.8" rx="2.3" ry="3.4" fill="#2c1d14" />
            <polygon points="-4.5,-2.8 -2.4,-4.5 -2.2,-1.5" fill="#fff5d6" />
            <ellipse cx="4.5" cy="-2.8" rx="2.3" ry="3.4" fill="#2c1d14" />
            <polygon points="4.5,-2.8 6.6,-4.5 6.8,-1.5" fill="#fff5d6" />
            <circle cx="-8" cy="1.8" r="2" fill="#ea7d73" opacity="0.72" />
            <circle cx="8" cy="1.8" r="2" fill="#ea7d73" opacity="0.72" />
            <path d="M-4.8,3.6 Q0,8.2 4.8,3.6" fill="none" stroke="#2c1d14" strokeWidth="1.7" strokeLinecap="round" />
          </g>

          {/* 右墙：复古小茶杯手绘装饰画框 */}
          <polygon points={polyStr(cupFramePts)} fill="#f2c15a" stroke="#3b261a" strokeWidth="1.8" />
          <polygon
            points={polyStr([
              rightWallPt(0.775, 134),
              rightWallPt(0.905, 134),
              rightWallPt(0.905, 102),
              rightWallPt(0.775, 102),
            ])}
            fill="#fff7e2"
            stroke="#3b261a"
            strokeWidth="1"
          />
          {/* 画框内 Q 版复古小白茶杯与红白吸管 */}
          <g transform={`translate(${cupCenter[0]}, ${cupCenter[1]}) skewY(26)`}>
            <line x1="2" y1="-6" x2="7" y2="-13" stroke="#d4473e" strokeWidth="2.4" strokeLinecap="round" />
            <path d="M-7,-5 H7 L5.5,6 Q0,9 -5.5,6 Z" fill="#ffffff" stroke="#2c1d14" strokeWidth="1.6" />
            <path d="M7,-3 C12,-3 12,4 6,4" fill="none" stroke="#2c1d14" strokeWidth="1.6" />
            <ellipse cx="-2.2" cy="-0.5" rx="1.1" ry="1.8" fill="#2c1d14" />
            <ellipse cx="2.2" cy="-0.5" rx="1.1" ry="1.8" fill="#2c1d14" />
            <path d="M-2,2.6 Q0,4.5 2,2.6" fill="none" stroke="#d4473e" strokeWidth="1.2" strokeLinecap="round" />
          </g>
        </g>
      )
    }

    if (palette.id === 'warm_study') {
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

    // library（星夜藏书室）
    const sconcePos = rightWallPt(0.25, 118)
    const clockPos = rightWallPt(0.62, 120)
    return (
      <g pointerEvents="none">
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
        <g transform={`translate(${sconcePos[0]}, ${sconcePos[1]})`}>
          <circle cx="0" cy="-4" r="34" fill="url(#palace-sconce-glow)" opacity="0.75" />
          <ellipse cx="0" cy="4" rx="4.5" ry="6" fill="#8f6834" stroke="#e6b873" strokeWidth="0.9" />
          <path d="M-7,-2 Q0,6 7,-2" fill="none" stroke="#d4a45a" strokeWidth="1.6" />
          <rect x="-8.5" y="-10" width="3" height="8" rx="1" fill="#f7efe2" />
          <rect x="5.5" y="-10" width="3" height="8" rx="1" fill="#f7efe2" />
          <circle cx="-7" cy="-12" r="2.3" fill="#ffe49e" className="palace-window-twinkle" />
          <circle cx="7" cy="-12" r="2.3" fill="#ffe49e" className="palace-window-twinkle" style={{ animationDelay: '0.6s' }} />
        </g>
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
      className={`palace-iso-stage ${palette.isLightBackdrop ? 'is-light-theme' : ''} ${isCuphead ? 'is-cuphead-theme' : ''} ${immersive ? 'is-immersive' : ''} ${isPanning ? 'is-panning' : ''}`}
      style={{
        background: `radial-gradient(circle at 50% 24%, ${palette.backdropTop} 0%, ${palette.backdropBottom} 100%)`,
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <svg
        ref={svgRef}
        viewBox={`${cameraBox.x.toFixed(2)} ${cameraBox.y.toFixed(2)} ${cameraBox.w.toFixed(2)} ${cameraBox.h.toFixed(2)}`}
        className="palace-iso-svg"
        onPointerDown={handleSvgPointerDown}
        onPointerMove={handleSvgPointerMove}
        onPointerUp={handleSvgPointerUp}
        onPointerCancel={() => {
          dragRef.current = null
          panRef.current = null
          setIsPanning(false)
          setDragState(null)
        }}
        onPointerLeave={() => {
          if (dragRef.current && !dragRef.current.moved) {
            dragRef.current = null
          }
          if (panRef.current && !panRef.current.moved) {
            panRef.current = null
          }
          if (!dragRef.current && !panRef.current) setHoverTile(null)
        }}
        onClick={(e) => {
          if (justDraggedRef.current) return
          if (e.target === e.currentTarget) {
            onSelectItem(null)
          }
        }}
      >
        <defs>
          {/* 水彩纸张 / 手绘颗粒材质滤镜（赋予墙面与地毯真实手绘质感） */}
          <filter id="palace-painterly-grain" x="0%" y="0%" width="100%" height="100%">
            <feTurbulence type="fractalNoise" baseFrequency="0.65" numOctaves="3" seed="11" result="noise" />
            <feColorMatrix
              type="matrix"
              values="0 0 0 0 0.52  0 0 0 0 0.43  0 0 0 0 0.32  0 0 0 0.085 0"
              in="noise"
              result="tinted"
            />
            <feComposite in="tinted" in2="SourceGraphic" operator="in" result="clippedNoise" />
            <feBlend in="SourceGraphic" in2="clippedNoise" mode="multiply" />
          </filter>
          {/* 木纹细纤维滤镜 */}
          <filter id="palace-wood-grain" x="0%" y="0%" width="100%" height="100%">
            <feTurbulence type="fractalNoise" baseFrequency="0.06 0.34" numOctaves="2" seed="7" result="wood" />
            <feColorMatrix
              type="matrix"
              values="0 0 0 0 0.25  0 0 0 0 0.16  0 0 0 0 0.08  0 0 0 0.14 0"
              in="wood"
              result="woodTint"
            />
            <feComposite in="woodTint" in2="SourceGraphic" operator="in" result="woodMask" />
            <feBlend in="SourceGraphic" in2="woodMask" mode="multiply" />
          </filter>
          {/* 落地台灯地面暖光光晕 */}
          <radialGradient id="lamp-floor-pool" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#ffdfa0" stopOpacity="0.52" />
            <stop offset="48%" stopColor="#f5be67" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#f5be67" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="lamp-warm-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#fff4cf" stopOpacity="0.62" />
            <stop offset="55%" stopColor="#f2be6b" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#f2be6b" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="palace-sconce-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#ffe5a3" stopOpacity="0.58" />
            <stop offset="50%" stopColor="#f0b65c" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#f0b65c" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="lamp-shade-lit" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#f7dca4" />
            <stop offset="100%" stopColor="#fff4d6" />
          </linearGradient>
          <linearGradient id="palace-wall-left-grad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={palette.wallLeftTop} />
            <stop offset="100%" stopColor={palette.wallLeft} />
          </linearGradient>
          <linearGradient id="palace-wall-right-grad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={palette.wallRightTop} />
            <stop offset="100%" stopColor={palette.wallRight} />
          </linearGradient>
          <linearGradient id="palace-floor-sheen" x1="18%" y1="15%" x2="82%" y2="85%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity={palette.isLightBackdrop ? '0.16' : '0.07'} />
            <stop offset="55%" stopColor="#ffffff" stopOpacity="0" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0.14" />
          </linearGradient>
          <radialGradient id="palace-room-halo" cx="50%" cy="44%" r="48%">
            <stop offset="0%" stopColor={palette.backdropGlow} />
            <stop offset="100%" stopColor="rgba(0,0,0,0)" />
          </radialGradient>
          <linearGradient id="palace-window-sky" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor={palette.windowSkyTop} />
            <stop offset="100%" stopColor={palette.windowSkyBottom} />
          </linearGradient>
          <linearGradient id="palace-window-beam" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={palette.windowBeamColor} stopOpacity={palette.windowBeamOpacity} />
            <stop offset="65%" stopColor={palette.windowBeamColor} stopOpacity={palette.windowBeamOpacity * 0.32} />
            <stop offset="100%" stopColor={palette.windowBeamColor} stopOpacity="0" />
          </linearGradient>
          <clipPath id="palace-left-wall-clip">
            <polygon points={polyStr([wallTopCorner, topCorner, leftCorner, wallLeftTop])} />
          </clipPath>
          <clipPath id="palace-right-wall-clip">
            <polygon points={polyStr([wallTopCorner, wallRightTop, rightCorner, topCorner])} />
          </clipPath>
          <clipPath id="palace-floor-clip">
            <polygon points={polyStr([topCorner, rightCorner, bottomCorner, leftCorner])} />
          </clipPath>
          <clipPath id="palace-window-clip">
            <polygon points={polyStr(winInner)} />
          </clipPath>
          <clipPath id="palace-standee-clip">
            <rect x="-24.2" y="-82.2" width="48.4" height="58.8" rx="4.6" />
          </clipPath>
          <clipPath id="palace-card-outer-clip">
            <rect x="-30.2" y="-88.2" width="60.4" height="78.4" rx="8.6" />
          </clipPath>
          <linearGradient id="palace-card-gold-frame" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#fff7dc" stopOpacity="0.96" />
            <stop offset="28%" stopColor="#f6d27a" stopOpacity="0.88" />
            <stop offset="56%" stopColor="#fff3c8" stopOpacity="0.98" />
            <stop offset="82%" stopColor="#d89d45" stopOpacity="0.86" />
            <stop offset="100%" stopColor="#ffe7a6" stopOpacity="0.94" />
          </linearGradient>
          <linearGradient id="palace-card-glass-body" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#fff3d6" stopOpacity="0.34" />
            <stop offset="45%" stopColor="#c9954c" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#3c2614" stopOpacity="0.38" />
          </linearGradient>
          <linearGradient id="palace-card-edge-grad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#ffe6a8" stopOpacity="0.46" />
            <stop offset="52%" stopColor="#c48a3c" stopOpacity="0.34" />
            <stop offset="100%" stopColor="#6a4318" stopOpacity="0.42" />
          </linearGradient>
          <linearGradient id="palace-card-shimmer-band" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#fffbe8" stopOpacity="0" />
            <stop offset="35%" stopColor="#ffefb8" stopOpacity="0.32" />
            <stop offset="50%" stopColor="#ffffff" stopOpacity="0.88" />
            <stop offset="65%" stopColor="#ffe391" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#fffbe8" stopOpacity="0" />
          </linearGradient>
          <radialGradient id="palace-card-ground-shadow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#140c06" stopOpacity="0.32" />
            <stop offset="58%" stopColor="#140c06" stopOpacity="0.14" />
            <stop offset="100%" stopColor="#140c06" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="palace-card-glass-sheen" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.24" />
            <stop offset="48%" stopColor="#ffffff" stopOpacity="0.04" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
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

        {/* 左后墙 & 右后墙（支持无缝 2:1 图片贴图仿射折叠 + 手绘纸张颗粒质感） */}
        <g filter="url(#palace-painterly-grain)">
          <polygon
            points={polyStr([wallTopCorner, topCorner, leftCorner, wallLeftTop])}
            fill="url(#palace-wall-left-grad)"
            stroke={palette.wallTrim}
            strokeWidth={isCuphead ? '2.2' : '1.2'}
          />
          <polygon
            points={polyStr([wallTopCorner, wallRightTop, rightCorner, topCorner])}
            fill="url(#palace-wall-right-grad)"
            stroke={palette.wallTrim}
            strokeWidth={isCuphead ? '2.2' : '1.2'}
          />
        </g>

        {/* 若主题配置了 AI 手绘 21:9 全景墙面贴图，按精确正交仿射矩阵无接缝折贴到左右两面墙 */}
        {palette.wallTextureUrl && (
          <>
            <g clipPath="url(#palace-left-wall-clip)" pointerEvents="none">
              <image
                href={palette.wallTextureUrl}
                x="0"
                y="0"
                width={textureMatrices.leftSpan + textureMatrices.rightSpan}
                height={textureMatrices.wallHeight}
                preserveAspectRatio="none"
                transform={textureMatrices.leftWallMatrix}
              />
            </g>
            <g clipPath="url(#palace-right-wall-clip)" pointerEvents="none">
              <image
                href={palette.wallTextureUrl}
                x="0"
                y="0"
                width={textureMatrices.leftSpan + textureMatrices.rightSpan}
                height={textureMatrices.wallHeight}
                preserveAspectRatio="none"
                transform={textureMatrices.rightWallMatrix}
              />
              {/* 右墙叠加微弱立体背光阴影，拉开左右两面正交墙的明暗空间感 */}
              <polygon
                points={polyStr([wallTopCorner, wallRightTop, rightCorner, topCorner])}
                fill={palette.isLightBackdrop ? 'rgba(72, 48, 24, 0.08)' : 'rgba(6, 10, 22, 0.13)'}
              />
            </g>
            {/* 贴图房间的细精致外檐收边 */}
            <polyline
              points={polyStr([wallLeftTop, wallTopCorner, wallRightTop])}
              fill="none"
              stroke={palette.wallTrimLight}
              strokeWidth="1.6"
              opacity="0.65"
              pointerEvents="none"
            />
          </>
        )}

        {/* 墙角立体阴影折痕 + 非贴图主题的顶部顶角线 */}
        <polygon
          points={polyStr([
            [wallTopCorner[0] - 10, wallTopCorner[1] + 5],
            wallTopCorner,
            topCorner,
            [topCorner[0] - 10, topCorner[1] + 5],
          ])}
          fill="rgba(0, 0, 0, 0.16)"
          pointerEvents="none"
        />
        <polygon
          points={polyStr([
            wallTopCorner,
            [wallTopCorner[0] + 10, wallTopCorner[1] + 5],
            [topCorner[0] + 10, topCorner[1] + 5],
            topCorner,
          ])}
          fill="rgba(0, 0, 0, 0.22)"
          pointerEvents="none"
        />
        {!palette.wallTextureUrl && (
          <>
            <polygon
              points={polyStr([
                wallTopCorner,
                wallLeftTop,
                [wallLeftTop[0], wallLeftTop[1] + 8],
                [wallTopCorner[0], wallTopCorner[1] + 8],
              ])}
              fill={palette.wallTrim}
              opacity="0.92"
            />
            <polygon
              points={polyStr([
                wallTopCorner,
                wallRightTop,
                [wallRightTop[0], wallRightTop[1] + 8],
                [wallTopCorner[0], wallTopCorner[1] + 8],
              ])}
              fill={palette.wallTrim}
              opacity="0.82"
            />
          </>
        )}

        {/* 无外置墙面贴图时渲染精致主题手绘建筑结构与木踢脚线 */}
        {!palette.wallTextureUrl && renderThemeWallArchitecture()}
        {!palette.wallTextureUrl && (
          <>
            <polygon
              points={polyStr([leftWallPt(0, 12), leftWallPt(1, 12), leftCorner, topCorner])}
              fill={palette.wallTrim}
              opacity="0.9"
            />
            <polygon
              points={polyStr([rightWallPt(0, 12), rightWallPt(1, 12), rightCorner, topCorner])}
              fill={palette.wallTrim}
              opacity="0.78"
            />
          </>
        )}

        {/* 左墙 3D 凹槽观景窗 + 窗帘 + 四套主题实时风景 */}
        {!palette.wallTextureUrl && (
          <g>
            <polygon
              points={polyStr(winOuter)}
              fill={palette.wallTrim}
              stroke={isCuphead ? '#2b1b12' : 'rgba(0,0,0,0.34)'}
              strokeWidth={isCuphead ? '2' : '1.1'}
            />
            <polygon points={polyStr(winInner)} fill="url(#palace-window-sky)" />
            <polygon points={polyStr(winRevealRight)} fill="rgba(0,0,0,0.26)" />

            <g clipPath="url(#palace-window-clip)">
              {palette.windowEffect === 'stars' && (
                <>
                  <path d="M175,235 Q250,180 340,125" fill="none" stroke="#6988d8" strokeWidth="28" opacity="0.16" />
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
                  <polygon points="180,255 235,215 282,228 335,196 335,270 180,270" fill="#0d1730" opacity="0.72" />
                </>
              )}

              {palette.windowEffect === 'sunbeams' && (
                <>
                  <circle cx="294" cy="136" r="24" fill="#fff3c4" opacity="0.28" />
                  <circle cx="294" cy="136" r="12" fill="#fff8de" opacity="0.92" />
                  <ellipse cx="238" cy="164" rx="22" ry="7" fill="#ffffff" opacity="0.58" />
                  <ellipse cx="252" cy="160" rx="14" ry="6" fill="#ffffff" opacity="0.62" />
                  <polygon points="180,240 242,188 286,210 335,176 335,265 180,265" fill="#d9c29b" opacity="0.52" />
                  <polygon points="180,252 225,212 276,225 335,204 335,268 180,268" fill="#8ea88f" opacity="0.42" />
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
                  <polygon points={polyStr(winInner)} fill="none" stroke="rgba(225, 242, 255, 0.45)" strokeWidth="6" />
                </>
              )}

              {palette.windowEffect === 'cuphead' && (
                <>
                  {/* 1930s 茶杯头绘本窗景：暖金晴空、棉花糖复古卡通云朵与圆润墨水丘陵 */}
                  <circle cx="296" cy="138" r="16" fill="#ffdf75" stroke="#4c3222" strokeWidth="1.6" />
                  {/* 复古手绘胖云朵 */}
                  <g fill="#fff8e6" stroke="#4c3222" strokeWidth="1.4">
                    <circle cx="222" cy="172" r="11" />
                    <circle cx="236" cy="166" r="13" />
                    <circle cx="250" cy="172" r="10" />
                    <rect x="218" y="170" width="36" height="10" stroke="none" />
                  </g>
                  {/* 绘本圆滚滚绿色小山丘 */}
                  <path
                    d="M180,256 Q220,196 266,222 Q302,188 338,214 L338,270 L180,270 Z"
                    fill="#6da672"
                    stroke="#3b261a"
                    strokeWidth="1.8"
                  />
                  <path
                    d="M180,264 Q238,218 292,238 Q318,224 340,236 L340,275 L180,275 Z"
                    fill="#558d60"
                    stroke="#3b261a"
                    strokeWidth="1.6"
                  />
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
              strokeWidth={isCuphead ? '3.4' : '3.2'}
            />
            <line
              x1={winMidRight[0]}
              y1={winMidRight[1]}
              x2={winMidLeft[0]}
              y2={winMidLeft[1]}
              stroke={palette.wallTrim}
              strokeWidth={isCuphead ? '3.4' : '3.2'}
            />

            {/* 两侧垂感窗帘 */}
            <g pointerEvents="none">
              <polygon
                points={polyStr([
                  leftWallPt(winT1 - 0.01, winHTop + 4),
                  leftWallPt(winT1 + 0.095, winHTop + 4),
                  leftWallPt(winT1 + 0.04, winHBot + 40),
                  leftWallPt(winT1 + 0.075, winHBot - 2),
                  leftWallPt(winT1 - 0.01, winHBot - 2),
                ])}
                fill={palette.curtainColor}
                stroke={isCuphead ? '#3b261a' : palette.curtainShadow}
                strokeWidth={isCuphead ? '1.6' : '0.9'}
                opacity="0.94"
              />
              <polygon
                points={polyStr([
                  leftWallPt(winT2 - 0.095, winHTop + 4),
                  leftWallPt(winT2 + 0.01, winHTop + 4),
                  leftWallPt(winT2 + 0.01, winHBot - 2),
                  leftWallPt(winT2 - 0.075, winHBot - 2),
                  leftWallPt(winT2 - 0.04, winHBot + 40),
                ])}
                fill={palette.curtainColor}
                stroke={isCuphead ? '#3b261a' : palette.curtainShadow}
                strokeWidth={isCuphead ? '1.6' : '0.9'}
                opacity="0.94"
              />
              <line
                x1={leftWallPt(winT1 - 0.03, winHTop + 6)[0]}
                y1={leftWallPt(winT1 - 0.03, winHTop + 6)[1]}
                x2={leftWallPt(winT2 + 0.03, winHTop + 6)[0]}
                y2={leftWallPt(winT2 + 0.03, winHTop + 6)[1]}
                stroke={palette.wallTrimLight}
                strokeWidth={isCuphead ? '3' : '2.4'}
                strokeLinecap="round"
              />
            </g>

            {/* 3D 凸出实木窗台 */}
            <polygon
              points={polyStr(winSillTop)}
              fill={palette.wallTrimLight}
              stroke={isCuphead ? '#3b261a' : 'rgba(0,0,0,0.22)'}
              strokeWidth={isCuphead ? '1.4' : '0.8'}
            />
            <polygon points={polyStr(winSillFront)} fill={palette.wallTrim} />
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
        )}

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
          strokeWidth="1.6"
          opacity="0.78"
        />

        {/* 若主题配置了 AI 手绘 1:1 俯视地板贴图，精确折贴到 10×10 地板菱形 */}
        {palette.floorTextureUrl && (
          <g clipPath="url(#palace-floor-clip)" pointerEvents="none">
            <image
              href={palette.floorTextureUrl}
              x="0"
              y="0"
              width={textureMatrices.rightSpan}
              height={textureMatrices.leftSpan}
              preserveAspectRatio="none"
              transform={textureMatrices.floorMatrix}
            />
          </g>
        )}

        {/* 10×10 地板拼花地砖（带木纹材质过滤 + 交互点击与悬停层） */}
        <g filter={palette.floorTextureUrl ? undefined : 'url(#palace-wood-grain)'}>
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

              let fill = palette.floorTextureUrl
                ? 'transparent'
                : isAlt
                  ? palette.floorA
                  : palette.floorB
              let stroke = palette.floorTextureUrl ? 'transparent' : palette.floorStroke
              let strokeW = isCuphead ? 1 : 0.7

              if (isDragTarget) {
                fill = dragConflict ? 'rgba(229, 98, 98, 0.55)' : 'rgba(94, 194, 183, 0.48)'
                stroke = dragConflict ? '#f87171' : '#5ec2b7'
                strokeW = 1.9
              } else if (isHover && !occupied) {
                fill = movingMode ? 'rgba(94, 194, 183, 0.4)' : 'rgba(230, 184, 115, 0.36)'
                stroke = movingMode ? '#5ec2b7' : '#e6b873'
                strokeW = 1.5
              } else if (showPlacementGrid) {
                const occItem = slotMap.get(`${gx},${gy}`)
                const isSelf = dragState?.item.id === occItem?.id
                if (occItem && !isSelf) {
                  fill = 'rgba(239, 68, 68, 0.2)'
                  stroke = 'rgba(248, 113, 113, 0.65)'
                  strokeW = 1.1
                } else {
                  stroke = 'rgba(255, 255, 255, 0.22)'
                  strokeW = 0.8
                }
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
          stroke={isCuphead ? '#3b261a' : 'rgba(0,0,0,0.28)'}
          strokeWidth={isCuphead ? '2.6' : '3.2'}
          pointerEvents="none"
        />

        {/* 中央主题编织地毯（无外置地板贴图时绘制） */}
        {!palette.floorTextureUrl && (
          <g pointerEvents="none" filter="url(#palace-painterly-grain)">
            <polygon
              points={polyStr(rugPts)}
              fill={palette.rugMain}
              stroke={isCuphead ? '#3b261a' : palette.rugBorder}
              strokeWidth={isCuphead ? '2.6' : '2.4'}
              opacity="0.93"
            />
            <polygon
              points={polyStr(rugInnerPts)}
              fill={palette.rugInner}
              stroke={palette.rugBorder}
              strokeWidth={isCuphead ? '1.8' : '1.1'}
              strokeDasharray="4 3"
              opacity="0.86"
            />
            <polygon
              points={polyStr(rugCenterPts)}
              fill="none"
              stroke={palette.rugBorder}
              strokeWidth="1.2"
              opacity="0.68"
            />
            <circle
              cx={floorPt(5, 5)[0]}
              cy={floorPt(5, 5)[1]}
              r="6.8"
              fill={isCuphead ? '#f7d688' : 'none'}
              stroke={isCuphead ? '#3b261a' : palette.rugBorder}
              strokeWidth="1.3"
              opacity="0.78"
            />
          </g>
        )}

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
          {(palette.windowEffect === 'sunbeams' || palette.windowEffect === 'cuphead') && (
            <>
              <polygon
                points={polyStr([floorPt(1.2, 2.5), floorPt(2.9, 2.5), floorPt(2.9, 4.1), floorPt(1.2, 4.1)])}
                fill="#fff5cf"
                opacity="0.2"
              />
              <polygon
                points={polyStr([floorPt(1.2, 4.4), floorPt(2.9, 4.4), floorPt(2.9, 6.0), floorPt(1.2, 6.0)])}
                fill="#fff5cf"
                opacity="0.16"
              />
            </>
          )}
        </g>

        {litLampCount > 0 && (
          <polygon
            points={polyStr([topCorner, rightCorner, bottomCorner, leftCorner])}
            fill="rgba(246, 198, 112, 0.07)"
            pointerEvents="none"
          />
        )}

        {/* 拖拽或挪位模式下：给贴墙挂画画出“墙画→地板占位格”的垂直虚线，一眼看清哪些墙脚格已被挂画占用 */}
        {showPlacementGrid && (
          <g pointerEvents="none">
            {items
              .filter((it) => it.item_type === 'frame' && detectWallPlacement(it.grid_x, it.grid_y) !== 'floor')
              .map((fr) => {
                const pt = isoToScreen(fr.grid_x, fr.grid_y)
                const wallSide = detectWallPlacement(fr.grid_x, fr.grid_y)
                const dx = wallSide === 'right-wall' ? 15 : -15
                return (
                  <g key={`plumb-${fr.id}`}>
                    <line
                      x1={pt.x + dx}
                      y1={pt.y - 52}
                      x2={pt.x}
                      y2={pt.y}
                      stroke="#f87171"
                      strokeWidth="1.4"
                      strokeDasharray="3 3"
                      opacity="0.82"
                    />
                    <circle cx={pt.x} cy={pt.y} r="3.2" fill="#f87171" />
                  </g>
                )
              })}
          </g>
        )}

        {/* 画家算法排序渲染：后排家具（拖拽或挪位模式下穿透点击，避免高大书架挡住后排空位！） */}
        <g style={{ pointerEvents: showPlacementGrid ? 'none' : 'auto' }}>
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
        </g>

        {/* 入驻书房的学伴 3D 悬浮半透明闪光金边相框卡片 */}
        {standeeTile && companion && (() => {
          const pos = isoToScreen(standeeTile.gx, standeeTile.gy)
          const bubbleText = companion.greeting
          const bubbleW = Math.max(96, Math.min(180, bubbleText.length * 10.2 + 24))
          const nameFontSize = companion.name.length > 5 ? 5.0 : companion.name.length > 4 ? 5.5 : 6.1
          // 与正面圆角完全同心的轻薄半透明琉璃 3D 挤出层
          const extrudeSteps = [
            { dx: 2.4, dy: 2.2, fill: 'rgba(128, 84, 30, 0.34)', stroke: 'rgba(255, 224, 152, 0.32)', sw: 0.55 },
            { dx: 1.8, dy: 1.65, fill: 'rgba(176, 124, 52, 0.24)', stroke: 'none', sw: 0 },
            { dx: 1.2, dy: 1.1, fill: 'url(#palace-card-edge-grad)', stroke: 'none', sw: 0 },
            { dx: 0.6, dy: 0.55, fill: 'rgba(255, 232, 174, 0.28)', stroke: 'none', sw: 0 },
          ]
          // 边框四角与高光处的错峰呼吸闪光星芒
          const sparkles: { x: number; y: number; r: number; delay: string }[] = [
            { x: -27.2, y: -85.2, r: 3.1, delay: '0s' },
            { x: 27.6, y: -79.4, r: 2.5, delay: '1.1s' },
            { x: 26.8, y: -13.2, r: 3.0, delay: '2.2s' },
            { x: -26.8, y: -15.6, r: 2.3, delay: '3.1s' },
          ]
          return (
            <g transform={`translate(${pos.x}, ${pos.y})`} pointerEvents="none">
              {/* 地面羽化悬浮投影 + 暖金星环（随悬浮呼吸同步缩扩） */}
              <g className="palace-card-shadow">
                <ellipse cx="1.5" cy="4.2" rx="26" ry="10.8" fill="url(#palace-card-ground-shadow)" />
                <ellipse
                  cx="0"
                  cy="3.6"
                  rx="25"
                  ry="10"
                  fill="none"
                  stroke="rgba(255, 224, 148, 0.48)"
                  strokeWidth="0.9"
                  strokeDasharray="2.6 2.8"
                />
              </g>

              {/* 悬浮 3D 半透明闪光金边相框主体 */}
              <g className="palace-card-float">
                {/* 1. 轻薄圆润的半透明琉璃 3D 厚度层 */}
                {extrudeSteps.map((s, idx) => (
                  <rect
                    key={idx}
                    x={-30.1 + s.dx}
                    y={-88.1 + s.dy}
                    width="60.2"
                    height="78.2"
                    rx="8.6"
                    fill={s.fill}
                    stroke={s.stroke}
                    strokeWidth={s.sw}
                  />
                ))}

                {/* 2. 多层零滤镜柔光外辉（无模糊画心开销，营造闪光金边光晕） */}
                <rect
                  x="-29.5"
                  y="-87.5"
                  width="59"
                  height="77"
                  rx="8.2"
                  fill="none"
                  stroke="rgba(255, 224, 138, 0.22)"
                  strokeWidth="4.6"
                  className="palace-card-glow-ring"
                />
                <rect
                  x="-29.3"
                  y="-87.3"
                  width="58.6"
                  height="76.6"
                  rx="8.0"
                  fill="none"
                  stroke="rgba(255, 238, 184, 0.42)"
                  strokeWidth="2.4"
                  className="palace-card-glow-ring"
                />

                {/* 3. 半透明水晶琥珀底框 + 闪烁流金主边框 */}
                <rect
                  x="-29"
                  y="-87"
                  width="58"
                  height="76"
                  rx="7.5"
                  fill="url(#palace-card-glass-body)"
                  stroke="url(#palace-card-gold-frame)"
                  strokeWidth="1.9"
                />
                {/* 亮色房间防融合极细琥珀外轮廓 + 内侧暖白折射高光 */}
                <rect
                  x="-30"
                  y="-88"
                  width="60"
                  height="78"
                  rx="8.5"
                  fill="none"
                  stroke="rgba(148, 96, 30, 0.42)"
                  strokeWidth="0.55"
                />
                <rect
                  x="-27.8"
                  y="-85.8"
                  width="55.6"
                  height="73.6"
                  rx="6.5"
                  fill="none"
                  stroke="rgba(255, 248, 226, 0.55)"
                  strokeWidth="0.65"
                />

                {/* 4. 半透明琉璃内凹画心框 */}
                <rect
                  x="-25.2"
                  y="-83.2"
                  width="50.4"
                  height="60.8"
                  rx="5.4"
                  fill="rgba(34, 22, 12, 0.34)"
                  stroke="rgba(255, 232, 174, 0.62)"
                  strokeWidth="0.75"
                />

                {/* 5. 高清聚焦胸像画心 */}
                <image
                  href={companion.portrait}
                  x="-24.2"
                  y="-82.2"
                  width="48.4"
                  height="58.8"
                  preserveAspectRatio="xMidYMin slice"
                  clipPath="url(#palace-standee-clip)"
                />

                {/* 6. 画心柔和玻璃反光与细腻亮金内沿 */}
                <g clipPath="url(#palace-standee-clip)">
                  <polygon points="-26,-85 2,-85 -16,-20 -28,-20" fill="url(#palace-card-glass-sheen)" />
                  <polygon points="8,-85 15,-85 -4,-20 -11,-20" fill="rgba(255,255,255,0.09)" />
                </g>
                <rect
                  x="-24.2"
                  y="-82.2"
                  width="48.4"
                  height="58.8"
                  rx="4.6"
                  fill="none"
                  stroke="rgba(255, 244, 212, 0.68)"
                  strokeWidth="0.7"
                />

                {/* 7. 周期性斜向流光扫掠（仅裁切在卡片范围内，一闪而过的高级金边光泽） */}
                <g clipPath="url(#palace-card-outer-clip)" opacity="0.45">
                  <g className="palace-card-shimmer">
                    <rect
                      x="-65"
                      y="-108"
                      width="24"
                      height="130"
                      transform="rotate(24 0 -49)"
                      fill="url(#palace-card-shimmer-band)"
                    />
                  </g>
                </g>

                {/* 8. 半透明黑金琉璃底部铭牌（带矢量小星芒） */}
                <rect
                  x="-21.4"
                  y="-20.6"
                  width="42.8"
                  height="8.2"
                  rx="4.1"
                  fill="rgba(28, 19, 12, 0.62)"
                  stroke="rgba(255, 224, 152, 0.72)"
                  strokeWidth="0.7"
                />
                <path
                  d="M -16.8,-18.3 L -16.2,-17.1 L -15.0,-16.5 L -16.2,-15.9 L -16.8,-14.7 L -17.4,-15.9 L -18.6,-16.5 L -17.4,-17.1 Z"
                  fill="#ffe8ad"
                />
                <path
                  d="M 16.8,-18.3 L 17.4,-17.1 L 18.6,-16.5 L 17.4,-15.9 L 16.8,-14.7 L 16.2,-15.9 L 15.0,-16.5 L 16.2,-17.1 Z"
                  fill="#ffe8ad"
                />
                <text
                  x="0"
                  y="-14.5"
                  textAnchor="middle"
                  fill="#fff4d6"
                  fontSize={nameFontSize}
                  fontWeight="700"
                  letterSpacing="0.5"
                >
                  {companion.name}
                </text>

                {/* 9. 闪光金边四角呼吸星芒（错峰眨眼闪烁） */}
                {sparkles.map((sp, idx) => (
                  <g
                    key={idx}
                    transform={`translate(${sp.x}, ${sp.y})`}
                  >
                    <path
                      className="palace-card-sparkle"
                      style={{ animationDelay: sp.delay }}
                      d={`M 0,${-sp.r} L ${sp.r * 0.28},${-sp.r * 0.28} L ${sp.r},0 L ${sp.r * 0.28},${sp.r * 0.28} L 0,${sp.r} L ${-sp.r * 0.28},${sp.r * 0.28} L ${-sp.r},0 L ${-sp.r * 0.28},${-sp.r * 0.28} Z`}
                      fill="#fff9e2"
                      stroke="rgba(255, 214, 118, 0.75)"
                      strokeWidth="0.35"
                    />
                  </g>
                ))}

                {/* 10. 卡片上方半透明琉璃问候气泡 */}
                <g transform="translate(0, -99)">
                  <rect
                    x={-bubbleW / 2}
                    y="-12"
                    width={bubbleW}
                    height="18"
                    rx="9"
                    fill="rgba(24, 22, 32, 0.72)"
                    stroke="rgba(255, 224, 150, 0.62)"
                    strokeWidth="0.9"
                  />
                  <polygon points="-3,6 3,6 0,9.5" fill="rgba(24, 22, 32, 0.72)" />
                  <text x="0" y="0" textAnchor="middle" fill="#fff6e6" fontSize="9" fontWeight="600">
                    {bubbleText}
                  </text>
                </g>
              </g>
            </g>
          )
        })()}

        {/* 画家算法排序渲染：前排家具 */}
        <g style={{ pointerEvents: showPlacementGrid ? 'none' : 'auto' }}>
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
        </g>

        {/* 实时拖拽半透明预览精灵 + 落点引导虚线（贴墙会自动实时旋转朝向！） */}
        {dragState?.moved && dragState.targetTile && !dragConflict && (() => {
          const fromPt = isoToScreen(dragState.item.grid_x, dragState.item.grid_y)
          const toPt = isoToScreen(dragState.targetTile.gx, dragState.targetTile.gy)
          const ghostItem: PalaceItem = {
            ...dragState.item,
            grid_x: dragState.targetTile.gx,
            grid_y: dragState.targetTile.gy,
          }
          return (
            <g pointerEvents="none">
              <line
                x1={fromPt.x}
                y1={fromPt.y}
                x2={toPt.x}
                y2={toPt.y}
                stroke="#5ec2b7"
                strokeWidth="2"
                strokeDasharray="5 4"
                opacity="0.78"
              />
              <g opacity="0.74">
                <PalaceFurnitureSprite
                  item={ghostItem}
                  selected={false}
                  onPointerDown={() => {}}
                />
              </g>
            </g>
          )
        })()}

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

      {/* 茶杯绘本屋专属：1930s 复古暖棕胶片暗角纸质滤镜 */}
      {isCuphead && <div className="palace-cuphead-vignette" />}

      {/* 窗口态右上角快捷「沉浸进入」入口 */}
      {!immersive && onToggleImmersive && (
        <button
          type="button"
          className="palace-stage-immersive-btn"
          title="全屏放大走进书房（支持滚轮缩放与自由漫游）"
          onClick={onToggleImmersive}
        >
          <Maximize2 size={13} /> 沉浸进入
        </button>
      )}

      {/* 右下角无损镜头缩放条（支持滚轮推近、放大后拖空白处漫游） */}
      <div className="palace-camera-controls">
        <button
          type="button"
          className="palace-cam-btn"
          title="拉远镜头"
          disabled={camState.zoom <= PALACE_MIN_ZOOM + 0.01}
          onClick={() => animateCameraTo(camTargetRef.current.zoom - 0.28, camTargetRef.current.panX, camTargetRef.current.panY)}
        >
          <ZoomOut size={13} />
        </button>
        <button
          type="button"
          className="palace-cam-zoom-readout"
          title="点击复位视角"
          onClick={() => animateCameraTo(immersive ? 1.38 : 1.0, 0, immersive ? 12 : 0)}
        >
          {Math.round(camState.zoom * 100)}%
        </button>
        <button
          type="button"
          className="palace-cam-btn"
          title="拉近镜头"
          disabled={camState.zoom >= PALACE_MAX_ZOOM - 0.01}
          onClick={() => animateCameraTo(camTargetRef.current.zoom + 0.28, camTargetRef.current.panX, camTargetRef.current.panY)}
        >
          <ZoomIn size={13} />
        </button>
        {(camState.zoom > 1.03 || Math.abs(camState.panX) > 2 || Math.abs(camState.panY) > 2) && (
          <button
            type="button"
            className="palace-cam-btn"
            title="全景复位"
            onClick={() => animateCameraTo(1.0, 0, 0)}
          >
            <RotateCcw size={12} />
          </button>
        )}
        {onToggleImmersive && (
          <button
            type="button"
            className="palace-cam-btn"
            title={immersive ? '退出沉浸书房 (ESC)' : '全屏沉浸入室'}
            onClick={onToggleImmersive}
          >
            {immersive ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
        )}
      </div>

      {/* 底部轻提示浮层 */}
      <div className="palace-iso-hud">
        <span>
          {browseOnly
            ? '滚轮放大推近 · 按住空白拖动环顾书房 · 双击书架翻书 · 双击台灯开关灯'
            : '滚轮可放大书房 · 点击空地放家具 · 按住家具拖拽挪位 · 双击书架翻书'}
        </span>
        {dragState?.moved && dragState.targetTile && (
          <span className={`palace-iso-drag-badge ${dragConflict ? 'conflict' : ''}`}>
            {dragConflictItem
              ? `(${dragState.targetTile.gx}, ${dragState.targetTile.gy}) 已被「${dragConflictItem.name || (dragConflictItem.item_type === 'frame' ? '墙上挂画' : dragConflictItem.item_type === 'bookshelf' ? '书架' : dragConflictItem.item_type === 'lamp' ? '落地灯' : '家具')}」占用`
              : `松手放到 (${dragState.targetTile.gx}, ${dragState.targetTile.gy})`}
          </span>
        )}
      </div>
    </div>
  )
}
