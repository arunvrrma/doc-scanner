// While an overlay is open (the busy screen, the corner editor, the camera), the page behind it
// is inert: no focus, no clicks and nothing read by screen readers. Each overlay covers it under
// its own name, so one closing doesn't uncover the page while another is still open.
// `inert`: Chrome and Edge 102, Safari 15.5; older browsers ignore it.
const covers = new Set();

export function cover(name, on) {
  if (on) covers.add(name); else covers.delete(name);
  for (const el of document.querySelectorAll('body > header, body > main')) el.inert = covers.size > 0;
}
