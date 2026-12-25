import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import Text from '../parts/Text.jsx';
import { toastPlace } from '../parts/Toast.jsx';

const SHOWN_MS = 8000;

/** Leaves by itself, but not under the pointer or while it has the focus. */
export default function RemovedToast({ name, onUndo, onClose, onTimeUp }) {
  const [isOver, setOver] = useState(false);
  const [hasFocus, setHasFocus] = useState(false);
  const isHeld = isOver || hasFocus;

  useEffect(() => {
    if (isHeld) return undefined;
    const timer = setTimeout(onTimeUp, SHOWN_MS);
    return () => clearTimeout(timer);
  }, [isHeld]);

  return createPortal(
    <div
      id="pp-toast"
      onPointerEnter={() => setOver(true)}
      onPointerLeave={() => setOver(false)}
      onFocus={() => setHasFocus(true)}
      onBlur={(event) => setHasFocus(event.currentTarget.contains(event.relatedTarget))}
    >
      <div>
        <b>
          Removed <Text text={name} />
        </b>
        <p>Hidden from every screen. Numbers are kept.</p>
      </div>
      <button type="button" onClick={onUndo}>
        Undo
      </button>
      <button type="button" onClick={onClose}>
        Close
      </button>
    </div>,
    toastPlace,
  );
}
