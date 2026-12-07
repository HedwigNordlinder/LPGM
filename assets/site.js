// The general framework page is static. Each visualization loads only as its
// own box approaches the viewport; both use fragment/sample_000003 exclusively.
let modulePromise;
const viewer = () => modulePromise ||= import('./demo.js?v=3');

for (const [prefix, initialize] of [
  ['conditional', 'initConditionalDemo'],
  ['inference', 'initInferenceDemo'],
]) {
  const box = document.getElementById(`${prefix}-demo`);
  const status = document.getElementById(`${prefix}-status`);
  let loading;
  function load() {
    if (loading) return loading;
    loading = (async () => {
      status.hidden = false;
      status.textContent = 'Loading interactive paths…';
      try {
        const module = await viewer();
        const result = await module[initialize]();
        if (result?.ready === false) throw result.error || new Error('Example unavailable');
      } catch (error) {
        status.hidden = false;
        status.dataset.error = 'true';
        status.textContent = 'Interactive view unavailable. The images show sample 3 at t = 0.65.';
        console.warn(`LPGM ${prefix} view could not initialize:`, error);
      }
    })();
    return loading;
  }
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        load();
      }
    }, { rootMargin: '240px 0px' });
    observer.observe(box);
  } else {
    load();
  }
}
