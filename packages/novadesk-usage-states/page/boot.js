// The frame goes to the page's own service (where.js says where), which
// draws the table: the window's language and theme go along in the address.
(async () => {
  const { url, words } = await UsageStatesBoot.where(window.novadesk, location.href, navigator.language);
  document.title = words.title;
  document.getElementById("title").textContent = words.title;
  document.getElementById("say").textContent = words.say;
  document.getElementById("hint").textContent = words.hint;
  location.replace(url);
  setTimeout(() => { document.getElementById("hint").hidden = false; }, 4000);
})();
