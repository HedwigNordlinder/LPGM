// The framework page is static. The example imports only its renderer and one
// selected sample; neither the gallery nor its manifest is requested.
const demo = document.getElementById('demo');
const status = document.getElementById('demo-status');
let loading;
async function loadExample() {
  if (loading) return loading;
  loading = (async () => {
    status.textContent = 'Loading interactive example…';
    try {
      const { initDemo } = await import('./demo.js?v=2');
      const result = await initDemo();
      if (result?.ready === false) throw result.error || new Error('Example unavailable');
    } catch (error) {
      status.hidden = false;
      status.dataset.error = 'true';
      status.textContent = 'Interactive view unavailable. The selected paths are shown below; open the original visualization to explore.';
      console.warn('LPGM example could not initialize:', error);
    }
  })();
  return loading;
}
if ('IntersectionObserver' in window) {
  const observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) { observer.disconnect(); loadExample(); }
  }, { rootMargin: '240px 0px' });
  observer.observe(demo);
} else { loadExample(); }
