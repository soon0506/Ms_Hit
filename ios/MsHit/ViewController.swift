import UIKit
import WebKit

class ViewController: UIViewController, WKNavigationDelegate, WKUIDelegate {
    var webView: WKWebView!

    override func viewDidLoad() {
        super.viewDidLoad()
        setupWebView()
        loadLocalGame()
    }

    private func setupWebView() {
        let preferences = WKWebpagePreferences()
        preferences.allowsContentJavaScript = true

        let configuration = WKWebViewConfiguration()
        configuration.defaultWebpagePreferences = preferences
        configuration.allowsInlineMediaPlayback = true

        // Enable Web Audio & Autoplay without tap restriction in WKWebView
        configuration.mediaTypesRequiringUserActionForPlayback = []

        webView = WKWebView(frame: view.bounds, configuration: configuration)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.scrollView.isScrollEnabled = false
        webView.backgroundColor = UIColor(red: 7/255, green: 13/255, blue: 30/255, alpha: 1.0)
        
        view.addSubview(webView)
    }

    private func loadLocalGame() {
        // Find the root folder containing index.html and assets
        guard let bundlePath = Bundle.main.resourcePath else {
            print("Failed to find main bundle path")
            return
        }

        let webAppPath = (bundlePath as NSString).appendingPathComponent("www")
        let indexPath = (webAppPath as NSString).appendingPathComponent("index.html")
        let indexURL = URL(fileURLWithPath: indexPath)
        let readAccessURL = URL(fileURLWithPath: webAppPath)

        if FileManager.default.fileExists(atPath: indexPath) {
            // Load index.html with full read access to local JS/CSS module files
            webView.loadFileURL(indexURL, allowingReadAccessTo: readAccessURL)
        } else {
            print("index.html not found at path: \(indexPath)")
        }
    }

    override var prefersStatusBarHidden: Bool {
        return true
    }
}
