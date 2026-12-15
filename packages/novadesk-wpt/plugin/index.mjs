// WorkBuddy 粘贴登录 —— 在社区插件的登录方式后面追加一个，不替换它。
//
// novadesk 一个供应商只能由一个插件服务（serving），而且「其他登录方式」里
// 能看到的，就是那个插件给出的全部方式。所以想要四种方式同时在，不能各
// 自注册一个插件，也不能接管之后只给一个 —— 只能由同一个插件把它们一起
// 交出去。
//
// 这里做的就是这个：加载社区插件，拿它原样返回的 config / provider /
// auth，只在 auth.methods 末尾追加「粘贴凭据登录」。
//
// 社区插件在 novadesk 的插件目录里，跟着 novadesk 更新；这里按模块名解析，
// 不写死路径。装过社区插件之后它就在 ~/.config/novadesk/plugins/node_modules。

import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const COMMUNITY = "@novadesk-community/opencode-workbuddy-auth";

const LABEL = "粘贴凭据登录";

/** Where novadesk installs community plugins. */
function communityDir() {
  const base = process.env.NOVADESK_CONFIG_DIR || join(homedir(), ".config", "novadesk");
  return join(base, "plugins", "node_modules", COMMUNITY, "index.mjs");
}

/**
 * The community plugin's factory.
 *
 * Tried by name first (a shared node_modules), then from novadesk's own plugin
 * folder, which is where `novadesk plugin add` puts it. No path is assumed: the
 * folder follows NOVADESK_CONFIG_DIR, so another install is another path.
 */
async function community() {
  const tries = [COMMUNITY, pathToFileURL(communityDir()).href];
  let mod;
  for (const spec of tries) {
    try {
      const m = await import(spec);
      // The package's "." export points at OpenCode 2's opencode2.mjs, which
      // has no WorkBuddyAuthPlugin; the factory lives in index.mjs, reached
      // by path. Take the first module that actually exports the factory,
      // not the first one that merely imports: breaking on opencode2.mjs
      // made this plugin fail to load at all (社区插件 0.2.20).
      if (typeof m?.WorkBuddyAuthPlugin === "function") {
        mod = m;
        break;
      }
    } catch {}
  }

  if (!mod) {
    throw new Error(
      [
        `找不到社区插件 ${COMMUNITY} 的 WorkBuddyAuthPlugin 导出。`,
        "",
        "先装它（或升级到能导出该工厂的版本），本插件是挂在它上面的：",
        `  novadesk plugin add ${COMMUNITY}`,
        "",
        "装好之后再 novadesk plugin add 本插件。",
      ].join("\n")
    );
  }

  return mod.WorkBuddyAuthPlugin;
}

export const WorkBuddyPasteLogin = async (ctx) => {
  const make = await community();
  const hooks = await make(ctx);

  // Nothing is replaced: the browser, desktop and API-key methods stay exactly
  // as the community plugin built them.
  const { authorize } = await import("./paste.mjs");

  return {
    ...hooks,
    auth: {
      ...hooks.auth,
      methods: [
        ...(hooks.auth?.methods ?? []),
        {
          type: "oauth",
          label: LABEL,
          // What novadesk asks before authorize() runs. Without this the method
          // starts the moment it is clicked and there is nowhere to put the
          // credential — the field is the whole point.
          prompts: [
            {
              type: "text",
              key: "credential",
              message: "把凭据 JSON、Cookie、请求头或 API key 粘到这里",
              placeholder: '{"account":{…},"auth":{"accessToken":"…","refreshToken":"…"}} / access_token=…; refresh_token=… / ck_…',
            },
          ],
          authorize,
        },
      ],
    },
  };
};

export default WorkBuddyPasteLogin;
