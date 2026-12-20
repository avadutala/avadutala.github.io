if ("serviceWorker" in navigator && location.protocol === "https:") {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js", {scope:"./",updateViaCache:"none"}).catch(() => {
      console.warn("App shell is not available offline. Online import is still supported.");
    });
  });
}
