import UIKit
import WebKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication,
                     configurationForConnecting session: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "TripTrek", sessionRole: session.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: scene)
        let navigation = UINavigationController(rootViewController: TravelController())
        window.rootViewController = navigation
        window.tintColor = UIColor { traits in
            traits.userInterfaceStyle == .dark
                ? UIColor(red: 1, green: 0.62, blue: 0.44, alpha: 1)
                : UIColor(red: 0.65, green: 0.20, blue: 0.05, alpha: 1)
        }
        self.window = window
        window.makeKeyAndVisible()
    }
}

// Локальный план и полный сайт разделяют хранилище WebKit. Приложение
// не перехватывает cookie, не добавляет заголовки и не меняет политику CORS.
private enum Destination {
    static let home = URL(string: "https://triptrek.guild-ledger.net.by/__triptrek_mobile__/")!

    static func trusted(_ url: URL) -> Bool {
        url.scheme?.lowercased() == "https" && url.host?.lowercased() == home.host
            && (url.port == nil || url.port == 443) && url.user == nil && url.password == nil
    }

    static func local(_ url: URL) -> Bool {
        let base = url.absoluteString.prefix { $0 != "#" }
        return base == home.absoluteString || base == "about:blank"
    }
}

final class TravelController: UIViewController, WKNavigationDelegate {
    // Только полный режим получает URL. Стартовый HTML всегда читается из приложения.
    private let start: URLRequest?
    private let browser: WKWebView
    private let loading = UIActivityIndicatorView(style: .medium)
    private let errorView = UIStackView()
    private lazy var previous = UIBarButtonItem(
        title: "Назад", style: .plain, target: self, action: #selector(back)
    )
    private var needsRefresh = true
    private var failedRequest: URLRequest?
    private var historyObservation: NSKeyValueObservation?

    init(start: URLRequest? = nil) {
        self.start = start
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.applicationNameForUserAgent = "TripTrekNative/1"
        browser = WKWebView(frame: .zero, configuration: config)
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        let paper = UIColor(named: "Paper") ?? .systemBackground
        view.backgroundColor = paper
        browser.isOpaque = false
        browser.backgroundColor = paper
        browser.scrollView.backgroundColor = paper
        browser.scrollView.contentInsetAdjustmentBehavior = .never
        browser.navigationDelegate = self
        // Свайп в локальном режиме не должен вернуть снимок до смены аккаунта.
        // Переход из #plan на список обрабатывает кнопка самого клиента.
        browser.allowsBackForwardNavigationGestures = start != nil
        navigationItem.backButtonTitle = "В дорогу"
        if start != nil {
            let reload = UIBarButtonItem(barButtonSystemItem: .refresh, target: self, action: #selector(retry))
            reload.accessibilityLabel = "Обновить"
            previous.isEnabled = false
            navigationItem.rightBarButtonItems = [reload, previous]
            historyObservation = browser.observe(\.canGoBack, options: [.new]) { [weak self] view, _ in
                DispatchQueue.main.async { self?.previous.isEnabled = view.canGoBack }
            }
        }

        let message = UILabel()
        message.text = "Не удалось открыть TripTrek.\nПроверьте связь и попробуйте ещё раз."
        message.textAlignment = .center
        message.font = .preferredFont(forTextStyle: .body)
        message.adjustsFontForContentSizeCategory = true
        message.numberOfLines = 0
        let button = UIButton(configuration: .filled())
        button.setTitle("Повторить", for: .normal)
        button.addTarget(self, action: #selector(retry), for: .touchUpInside)
        errorView.addArrangedSubview(message)
        errorView.addArrangedSubview(button)
        errorView.axis = .vertical
        errorView.spacing = 20
        errorView.isHidden = true
        for item: UIView in [browser, errorView, loading] {
            item.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(item)
        }
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            browser.topAnchor.constraint(equalTo: safe.topAnchor),
            browser.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
            browser.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            browser.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            errorView.centerXAnchor.constraint(equalTo: safe.centerXAnchor),
            errorView.centerYAnchor.constraint(equalTo: safe.centerYAnchor),
            errorView.widthAnchor.constraint(lessThanOrEqualTo: safe.widthAnchor, constant: -48),
            button.heightAnchor.constraint(greaterThanOrEqualToConstant: 48),
            loading.centerXAnchor.constraint(equalTo: safe.centerXAnchor),
            loading.centerYAnchor.constraint(equalTo: safe.centerYAnchor)
        ])
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        navigationController?.setNavigationBarHidden(start == nil, animated: animated)
        if needsRefresh {
            needsRefresh = false
            retry()
        }
    }

