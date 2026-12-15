import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Logger } from '../core/utils/Logger';

/** 仪表盘卡片支持的展示类型。 */
export type DashboardWidgetKind = 'table' | 'bar' | 'line' | 'pie';

/** 仪表盘中的一张卡片，只保存查询与展示配置，不保存数据。 */
export interface DashboardWidget {
  id: string;
  title: string;
  connectionId: string;
  sql: string;
  kind: DashboardWidgetKind;
  /** 图表维度列，仅图表卡片使用。 */
  x?: string;
  /** 图表数值列，仅图表卡片使用。 */
  y?: string[];
}

/** 一个仪表盘，包含名称与卡片列表。 */
export interface Dashboard {
  id: string;
  name: string;
  widgets: DashboardWidget[];
}

const WIDGET_KINDS: DashboardWidgetKind[] = ['table', 'bar', 'line', 'pie'];

/**
 * 返回仪表盘文件的默认路径。
 *
 * 仪表盘与设置、历史同属本机页面数据；测试与自定义部署可通过
 * `SQLENS_PAGE_CONFIG` 覆盖目录。
 */
export function defaultDashboardFile(): string {
  return join(
    process.env.SQLENS_PAGE_CONFIG
      || join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'novadesk', 'sqlens-page'),
    'dashboards.json',
  );
}

/** 生成带前缀的短 id，避免不同卡片之间碰撞。 */
function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
}

/** 把任意输入归一化为字符串。 */
function toText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** 把任意输入归一化为卡片类型，未知类型回退为表格。 */
function toWidgetKind(value: unknown): DashboardWidgetKind {
  return WIDGET_KINDS.includes(value as DashboardWidgetKind)
    ? value as DashboardWidgetKind
    : 'table';
}

/** 归一化图表数值列，只保留非空字符串。 */
function toMeasures(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) { return undefined; }
  const items = value.map(item => toText(item).trim()).filter(Boolean);
  return items.length > 0 ? items : undefined;
}

/** 归一化一张卡片，补齐 id 与默认字段。 */
function normalizeWidget(raw: Record<string, unknown>): DashboardWidget {
  const widget: DashboardWidget = {
    id: toText(raw.id) || newId('w'),
    title: toText(raw.title).trim() || 'Query',
    connectionId: toText(raw.connectionId),
    sql: toText(raw.sql),
    kind: toWidgetKind(raw.kind),
  };
  const x = toText(raw.x).trim();
  if (x) { widget.x = x; }
  const y = toMeasures(raw.y);
  if (y) { widget.y = y; }
  return widget;
}

/** 归一化一个仪表盘，丢弃缺少 id 或名称的损坏条目。 */
function normalizeDashboard(raw: Record<string, unknown>): Dashboard {
  const widgets = Array.isArray(raw.widgets)
    ? raw.widgets
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map(item => normalizeWidget(item))
      .filter(item => item.sql.length > 0)
    : [];
  return {
    id: toText(raw.id) || newId('dash'),
    name: toText(raw.name).trim() || 'Dashboard',
    widgets,
  };
}

/**
 * 仪表盘存储服务。
 *
 * 文件内容为 `{ version: 1, dashboards: [...] }`，写入采用临时文件 +
 * rename 并保持 0600 权限；文件缺失或损坏时返回空列表，不阻断页面启动。
 */
export class DashboardService {
  private readonly filePath: string;
  private readonly logger = Logger.getInstance();

  /**
   * 创建仪表盘服务实例。
   *
   * @param filePath 仪表盘文件路径，测试时可注入临时文件
   */
  constructor(filePath: string = defaultDashboardFile()) {
    this.filePath = filePath;
  }

  /** 返回仪表盘文件路径，便于日志与排查。 */
  getFilePath(): string {
    return this.filePath;
  }

  /** 读取全部仪表盘；文件缺失或损坏时返回空列表。 */
  list(): Dashboard[] {
    if (!existsSync(this.filePath)) {
      return [];
    }
    try {
      const raw = JSON.parse(readFileSync(this.filePath, 'utf8')) as unknown;
      const items = Array.isArray(raw)
        ? raw
        : (raw && typeof raw === 'object' && Array.isArray((raw as Record<string, unknown>).dashboards))
          ? (raw as Record<string, unknown>).dashboards as unknown[]
          : [];
      return items
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
        .map(item => normalizeDashboard(item));
    } catch (error) {
      this.logger.logError(`读取仪表盘失败：${this.filePath}`, error);
      return [];
    }
  }

  /** 按 id 读取单个仪表盘。 */
  get(id: string): Dashboard | undefined {
    return this.list().find(item => item.id === id);
  }

  /**
   * 新建仪表盘。
   *
   * 名称留空时使用默认名称；创建后立即落盘。
   */
  create(name: unknown): Dashboard {
    const list = this.list();
    const dashboard: Dashboard = {
      id: newId('dash'),
      name: toText(name).trim() || 'Dashboard',
      widgets: [],
    };
    list.push(dashboard);
    this.persist(list);
    this.logger.logInfo(`新建仪表盘：${dashboard.name}（${dashboard.id}）`);
    return dashboard;
  }

  /**
   * 向仪表盘追加一张卡片。
   *
   * 追加不覆盖已有卡片；仪表盘不存在时返回 undefined，由路由转为 404。
   */
  addWidget(dashboardId: string, input: Record<string, unknown>): Dashboard | undefined {
    const list = this.list();
    const dashboard = list.find(item => item.id === dashboardId);
    if (!dashboard) { return undefined; }
    const widget = normalizeWidget({ ...input, id: undefined });
    dashboard.widgets.push(widget);
    this.persist(list);
    this.logger.logInfo(`仪表盘 ${dashboardId} 添加卡片：${widget.title}`);
    return dashboard;
  }

  /**
   * 删除仪表盘中的一张卡片。
   *
   * 卡片不存在时保持原状并返回当前仪表盘，便于页面幂等刷新。
   */
  removeWidget(dashboardId: string, widgetId: string): Dashboard | undefined {
    const list = this.list();
    const dashboard = list.find(item => item.id === dashboardId);
    if (!dashboard) { return undefined; }
    const before = dashboard.widgets.length;
    dashboard.widgets = dashboard.widgets.filter(item => item.id !== widgetId);
    if (dashboard.widgets.length !== before) {
      this.persist(list);
      this.logger.logInfo(`仪表盘 ${dashboardId} 删除卡片：${widgetId}`);
    }
    return dashboard;
  }

  /** 删除整个仪表盘。 */
  remove(dashboardId: string): boolean {
    const list = this.list();
    const next = list.filter(item => item.id !== dashboardId);
    if (next.length === list.length) { return false; }
    this.persist(next);
    this.logger.logInfo(`删除仪表盘：${dashboardId}`);
    return true;
  }

  /** 原子写入仪表盘文件，失败时记录日志并抛出，由路由统一转为 500。 */
  private persist(items: Dashboard[]): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    try {
      writeFileSync(tmp, JSON.stringify({ version: 1, dashboards: items }, null, 2), { mode: 0o600 });
      renameSync(tmp, this.filePath);
    } catch (error) {
      this.logger.logError(`写入仪表盘失败：${this.filePath}`, error);
      throw error;
    }
  }
}
