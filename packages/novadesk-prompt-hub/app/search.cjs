// Search, filtering and ordering, shared by the page and the tests. It
// knows nothing about the DOM: a prompt, its category name and the
// filters in, a sorted list out.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.PromptSearch = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  function terms(query) {
    return String(query || "")
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
  }

  function haystack(prompt, categoryName) {
    const tags = Array.isArray(prompt.tags) ? prompt.tags : [];
    return [prompt.title || "", prompt.body || "", categoryName || "", ...tags]
      .join("\n")
      .toLowerCase();
  }

  function matches(prompt, categoryName, words) {
    if (!words.length) return true;
    const text = haystack(prompt, categoryName);
    return words.every((word) => text.includes(word));
  }

  function compare(a, b) {
    const updatedA = a.updatedAt || "";
    const updatedB = b.updatedAt || "";
    if (updatedA !== updatedB) return updatedA < updatedB ? 1 : -1;
    const createdA = a.createdAt || "";
    const createdB = b.createdAt || "";
    if (createdA !== createdB) return createdA < createdB ? 1 : -1;
    const idA = String(a.id || "");
    const idB = String(b.id || "");
    if (idA === idB) return 0;
    return idA < idB ? -1 : 1;
  }

  function sortPrompts(prompts) {
    return [...prompts].sort(compare);
  }

  // filters: { query, categoryId: null | false | id, tag: null | tag,
  // tags?: string[], favoriteOnly: boolean }. null means "all"; false means
  // "uncategorized"; a tag or category id may itself be named "all" or "none".
  function filterPrompts(prompts, categories, filters = {}) {
    const words = terms(filters.query);
    const categoryNames = new Map((categories || []).map((category) => [category.id, category.name]));
    const categoryId = filters.categoryId ?? null;
    const tag = filters.tag ?? null;
    const tags = Array.isArray(filters.tags)
      ? filters.tags.filter((entry) => typeof entry === "string" && entry)
      : null;
    const favoriteOnly = filters.favoriteOnly === true;

    const out = [];
    for (const prompt of prompts || []) {
      if (favoriteOnly && prompt.favorite !== true) continue;
      if (categoryId === false) {
        if (prompt.categoryId) continue;
      } else if (categoryId !== null && prompt.categoryId !== categoryId) {
        continue;
      }
      const promptTags = Array.isArray(prompt.tags) ? prompt.tags : [];
      if (tag !== null && !promptTags.includes(tag)) continue;
      if (tags && tags.length && !tags.every((required) => promptTags.includes(required))) continue;
      if (!matches(prompt, categoryNames.get(prompt.categoryId) || "", words)) continue;
      out.push(prompt);
    }
    return sortPrompts(out);
  }

  // A display-only preview: whitespace is collapsed, the stored body is
  // untouched.
  function snippet(body, length = 140) {
    const text = String(body || "").replace(/\s+/g, " ").trim();
    return text.length > length ? text.slice(0, length) + "…" : text;
  }

  function tagCounts(prompts) {
    const counts = new Map();
    for (const prompt of prompts || []) {
      for (const tag of prompt.tags || []) {
        counts.set(tag, (counts.get(tag) || 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      .map(([tag, count]) => ({ tag, count }));
  }

  return { terms, sortPrompts, filterPrompts, snippet, tagCounts };
});
