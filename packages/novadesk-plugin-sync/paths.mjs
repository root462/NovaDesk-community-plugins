function absoluteDevicePath(value, platform) {
  if (!value || /[\x00-\x1f]/.test(value)) return '';
  if (platform !== 'windows') {
    if (!value.startsWith('/') || value.startsWith('//') || value.split('/').includes('..')) return '';
    return (
      '/' +
      value
        .split('/')
        .filter((p) => p && p !== '.')
        .join('/')
    );
  }
  const path = value.replaceAll('/', '\\');
  // Require a fully qualified drive or a server AND share. Device namespaces
  // have different normalization rules and are outside this prototype's scope.
  const drive = /^([a-z]):\\/i.exec(path);
  const share = /^\\\\([^\\]+)\\([^\\]+)(?:\\|$)/.exec(path);
  if (!drive && !share) return '';
  const invalid = (part) =>
    /[<>:"|?*]|[ .]$/.test(part) || /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part);
  if (share && [share[1], share[2]].some(invalid)) return '';
  const prefix = drive ? drive[1].toUpperCase() + ':\\' : '\\\\' + share[1] + '\\' + share[2];
  const parts = path
    .slice((drive || share)[0].length)
    .split('\\')
    .filter((p) => p && p !== '.');
  if (parts.some(invalid)) return '';
  return prefix + (share && parts.length ? '\\' : '') + parts.join('\\');
}
function resolveDevicePath(input, target) {
  const value = input || '';
  const homePrefix = target.platform === 'windows' ? /^(?:~|%USERPROFILE%)(?=[\\/]|$)/i : /^~(?=\/|$)/;
  if (homePrefix.test(value)) {
    const home = absoluteDevicePath(target.home, target.platform);
    if (!home) return '';
    const tail = value.replace(homePrefix, '');
    const relative = tail.replace(target.platform === 'windows' ? /^[\\/]+/ : /^\/+/, '');
    return relative ? deviceChildPath(home, relative, target.platform) : home;
  }
  return absoluteDevicePath(value, target.platform);
}
function deviceChildPath(root, relative, platform) {
  if (!root || !relative || /^[\\/]|^[a-z]:/i.test(relative) || relative.split(/[\\/]/).includes('..'))
    return '';
  const sep = platform === 'windows' ? '\\' : '/';
  return absoluteDevicePath(root.replace(/[\\/]$/, '') + sep + relative, platform);
}
function novadeskProfilePath(target) {
  const { platform, profileDirectory, xdgConfigHome, home } = target;
  if (profileDirectory) return absoluteDevicePath(profileDirectory, platform);
  const xdg = absoluteDevicePath(xdgConfigHome, platform);
  if (xdg) return deviceChildPath(xdg, 'novadesk', platform);
  // Never substitute the default profile for an unhandled rooted XDG path.
  if (xdgConfigHome && (platform === 'windows' ? /^[\\/]|^[a-z]:[\\/]/i : /^\//).test(xdgConfigHome))
    return '';
  return deviceChildPath(absoluteDevicePath(home, platform), '.config/novadesk', platform);
}
export { resolveDevicePath, deviceChildPath, novadeskProfilePath };
