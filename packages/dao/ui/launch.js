(async () => {
  try {
    await window.novadesk.ready;
    const service = novadesk.service || `http://127.0.0.1:${(await novadesk.options.get()).settingsPort || 38418}/`;
    const target = new URL(service, location.href);
    const params = new URLSearchParams();
    if (novadesk.theme) params.set('theme', JSON.stringify(novadesk.theme));
    if (novadesk.visible === false) params.set('visible', 'false');
    target.hash = params;
    location.replace(target.href);
  } catch (error) { document.getElementById('status').textContent = error.message; }
})();
