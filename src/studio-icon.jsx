import React from 'react';

// The chosen "double bookmark" artwork: one outlined bookmark behind one solid
// bookmark, in near-black ink on warm white. Kept in one component so the
// sidebar, editor toolbar and library header share the exact same mark.
// `icon.svg` carries the same artwork for DSH/plugin listings.
export default function StudioIcon({ size = 24, className = '' }) {
  const px = Number(size) || 24;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 512 512"
      width={px}
      height={px}
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <rect width="512" height="512" rx="114" fill="#F5F3EF" />
      <g transform="translate(-1 69) scale(.74)">
        <path
          d="M170 66H342Q366 66 366 90V442L256 370L146 442V90Q146 66 170 66Z"
          fill="none"
          stroke="#242C2A"
          strokeWidth="18"
          strokeLinejoin="round"
        />
      </g>
      <g transform="translate(141 29) scale(.74)">
        <path
          d="M170 66H342Q366 66 366 90V442L256 370L146 442V90Q146 66 170 66Z"
          fill="#242C2A"
        />
      </g>
    </svg>
  );
}
