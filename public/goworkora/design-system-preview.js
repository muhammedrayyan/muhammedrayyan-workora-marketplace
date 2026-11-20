const status = document.querySelector("[data-demo-status]");
let statusTimer;
const announce = (message) => {
  window.clearTimeout(statusTimer);
  status.textContent = message;
  status.dataset.visible = "true";
  statusTimer = window.setTimeout(() => {
    status.dataset.visible = "false";
  }, 1800);
};
document.querySelectorAll("[data-demo-action]").forEach((button) => {
  button.addEventListener("click", () => announce(button.dataset.demoAction));
});
document.querySelector("[data-demo-form]").addEventListener("submit", (event) => {
  event.preventDefault();
  announce("Visual form state confirmed; no authentication request was sent.");
});
