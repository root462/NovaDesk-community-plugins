import AppKit
import WebKit

private let chatHosts = ["xipuai.xjtlu.edu.cn", "xipuai-xjtlu-edu-cn-s.xjtlu.edu.cn"]

private func secureHost(_ url: URL?) -> String? {
    guard let url, url.scheme == "https", url.user == nil, url.password == nil,
          url.port == nil || url.port == 443 else { return nil }
    return url.host?.lowercased()
}

private enum Frontend: String {
    case v3, modern

    var path: String { self == .v3 ? "/v3/chat" : "/chat" }

    func matches(_ url: URL?) -> Bool {
        guard let host = secureHost(url), chatHosts.contains(host), let url else { return false }
        return [path, path + "/"].contains(url.path(percentEncoded: true))
    }
}

private func isSignIn(_ url: URL?) -> Bool {
    guard let url, let host = secureHost(url) else { return false }
    if ["uim.xjtlu.edu.cn", "sso.xjtlu.edu.cn"].contains(host) { return true }
    guard host.hasSuffix(".xjtlu.edu.cn") else { return false }
    let path = url.path.lowercased()
    var fragment = url.fragment?.lowercased() ?? ""
    if fragment.hasPrefix("!") { fragment.removeFirst() }
    let loginRoute = fragment == "/login" || fragment.hasPrefix("/login?") || fragment.hasPrefix("/login/")
    return ["/por/login.csp", "/por/login_psw.csp"].contains(path)
        || (["/portal", "/portal/", "/portal/index.html"].contains(path) && loginRoute)
        || (chatHosts.contains(host) && loginRoute)
        || (chatHosts.contains(host) && ["/login", "/login/", "/logout", "/logout/", "/v3/login", "/v3/login/", "/v3/logout", "/v3/logout/"].contains(path))
}

private let chatDocument = #"window === window.top && location.origin === origin && [path, path + "/"].includes(location.pathname)"#

private func readyModels(_ value: Any?) -> [[String: Any]]? {
    guard let rows = value as? [[String: Any]], !rows.isEmpty else { return nil }
    var models: [[String: Any]] = []
    var ids = Set<String>()
    for row in rows {
        guard let id = row["id"] as? String, let name = row["name"] as? String,
              [id, name].allSatisfy({ !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && $0.rangeOfCharacter(from: .controlCharacters) == nil }),
              ids.insert(id).inserted else { return nil }
        var model: [String: Any] = ["id": id, "name": name]
        if let flag = row["multimodal"] as? NSNumber, CFGetTypeID(flag) == CFBooleanGetTypeID(), flag.boolValue {
            model["multimodal"] = true
        }
        models.append(model)
    }
    return models
}

// Keep the factory and dispatch function in this invocation's closure. Only cancellation
// remains reachable in the page while the job is running.
private func requestScript(factory: String, legacyWeb: String?) -> String {
    """
    if (!(\(chatDocument))) return false;
    const cancelEvent = "xipu-cancel-" + nonce;
    const dispatch = (
    \(factory)
    )({legacyWeb: (\(legacyWeb ?? "null")), emit(event) {
        if (event.job !== command.job) return;
        if (event.kind === "done" || event.kind === "error") window.removeEventListener(cancelEvent, cancel);
        window.webkit.messageHandlers.xipuEvent.postMessage({nonce, event});
    }});
    function cancel() { dispatch({type: "cancel", job: command.job}); }
    window.addEventListener(cancelEvent, cancel, {once: true});
    try { dispatch(command); }
    catch (error) { window.removeEventListener(cancelEvent, cancel); throw error; }
    return true;
    """
}

// Read on a worker queue. A fragmented line has the same size limit as the Go bridge request.
private func readCommands(_ fd: Int32, receive: (Data) -> Void) -> String {
    var line = Data()
    var buffer = [UInt8](repeating: 0, count: 64 * 1024)
    while true {
        let count = read(fd, &buffer, buffer.count)
        if count == 0 { return line.isEmpty ? "Parent disconnected." : "Incomplete parent request." }
        if count < 0 {
            if errno == EINTR { continue }
            return "Could not read the parent pipe."
        }
        var remaining = buffer[..<count]
        while !remaining.isEmpty {
            let end = remaining.firstIndex(of: 10) ?? remaining.endIndex
            guard line.count + end - remaining.startIndex <= 24 * 1024 * 1024 else {
                return "Parent request exceeded the 24 MiB limit."
            }
            line.append(contentsOf: remaining[..<end])
            if end == remaining.endIndex { break }
            receive(line)
            line.removeAll(keepingCapacity: false)
            remaining = remaining[(end + 1)...]
        }
    }
}

