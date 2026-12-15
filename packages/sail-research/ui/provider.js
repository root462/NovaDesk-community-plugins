const q = selector => document.querySelector(selector)
const mode = q('#mode')
const messages = {
  en:{title:'Sail service tier',label:'Default service tier',save:'Save tier',saved:'Saved'},
  zh:{title:'Sail 服务档位',label:'默认服务档位',save:'保存档位设置',saved:'已保存'},
}
let words = messages.en
let saved = false

function setLanguage({lang}) {
  words = /^zh(?:-|$)/i.test(lang) ? messages.zh : messages.en
  document.title = words.title
  q('#label').textContent = words.label
  q('button').textContent = words.save
  if (saved) q('output').textContent = words.saved
}

async function load() {
  setLanguage(await novadesk.ready)
  novadesk.onTheme(setLanguage)
  const options = await novadesk.options.get() || {}
  mode.value = ['asap','balanced'].includes(options.mode) ? options.mode : 'flex'
  q('button').disabled = false
}
q('form').onsubmit = async event => {
  event.preventDefault()
  q('button').disabled = true
  try {
    await novadesk.options.set({mode:mode.value})
    saved = true
    q('output').textContent = words.saved
  } catch (e) {
    saved = false
    q('output').textContent = e.message
  } finally { q('button').disabled = false }
}
load().catch(e=>{ q('output').textContent = e.message })
