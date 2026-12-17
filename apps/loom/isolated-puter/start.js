import { listen } from "./bridge.js";

// Configure independently on the isolated host after review.
const policy = { studio: "", bridge: "", reviewed: false };
const button = document.querySelector("button");
const status = document.querySelector("[role=status]");

listen(window, policy, async () => {
  await new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.onload = resolve;
    script.onerror = reject;
    script.src = "https://js.puter.com/v2/";
    document.head.append(script);
  });
  status.textContent = "Continue with your own Puter account.";
  button.disabled = false;
  await new Promise((resolve, reject) => {
    button.onclick = async () => {
      button.disabled = true;
      try {
        if (!window.puter.auth.isSignedIn()) await window.puter.auth.signIn();
        if (!window.puter.auth.isSignedIn()) throw Error();
        resolve();
      } catch {
        reject(Error());
      }
    };
  });
  status.textContent = "Connected. Return to Loom and leave this window open.";
  return window.puter;
});
