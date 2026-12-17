// Only the Studio window holding this popup's WindowProxy reads the result.
{
  const url = new URL(location.href);
  history.replaceState(null, "", url.pathname);
  if (url.pathname === "/openrouter-callback" && !url.hash) {
    window.openRouterResult = url.search;
  }
}
