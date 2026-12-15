// Use the same theme preference as Blockworked. Keep canary writes host-local.
const root = document.documentElement;
const preference = document.cookie.match(/(?:^|; )bw-theme=(light|dark)/);
root.dataset.theme =
  preference?.[1] ?? (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
document.addEventListener("click", (event) => {
  if (event.target.closest(".theme-toggle")) {
    const theme = root.dataset.theme === "light" ? "dark" : "light";
    root.dataset.theme = theme;
    document.cookie = "bw-theme=" + theme + "; path=/; max-age=31536000; samesite=lax";
  }
  const account = document.querySelector(".account[open]");
  if (account && !account.contains(event.target)) account.open = false;
});
document.addEventListener("keydown", (event) => {
  const account = document.querySelector(".account[open]");
  if (account && event.key === "Escape") {
    account.open = false;
    account.querySelector("summary").focus();
  }
});
