# novadesk-gemini-search

Google Search Grounding hook plugin for [NovaDesk](https://github.com/novadesk-ai/novadesk).

## Features

- Uses Gemini models with built-in Google Search grounding via AI Studio API
- Multi-key failover (comma, semicolon, or whitespace separated)
- Aggregates grounding chunks and supporting text into deduplicated citations
- Optional redirect resolution (1.2s timeout)
- Full abort signal passthrough

## Install

```sh
novadesk plugin add qq136692547-cmyk/novadesk-gemini-search
```

## Configure

Set your Google AI Studio API key in NovaDesk settings. Multiple keys can be separated by commas, semicolons, or whitespace for automatic failover.

## Options

| Option | Default | Description |
|---|---|---|
| `model` | `gemini-3.8-flash` | Gemini model to use for grounding |
| `includeSummary` | `true` | Include summary text when no grounding chunks are found |
| `resolveRedirects` | `false` | Resolve `grounding-api-redirect` URLs via HEAD request |

## Test

```sh
npm test
```

## License

MIT
