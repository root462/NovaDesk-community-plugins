// Desktop hero light field. Each cloud has two offset washes inside a soft oval mask.
const vaneCloudArt = (() => {
  const colors = ['#57b7ad', '#ad8ecf', '#d295ac']
  const daylight = ['#368f92', '#8e78b3', '#b47790']
  // Width, height and gradient centre/radii are proportional to the Desktop artwork.
  const shapes = [
    [164, 108, [.46,.44,.44,.98,.72], [.34,.58,.66,.62,.80]],
    [152, 132, [.54,.56,.98,.44,.72], [.68,.44,.56,.84,.80]],
    [156, 96, [.50,.62,.58,1,.71], [.46,.34,.84,.54,.80]],
  ]
  function cloud(i, light = false) {
    const palette = light ? daylight : colors
    const [width,height,...layers] = shapes[i], id = `mist${i}`
    const gradients = layers.map(([x,y,rx,ry,fade],j) =>
      `<radialGradient id="${id}-${j}" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="translate(${(x-.5)*width} ${(y-.5)*height}) scale(${rx*width*fade} ${ry*height*fade})"><stop stop-color="${palette[(i+j)%3]}" stop-opacity="${j ? .46 : .76}"/><stop offset="1" stop-color="${palette[(i+j)%3]}" stop-opacity="0"/></radialGradient>`)
    return `<defs>${gradients.join('')}<filter id="${id}-soft" filterUnits="userSpaceOnUse" x="-128" y="-128" width="256" height="256"><feGaussianBlur stdDeviation="9"/></filter></defs><g filter="url(#${id}-soft)">${[1,0].map(j=>`<ellipse rx="${width/2}" ry="${height/2}" fill="url(#${id}-${j})"/>`).join('')}</g>`
  }
  const textures = [[], []], loading = []
  function prepare(light) {
    const mode = Number(light)
    loading[mode] ??= Promise.all(shapes.map(async (_,i) => {
      const image = new Image(256,256)
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="-128 -128 256 256">${cloud(i,light)}</svg>`
      image.src = `data:image/svg+xml,${encodeURIComponent(svg)}`
      await image.decode()
      const tile = document.createElement('canvas')
      tile.width = tile.height = 256
      tile.getContext('2d').drawImage(image,0,0)
      textures[mode][i] = tile
    }))
    return loading[mode]
  }
  return {cloud,prepare,texture: (i,light) => textures[Number(light)][i]}
})()
