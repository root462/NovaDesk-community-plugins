export function chatHistory(rounds) {
  const messages = [{ role: "system", content: "Work in C:/project. Keep the workspace instructions." },
    { role: "user", content: "Implement feature X; preserve files and decisions." }];
  for (let i = 1; i <= rounds; i++) {
    messages.push({ role: "assistant", content: `Reply ${i}: changed src/file-${i}.ts.` });
    messages.push({ role: "user", content: `Continue ${i}.` });
  }
  return { model: "group/model", stream: true, messages,
    tools: [{ type: "function", function: { name: "read_file", parameters: { type: "object" } } }],
    tool_choice: "auto", temperature: 0.3 };
}

export const smallRule = { providerId: "limited", enabled: true, threshold: 4, keepRecent: 1, mode: "archive", resetSession: true };
export function context(providerId = "limited", rules = [smallRule], protocol = "chat") {
  return { protocol, provider: { id: providerId, name: "Limited", model: "model" },
    options: { enabled: true, rules }, state: {} };
}
