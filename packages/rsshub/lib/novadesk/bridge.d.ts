// https://github.com/yetone/novadesk/blob/main/internal/gui/pagebridge.js
import type { PluginOptions } from './plugin';

interface NovaDeskTheme {
    dark: boolean;
    lang: string;
    tokens: Record<string, string>;
}

interface NovaDeskNamed {
    id: string;
    name: string;
}

interface NovaDesk {
    ready: Promise<NovaDeskTheme>;
    theme: NovaDeskTheme | null;
    context: { provider?: NovaDeskNamed };
    service: string;
    visible: boolean;
    onTheme(fn: (theme: NovaDeskTheme) => void): void;
    onVisibility(fn: (visible: boolean) => void): void;
    onAction(fn: (action: { id: string; provider?: NovaDeskNamed; agent?: NovaDeskNamed }) => void | Promise<void>): void;
    options: {
        get(): Promise<PluginOptions>;
        set(options: PluginOptions): Promise<PluginOptions>;
    };
    image: {
        copy(png: Blob): Promise<{ ok: boolean }>;
        save(png: Blob, name: string): Promise<{ path: string }>;
    };
}

declare global {
    interface Window {
        novadesk?: NovaDesk;
    }
}
