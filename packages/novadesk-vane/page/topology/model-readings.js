'use strict'

const modelOrders = new Map()
function providerModelGroups() {
  const groups = new Map()
  for (const flow of state.playback ? [] : liveFlows()) {
    if (!flow.provider || !['attempt', 'responding'].includes(flow.phase)) continue
    if (!groups.has(flow.provider)) groups.set(flow.provider, new Map())
    const models = groups.get(flow.provider), name = flow.model || '模型未知'
    if (!models.has(name)) models.set(name, { name, count: 0, waiting: 0, unmeasured: 0, measured: 0, rate: 0 })
    const model = models.get(name)
    model.count++
    if (flow.phase === 'attempt') model.waiting++
    else {
      const rate = flow.liveRate
      if (Number.isFinite(rate)) { model.rate += rate; model.measured++ }
      else model.unmeasured++
    }
  }
  for (const [id, models] of groups) {
    const names = [...models.keys()]
    const previous = modelOrders.get(id)
    const same = previous?.length === names.length && previous.every(name => models.has(name))
    if (!same) modelOrders.set(id, names.sort((a, b) => models.get(b).rate - models.get(a).rate || a.localeCompare(b)))
    groups.set(id, modelOrders.get(id).map(name => models.get(name)))
  }
  for (const id of modelOrders.keys()) if (!groups.has(id)) modelOrders.delete(id)
  return groups
}
function modelRateLabel(model, unit = true) {
  if (!model.measured) return model.unmeasured ? '待测' : '待首内容'
  return `${model.unmeasured ? '≥' : ''}${Math.round(model.rate)}${unit ? ' tok/s' : ''}`
}
function totalModelRate(models) {
  return modelRateLabel(models.reduce((total, model) => ({ measured: total.measured + model.measured,
    unmeasured: total.unmeasured + model.unmeasured, rate: total.rate + model.rate }), { measured: 0, unmeasured: 0, rate: 0 }))
}
function modelName(name) { return name.replace(/^gpt-/i, 'GPT-').replace(/-(astra|sol)$/i, (_, suffix) => ' ' + suffix[0].toUpperCase() + suffix.slice(1)).replace(/^sonnet$/i, 'Sonnet') }
function modelSpeedMarkup(model) {
  return `<span class="model-speed"${model.measured ? ' data-measured' : ''}>${modelRateLabel(model, false)}${model.measured ? '<small class="model-unit"> tok/s</small>' : ''}</span>`
}
function modelRow(model) {
  return `<span class="model-reading"><span class="model-name" title="${model.name}">${modelName(model.name)}</span><small class="model-count">${model.count} 路${model.waiting ? ` · ${model.waiting} 等待` : ''}</small>${modelSpeedMarkup(model)}</span>`
}
function nodeModelReading(models) {
  if (!models?.length) return ''
  const model = models[0], extra = models.length - 1
  return `${modelSpeedMarkup(model)}<span class="model-caption" title="${model.name}${extra ? `，另有 ${extra} 个模型` : ''}"><span class="model-name">${modelName(model.name)}</span>${extra ? `<small class="model-more" aria-label="另有 ${extra} 个模型">+${extra}<span> 模型</span></small>` : ''}</span>`
}
function updateModelMarkup(element, markup) {
  if (element.dataset.reading !== markup) {
    element.dataset.reading = markup
    element.innerHTML = markup
  }
  if (element.hidden !== !markup) element.hidden = !markup
}
function renderModelReadings() {
  vaneNodeStyles.sampleTraffic(outputRate)
  const groups = providerModelGroups()
  for (const card of $('providers').querySelectorAll('.node-card:not([inert])')) {
    const models = groups.get(card.dataset.node)
    const markup = nodeModelReading(models)
    card.toggleAttribute('data-live-models', Boolean(markup))
    card.querySelector('.node-value').hidden = Boolean(markup)
    updateModelMarkup(card.querySelector('.node-models'), markup)
  }
  const models = state.focus && groups.get(state.focus)
  const detail = $('provider-models')
  const markup = models?.length ? `<div class="model-detail-head"><span>活动模型 · ${models.length}</span><strong>${totalModelRate(models)}</strong></div><div class="model-detail-list">${models.map(modelRow).join('')}</div>` : ''
  updateModelMarkup(detail, markup)
  updateRequestSpeed()
}
