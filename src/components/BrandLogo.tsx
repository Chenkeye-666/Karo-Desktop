import noctilIconImg from '../assets/noctil-icon.png'

interface NoctilAppIconProps {
  size?: number
  glow?: boolean
}

export function NoctilAppIcon({ size = 40, glow = false }: NoctilAppIconProps) {
  return (
    <img
      src={noctilIconImg}
      alt="星栖 Noctil"
      width={size}
      height={size}
      draggable={false}
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.22),
        display: 'block',
        flexShrink: 0,
        boxShadow: glow
          ? '0 10px 28px rgba(4, 6, 14, 0.55), 0 0 22px rgba(230, 184, 115, 0.28)'
          : '0 6px 16px rgba(4, 6, 14, 0.35)',
      }}
    />
  )
}

interface NoctilVectorMarkProps {
  size?: number
}

/** 专属矢量星栖徽标（鎏金书页 × 弦月 × 四角星芒） */
export function NoctilVectorMark({ size = 32 }: NoctilVectorMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="星栖 Noctil"
    >
      <defs>
        <linearGradient id="noctilBg" x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1b243b" />
          <stop offset="100%" stopColor="#0d1220" />
        </linearGradient>
        <linearGradient id="noctilGold" x1="12" y1="14" x2="52" y2="52" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#f8e1b0" />
          <stop offset="55%" stopColor="#e6b873" />
          <stop offset="100%" stopColor="#b8853e" />
        </linearGradient>
        <linearGradient id="noctilStar" x1="32" y1="18" x2="32" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#9deae0" />
          <stop offset="52%" stopColor="#fff3d2" />
          <stop offset="100%" stopColor="#5ec2b7" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="14" fill="url(#noctilBg)" stroke="url(#noctilGold)" strokeOpacity="0.55" strokeWidth="1.4" />
      {/* Open Book */}
      <path
        d="M11 45.5L16.2 35.2C22.4 36.2 28.4 39.2 32 46.8C35.6 39.2 41.6 36.2 47.8 35.2L53 45.5C45 46.4 37.8 48.8 32 52.2C26.2 48.8 19 46.4 11 45.5Z"
        fill="#24304a"
        fillOpacity="0.6"
        stroke="url(#noctilGold)"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path d="M32 46.5V52" stroke="url(#noctilGold)" strokeWidth="1.8" strokeLinecap="round" />
      {/* Crescent Moon rising above book */}
      <path
        d="M25.2 14.5C18.6 18.2 16.4 27 20.6 33.4C24.4 39.2 32 41.4 38.6 38.4C45.2 35.4 48.2 27.6 45.2 20.8C43.8 17.8 41.6 15.6 38.8 14.5C42.8 19.6 42.4 27.2 37.4 31.6C32.4 36 25 35.2 21.4 29.8C18.6 25.4 19.8 18.8 25.2 14.5Z"
        fill="url(#noctilGold)"
        fillOpacity="0.92"
      />
      {/* Four-pointed star */}
      <path
        d="M32 18L34.3 23.7L40 26L34.3 28.3L32 34L29.7 28.3L24 26L29.7 23.7L32 18Z"
        fill="url(#noctilStar)"
      />
    </svg>
  )
}
