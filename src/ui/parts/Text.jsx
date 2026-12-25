import React from 'react';
import { safeText, getTextFontStyle } from '../../utils/typography.js';

const ARABIC_RUN_RE = /([\u0600-\u06FF]+(?:\s+[\u0600-\u06FF]+)*)/g;

export default function Text({ as: Tag = 'span', text, children, className, style, ...rest }) {
  const value = safeText(text !== undefined ? text : children);
  const parts = value.split(ARABIC_RUN_RE);

  return (
    <Tag dir="auto" className={className} style={{ ...getTextFontStyle(value), ...style }} {...rest}>
      {parts.map((part, i) =>
        part && i % 2 === 1 ? (
          <span key={i} lang="ar">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </Tag>
  );
}
