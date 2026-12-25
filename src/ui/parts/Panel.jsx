import React, { useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { openDialog } from '../route.js';

let openModalCount = 0;

function lockBodyScroll() {
  openModalCount += 1;
  if (openModalCount === 1) {
    document.documentElement.classList.add('modal-open');
  }
}

function unlockBodyScroll() {
  openModalCount = Math.max(0, openModalCount - 1);
  if (openModalCount === 0) {
    document.documentElement.classList.remove('modal-open');
  }
}

/** `hasAddress`: it is open because of the address, so Back closes it without help. */
export default function Panel({
  open,
  onClose,
  kind = 'list',
  wide = false,
  hasAddress = false,
  labelledBy,
  id,
  children,
}) {
  const ref = useRef(null);
  const openerRef = useRef(null);
  const lockedRef = useRef(false);
  const openRef = useRef(open);
  const onCloseRef = useRef(onClose);
  const programmaticCloseRef = useRef(false);

  openRef.current = open;
  onCloseRef.current = onClose;

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return undefined;

    const handleNativeClose = () => {
      // The event comes later than the closing, and the dialog can be open again by then.
      if (programmaticCloseRef.current || dlg.open) return;
      if (lockedRef.current) {
        unlockBodyScroll();
        lockedRef.current = false;
      }
      if (openRef.current) {
        onCloseRef.current?.();
      }
    };

    dlg.addEventListener('close', handleNativeClose);
    return () => dlg.removeEventListener('close', handleNativeClose);
  }, []);

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return undefined;

    if (open) {
      if (!dlg.open) {
        openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        dlg.showModal();
        dlg.scrollTop = 0;
      }
      if (!lockedRef.current) {
        lockBodyScroll();
        lockedRef.current = true;
      }
    } else {
      if (dlg.open) {
        programmaticCloseRef.current = true;
        try {
          dlg.close();
        } finally {
          programmaticCloseRef.current = false;
        }
      }
      if (lockedRef.current) {
        unlockBodyScroll();
        lockedRef.current = false;
      }
      const prev = openerRef.current;
      openerRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus({ preventScroll: true });
      }
    }

    return undefined;
  }, [open]);

  // Back does what Escape does.
  useEffect(() => {
    if (!open || hasAddress) return undefined;
    return openDialog(() => flushSync(() => onCloseRef.current?.()));
  }, [open, hasAddress]);

  useEffect(() => {
    const dlg = ref.current;
    return () => {
      if (dlg && dlg.open) {
        programmaticCloseRef.current = true;
        try {
          dlg.close();
        } finally {
          programmaticCloseRef.current = false;
        }
      }
      if (lockedRef.current) {
        unlockBodyScroll();
        lockedRef.current = false;
      }
      const prev = openerRef.current;
      openerRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus({ preventScroll: true });
      }
    };
  }, []);

  const handleCancel = (event) => {
    event.preventDefault();
    onClose?.();
  };

  const handleClick = (event) => {
    const dlg = ref.current;
    if (!dlg || event.target !== dlg) return;
    const rect = dlg.getBoundingClientRect();
    if (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    ) {
      onClose?.();
    }
  };

  const dialogId = id || (kind === 'drawer' ? 'dlg' : 'tp');
  const className = kind === 'list' && wide ? 'wide' : undefined;

  return (
    <dialog
      ref={ref}
      id={dialogId}
      className={className}
      aria-labelledby={labelledBy}
      onCancel={handleCancel}
      onClick={handleClick}
    >
      {open ? children : null}
    </dialog>
  );
}
