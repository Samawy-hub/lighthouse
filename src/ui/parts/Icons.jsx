import React from 'react';

export function WarnIcon({ className = 'ic' }) {
  return (
    <svg aria-hidden="true" className={className} viewBox="0 0 20 20">
      <path d="M10 3 2.5 16.5h15zM10 8.5v3.5M10 14.3v.1" />
    </svg>
  );
}

export function SendIcon({ className = 'ic' }) {
  return (
    <svg aria-hidden="true" className={className} viewBox="0 0 20 20">
      <path d="M17 3 9 11M17 3l-5 14-3-6-6-3z" />
    </svg>
  );
}

export function TickIcon({ className = 'ic' }) {
  return (
    <svg aria-hidden="true" className={className} viewBox="0 0 20 20">
      <path d="m4 10.5 4 4 8-9" />
    </svg>
  );
}

export function ExtIcon({ className = 'ic' }) {
  return (
    <svg aria-hidden="true" className={className} viewBox="0 0 20 20">
      <path d="M8 5H4.5v10.5H15V12M11 4h5v5M16 4l-7 7" />
    </svg>
  );
}

export function ChevIcon({ className = 'ic' }) {
  return (
    <svg aria-hidden="true" className={className} viewBox="0 0 20 20">
      <path d="m8 5 5 5-5 5" />
    </svg>
  );
}

export function CalIcon({ className = 'ic' }) {
  return (
    <svg aria-hidden="true" className={className} viewBox="0 0 20 20">
      <path d="M3.5 5.5h13v11h-13zM3.5 9h13M7 3.5v3M13 3.5v3" />
    </svg>
  );
}

export function FindIcon({ className = 'ic' }) {
  return (
    <svg aria-hidden="true" className={className} viewBox="0 0 20 20">
      <circle cx="9" cy="9" r="5.5" />
      <path d="m13.5 13.5 3.5 3.5" />
    </svg>
  );
}

export function FlagIcon({ className = 'ic' }) {
  return (
    <svg aria-hidden="true" className={className} viewBox="0 0 20 20">
      <path fill="currentColor" d="M5 11.5V3.5h10l-2.5 4 2.5 4z" />
      <path d="M5 17V3.5" />
    </svg>
  );
}
