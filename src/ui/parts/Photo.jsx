import React, { useEffect, useState } from 'react';
import { initialsOf } from './format.js';

export function Photo({ person, size = 30, own = false, style }) {
  const src = person?.photo || '';
  const name = person?.name || '';
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const inlineStyle = { '--z': `${size}px`, ...style };

  if (src && !failed) {
    return (
      <img
        className="ph"
        src={src}
        alt={own ? name : ''}
        aria-hidden={own ? undefined : 'true'}
        title={name}
        style={inlineStyle}
        onError={() => setFailed(true)}
      />
    );
  }

  return (
    <span
      className="ph ph-in"
      role={own ? 'img' : undefined}
      aria-label={own ? name : undefined}
      aria-hidden={own ? undefined : 'true'}
      title={name}
      style={inlineStyle}
    >
      {initialsOf(name)}
    </span>
  );
}

export function PhotoStack({ people, size = 30, own = false }) {
  if (!Array.isArray(people) || people.length === 0) return null;
  return (
    <span className="stk">
      {people.map((p, i) => (
        <Photo key={p.id || p.name || i} person={p} size={size} own={own} style={{ zIndex: 9 - i }} />
      ))}
    </span>
  );
}

export default Photo;
