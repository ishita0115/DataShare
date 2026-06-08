export default function Logo({ size = 36 }: { size?: number }) {
  return (
    <svg
      className="logo-icon"
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      {/* Stacked layers */}
      <ellipse cx="24" cy="34" rx="14" ry="5" fill="#e55a1c" opacity="0.9" />
      <ellipse cx="24" cy="30" rx="14" ry="5" fill="#f5a623" opacity="0.9" />
      <ellipse cx="24" cy="26" rx="14" ry="5" fill="#7ed321" opacity="0.9" />
      <ellipse cx="24" cy="22" rx="14" ry="5" fill="#22c87a" />

      {/* Top shiny layer */}
      <ellipse cx="24" cy="18" rx="14" ry="5" fill="url(#topLayer)" />

      {/* Circular arrow ring */}
      <path
        d="M8 24 A16 16 0 1 1 40 24"
        stroke="url(#ringGrad)"
        strokeWidth="3"
        strokeLinecap="round"
        fill="none"
      />
      {/* Arrowhead */}
      <polygon
        points="40,18 44,24 36,25"
        fill="#22d3a5"
      />

      <defs>
        <linearGradient id="topLayer" x1="10" y1="18" x2="38" y2="18" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4ade80" />
          <stop offset="100%" stopColor="#22d3a5" />
        </linearGradient>
        <linearGradient id="ringGrad" x1="8" y1="24" x2="40" y2="24" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#3b9eff" />
          <stop offset="100%" stopColor="#22d3a5" />
        </linearGradient>
      </defs>
    </svg>
  );
}
