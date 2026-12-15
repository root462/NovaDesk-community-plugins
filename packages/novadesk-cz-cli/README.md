English | [简体中文](README.zh-CN.md)

# cz-cli as a novadesk agent

[cz-cli](https://cz-cli.ai) is ClickZetta Lakehouse's agent CLI: an OpenCode
TUI with ClickZetta's tools and branding. It keeps every LLM it can use in
`~/.clickzetta/llm.json`, an OpenCode config, and reads its active model from
that file's `model`.

This plugin puts novadesk's gateway in there as one provider of its own,
`novadesk`, with novadesk's whole model catalog, so cz-cli's agent runs on
whichever model you pick in novadesk — Claude Code, Codex, Pi and cz-cli can all
sit on the same model, key and routing groups.

## Install

Clone the repository, then add the folder:

```sh
git clone https://github.com/tf431/novadesk-cz-cli.git
novadesk plugin add ./novadesk-cz-cli
```

cz-cli is then on novadesk's Agents page, and `novadesk cz-cli` prints what it is
on.

## Pick a model

On the Agents page, or from the terminal:

```sh
novadesk models cz-cli     # what cz-cli can be put on
novadesk cz-cli deepseek/deepseek-flash
```

Restart cz-cli's agent (or its session) afterwards: it reads
`~/.clickzetta/llm.json` when the agent starts. The row's **effort** is
novadesk's own: it asks the gateway for that reasoning level on cz-cli's
requests, so changing it needs no restart.

## What is written

`~/.clickzetta/llm.json` gets this provider, and `model` names the picked one:

```json
{
  "provider": {
    "novadesk": {
      "name": "novadesk",
      "npm": "@ai-sdk/openai-compatible",
      "options": {
        "baseURL": "http://127.0.0.1:3425/v1",
        "apiKey": "novadesk-cz-cli"
      },
      "models": {
        "deepseek/deepseek-flash": {
          "name": "deepseek/deepseek-flash",
          "tool_call": true,
          "reasoning": true,
          "attachment": true,
          "modalities": { "input": ["text", "image"], "output": ["text"] },
          "limit": { "context": 1048576, "output": 393216 }
        }
      }
    }
  },
  "model": "novadesk/deepseek/deepseek-flash"
}
```

- The model list is novadesk's catalog and is rewritten whenever it changes, so
  cz-cli's `/model` picker follows novadesk (a model picked there is still one of
  novadesk's, and keeps the wiring).
- A model id may hold a slash (`deepseek/deepseek-flash`, a routing group's
  `group/fast`): cz-cli splits a ref at its first slash, so `novadesk/group/fast`
  is provider `novadesk`, model `group/fast`.
- Everything else in the file — your ClickZetta entry, other providers, keys
  and comments cz-cli wrote — stays as it is. `cz-cli agent llm add`, `show`
  and `use` keep working beside this.
- The key is novadesk's own for this agent (`novadesk-cz-cli`), so novadesk's Usage
  names cz-cli even though cz-cli sends OpenCode's User-Agent.
- Taking cz-cli off novadesk (`novadesk cz-cli disconnect`, or switching it off on
  the Agents page) puts back the provider map and model the file had.

## Tested with

novadesk 0.1.5910 (Linux) and cz-cli 2.0.10, against a sandbox novadesk and a fake
OpenAI-compatible upstream: `cz-cli agent run` reached the gateway with
`novadesk-cz-cli` and its model, and `novadesk usage` counted the call as cz-cli's.

How the plugin is built and tested: [AGENTS.md](AGENTS.md).
