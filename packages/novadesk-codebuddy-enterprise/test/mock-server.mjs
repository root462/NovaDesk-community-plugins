import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

const modelConfig = {
  code: 0,
  msg: "OK",
  data: {
    agents: [{ name: "cli", models: ["auto", "deepseek-v4.1-flash"] }],
    models: [
      { id: "auto", name: "Auto", maxInputTokens: 168000, maxOutputTokens: 32000 },
      {
        id: "deepseek-v4.1-flash",
        name: "Deepseek-V4.1-Flash",
        maxInputTokens: 1000000,
        maxOutputTokens: 50000,
        supportsImages: true,
        supportsReasoning: true,
        reasoning: { effort: "high", summary: "auto" },
      },
    ],
  },
};

function sendJson(res, status, body, headers = {}) {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

function sendChat(res, body) {
  const model = body.model || "auto";
  const wantsTool = Array.isArray(body.tools) && body.tools.length > 0 &&
    !body.messages?.some((message) => message?.role === "tool");
  const toolResult = body.messages?.some((message) => message?.role === "tool");

  if (body.stream === false) {
    sendJson(res, 200, {
      id: "chatcmpl-mock",
      object: "chat.completion",
      created: 1,
      model,
      choices: [{
        index: 0,
        message: { role: "assistant", content: toolResult ? "工具调用成功" : "连接成功" },
        finish_reason: "stop",
      }],
      usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
    });
    return;
  }

  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
  const delta = wantsTool
    ? {
        tool_calls: [{
          index: 0,
          id: "call_mock",
          type: "function",
          function: { name: body.tools[0].function?.name || "mock_echo", arguments: "{\"text\":\"ok\"}" },
        }],
      }
    : { role: "assistant", content: toolResult ? "工具调用成功" : "连接成功" };
  const first = {
    id: "chatcmpl-mock",
    object: "chat.completion.chunk",
    created: 1,
    model,
    choices: [{ index: 0, delta, finish_reason: null }],
  };
  const last = {
    id: "chatcmpl-mock",
    object: "chat.completion.chunk",
    created: 1,
    model,
    choices: [{ index: 0, delta: {}, finish_reason: wantsTool ? "tool_calls" : "stop" }],
    usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
  };
  res.write(`data: ${JSON.stringify(first)}\n\n`);
  res.write(`data: ${JSON.stringify(last)}\n\n`);
  res.end("data: [DONE]\n\n");
}

export async function startMockServer({
  port = 0,
  apiKey = "test-key",
  configResponse,
  chatResponse,
  requireAuth = true,
} = {}) {
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push({ method: req.method, url: req.url, headers: req.headers, body });

    if (requireAuth) {
      const valid = req.headers["x-api-key"] === apiKey &&
        req.headers.authorization === `Bearer ${apiKey}` &&
        req.headers["x-product"] === "Self-Hosted" &&
        /^CLI\/unknown CodeBuddy\//.test(req.headers["user-agent"] || "");
      if (!valid) {
        sendJson(res, 401, { code: 401, msg: "invalid API key or product headers" });
        return;
      }
    }

    if (req.method === "GET" && req.url === "/v3/config") {
      if (configResponse) {
        sendJson(res, configResponse.status ?? 200, configResponse.body, configResponse.headers);
      } else {
        sendJson(res, 200, modelConfig);
      }
      return;
    }
    if (req.method === "POST" && req.url === "/v2/chat/completions") {
      if (chatResponse) {
        sendJson(res, chatResponse.status ?? 200, chatResponse.body, chatResponse.headers);
      } else {
        try {
          sendChat(res, JSON.parse(body || "{}"));
        } catch {
          sendJson(res, 400, { error: { message: "invalid JSON body" } });
        }
      }
      return;
    }
    sendJson(res, 404, { error: { message: "not found" } });
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  const address = server.address();
  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    async close() {
      const closed = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections();
      await closed;
    },
  };
}

async function main() {
  const at = process.argv.indexOf("--port");
  const port = at >= 0 ? Number(process.argv[at + 1]) : 0;
  const mock = await startMockServer({ port });
  console.log(JSON.stringify({ url: mock.url }));
  const stop = async () => {
    await mock.close();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
