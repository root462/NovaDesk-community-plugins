`meta.svg` is the Meta logo used by NovaDesk, copied from
[`yetone/novadesk` at `14f6d10`](https://github.com/yetone/novadesk/blob/14f6d10de086a4d0b74d4a82d16fa1fa6a30f543/internal/gui/assets/icons/meta-color.svg).
The identical SVG is embedded as a base64 data URI in `package.json` →
`novadesk.icon` so installed providers and discovery cards can display it without
an external image request. Keep the file and embedded value synchronized.