@available(macOS 14.0, *)
@MainActor
private final class WebSession: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, NSWindowDelegate, WKScriptMessageHandler {
    let frontend: Frontend
    let store = WKWebsiteDataStore.nonPersistent()
    let script: String
    let worker: String
    let showLegacy: Bool
    var views: [WKWebView] = []
    var windows: [NSWindow] = []
    var reading = false
    var documentVersion = 0
    var finished = false
    var redirectedWindows = Set<ObjectIdentifier>()
    var stage = "loading the school entry page"
    var timer: Timer?
    var timeout: Timer?
    var signedInPage: WKWebView?
    var locationObservation: NSKeyValueObservation?
    var deadline: ContinuousClock.Instant?
    var active: (job: String, nonce: String)?
    var cancelling = false
    var pending: (job: String, data: Data)?

    init(frontend: Frontend, script: String, factory: String, legacyWeb: String?) {
        self.frontend = frontend
        self.script = script
        self.worker = requestScript(factory: factory, legacyWeb: legacyWeb)
        self.showLegacy = legacyWeb != nil
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        DispatchQueue.global(qos: .userInitiated).async {
            let reason = readCommands(STDIN_FILENO) { data in
                DispatchQueue.main.sync { self.receive(data) }
            }
            DispatchQueue.main.async { self.stop(reason) }
        }
        let page = makeView(WKWebViewConfiguration())
        let url = URL(string: "https://xipuai-xjtlu-edu-cn-s.xjtlu.edu.cn" + frontend.path)!
        page.load(URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData))
        timer = Timer.scheduledTimer(timeInterval: 1, target: self, selector: #selector(check), userInfo: nil, repeats: true)
        timeout = Timer.scheduledTimer(timeInterval: 570, target: self, selector: #selector(timedOut), userInfo: nil, repeats: false)
    }

    @objc func timedOut() { finish(["code": "login_timeout", "error": "Timed out while " + stage + "."]) }

    func makeView(_ config: WKWebViewConfiguration) -> WKWebView {
        config.websiteDataStore = store
        config.preferences.inactiveSchedulingPolicy = .none
        let page = WKWebView(frame: NSRect(x: 0, y: 0, width: 1000, height: 720), configuration: config)
        views.append(page)
        page.navigationDelegate = self
        page.uiDelegate = self
        let window = NSWindow(contentRect: page.frame, styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.title = "XIPU AI"
        window.contentView = page
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        windows.append(window)
        return page
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard navigationAction.targetFrame == nil else { return nil }
        if signedInPage != nil {
            if webView === signedInPage && isSignIn(navigationAction.request.url) { expire() }
            return nil
        }
        return makeView(configuration)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        if webView === signedInPage, action.targetFrame?.isMainFrame == true, isSignIn(action.request.url) {
            decisionHandler(.cancel)
            expire()
        } else { decisionHandler(.allow) }
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping @MainActor @Sendable (WKNavigationResponsePolicy) -> Void) {
        let chatUnauthorized = frontend.matches(response.response.url) && (response.response as? HTTPURLResponse)?.statusCode == 401
        if webView === signedInPage, response.isForMainFrame,
           isSignIn(response.response.url) || chatUnauthorized {
            decisionHandler(.cancel)
            expire()
        } else { decisionHandler(.allow) }
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        documentVersion += 1
        if webView === signedInPage { stop("The signed-in chat document was replaced.") }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if let url = webView.url, let host = url.host {
            stage = frontend.matches(url) ? "waiting for XIPU chat sign-in" : "waiting for the school to return from " + host + " to chat"
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        navigationFailed(webView, error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        navigationFailed(webView, error)
    }

    func navigationFailed(_ page: WKWebView, _ error: Error) {
        let failure = error as NSError
        guard signedInPage == nil || page === signedInPage, failure.code != NSURLErrorCancelled else { return }
        stop("School page navigation failed (error " + String(failure.code) + ").")
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if signedInPage == nil || webView === signedInPage { stop("The school WebKit process stopped.") }
    }

    func webViewDidClose(_ webView: WKWebView) { webView.window?.close() }

    func windowWillClose(_ notification: Notification) {
        guard let window = notification.object as? NSWindow else { return }
        if let view = window.contentView { redirectedWindows.remove(ObjectIdentifier(view)) }
        windows.removeAll { $0 === window }
        views.removeAll { $0 === window.contentView }
        if window.contentView === signedInPage || windows.isEmpty { stop("School window closed.") }
    }

    @objc func check() {
        guard !reading, !finished, signedInPage == nil else { return }
        guard let page = views.last(where: { !$0.isLoading && frontend.matches($0.url) && !isSignIn($0.url) }) else {
            // The gateway can return to its default frontend after interactive sign-in.
            let other: Frontend = frontend == .v3 ? .modern : .v3
            if let page = views.last(where: { !$0.isLoading && other.matches($0.url) && !isSignIn($0.url) }),
               let host = secureHost(page.url) {
                guard redirectedWindows.insert(ObjectIdentifier(page)).inserted else {
                    stop("The school did not open the selected XIPU AI frontend.")
                    return
                }
                page.load(URLRequest(url: URL(string: "https://" + host + frontend.path)!, cachePolicy: .reloadIgnoringLocalCacheData))
            }
            return
        }
        guard let originalURL = page.url, let host = secureHost(originalURL) else { return }
        reading = true
        let version = documentVersion
        let probe = "if (!(\(chatDocument))) return null; return await " + script + "();"
        page.callAsyncJavaScript(probe, arguments: ["origin": "https://" + host, "path": frontend.path],
                                 in: nil, in: .page) { result in
            self.reading = false
            guard !self.finished, self.documentVersion == version, self.views.contains(page), !page.isLoading, page.url == originalURL else { return }
            switch result {
            case .success(let value):
                guard let output = value as? [String: Any] else { return }
                if output["expired"] as? Bool == true {
                    self.expire()
                } else if let models = readyModels(output["models"]) {
                    self.windows.filter { !self.showLegacy || $0 !== page.window }.forEach { $0.orderOut(nil) }
                    if self.showLegacy {
                        page.window?.makeKeyAndOrderFront(nil)
                        NSApp.activate(ignoringOtherApps: true)
                    } else {
                        NSApp.setActivationPolicy(.accessory)
                    }
                    self.becomeReady(page, models: models)
                } else {
                    self.stop(output["error"] as? String ?? "The school returned no models.")
                }
            case .failure:
                self.stop("The catalog could not be read in the school page.")
            }
        }
    }

    func becomeReady(_ page: WKWebView, models: [[String: Any]]) {
        timer?.invalidate()
        timeout?.invalidate()
        signedInPage = page
        deadline = .now + .seconds(12 * 3600)
        // History API transitions can leave chat without a navigation delegate callback.
        locationObservation = page.observe(\.url, options: [.new]) { [weak self] _, change in
            let url = change.newValue ?? nil
            MainActor.assumeIsolated {
                if isSignIn(url) { self?.expire() }
                else if self?.frontend.matches(url) == false { self?.stop("The signed-in page left chat.") }
            }
        }
        page.configuration.userContentController.add(self, name: "xipuEvent")
        write(["ready": true, "models": models])
    }

    func receive(_ data: Data) {
        guard !finished else { return }
        guard let command = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let job = command["job"] as? String, !job.isEmpty, job.utf8.count <= 128 else {
            stop("Invalid parent request.")
            return
        }
        let type = command["type"] as? String
        if type == "cancel" {
            if pending?.job == job {
                pending = nil
                write(["type": "evt", "evt": ["kind": "done", "job": job, "message": "The school request was cancelled."]])
                return
            }
            guard let active, active.job == job, !cancelling, let page = signedInPage else { return }
            cancelling = true
            page.callAsyncJavaScript("window.dispatchEvent(new Event('xipu-cancel-' + nonce)); return true;",
                                     arguments: ["nonce": active.nonce], in: nil, in: .page) { result in
                if case .failure = result, self.active?.nonce == active.nonce {
                    self.stop("The school worker disconnected during cancellation.")
                }
            }
            return
        }
        guard type == "req", let op = command["op"] as? String, ["models", "chat"].contains(op),
              let payload = command["payload"] as? [String: Any] else {
            jobError(job, "Invalid school request.", "native_request_invalid")
            return
        }
        guard let page = signedInPage, let deadline else {
            jobError(job, "School sign-in is still in progress.", "tab_unavailable")
            return
        }
        guard active == nil else {
            if active?.job == job { stop("Duplicate active job identifier.") }
            // The Go bridge releases its slot as soon as it writes cancel to the pipe.
            else if cancelling && pending == nil { pending = (job, data) }
            else { jobError(job, "Another school request is active.", "bridge_busy") }
            return
        }
        let nonce = UUID().uuidString
        active = (job, nonce)
        if ContinuousClock.now >= deadline || isSignIn(page.url) { expire(); return }
        guard frontend.matches(page.url), let host = secureHost(page.url), !page.isLoading else {
            stop("The signed-in chat page is unavailable.")
            return
        }
        let request: [String: Any] = ["type": "req", "job": job, "op": op, "payload": payload]
        page.callAsyncJavaScript(worker, arguments: ["command": request, "origin": "https://" + host, "path": frontend.path, "nonce": nonce],
                                 in: nil, in: .page) { result in
            guard self.active?.nonce == nonce else { return }
            if (try? result.get()) as? Bool != true { self.stop("The school request worker disconnected.") }
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        let frame = message.frameInfo, origin = frame.securityOrigin
        guard !finished, message.name == "xipuEvent", let page = signedInPage, message.webView === page,
              frame.isMainFrame, frontend.matches(frame.request.url), frontend.matches(page.url),
              origin.protocol == "https", [0, 443].contains(origin.port),
              origin.host == secureHost(frame.request.url), origin.host == secureHost(page.url),
              let active, let body = message.body as? [String: Any], body["nonce"] as? String == active.nonce,
              let event = body["event"] as? [String: Any], event["job"] as? String == active.job,
              let kind = event["kind"] as? String, ["event", "result", "lifecycle", "done", "error"].contains(kind) else { return }
        let terminal = kind == "done" || kind == "error"
        if terminal {
            self.active = nil
            cancelling = false
        }
        let fields = ["job", "kind", "event", "result", "message", "code", "stage", "http_status", "school_code", "attachment_index"]
        write(["type": "evt", "evt": event.filter { fields.contains($0.key) }])
        guard terminal else { return }
        if event["code"] as? String == "school_auth_required" { expire() }
        else if let pending {
            self.pending = nil
            receive(pending.data)
        }
    }

    func jobError(_ job: String, _ message: String, _ code: String) {
        write(["type": "evt", "evt": ["kind": "error", "job": job, "message": message, "code": code,
                                      "stage": code == "school_auth_required" ? "authentication" : "connection"]])
    }

    func expire() { stop("School sign-in expired. Sign in to XIPU AI again.", expired: true) }

    func stop(_ reason: String, expired: Bool = false) {
        guard !finished else { return }
        if let active {
            self.active = nil
            jobError(active.job, reason, expired ? "school_auth_required" : "school_tab_disconnected")
        }
        if let pending {
            self.pending = nil
            jobError(pending.job, reason, expired ? "school_auth_required" : "school_tab_disconnected")
        }
        finish(expired ? ["expired": true, "error": reason] : ["error": reason])
    }

    func write(_ output: [String: Any]) {
        do {
            var data = try JSONSerialization.data(withJSONObject: output)
            data.append(10)
            try FileHandle.standardOutput.write(contentsOf: data)
        } catch {
            // A closed parent pipe ends the lifetime of the authenticated worker.
            finished = true
            NSApp.terminate(nil)
        }
    }

    func finish(_ output: [String: Any]) {
        guard !finished else { return }
        finished = true
        timer?.invalidate()
        timeout?.invalidate()
        locationObservation?.invalidate()
        signedInPage?.configuration.userContentController.removeScriptMessageHandler(forName: "xipuEvent")
        write(output)
        NSApp.terminate(nil)
    }
}

if #available(macOS 14.0, *), CommandLine.arguments.count == 4, CommandLine.arguments[1] == "serve",
   UUID(uuidString: CommandLine.arguments[2]) != nil, let frontend = Frontend(rawValue: CommandLine.arguments[3]) {
    MainActor.assumeIsolated {
        let showLegacy = frontend == .v3 && ProcessInfo.processInfo.environment["XIPU_LEGACY_WEB_SESSION"] == "1"
        let legacyWeb = showLegacy ? Bundle.main.url(forResource: "legacy-web", withExtension: "js")
            .flatMap { try? String(contentsOf: $0, encoding: .utf8) } : nil
        guard !showLegacy || legacyWeb != nil,
              let catalog = Bundle.main.url(forResource: "catalog", withExtension: "js"),
              let page = Bundle.main.url(forResource: "page", withExtension: "js"),
              let script = try? String(contentsOf: catalog, encoding: .utf8),
              let factory = try? String(contentsOf: page, encoding: .utf8) else {
            print(#"{"error":"Missing XIPU AI browser resources."}"#)
            exit(2)
        }
        signal(SIGPIPE, SIG_IGN)
        let app = NSApplication.shared
        app.setActivationPolicy(.regular)
        let session = WebSession(frontend: frontend, script: script, factory: factory, legacyWeb: legacyWeb)
        app.delegate = session
        withExtendedLifetime(session) { app.run() }
    }
} else {
    exit(2)
}
