# Notice

## AGY Lab

novadesk-agy-native was inspired by **AGY Lab** (https://github.com/Fanch-hui/agy-lab):
put a local endpoint between Antigravity's language server and Google's Cloud Code,
pass Google's traffic through, add entries to the model catalogue, and serve those
entries' generation requests elsewhere. Two smaller ideas came from it as well: giving
such entries the language server's placeholder model enums, and answering a failed
request with a status the language server doesn't retry.

No AGY Lab code is used; the code here was written for this project. Where the two
differ:

| | AGY Lab | novadesk-agy-native |
| --- | --- | --- |
| Reaching the endpoint | rebuilds and re-signs a copy of the app | `CLOUD_CODE_URL` through the login shell; the app is unchanged |
| The 256K compaction cap | patches the language server binary | entries declare an `apiProvider` the cap doesn't apply to |
| Orchestrator roles | patches the renderer | extends the `orchestrator-model-roles` flag and keeps flag polls on Cloud Code |
| Models | its own provider setup | novadesk's gateway, and novadesk's agent row to switch it on |

## Icon

`icon.svg` is Antigravity's logo as novadesk ships it
(`internal/gui/assets/icons/antigravity-color.svg` in https://github.com/yetone/novadesk,
MIT); the logo itself is Google's.

## Trademarks

Antigravity, agy and Google Cloud Code are Google's; this project is not affiliated
with Google, with novadesk's authors, or with AGY Lab.
