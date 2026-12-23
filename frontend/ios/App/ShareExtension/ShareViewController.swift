import UIKit
import UniformTypeIdentifiers

/// Saves what was shared, shows a tick with what it saved where for a moment, and closes, so sharing takes one tap.
class ShareViewController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        Task { @MainActor in
            do {
                guard let text = await sharedText() else { throw CocoaError(.fileReadUnknown) }
                try ShareQueue.add(text)
                await showSaved(Self.savedWords(text))
                extensionContext?.completeRequest(returningItems: nil)
            } catch {
                extensionContext?.cancelRequest(withError: error)
            }
        }
    }

    /// The app's toast's words for a save, naming it by its first line, which the Inbox titles it by.
    static func savedWords(_ text: String) -> String {
        let name = text.split(whereSeparator: \.isNewline).first.map { $0.trimmingCharacters(in: .whitespaces) } ?? text
        return "Saved \(name) to Inbox."
    }

    /// A tick and the words, which VoiceOver reads out, held long enough to read before the sheet goes. Nothing fades.
    private func showSaved(_ words: String) async {
        let tick = UIImageView(image: UIImage(systemName: "checkmark"))
        tick.preferredSymbolConfiguration = UIImage.SymbolConfiguration(textStyle: .headline)
        tick.tintColor = .label
        tick.setContentHuggingPriority(.required, for: .horizontal)
        let label = UILabel()
        label.text = words
        label.font = .preferredFont(forTextStyle: .headline)
        label.adjustsFontForContentSizeCategory = true
        label.textColor = .label
        label.numberOfLines = 3
        let row = UIStackView(arrangedSubviews: [tick, label])
        row.spacing = 8
        row.alignment = .center
        row.isLayoutMarginsRelativeArrangement = true
        row.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 16, leading: 20, bottom: 16, trailing: 20)
        row.backgroundColor = .secondarySystemGroupedBackground
        row.layer.cornerRadius = 16
        row.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(row)
        NSLayoutConstraint.activate([
            row.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            row.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            row.leadingAnchor.constraint(greaterThanOrEqualTo: view.layoutMarginsGuide.leadingAnchor),
            row.trailingAnchor.constraint(lessThanOrEqualTo: view.layoutMarginsGuide.trailingAnchor),
        ])
        UIAccessibility.post(notification: .announcement, argument: words)
        // Long enough for VoiceOver to finish the words when it's on, which closing would cut off.
        try? await Task.sleep(nanoseconds: UIAccessibility.isVoiceOverRunning ? 2_500_000_000 : 700_000_000)
    }

    /// A link if there is one, because it's what a task will need, after the page's title when the app sharing it gives
    /// one, as a browser does. Otherwise the text.
    private func sharedText() async -> String? {
        let items = extensionContext?.inputItems as? [NSExtensionItem] ?? []
        let providers = items.flatMap { $0.attachments ?? [] }
        for provider in providers where provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
            if let url = try? await provider.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL {
                let address = url.absoluteString
                let title = items.lazy
                    .compactMap { ($0.attributedContentText ?? $0.attributedTitle)?.string }
                    .map { $0.components(separatedBy: .newlines).joined(separator: " ").trimmingCharacters(in: .whitespaces) }
                    .first { !$0.isEmpty && $0 != address }
                return title.map { "\($0)\n\(address)" } ?? address
            }
        }
        for provider in providers where provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
            if let text = try? await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String {
                let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
                if !trimmed.isEmpty { return trimmed }
            }
        }
        return nil
    }
}
