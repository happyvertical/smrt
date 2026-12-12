(() => {
  const state = /*__SMRT_NATIVE_APPEARANCE__*/ null;
  if (
    window.top !== window ||
    location.protocol !== state.protocol ||
    location.origin !== state.origin
  )
    return;
  const apply = () => {
    const root = document.documentElement;
    if (!root) return;
    if (state.material) root.setAttribute('data-window-material', state.material);
    else root.removeAttribute('data-window-material');
    root.toggleAttribute('data-os-reduced-transparency', state.reduced);
    for (const [name, value] of [
      ['--smrt-os-accent', state.accent],
      ['--smrt-os-accent-text', state.text],
    ]) {
      if (value) root.style.setProperty(name, value);
      else root.style.removeProperty(name);
    }
  };
  if (document.documentElement) apply();
  else document.addEventListener('DOMContentLoaded', apply, { once: true });
})();
