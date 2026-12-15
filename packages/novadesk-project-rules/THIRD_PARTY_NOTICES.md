# Third-party notices

This plugin uses the following runtime dependencies, pinned in `package.json` and `package-lock.json`. NovaDesk's package manager installs them alongside the plugin; they are not bundled into the Git repository or plugin tarball.

| Dependency | Version | Upstream license | License files within each dependency package |
| --- | --- | --- | --- |
| [Marked](https://github.com/markedjs/marked) | 18.3.0 | MIT; its license file also retains notices for earlier components | `LICENSE` |
| [DOMPurify](https://github.com/cure53/DOMPurify) | 3.5.0 | Apache-2.0 OR MPL-2.0 | `LICENSE`, `LICENSE-MPL` |

The original dependency license files are distributed unchanged with their packages, whether dependencies are hoisted or installed locally. Source checkout users obtain them with `npm ci --ignore-scripts`. Development-only dependencies retain their own licenses and are not part of the runtime installation.

The plugin itself is licensed under MIT; see [LICENSE](LICENSE). That grant is separate from the dependency licenses above, which remain unchanged.
