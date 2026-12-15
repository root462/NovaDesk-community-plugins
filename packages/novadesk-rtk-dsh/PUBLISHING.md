# Publishing RTK for DSH

## npm

```powershell
cd C:\WorkSpace\publish\novadesk-rtk-dsh
npm login --registry=https://registry.npmjs.org
npm publish --registry=https://registry.npmjs.org --access public
```

Then users install with:

```powershell
novadesk plugin add novadesk-rtk-dsh
```

The package's `index.mjs` copies `bin/rtk-wrap.ps1` to
`%USERPROFILE%\.local\bin\rtk-wrap.ps1` when NovaDesk loads the plugin.

## GitHub

```powershell
cd C:\WorkSpace\publish\novadesk-rtk-dsh
git init
git add .
git commit -m "RTK for DSH 0.2.0"
git branch -M main
git remote add origin https://github.com/z20503740/novadesk-rtk-dsh.git
git push -u origin main
```

Add the repository topic `novadesk-plugin` on GitHub. NovaDesk discovers it under
Plugins -> Discover -> Unofficial. Users install with:

```powershell
novadesk plugin add github:z20503740/novadesk-rtk-dsh
```

## Community registry

Add `registry-entry.json` to
[`novadesk-community/plugins`](https://github.com/novadesk-community/plugins)
`registry.json` and open a pull request. `kind` is `middleware`.

## Notes

- `novadesk plugin add <local-folder>` works; `novadesk plugin add <file.tgz>` is
  not supported by the current NovaDesk plugin manager.
- npm is the easiest path for other users; GitHub is the easiest path for
  review and iteration.