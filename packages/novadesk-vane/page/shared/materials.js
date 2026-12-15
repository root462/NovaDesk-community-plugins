'use strict'

const vaneMaterialModes = { solid: '实色', translucent: '半透明', glass: '玻璃' }
const vaneDefaultMaterials = { canvasMaterial: 'glass', controlMaterial: 'glass' }

function vaneMaterialRow(name, label) {
  const choices = Object.entries(vaneMaterialModes).map(([mode, text]) =>
    `<label><input type="radio" name="${name}" value="${mode}"${mode === vaneDefaultMaterials[name] ? ' checked' : ''}><span>${text}</span></label>`).join('')
  return `<div class="vane-setting-row vane-choice-row" role="group" aria-labelledby="vane-${name}-label">
    <strong id="vane-${name}-label">${label}</strong><div class="vane-setting-choices">${choices}</div>
  </div>`
}

function applyVaneMaterials(settings) {
  for (const [name, fallback] of Object.entries(vaneDefaultMaterials)) {
    const value = settings[name]
    document.documentElement.dataset[name] = Object.hasOwn(vaneMaterialModes, value) ? value : fallback
  }
}
