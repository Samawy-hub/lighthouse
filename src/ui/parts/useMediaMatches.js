import { useEffect, useState } from 'react';

export const PHONE = '(max-width: 640px)';
export const NARROW = '(max-width: 1080px)';

/** Whether the screen fits the media query now, and again whenever that changes. */
export function useMediaMatches(query) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const update = () => setMatches(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, [query]);
  return matches;
}
