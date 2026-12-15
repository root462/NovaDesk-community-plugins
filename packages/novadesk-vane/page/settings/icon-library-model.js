'use strict'

// Validate and encode files selected in the local picker before submitting them.
window.VaneIconLibrary = (() => {
  const format = 'vane-icon-library'
  const version = 1
  const roles = ['agent', 'provider']
  const mimeBySuffix = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }
  const maxImage = 2 * 1024 * 1024
  const maxTotal = 16 * 1024 * 1024
  const manifest = assets => ({ format, version, assets })

  function checkRaster(bytes, mime) {
    const starts = (index, text) => Array.from(text, char => char.charCodeAt(0)).every((value, offset) => bytes[index + offset] === value)
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const matches = (mime === 'image/png' && bytes.length >= 57 && starts(0, '\x89PNG\r\n\x1a\n') && view.getUint32(8) === 13 && starts(12, 'IHDR') && starts(bytes.length - 8, 'IEND')) ||
      (mime === 'image/jpeg' && bytes.length > 16 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 && bytes[bytes.length - 2] === 255 && bytes[bytes.length - 1] === 217) ||
      (mime === 'image/webp' && bytes.length > 20 && starts(0, 'RIFF') && starts(8, 'WEBP') && starts(12, 'VP8') && view.getUint32(4, true) + 8 === bytes.length)
    if (!matches) throw Error('图片内容与格式不符，请使用 PNG、JPEG 或 WebP。')
    if (mime === 'image/png' && (view.getUint32(16) > 4096 || view.getUint32(20) > 4096)) throw Error('图标尺寸最大为 4096 × 4096 像素。')
  }

  function cleanPath(value) {
    if (typeof value !== 'string' || /[\\:\u0000-\u001f]/.test(value) || value.split('/').some(part => !part || part === '.' || part === '..')) throw Error('图片路径须在所选文件夹内。')
    return value
  }

  function bytesData(bytes, mime) {
    let text = ''
    for (let start = 0; start < bytes.length; start += 8192) text += String.fromCharCode(...bytes.subarray(start, start + 8192))
    return `data:${mime};base64,${btoa(text)}`
  }

  async function readImage(file) {
    if (!file || file.size > maxImage) throw Error('每张图片最大 2 MiB。')
    const suffix = file.name.split('.').pop().toLowerCase()
    const mime = mimeBySuffix[suffix]
    if (!Object.hasOwn(mimeBySuffix, suffix)) throw Error(`${file.name} 的格式不受支持，请使用 PNG、JPEG 或 WebP。`)
    const bytes = new Uint8Array(await file.arrayBuffer())
    checkRaster(bytes, mime)
    const url = bytesData(bytes, mime)
    await decodeImage(url, file.name)
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    const hash = Array.from(digest, value => value.toString(16).padStart(2, '0')).join('')
    return { url, hash }
  }

  async function decodeImage(url, name) {
    const img = new Image()
    img.src = url
    try { await img.decode() } catch { throw Error(`无法读取 ${name} 的图片内容。`) }
    if (img.naturalWidth > 4096 || img.naturalHeight > 4096) throw Error(`${name} 超过 4096 × 4096 像素。`)
  }

  async function files(selection, role) {
    if (!roles.includes(role)) throw Error('先选择图标角色。')
    const input = Array.from(selection || [])
    if (!input.length) throw Error('请选择图片或含有图片的文件夹。')
    const pathOf = file => file.webkitRelativePath || file.name
    const images = input.filter(file => Object.hasOwn(mimeBySuffix, file.name.split('.').pop().toLowerCase()) && !pathOf(file).split('/').some(part => part.startsWith('.')))
    if (!images.length) throw Error('未找到 PNG、JPEG 或 WebP 图片。')
    if (images.reduce((total, file) => total + file.size, 0) > maxTotal) throw Error('单次导入最大 16 MiB。')
    const assets = [], errors = []
    for (const file of images) {
      const withinFolder = file.webkitRelativePath?.split('/').slice(1).join('/')
      const sourcePath = withinFolder || file.name
      try {
        const { url, hash } = await readImage(file)
        assets.push({ id: `${role}-${hash}`, role, name: file.name.replace(/\.[^.]+$/, ''), sourcePath: cleanPath(sourcePath), dataUrl: url })
      } catch (error) { errors.push({ sourcePath, message: error.message }) }
    }
    return { manifest: manifest(assets), errors }
  }

  return { files }
})()
