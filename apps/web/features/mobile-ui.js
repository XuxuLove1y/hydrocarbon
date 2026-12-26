// Mobile UX guard: no pinch zoom, no double-tap zoom, stable layout while the keyboard opens.
(() => {
  const style = document.createElement("style");
  style.textContent = "html,body{overscroll-behavior:none;-webkit-text-size-adjust:100%;text-size-adjust:100%;touch-action:pan-x pan-y;} @media (max-width:1000px){input,textarea,select{font-size:16px!important;}}";
  document.head.appendChild(style);

  const prevent = (event) => event.preventDefault();
  document.addEventListener("gesturestart", prevent, { passive: false });
  document.addEventListener("gesturechange", prevent, { passive: false });
  document.addEventListener("touchmove", (event) => {
    if (event.touches.length > 1) event.preventDefault();
  }, { passive: false });

  // Keep the page itself from auto-scrolling when an input receives focus.
  document.addEventListener("focusin", (event) => {
    if (!event.target?.matches?.("input, textarea, select")) return;
    const x = window.scrollX;
    const y = window.scrollY;
    requestAnimationFrame(() => {
      if (window.scrollX !== x || window.scrollY !== y) window.scrollTo(x, y);
    });
  });
})();
