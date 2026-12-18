// Mailvalet's mark, matching public/icon.svg across the landing page and Worker pages.
export function Mark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#173fbe" />
      <g fill="none" stroke="#fff" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
        <rect x="5.5" y="8" width="21" height="16.5" rx="3.6" />
        <path d="M6.8 11.2l6.9 4.4M25.2 11.2l-6.9 4.4" />
        <circle cx="16" cy="16.6" r="2.3" />
        <path d="M16 18.9v2.4" />
      </g>
    </svg>
  )
}
