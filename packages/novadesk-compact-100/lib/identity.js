// A deterministic, non-security checksum used only to derive session IDs.
function hash(text, seed = 2166136261) {
  let value = seed;
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 16777619);
  return (value >>> 0).toString(16).padStart(8, "0");
}

function sessionId(original, providerId, generation) {
  const name = JSON.stringify(["novadesk-compact-100", original, providerId, generation]);
  const value = hash(name) + hash(name, 3339675911) + hash(name, 2246822519) + hash(name, 3266489917);
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-5${value.slice(13, 16)}-a${value.slice(17, 20)}-${value.slice(20, 32)}`;
}

function rotateUserId(value, providerId, generation) {
  if (typeof value !== "string") return value;
  try {
    const user = JSON.parse(value);
    if (user && typeof user === "object" && !Array.isArray(user) && typeof user.session_id === "string" && user.session_id) {
      return JSON.stringify({ ...user, session_id: sessionId(user.session_id, providerId, generation) });
    }
  } catch {
    // Older Claude Code encodes its session at the end of a user id.
    const match = /^(.*_session_)([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.exec(value);
    if (match) return match[1] + sessionId(match[2], providerId, generation);
  }
  return value;
}

export function rotateSessionIds(body, providerId, generation) {
  const output = { ...body };
  for (const field of ["session_id", "sessionId", "prompt_cache_key"]) {
    if (typeof output[field] === "string" && output[field]) output[field] = sessionId(output[field], providerId, generation);
  }
  // These refer to an existing server-owned conversation. Omitting them starts
  // a self-contained request; inventing a server object id would be invalid.
  for (const field of ["previous_response_id", "conversation", "conversation_id", "conversationId"]) delete output[field];
  if (output.metadata && typeof output.metadata === "object" && !Array.isArray(output.metadata)) {
    output.metadata = { ...output.metadata };
    for (const field of ["session_id", "sessionId"]) {
      if (typeof output.metadata[field] === "string" && output.metadata[field]) {
        output.metadata[field] = sessionId(output.metadata[field], providerId, generation);
      }
    }
    if (typeof output.metadata.user_id === "string") output.metadata.user_id = rotateUserId(output.metadata.user_id, providerId, generation);
  }
  return output;
}
