import tmLogo from '../assets/trademark-badge.webp'

export default function TrademarkLogo({ size = 'md' }) {
  const width = { sm: 140, md: 220, lg: 320, xl: 440 }[size] || 220
  return <img src={tmLogo} width={width} height={Math.round(width * 1230 / 2048)}
    className="mx-auto h-auto max-w-full" alt="Trademark Car Wash – Powered by Strickland Brothers" />
}
