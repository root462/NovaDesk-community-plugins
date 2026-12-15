/** Browser globals shared by the plain-JavaScript frontend; type checking only, never served. */
interface Window {
    /** Compatibility bridge populated by web/api.js and web/app-context.js. */
    MiniBench: any;
    /** NovaDesk host bridge injected by _novadesk/bridge.js on the plugin boot page. */
    novadesk: any;
}
