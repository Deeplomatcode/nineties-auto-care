// The "Verified by <workshop>" stamp (service-passport task 12). Real text, drawn with CSS and an
// inline SVG; there is no image file. The press-in motion is one CSS animation (passport.css) that
// reads --stamp-index, so each stamp lands a little after the one before it.
import type { CSSProperties } from 'react'
export const VERIFIED_FALLBACK = 'the workshop'
export default function VerifiedStamp({ workshopName, index }: { workshopName: string; index: number }) {
  const name = workshopName.trim() || VERIFIED_FALLBACK
  const style = { '--stamp-index': index } as CSSProperties
  return (
    <span className="passport-stamp" style={style}>
      <svg className="passport-stamp__mark" aria-hidden="true" focusable="false" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="10" />
        <path d="m8 12 3 3 5-6" />
      </svg>
      <span className="passport-stamp__text">{`Verified by ${name}`}</span>
    </span>
  )
}
