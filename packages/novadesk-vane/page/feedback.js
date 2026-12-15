// The settings dialog sits in the browser's top layer. Use its surface while open.
const vaneFeedback = {
  show(text, tone = 'success', origin) {
    const settings = document.getElementById('vane-options')
    uiNotifications.show(settings?.open ? settings : document.body, text, { tone, origin })
  },
  copySelection() {
    try { return document.execCommand('copy') } catch { return false }
  },
  result(details, title, items) {
    details.open = false
    details.querySelector('summary').textContent = title
    details.querySelector('ul').replaceChildren(...items.map(text => {
      const item = document.createElement('li')
      item.textContent = text
      return item
    }))
    details.hidden = false
  },
}
