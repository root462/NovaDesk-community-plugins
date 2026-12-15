// The OpenCode 1.x / novadesk entry: three plugin functions, one per Xfyun
// product line. novadesk loads this file through package.json "main"; it must
// export nothing but plugins.
export { XfyunCodingPlugin, XfyunMaaSPlugin, XfyunTokenPlugin } from "./index.mjs"
