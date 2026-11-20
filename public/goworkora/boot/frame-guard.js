// GitHub Pages cannot send frame-ancestors/X-Frame-Options, so refuse to
// render inside another site's frame (clickjacking protection).
if (window.top !== window.self) {
  document.documentElement.style.display = "none";
  try { window.top.location = window.self.location.href; } catch { /* sandboxed frame */ }
}
