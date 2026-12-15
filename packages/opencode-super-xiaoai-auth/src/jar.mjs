// Cookie jar. Bun's fetch has none, and Xiaomi's sign-in needs the *same* jar
// from serviceLoginAuth2 through identity/list to sendTicket — without
// `identity_session` the SMS endpoint answers 200 but never sends anything.

export class Jar {
  constructor(cookies = []) {
    this.cookies = [];
    for (const c of cookies) this.put(c);
  }

  put(c) {
    this.cookies = this.cookies.filter(
      (o) => !(o.name === c.name && o.domain === c.domain && o.path === c.path),
    );
    if (!c.gone) this.cookies.push(c);
  }

  seed(url, name, value, { hostOnly = false } = {}) {
    const host = new URL(url).hostname.toLowerCase();
    this.put({ name, value, domain: host, hostOnly, path: "/", secure: false });
  }

  take(res, url) {
    const u = new URL(url);
    for (const line of setCookies(res.headers)) this.parse(line, u);
  }

  parse(line, u) {
    const [pair, ...attrs] = line.split(";");
    const eq = pair.indexOf("=");
    if (eq <= 0) return;
    const c = {
      name: pair.slice(0, eq).trim(),
      value: pair.slice(eq + 1).trim(),
      domain: u.hostname.toLowerCase(),
      hostOnly: true,
      secure: false,
    };
    const dir = u.pathname.lastIndexOf("/");
    c.path = dir > 0 ? u.pathname.slice(0, dir) : "/";
    for (const a of attrs) {
      const i = a.indexOf("=");
      const k = (i < 0 ? a : a.slice(0, i)).trim().toLowerCase();
      const v = i < 0 ? "" : a.slice(i + 1).trim();
      if (k === "domain" && v) {
        const d = v.replace(/^\./, "").toLowerCase();
        if (c.domain === d || c.domain.endsWith("." + d))
          Object.assign(c, { domain: d, hostOnly: false });
      } else if (k === "path" && v.startsWith("/")) c.path = v;
      else if (k === "secure") c.secure = true;
      else if (k === "max-age" && Number(v) <= 0) c.gone = true;
      else if (k === "expires" && Date.parse(v) <= Date.now()) c.gone = true;
    }
    this.put(c);
  }

  for(url) {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    return this.cookies.filter((c) => {
      if (c.secure && u.protocol !== "https:") return false;
      if (
        c.hostOnly
          ? host !== c.domain
          : host !== c.domain && !host.endsWith("." + c.domain)
      )
        return false;
      return (
        c.path === "/" ||
        u.pathname === c.path ||
        u.pathname.startsWith(c.path.endsWith("/") ? c.path : c.path + "/")
      );
    });
  }

  header(url) {
    return this.for(url)
      .map((c) => `${c.name}=${c.value}`)
      .join("; ");
  }

  map(url) {
    const out = {};
    for (const c of this.for(url)) out[c.name] = c.value;
    return out;
  }

  toJSON() {
    return this.cookies.map((c) => ({
      name: c.name,
      value: c.value,
      domain: c.domain,
      hostOnly: !!c.hostOnly,
      path: c.path,
      secure: !!c.secure,
    }));
  }
}

export function setCookies(headers) {
  if (typeof headers.getSetCookie === "function") {
    const all = headers.getSetCookie();
    if (all?.length) return all;
  }
  // Packed header: split before each `name=`, not on the commas inside an
  // `Expires=` date.
  const packed = headers.get("set-cookie");
  if (!packed) return [];
  return packed.split(/,(?=\s*[^;,=\s]+=)/).map((s) => s.trim());
}
