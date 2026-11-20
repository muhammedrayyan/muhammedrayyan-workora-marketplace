// Apply the saved theme before first paint so pages never flash the wrong colours.
(() => {
  let theme = "dark";
  try { if (localStorage.getItem("goworkora.theme") === "light") theme = "light"; } catch { /* storage unavailable */ }
  document.documentElement.dataset.theme = theme;
})();
