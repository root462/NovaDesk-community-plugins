const modes = {
  none: { cli: false, desktop: false },
  cli: { cli: true, desktop: false },
  desktop: { cli: false, desktop: true },
  both: { cli: true, desktop: true },
};

export function collectionMode(auth) {
  const stored = auth?.metadata?.quotaSourceMode;
  if (Object.hasOwn(modes, stored)) return { id: stored, ...modes[stored] };
  // Legacy accounts checked both sources but only watched files with WebDAV enabled.
  return auth ? { id: "both", ...modes.both, legacy: true } : { id: "none", ...modes.none };
}
