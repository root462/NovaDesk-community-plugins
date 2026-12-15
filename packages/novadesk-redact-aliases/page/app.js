// The stand-ins page: settings.json's redactWords and redactAliases,
// edited in rows. This page is served by the plugin's own local service
// (the novadesk page itself only navigates the frame here — it is
// sandboxed with connect-src 'none' and can fetch nothing), so its calls
// are the relative api/state under whichever root served it: the
// service's own port in the desktop window, novadesk's proxy in novadesk
// web. The service
// validates with the gateway's own rules and refuses the save whole
// rather than writing a table the next Privacy-page save would choke on;
// its reason is shown here verbatim.
//
// Rows are the union of the word list and the stand-in table: a word with
// no stand-in shows with an empty替身 box (it goes as its placeholder),
// and a stand-in whose word left the list (deleted on the Privacy page)
// shows as dormant — kept, inert, until the word comes back, the same as
// the gateway treats it. 删除 on a row takes both out on save: the word
// leaves redactWords and its stand-in leaves redactAliases, nothing kept.
// A row can also add a word to the list: the word is what's masked, the
// stand-in is only what it goes as. The word itself is editable too:
// renaming a row deletes the old word (and its stand-in entry) and joins
// the new one, the stand-in following it; clearing the word box deletes
// the row's word outright.
(function () {
  "use strict"

  var root = document.getElementById("root")

  var serverState = null // {words, wordsAnyCase, wordsWhole, aliases}
  var rows = []
  var status = ""
  var error = ""
  var busy = false

  function el(tag, cls, text) {
    var n = document.createElement(tag)
    if (cls) n.className = cls
    if (text != null) n.textContent = text
    return n
  }

  // aliasWordBad mirrors the gateway's runtime fallback: such a word is
  // never put back raw, so its stand-in would never be used.
  function aliasWordBad(word) {
    return /["\\\x00-\x1f\x7f]/.test(word)
  }

  function buildRows(state) {
    var out = []
    var seen = {}
    state.words.forEach(function (w) {
      out.push({ word: w, origWord: w, standIn: state.aliases[w] || "", inWords: true, isNew: false, gone: false, addBack: false })
      seen[w] = true
    })
    Object.keys(state.aliases).forEach(function (w) {
      if (!seen[w]) out.push({ word: w, origWord: w, standIn: state.aliases[w], inWords: false, isNew: false, gone: false, addBack: false })
    })
    return out
  }

  // finalWords is the word list as the save will write it: removals out,
  // additions (new rows, dormant rows marked add-back) in.
  function finalWords() {
    var goneWords = {}
    rows.forEach(function (r) {
      if (!r.inWords) return
      if (r.gone || r.word.trim() !== r.origWord) goneWords[r.origWord] = true
    })
    var list = serverState.words.filter(function (w) { return !goneWords[w] })
    rows.forEach(function (r) {
      var w = r.word.trim()
      var joins = r.isNew || r.addBack || (r.inWords && w !== r.origWord)
      if (w && !r.gone && joins && list.indexOf(w) < 0) list.push(w)
    })
    return list
  }

  function badge(row, final) {
    var w = row.word.trim()
    var inList = final.indexOf(w) >= 0
    if (!inList && serverState.wordsAnyCase) {
      var f = w.toLowerCase()
      inList = final.some(function (x) { return x.toLowerCase() === f })
    }
    var as = row.standIn.trim()
    if (row.gone) return [row.inWords ? "将删除（词与替身）" : "将删除替身", true]
    if (row.inWords && !row.isNew && w === "") return ["词已清空，将删除该词", true]
    if (w && rows.some(function (o) { return o !== row && !o.gone && o.word.trim() === w })) return ["与另一行同名，保存后只留一行", true]
    if (row.inWords && w !== row.origWord) return ["将改名为「" + w + "」" + (as ? "（替身跟随）" : ""), false]
    if (as && !inList) return ["休眠（词不在词表，不生效）", false]
    if (as && aliasWordBad(w)) return ["词含引号/反斜杠，运行时退回占位符", true]
    if (as) return inList ? ["生效"] : ["将随保存加入词表"]
    return inList ? ["无替身（用占位符）"] : ["不在词表"]
  }

  function render() {
    root.textContent = ""
    root.appendChild(el("h2", "", "脱敏替身词"))
    root.appendChild(el("p", "note",
      "编辑 settings.json 里的脱敏词表（redactWords）和词→替身（redactAliases）。保存后下一个经网关的请求即生效，不用重启。" +
      "上行给供应商的始终是替身或占位符，原始词只留在这台机器上。"))
    if (serverState) {
      root.appendChild(el("p", "note",
        "大小写不敏感：" + (serverState.wordsAnyCase ? "开" : "关") +
        " · 整词匹配：" + (serverState.wordsWhole ? "开" : "关") +
        "（这两项在 Settings → Privacy 改，本页只读）"))
    }

    if (!serverState) {
      root.appendChild(el("p", "", status || "正在连接本地服务…"))
    } else {
      var grid = el("div", "rows")
      ;["词", "替身（留空 = {{TERM_…}} 占位符）", "状态", "操作"].forEach(function (h) {
        grid.appendChild(el("div", "head", h))
      })
      var final = finalWords()
      rows.forEach(function (row, i) {
        var wordInp = el("input")
        wordInp.type = "text"
        wordInp.value = row.word
        wordInp.disabled = row.gone
        wordInp.autocomplete = "off"
        wordInp.spellcheck = false
        wordInp.placeholder = "要脱敏的词"
        wordInp.addEventListener("input", function () { row.word = wordInp.value; refreshBadge() })

        var asInp = el("input")
        asInp.type = "text"
        asInp.value = row.standIn
        asInp.autocomplete = "off"
        asInp.spellcheck = false
        asInp.placeholder = "上行替换成"
        asInp.disabled = row.gone
        asInp.addEventListener("input", function () { row.standIn = asInp.value; refreshBadge() })

        var b = badge(row, final)
        var badgeEl = el("span", "badge" + (b[1] ? " warn" : ""), b[0])
        // Typing updates only the badge: a full render would rebuild the
        // inputs and drop focus (and the caret) mid-word.
        function refreshBadge() {
          var nb = badge(row, finalWords())
          badgeEl.textContent = nb[0]
          badgeEl.className = "badge" + (nb[1] ? " warn" : "")
        }

        var ops = el("span")
        if (row.isNew) {
          var del = el("button", "rowbtn", "删除行")
          del.type = "button"
          del.addEventListener("click", function () { rows.splice(i, 1); render() })
          ops.appendChild(del)
        } else if (row.inWords) {
          var tog = el("button", "rowbtn", row.gone ? "撤销删除" : "删除")
          tog.type = "button"
          tog.addEventListener("click", function () { row.gone = !row.gone; render() })
          ops.appendChild(tog)
        } else {
          var back = el("button", "rowbtn", row.addBack ? "已标记加回" : "加回词表")
          back.type = "button"
          back.disabled = row.addBack || row.gone
          back.addEventListener("click", function () { row.addBack = true; render() })
          var drop = el("button", "rowbtn", row.gone ? "撤销删除" : "删除")
          drop.type = "button"
          drop.addEventListener("click", function () { row.gone = !row.gone; render() })
          ops.appendChild(back, document.createTextNode(" "), drop)
        }
        grid.append(wordInp, asInp, badgeEl, ops)
      })
      root.appendChild(grid)

      var add = el("button", "", "＋ 加一行")
      add.type = "button"
      add.addEventListener("click", function () {
        rows.push({ word: "", origWord: "", standIn: "", inWords: false, isNew: true, gone: false, addBack: false })
        render()
      })

      var save = el("button", "", busy ? "保存中…" : "保存")
      save.type = "button"
      save.disabled = busy
      save.addEventListener("click", saveAll)

      var reload = el("button", "", "重新读取")
      reload.type = "button"
      reload.disabled = busy
      reload.addEventListener("click", function () { load(true) })

      var bar = el("div", "bar")
      bar.append(save, reload, add)
      if (status) bar.appendChild(el("span", "note", status))
      root.appendChild(bar)
    }
    if (error) root.appendChild(el("p", "error", error))
    root.appendChild(el("p", "note", "本页只读写 settings.json 的 redactWords 与 redactAliases 两个键；服务在本机 127.0.0.1 上运行。"))
  }

  function payload() {
    var aliases = {}
    var addWords = []
    var removeWords = []
    rows.forEach(function (r) {
      var w = r.word.trim()
      if (!w) {
        // A cleared word box on an existing row deletes that word.
        if (r.inWords && !r.isNew) removeWords.push(r.origWord)
        return
      }
      if (r.gone) {
        // Deleted on the page: out of both lists, nothing kept dormant.
        if (r.inWords) removeWords.push(r.origWord)
        return
      }
      var a = r.standIn.trim()
      if (a) aliases[w] = a
      if (r.inWords && w !== r.origWord) removeWords.push(r.origWord)
      if (r.isNew || r.addBack || (r.inWords && w !== r.origWord)) addWords.push(w)
    })
    return { aliases: aliases, addWords: addWords, removeWords: removeWords }
  }

  function api(path, init) {
    return fetch(path, init).then(function (res) {
      return res.text().then(function (text) {
        var body = null
        try { body = JSON.parse(text) } catch (e) { /* plain error text */ }
        if (!res.ok) throw new Error((body && body.error) || ("HTTP " + res.status))
        return body
      })
    })
  }

  function load(retry) {
    var tries = retry ? 30 : 1
    var go = function (n) {
      return api("api/state").then(function (state) {
        serverState = state
        rows = buildRows(state)
        error = ""
        status = ""
        render()
      }).catch(function (e) {
        if (n < tries) {
          status = "正在连接本地服务…"
          render()
          return new Promise(function (res) { setTimeout(res, 500) }).then(function () { return go(n + 1) })
        }
        error = "连不上本地服务：" + e.message + "（插件是否已开启？服务端口是否被占用？）"
        render()
      })
    }
    return go(0)
  }

  function saveAll() {
    busy = true
    status = "保存中…"
    error = ""
    render()
    api("api/state", {
      method: "POST",
      // text/plain keeps the desktop window's cross-origin call a simple
      // request (no preflight); the service parses the JSON either way.
      headers: { "Content-Type": "text/plain; charset=utf-8" },
      body: JSON.stringify(payload()),
    }).then(function (state) {
      serverState = state
      rows = buildRows(state)
      busy = false
      status = "已保存，下一个请求即生效。"
      render()
    }).catch(function (e) {
      busy = false
      status = ""
      error = e.message
      render()
    })
  }

  render()
  load(true)
})()
