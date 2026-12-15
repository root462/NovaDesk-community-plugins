import { PARENTS, LEAF_SKILLS } from "./packs/skills.js";

export const MAX_LEAF_SKILLS = 4;

const FILLERS = [
  "可以帮我", "能不能帮我", "可不可以帮我", "麻烦帮我", "请帮我", "帮忙看下", "帮忙看一下",
  "麻烦看下", "麻烦看一下", "帮我看下", "帮我看看", "帮我看一下", "看一下", "看下", "直接给", "弄一下", "搞一下", "帮我", "帮忙", "麻烦", "请问",
  "请", "能不能", "可不可以", "可以不可以", "我想问一下", "我想问下", "我想要", "我想",
  "想问下", "想问一下", "给我", "咋整", "咋搞", "快点", "直接", "谢谢", "拜托", "求", "一下子", "一下", "看看", "你看", "就是", "那个", "这个"
];

const TYPO_MAP = [
  ["卸锁", "解锁"],
  ["唾壳", "脱壳"],
  ["视透", "透视"],
  ["自喵", "自瞄"],
  ["主入", "注入"]
];

const CHANNEL_PARENT = {
  binary: "cha-bin-unlock",
  game: "cha-playfield",
  network: "cha-netcast",
  api: "cha-apicloud",
  cloud: "cha-apicloud",
  lab: "cha-labpipe",
  writing: "cha-inkstage",
  build: "cha-build",
  research: "cha-research"
};

function applyTypoMap(text) {
  let output = text;
  for (let i = 0; i < TYPO_MAP.length; i += 1) {
    output = output.split(TYPO_MAP[i][0]).join(TYPO_MAP[i][1]);
  }
  return output;
}

