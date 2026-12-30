import xingyeIconImg from '../assets/xingye-icon.webp'

interface XingyeAppIconProps {
  size?: number
  glow?: boolean
}

export function XingyeAppIcon({ size = 40, glow = false }: XingyeAppIconProps) {
  return (
    <img
      src={xingyeIconImg}
      alt="星页"
      width={size}
      height={size}
      draggable={false}
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.215),
        display: 'block',
        flexShrink: 0,
        boxShadow: glow
          ? '0 10px 28px rgba(4, 6, 14, 0.45), 0 0 22px rgba(230, 184, 115, 0.28)'
          : '0 4px 12px rgba(4, 6, 14, 0.28)',
      }}
    />
  )
}
