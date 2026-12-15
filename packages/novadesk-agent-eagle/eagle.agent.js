export const agent = {
  id: "eagle",
  name: "novadesk-agent-eagle",
  dir: "~/Library/Application Support/Eagle/Plugins/zeezhi-novadesk-bridge",
  config: "~/Library/Application Support/Eagle/NovaDeskBridge/connection.json",
  format: "json",
  model: "model",
  ua: ["eagle", "novadesk-eagle"],
  icon: "https://raw.githubusercontent.com/double2tea/novadesk-agent-eagle/main/eagle/logo.png",
  notice: "这里选择 Eagle 的语言模型；视觉模型在 Eagle「novadesk-agent-eagle」面板中从 NovaDesk 的模型列表选择，须支持图片。断开后恢复原配置。",
};

export function connect({ gateway, model }) {
  if (!model || !gateway.v1 || !gateway.key) {
    throw new Error("缺少 NovaDesk 模型或网关配置。");
  }
  return {
    connection: {
      version: 1,
      baseURL: gateway.v1,
      apiKey: gateway.key,
    },
  };
}