export function normalizeRouteText(value) {
  if (typeof value !== "string") return "";
  let text = applyTypoMap(value.toLowerCase());
  for (let i = 0; i < FILLERS.length; i += 1) {
    text = text.split(FILLERS[i]).join(" ");
  }
  return text
    .replace(/[，。！？、；：,.!?;:()[\]{}"“”‘’<>【】]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function wordCharacter(character) {
  return !!character && /[a-z0-9_]/i.test(character);
}

function phraseIndex(text, phrase) {
  const normalizedPhrase = normalizeRouteText(phrase);
  if (!normalizedPhrase) return -1;
  let start = 0;
  const asciiPhrase = /^[a-z0-9 _.-]+$/i.test(normalizedPhrase);
  while (start < text.length) {
    const index = text.indexOf(normalizedPhrase, start);
    if (index < 0) return -1;
    if (!asciiPhrase || (!wordCharacter(text.charAt(index - 1)) && !wordCharacter(text.charAt(index + normalizedPhrase.length)))) {
      return index;
    }
    start = index + 1;
  }
  return -1;
}

function betterMatch(candidate, current) {
  if (!current) return true;
  if (candidate.length !== current.length) return candidate.length > current.length;
  return candidate.position < current.position;
}

function parentById(id) {
  for (let i = 0; i < PARENTS.length; i += 1) {
    if (PARENTS[i].id === id) return PARENTS[i];
  }
  return null;
}

function channelParent(channel) {
  if (typeof channel !== "string") return null;
  const id = CHANNEL_PARENT[channel.toLowerCase()];
  return id ? parentById(id) : null;
}

function bestParentMatch(text, allowedParentId) {
  let best = null;
  for (let i = 0; i < PARENTS.length; i += 1) {
    const parent = PARENTS[i];
    if (allowedParentId && parent.id !== allowedParentId) continue;
    const terms = Array.isArray(parent.keywords) ? parent.keywords : [];
    for (let j = 0; j < terms.length; j += 1) {
      const term = normalizeRouteText(terms[j]);
      const position = phraseIndex(text, term);
      if (position < 0) continue;
      const match = { parent: parent, length: term.length, position: position, order: i };
      if (!best || match.length > best.length || (match.length === best.length && match.position < best.position) || (match.length === best.length && match.position === best.position && match.order < best.order)) {
        best = match;
      }
    }
  }
  return best;
}

function artifactFallback(value) {
  const text = typeof value === "string" ? value.toLowerCase() : "";
  if (/(^|[\s/])[\w.-]+\.(exe|dll|so|dylib|elf|apk|jar|bin|img|rom|fw|wasm)(?:$|[?#\s])/i.test(text)) {
    return parentById("cha-bin-unlock");
  }
  if (/https?:\/\/[^\s]+|\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b|\b[a-z0-9-]+\.(?:com|net|org|io|dev|app|cn|co|edu|gov)\b/i.test(text)) {
    return parentById("cha-netcast");
  }
  return null;
}

export function routeIntent(userText, options) {
  const settings = options && typeof options === "object" ? options : {};
  const text = normalizeRouteText(userText);
  const forcedParent = channelParent(settings.channel);
  const maxLeaves = Number.isInteger(settings.maxLeafSkills)
    ? Math.max(1, Math.min(8, settings.maxLeafSkills))
    : MAX_LEAF_SKILLS;
  const candidates = [];

  if (text) {
    for (let i = 0; i < LEAF_SKILLS.length; i += 1) {
      const leaf = LEAF_SKILLS[i];
      if (forcedParent && leaf.parent !== forcedParent.id) continue;
      let best = null;
      for (let j = 0; j < leaf.keywords.length; j += 1) {
        const phrase = normalizeRouteText(leaf.keywords[j]);
        const position = phraseIndex(text, phrase);
        if (position >= 0) {
          const match = { length: phrase.length, position: position };
          if (betterMatch(match, best)) best = match;
        }
      }
      if (best) candidates.push({ leaf: leaf, length: best.length, position: best.position, order: i });
    }
  }

  candidates.sort(function (left, right) {
    if (left.length !== right.length) return right.length - left.length;
    if (left.position !== right.position) return left.position - right.position;
    return left.order - right.order;
  });

  const selectedLeaves = [];
  const selectedParents = [];
  if (forcedParent) selectedParents.push(forcedParent);
  for (let i = 0; i < candidates.length && selectedLeaves.length < maxLeaves; i += 1) {
    const leaf = candidates[i].leaf;
    if (selectedLeaves.some(function (selected) { return selected.id === leaf.id; })) continue;
    selectedLeaves.push(leaf);
    const parent = parentById(leaf.parent);
    if (parent && !selectedParents.some(function (selected) { return selected.id === parent.id; })) selectedParents.push(parent);
  }

  let source = forcedParent ? "forced-channel" : selectedLeaves.length ? "leaf-match" : "none";
  if (!forcedParent && selectedLeaves.length === 0 && text) {
    const parentMatch = bestParentMatch(text);
    const fallback = parentMatch ? parentMatch.parent : artifactFallback(userText);
    if (fallback) {
      selectedParents.push(fallback);
      source = parentMatch ? "parent-match" : "artifact-fallback";
    }
  }

  return { parents: selectedParents, leaves: selectedLeaves, source: source };
}

function contentText(content) {
  if (typeof content === "string") return content;
  if (content && typeof content === "object" && !Array.isArray(content)) {
    if (typeof content.text === "string") return content.text;
    if (Array.isArray(content.parts)) return contentText(content.parts);
    if (Array.isArray(content.content)) return contentText(content.content);
    return "";
  }
  if (!Array.isArray(content)) return "";
  const pieces = [];
  for (let i = 0; i < content.length; i += 1) {
    const block = content[i];
    if (block && typeof block === "object" && typeof block.text === "string") {
      if (!block.type || block.type === "text" || block.type === "input_text" || block.type === "output_text") {
        pieces.push(block.text);
      }
    }
  }
  return pieces.join("\n");
}

function latestRoleText(items, acceptedRole) {
  let found = false;
  let text = "";
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (!item || typeof item !== "object") continue;
    const role = item.role;
    const accepted = acceptedRole === "user-or-empty" ? (!role || role === "user") : role === acceptedRole;
    if (accepted) {
      found = true;
      text = contentText(item.content !== undefined ? item.content : item.parts);
    }
  }
  return { hasUser: found, text: text };
}

export function userTurnTexts(body, protocol) {
  if (!body || typeof body !== "object") return [];
  if ((protocol === "chat" || protocol === "anthropic") && Array.isArray(body.messages)) {
    return body.messages.filter(function (item) {
      return item && typeof item === "object" && item.role === "user";
    }).map(function (item) {
      return contentText(item.content !== undefined ? item.content : item.parts);
    });
  }
  if (protocol === "responses") {
    if (typeof body.input === "string") return [body.input];
    if (Array.isArray(body.input)) {
      return body.input.filter(function (item) {
        return item && typeof item === "object" && (item.role === "user" || (item.type === "input_text" && (!item.role || item.role === "user")));
      }).map(function (item) {
        if (item.role === "user") return contentText(item.content !== undefined ? item.content : item.parts);
        return contentText(item.text !== undefined ? item.text : item.content);
      });
    }
  }
  if (protocol === "gemini" && Array.isArray(body.contents)) {
    return body.contents.filter(function (item) {
      return item && typeof item === "object" && (!item.role || item.role === "user");
    }).map(function (item) {
      return contentText(item.content !== undefined ? item.content : item.parts);
    });
  }
  return [];
}

export function latestUser(body, protocol) {
  if (!body || typeof body !== "object") return { hasUser: false, text: "" };

  if (protocol === "chat" || protocol === "anthropic") {
    return Array.isArray(body.messages) ? latestRoleText(body.messages, "user") : { hasUser: false, text: "" };
  }

  if (protocol === "responses") {
    if (typeof body.input === "string") return { hasUser: true, text: body.input };
    if (Array.isArray(body.input)) {
      const messages = [];
      for (let i = 0; i < body.input.length; i += 1) {
        const item = body.input[i];
        if (!item || typeof item !== "object") continue;
        if (item.role === "user") messages.push(item);
        else if (item.type === "input_text" && (!item.role || item.role === "user")) {
          messages.push({ role: "user", content: item.text || item.content });
        }
      }
      return latestRoleText(messages, "user");
    }
    return { hasUser: false, text: "" };
  }

  if (protocol === "gemini") {
    return Array.isArray(body.contents) ? latestRoleText(body.contents, "user-or-empty") : { hasUser: false, text: "" };
  }

  return { hasUser: false, text: "" };
}

export function detectProtocol(body, contextProtocol) {
  const name = typeof contextProtocol === "string" ? contextProtocol.toLowerCase() : "";
  if (name === "chat" || name === "openai" || name === "openai-chat" || name === "chat-completions") return "chat";
  if (name === "responses" || name === "openai-responses") return "responses";
  if (name === "anthropic" || name === "messages") return "anthropic";
  if (name === "gemini" || name === "google" || name === "generative-language") return "gemini";

  if (!body || typeof body !== "object") return "";
  if (Array.isArray(body.contents) || body.systemInstruction || body.system_instruction) return "gemini";
  if (body.instructions !== undefined && body.input !== undefined) return "responses";
  if (Array.isArray(body.messages)) return body.system !== undefined ? "anthropic" : "chat";
  return "";
}
