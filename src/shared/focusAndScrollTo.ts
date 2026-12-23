export function focusAndScrollTo(elementId: string) {
  const element = document.getElementById(elementId);
  if (!element) return;
  element.scrollIntoView?.({ behavior: "smooth", block: "start" });
  element.focus({ preventScroll: true });
}
