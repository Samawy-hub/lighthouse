/**
 * Safari doesn't give the focus to a button or a link that is clicked, so a window could not give it back when it closes.
 * This does what the other browsers do by themselves.
 */
export function focusPressed(event) {
  const pressed = event.target.closest?.('button, a[href]');
  if (pressed && document.activeElement !== pressed) pressed.focus({ preventScroll: true });
}
