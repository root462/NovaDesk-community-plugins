'use strict'

// Use the existing light field, not a screen grab. Sample progressively wider
// parts of that field in the bevel. The rim is clipped by the circular host.
const vaneOptics = (() => {
  const bevels = new WeakMap()
  const reduced = matchMedia('(prefers-reduced-transparency: reduce), (forced-colors: active)')
  function bevel(size, radius) {
    const path = new Path2D()
    path.arc(size / 2, size / 2, radius * size / 2, 0, 2 * Math.PI)
    return path
  }
  function refract(ctx, field, x, y, width, height, dx, dy) {
    const size = ctx.canvas.width
    if (reduced.matches) return
    ctx.clearRect(0, 0, size, size)
    let bands = bevels.get(ctx)
    if (!bands || bands.size !== size) {
      bands = {size, outer:bevel(size,.947), inner:bevel(size,.837)}
      bevels.set(ctx,bands)
    }
    // Keep the optical centre nearly flat. No readback or temporary canvas.
    const u = x - width/2, v = y - height/2
    ctx.drawImage(field,u - width*.20 + dx*1.6, v - height*.20 + dy*1.6, width*1.4, height*1.4, 0, 0, size, size)
    ctx.save()
    ctx.clip(bands.outer)
    ctx.drawImage(field,u - width*.045 + dx, v - height*.045 + dy, width*1.09, height*1.09, 0, 0, size, size)
    ctx.clip(bands.inner)
    ctx.drawImage(field,u + width*.028 + dx*.38, v + height*.028 + dy*.38, width*.944, height*.944, 0, 0, size, size)
    ctx.restore()
  }
  return {refract, reduced}
})()
