/// <reference types="vite/client" />

// The small bridge the plugin's service serves beside the page (bridge.js):
// NovaDesk's window keeps posting theme changes to the frame.
interface NovaDeskTheme {
  dark?: boolean;
  lang?: string;
  tokens?: Record<string, string>;
}

interface Window {
  novadesk?: {
    inFrame?: boolean;
    onTheme?: (fn: (t: NovaDeskTheme) => void) => void;
    image?: {
      copy: (png: Blob) => Promise<unknown>;
      save: (png: Blob, name: string) => Promise<{ path?: string } | undefined>;
    };
  };
}
