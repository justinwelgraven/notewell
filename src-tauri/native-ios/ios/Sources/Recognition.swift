// Reading things on the iPhone itself (2026-12-16; see src/lib/recognize.ts for the page side):
// - `ocr`: text in a picture (Vision, on the device, English / Dutch / … detected per picture)
// - `transcribe`: spoken text in an audio clip (Speech, on the device when the language allows)
// - `webpage`: a web page's HTML for the readable copy in "Save to Notewell" (the page itself is blocked by CORS)
// - Scan Document in the attach menu (VisionKit's document camera): pages become pictures with their text read.

import Foundation
import Speech
import Tauri
import UIKit
import Vision
import VisionKit

struct DataArgs: Decodable {
  let data: String
}

struct TranscribeArgs: Decodable {
  let data: String
  let name: String?
  let lang: String?
}

struct WebpageArgs: Decodable {
  let url: String
}

enum Recognizer {
  /// The bytes in a data URL ("data:…;base64,…"), or plain base64.
  static func bytes(_ dataURL: String) -> Data? {
    let base64 = dataURL.firstIndex(of: ",").map { String(dataURL[dataURL.index(after: $0)...]) } ?? dataURL
    return Data(base64Encoded: base64, options: .ignoreUnknownCharacters)
  }

  static func orientation(_ o: UIImage.Orientation) -> CGImagePropertyOrientation {
    switch o {
    case .up: return .up
    case .down: return .down
    case .left: return .left
    case .right: return .right
    case .upMirrored: return .upMirrored
    case .downMirrored: return .downMirrored
    case .leftMirrored: return .leftMirrored
    case .rightMirrored: return .rightMirrored
    @unknown default: return .up
    }
  }

  /// The text in a picture, one line per line found.
  static func text(in image: UIImage) throws -> String {
    guard let cg = image.cgImage else { return "" }
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = true
    request.automaticallyDetectsLanguage = true
    try VNImageRequestHandler(cgImage: cg, orientation: orientation(image.imageOrientation)).perform([request])
    return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
  }
}

/// Speech tasks in progress: the recognizer and its task must stay alive until the answer comes.
private final class Transcription {
  static var running: [UUID: Transcription] = [:]
  let recognizer: SFSpeechRecognizer
  var task: SFSpeechRecognitionTask?
  init(recognizer: SFSpeechRecognizer) { self.recognizer = recognizer }
}

extension NotewellNativePlugin {
  @objc public func ocr(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(DataArgs.self)
    DispatchQueue.global(qos: .userInitiated).async {
      guard let data = Recognizer.bytes(args.data), let image = UIImage(data: data) else {
        return invoke.reject("That isn't a picture")
      }
      do {
        invoke.resolve(["text": try Recognizer.text(in: image)])
      } catch {
        invoke.reject(error.localizedDescription)
      }
    }
  }

  @objc public func transcribe(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(TranscribeArgs.self)
    SFSpeechRecognizer.requestAuthorization { status in
      guard status == .authorized else {
        return invoke.reject("Notewell may not use speech recognition — allow it in Settings › Apps › Notewell")
      }
      guard let data = Recognizer.bytes(args.data) else { return invoke.reject("No audio") }
      let ext = ((args.name ?? "") as NSString).pathExtension
      let url = FileManager.default.temporaryDirectory
        .appendingPathComponent(UUID().uuidString)
        .appendingPathExtension(ext.isEmpty ? "m4a" : ext)
      do { try data.write(to: url) } catch { return invoke.reject(error.localizedDescription) }
      guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: args.lang ?? "en-US")), recognizer.isAvailable else {
        try? FileManager.default.removeItem(at: url)
        return invoke.reject("Speech recognition isn't available for this language right now")
      }
      let request = SFSpeechURLRecognitionRequest(url: url)
      request.shouldReportPartialResults = false
      request.addsPunctuation = true
      // On the device: private, and no one-minute limit.
      if recognizer.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }
      let id = UUID()
      let job = Transcription(recognizer: recognizer)
      DispatchQueue.main.async { Transcription.running[id] = job }
      var answered = false
      let finish: (Result<String, Error>) -> Void = { result in
        DispatchQueue.main.async {
          guard !answered else { return }
          answered = true
          Transcription.running[id] = nil
          try? FileManager.default.removeItem(at: url)
          switch result {
          case .success(let text): invoke.resolve(["text": text])
          case .failure(let error): invoke.reject(error.localizedDescription)
          }
        }
      }
      job.task = recognizer.recognitionTask(with: request) { result, error in
        if let result, result.isFinal {
          finish(.success(result.bestTranscription.formattedString))
        } else if let error {
          // "No speech detected" is an answer, not a failure.
          if (error as NSError).code == 1110 { finish(.success("")) } else { finish(.failure(error)) }
        }
      }
    }
  }

  @objc public func webpage(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(WebpageArgs.self)
    guard let url = URL(string: args.url), ["http", "https"].contains(url.scheme?.lowercased() ?? "") else {
      return invoke.reject("Only web links can be read")
    }
    var request = URLRequest(url: url, timeoutInterval: 15)
    request.setValue(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
      forHTTPHeaderField: "User-Agent")
    request.setValue("text/html,application/xhtml+xml", forHTTPHeaderField: "Accept")
    URLSession.shared.dataTask(with: request) { data, response, error in
      guard let data else { return invoke.reject(error?.localizedDescription ?? "No answer from the page") }
      let slice = data.prefix(3_000_000)
      let html = String(data: slice, encoding: .utf8) ?? String(decoding: slice, as: UTF8.self)
      invoke.resolve(["url": response?.url?.absoluteString ?? args.url, "html": html])
    }.resume()
  }
}

// MARK: - Scan Document

extension Attacher: VNDocumentCameraViewControllerDelegate {
  static var canScan: Bool { VNDocumentCameraViewController.isSupported && cameraAllowed }

  func scan() {
    guard Attacher.canScan else { return }
    let camera = VNDocumentCameraViewController()
    camera.delegate = self
    present(camera)
  }

  func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan) {
    controller.dismiss(animated: true)
    let pages = (0..<scan.pageCount).map { scan.imageOfPage(at: $0) }
    let stamp = ISO8601DateFormatter().string(from: Date()).prefix(16).replacingOccurrences(of: ":", with: ".")
    DispatchQueue.global(qos: .userInitiated).async {
      var files: [[String: String]] = []
      for (i, page) in pages.enumerated() {
        let name = pages.count > 1 ? "Scan \(stamp) (\(i + 1)).jpg" : "Scan \(stamp).jpg"
        guard var file = Attacher.jpeg(page, name: name) else { continue }
        // Read now, so the page can store the text with the picture right away.
        file["text"] = (try? Recognizer.text(in: page)) ?? ""
        files.append(file)
      }
      if !files.isEmpty { DispatchQueue.main.async { self.deliver(files) } }
    }
  }

  func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) {
    controller.dismiss(animated: true)
  }

  func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFailWithError error: Error) {
    controller.dismiss(animated: true)
  }
}
