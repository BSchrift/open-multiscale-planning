import Capacitor
import QuickLook

/// An attachment opens in Quick Look, the system's own viewer, which can also share it or save it to Files. The page hands
/// over its bytes, which are kept in a temporary folder only while the viewer is up. open resolves once it shows.
@objc(MultiscaleFilesPlugin)
class FilesPlugin: CAPPlugin, CAPBridgedPlugin, QLPreviewControllerDataSource, QLPreviewControllerDelegate {
    let identifier = "MultiscaleFilesPlugin"
    let jsName = "MultiscaleFiles"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise),
    ]
    private let folder = FileManager.default.temporaryDirectory.appendingPathComponent("attachment", isDirectory: true)
    private var file: URL?

    @objc func open(_ call: CAPPluginCall) {
        // Only the name's last part, so no name reaches outside the folder.
        guard let name = call.getString("name").map({ ($0 as NSString).lastPathComponent }), !name.isEmpty,
              let data = call.getString("data").flatMap({ Data(base64Encoded: $0) }) else {
            call.reject("No file to open")
            return
        }
        DispatchQueue.main.async { [weak self] in
            guard let self, let presenter = self.bridge?.viewController else {
                call.reject("Nothing to show the file on")
                return
            }
            self.clear()
            // The file system takes names up to 255 bytes, which a long one in some scripts passes.
            let file = self.folder.appendingPathComponent(name.utf8.count > 255 ? "File.\((name as NSString).pathExtension)" : name)
            do {
                try FileManager.default.createDirectory(at: self.folder, withIntermediateDirectories: true)
                try data.write(to: file, options: .atomic)
            } catch {
                call.reject("The file couldn't be written")
                return
            }
            self.file = file
            let viewer = QLPreviewController()
            viewer.dataSource = self
            viewer.delegate = self
            (presenter.presentedViewController ?? presenter).present(viewer, animated: true) { call.resolve() }
        }
    }

    private func clear() {
        file = nil
        try? FileManager.default.removeItem(at: folder)
    }

    func numberOfPreviewItems(in controller: QLPreviewController) -> Int { file == nil ? 0 : 1 }

    func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
        (file ?? folder) as NSURL
    }

    func previewControllerDidDismiss(_ controller: QLPreviewController) { clear() }
}