    @objc private func retry() {
        errorView.isHidden = true
        if let start = start {
            loading.startAnimating()
            // Не воспроизводим POST при повторе или восстановлении WebKit.
            browser.load(failedRequest ?? browser.url.flatMap { Destination.trusted($0) ? URLRequest(url: $0) : nil } ?? start)
        } else {
            guard let file = Bundle.main.url(forResource: "index", withExtension: "html"),
                  let page = try? String(contentsOf: file, encoding: .utf8) else {
                fail(nil)
                return
            }
            browser.isHidden = true
            browser.loadHTMLString(page, baseURL: Destination.home)
        }
    }

    @objc private func back() {
        if browser.canGoBack {
            browser.goBack()
        } else {
            navigationController?.popViewController(animated: true)
        }
    }

    private func fail(_ url: URL?) {
        loading.stopAnimating()
        failedRequest = url.flatMap { Destination.trusted($0) ? URLRequest(url: $0) : nil }
        browser.isHidden = true
        errorView.isHidden = false
        previous.isEnabled = browser.canGoBack
        UIAccessibility.post(notification: .screenChanged, argument: errorView.arrangedSubviews.first)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler decide: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decide(.cancel); return }
        if action.targetFrame?.isMainFrame == false {
            decide(Destination.trusted(url) || url.absoluteString == "about:blank" ? .allow : .cancel)
            return
        }
        if Destination.local(url) {
            if start == nil {
                decide(.allow) // Включая about:blank и локальную запись истории #plan.
            } else {
                decide(.cancel)
                if Destination.trusted(url) { navigationController?.popViewController(animated: true) }
            }
            return
        }
        if Destination.trusted(url) {
            if start != nil && action.targetFrame != nil { decide(.allow); return }
            decide(.cancel)
            guard action.navigationType == .linkActivated, action.sourceFrame.isMainFrame,
                  action.request.httpMethod == "GET" else { return }
            if start == nil {
                // Возврат после входа или выхода требует заново проверить владельца копий.
                needsRefresh = true
                navigationController?.pushViewController(TravelController(start: action.request), animated: true)
            } else {
                browser.load(action.request)
            }
            return
        }
        decide(.cancel)
        guard action.navigationType == .linkActivated, action.sourceFrame.isMainFrame,
              let scheme = url.scheme?.lowercased(), ["https", "http", "mailto", "tel"].contains(scheme),
              url.user == nil, url.password == nil else { return }
        UIApplication.shared.open(url, options: [:]) { [weak self] opened in
            guard let self = self, !opened, self.presentedViewController == nil else { return }
            let alert = UIAlertController(title: "Ссылка не открылась",
                                          message: "Проверьте, есть ли подходящее приложение.", preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Закрыть", style: .cancel))
            self.present(alert, animated: true)
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        loading.stopAnimating()
        failedRequest = nil
        browser.isHidden = false
        errorView.isHidden = true
        previous.isEnabled = browser.canGoBack
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let ns = error as NSError
        if ns.domain == NSURLErrorDomain && ns.code == NSURLErrorCancelled { return }
        // WebKit может сообщить об отмене перехода, который мы открыли в другом приложении.
        if ns.domain == "WebKitErrorDomain" && ns.code == 102 { return }
        fail(ns.userInfo[NSURLErrorFailingURLErrorKey] as? URL)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { fail(webView.url) }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        fail(webView.url)
    }
}
