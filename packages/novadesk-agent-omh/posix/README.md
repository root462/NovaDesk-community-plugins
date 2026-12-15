# novadesk-agent-omh-posix

The macOS, Linux and WSL copy of [novadesk-agent-omh](../README.md). Same agent,
same model picker, same provider entry `omh`; the config is
`~/.hermes/config.yaml` instead of `~/AppData/Local/hermes/config.yaml`.

```sh
novadesk plugin add ./novadesk-agent-omh/posix
```

Do not add both copies on one machine: they declare the same agent id (`omh`)
and edit the same session model.
