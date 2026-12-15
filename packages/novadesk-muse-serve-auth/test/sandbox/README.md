# Sandbox tests

Run NovaDesk against this plugin in an isolated HOME so the real NovaDesk,
agents, and sign-ins are never touched (NovaDesk docs, "Testing").

```bash
sb=$(mktemp -d)
HOME="$sb" XDG_CONFIG_HOME="$sb/.config" XDG_CACHE_HOME="$sb/.cache" \
  novadesk plugin add ./novadesk-muse-serve-auth
HOME="$sb" XDG_CONFIG_HOME="$sb/.config" XDG_CACHE_HOME="$sb/.cache" \
  novadesk plugin list
HOME="$sb" XDG_CONFIG_HOME="$sb/.config" XDG_CACHE_HOME="$sb/.cache" \
  novadesk plugin models muse
```

Expected in the sandbox:

- `novadesk plugin` lists the plugin and shows its hooks loading.
- `novadesk plugin models muse` lists the visible models from
  `src/models/models.json` (`muse-wonder-1.0`, `muse-wonder-full-1.0`,
  `muse-spark-1.3/1.2/1.1`) and does NOT list `-contributor` models.
- Hook errors and plugin output appear prefixed `plugin: …`.

Do NOT sign in to a real account inside the sandbox unless that is the
explicit purpose of the run, and never use a main account for a live test
(see `test/live/README.md`).
