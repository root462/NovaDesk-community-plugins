import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Logger } from '../core/utils/Logger';
import { sqlensConfigDir } from '../core/utils/configDir';

/** Agents 页面为 Sqlens 选中的模型。 */
export interface AssistantModel {
  id: string;
  name: string;
  context?: number;
  output?: number;
  images?: boolean;
  efforts?: unknown[];
}

/** 网关连接配置，只允许 daemon 内部使用，不下发页面。 */
export interface AssistantGatewayConnection {
  baseURL: string;
  gatewayKey: string;
  models: AssistantModel[];
}

/** 下发给页面的配置，刻意不包含网关密钥。 */
export interface AssistantConfig {
  enabled: boolean;
  models: AssistantModel[];
  defaultModel?: string;
  notice?: string;
}

/** agent 未启用时的统一提示。 */
const DISABLED_NOTICE = '请到 novadesk Agents 页面启用 Sqlens 并选择模型';

/**
 * 读取 novadesk 写入的 agent 配置。
 *
 * 文件由 novadesk 的 connect() 生成，结构为
 * { version, baseURL, gatewayKey, models }。按 mtime 缓存，用户在
 * Agents 页面调整模型后刷新页面即可生效，无需重启 daemon。
 */
export class AssistantAgentService {
  private readonly filePath: string;
  private readonly logger = Logger.getInstance();
  private cachedMtime = -1;
  private cached: AssistantGatewayConnection | null = null;

  /**
   * 创建配置读取服务。
   *
   * 允许测试注入配置路径，默认指向 novadesk 的 sqlens-page 配置目录。
   */
  constructor(filePath?: string) {
    this.filePath = filePath || join(sqlensConfigDir(), 'agent.json');
  }

  /**
   * 读取可下发的配置。
   *
   * 未启用、文件缺失或解析失败时返回 enabled: false，并给出统一引导，
   * 不静默回退到 novadesk 的全量模型。
   */
  getConfig(): AssistantConfig {
    const connection = this.connection();
    if (!connection || !connection.models.length) {
      return { enabled: false, models: [], notice: DISABLED_NOTICE };
    }
    return {
      enabled: true,
      models: connection.models,
      defaultModel: connection.models[0]?.id,
    };
  }

  /**
   * 读取网关连接配置。
   *
   * 仅由对话代理调用；页面接口必须使用 getConfig()，避免密钥外泄。
   */
  connection(): AssistantGatewayConnection | null {
    let mtime = -1;
    try {
      if (!existsSync(this.filePath)) {
        this.cached = null;
        this.cachedMtime = -1;
        return null;
      }
      mtime = statSync(this.filePath).mtimeMs;
    } catch (error) {
      this.logger.logError('[assistant] 读取 agent 配置状态失败', error);
      return this.cached;
    }

    if (this.cached && mtime === this.cachedMtime) {
      return this.cached;
    }

    try {
      const raw = JSON.parse(readFileSync(this.filePath, 'utf8')) as Record<string, unknown>;
      const parsed = this.parse(raw);
      this.cached = parsed;
      this.cachedMtime = mtime;
      this.logger.logInfo(
        `[assistant] agent 配置已加载：${parsed ? `${parsed.models.length} 个模型` : '未启用'}`,
      );
      return parsed;
    } catch (error) {
      this.logger.logError('[assistant] agent 配置解析失败', error);
      this.cached = null;
      this.cachedMtime = mtime;
      return null;
    }
  }

  /**
   * 校验并裁剪 agent 配置字段。
   *
   * baseURL 必须是 http(s) 地址；模型必须有非空 id，其余字段缺失时补默认值。
   */
  private parse(raw: Record<string, unknown>): AssistantGatewayConnection | null {
    const baseURL = typeof raw.baseURL === 'string' ? raw.baseURL.trim() : '';
    const gatewayKey = typeof raw.gatewayKey === 'string' ? raw.gatewayKey.trim() : '';
    if (!/^https?:\/\//i.test(baseURL) || !gatewayKey) {
      this.logger.logInfo('[assistant] agent 配置缺少 baseURL 或 gatewayKey，按未启用处理');
      return null;
    }
    const models = Array.isArray(raw.models)
      ? raw.models
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
        .map(item => ({
          id: String(item.id ?? '').trim(),
          name: String(item.name ?? item.id ?? '').trim(),
          ...(typeof item.context === 'number' ? { context: item.context } : {}),
          ...(typeof item.output === 'number' ? { output: item.output } : {}),
          ...(typeof item.images === 'boolean' ? { images: item.images } : {}),
          ...(Array.isArray(item.efforts) ? { efforts: item.efforts } : {}),
        }))
        .filter(model => Boolean(model.id))
      : [];
    return { baseURL: baseURL.replace(/\/+$/, ''), gatewayKey, models };
  }
}
