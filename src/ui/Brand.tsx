export function BrandMark({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 44 44" fill="none" aria-hidden="true" className="brand-mark">
      <rect x="1.5" y="1.5" width="41" height="41" rx="13" fill="#0a1830" stroke="rgba(248,231,198,0.22)" strokeWidth="1.5" />
      <path d="M12 24a10 10 0 0 1 20 0Z" fill="#FFB13B" />
      <path d="M8 24h28" stroke="#0a1830" strokeWidth="3" strokeLinecap="round" />
      <path d="M12.5 29.5h5M20 29.5h4M27 29.5h4.5" stroke="#FFB13B" strokeWidth="2" strokeLinecap="round" opacity="0.8" />
      <path d="M22 26.5 16.8 38M22 26.5 27.2 38" stroke="#F8E7C6" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M22 30v2.6M22 34.6V37" stroke="#F8E7C6" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

export function Brand() {
  return (
    <span className="brand">
      <BrandMark />
      <span className="brand-word">كورنيش</span>
    </span>
  )
}
