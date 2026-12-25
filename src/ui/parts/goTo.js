/** Brings a box of the screen to the top and gives its heading the focus. */
export function goTo(id) {
  const box = document.getElementById(id);
  if (!box) return;
  box.scrollIntoView({ block: 'start' });
  box.querySelector('h2')?.focus({ preventScroll: true });
}
