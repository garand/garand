// A menu bar app that keeps the bridge (bridge.ts) running and shows how it's going.
import AppKit
import ServiceManagement
import SwiftUI

struct Report: Decodable {
  var state: String
  var name: String?
  var percent: Double?
  var minutesLeft: Int?
  var camera: Camera?
  struct Camera: Decodable { var service: String }
}

@MainActor
final class Bridge: ObservableObject {
  static let shared = Bridge()
  static let log = FileManager.default.homeDirectoryForCurrentUser
    .appending(path: "Library/Logs/Shifu.log")

  @Published private(set) var report: Report?
  @Published private(set) var running = false
  @Published private(set) var problem: String?

  private var process: Process?
  private var wanted = false
  private var partial = Data()
  private var logFile: FileHandle?
  private var activity: NSObjectProtocol?

  var streaming: Bool { running && report?.camera != nil }

  func start() {
    wanted = true
    guard process == nil else { return }
    let info = Bundle.main.infoDictionary ?? [:]
    guard let node = info["NodePath"] as? String,
      FileManager.default.isExecutableFile(atPath: node),
      let script = Bundle.main.path(forResource: "bridge", ofType: "mjs")
    else {
      problem = "Node is missing. Rebuild the app."
      return
    }
    openLog()

    let child = Process()
    let output = Pipe()
    child.executableURL = URL(fileURLWithPath: node)
    child.arguments = [script]
    child.environment = [
      "HOME": NSHomeDirectory(),
      "TMPDIR": NSTemporaryDirectory(),
      "PATH": info["ToolPath"] as? String ?? "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin",
      "PRINTER_APP": "1",
    ]
    // Closes by itself if this app ever crashes, which stops the bridge too.
    child.standardInput = Pipe()
    child.standardOutput = output
    child.standardError = output
    output.fileHandleForReading.readabilityHandler = { handle in
      let data = handle.availableData
      if data.isEmpty { handle.readabilityHandler = nil }
      Task { @MainActor in Bridge.shared.read(data) }
    }
    child.terminationHandler = { _ in
      Task { @MainActor in Bridge.shared.ended() }
    }
    do {
      try child.run()
      process = child
      running = true
      problem = nil
      // Without this, macOS slows down apps that have no windows.
      activity = ProcessInfo.processInfo.beginActivity(
        options: .userInitiatedAllowingIdleSystemSleep, reason: "Streaming the 3D printer")
    } catch {
      problem = error.localizedDescription
    }
  }

  func stop() {
    wanted = false
    process?.terminate()
  }

  /// Waits for the bridge to take its video down before the app closes.
  func stopAndWait() {
    stop()
    let deadline = Date().addingTimeInterval(7)
    while let process, process.isRunning, Date() < deadline { usleep(50_000) }
  }

  private func ended() {
    process = nil
    running = false
    report = nil
    if let activity { ProcessInfo.processInfo.endActivity(activity) }
    activity = nil
    guard wanted else { return }
    problem = "Stopped unexpectedly. Trying again…"
    Task {
      try? await Task.sleep(for: .seconds(10))
      if wanted { start() }
    }
  }

  private func read(_ data: Data) {
    partial.append(data)
    while let end = partial.firstIndex(of: 10) {
      let line = Data(partial[partial.startIndex..<end])
      partial = Data(partial[partial.index(after: end)...])
      let prefix = Data("STATUS ".utf8)
      if line.starts(with: prefix) {
        report = try? JSONDecoder().decode(Report.self, from: Data(line.dropFirst(prefix.count)))
      } else {
        try? logFile?.write(contentsOf: line + Data([10]))
      }
    }
  }

  private func openLog() {
    let path = Self.log.path
    let size = (try? FileManager.default.attributesOfItem(atPath: path)[.size] as? Int) ?? 0
    if size > 2_000_000 || !FileManager.default.fileExists(atPath: path) {
      FileManager.default.createFile(
        atPath: path, contents: nil, attributes: [.posixPermissions: 0o600])
    }
    logFile = try? FileHandle(forWritingTo: Self.log)
    _ = try? logFile?.seekToEnd()
  }
}

struct Menu: View {
  @ObservedObject var bridge: Bridge
  @State private var opensAtLogin = SMAppService.mainApp.status == .enabled

  var body: some View {
    Text(title)
    if let detail { Text(detail) }
    Divider()
    Button("Open Printer Page") { open("https://garand.me/3d-printer") }
    if bridge.running {
      Button("Stop Sharing") { bridge.stop() }
    } else {
      Button("Start Sharing") { bridge.start() }
    }
    Divider()
    Toggle("Open at Login", isOn: $opensAtLogin)
      .onChange(of: opensAtLogin) { _, on in
        try? on ? SMAppService.mainApp.register() : SMAppService.mainApp.unregister()
      }
    Button("Show Log") { NSWorkspace.shared.open(Bridge.log) }
    Divider()
    Button("Quit") { NSApp.terminate(nil) }.keyboardShortcut("q")
  }

  private var title: String {
    if let problem = bridge.problem { return problem }
    guard bridge.running else { return "Not sharing" }
    guard let report = bridge.report else { return "Connecting to the printer…" }
    switch report.state {
    case "printing", "paused", "preparing": return report.name ?? "Untitled print"
    case "offline": return "Can’t reach the printer"
    case "error": return "Can’t reach garand.me"
    default: return "Nothing printing"
    }
  }

  private var detail: String? {
    guard bridge.running, let report = bridge.report,
      ["printing", "paused", "preparing"].contains(report.state)
    else { return nil }
    var parts = ["\(Int((report.percent ?? 0).rounded()))%"]
    if report.state == "paused" { parts.append("Paused") }
    if let minutes = report.minutesLeft, minutes > 0 {
      parts.append(minutes >= 60 ? "\(minutes / 60)h \(minutes % 60)m left" : "\(minutes)m left")
    }
    parts.append(bridge.streaming ? "Camera live" : "Camera starting")
    return parts.joined(separator: " · ")
  }

  private func open(_ address: String) { NSWorkspace.shared.open(URL(string: address)!) }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
  func applicationDidFinishLaunching(_ notification: Notification) {
    // Only the first time, so turning it off in the menu sticks.
    if !UserDefaults.standard.bool(forKey: "launchedBefore") {
      try? SMAppService.mainApp.register()
      UserDefaults.standard.set(true, forKey: "launchedBefore")
    }
    Bridge.shared.start()
  }

  func applicationWillTerminate(_ notification: Notification) { Bridge.shared.stopAndWait() }
}

@main
struct PrinterApp: App {
  @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate
  @ObservedObject private var bridge = Bridge.shared

  var body: some Scene {
    MenuBarExtra {
      Menu(bridge: bridge)
    } label: {
      Image(systemName: bridge.streaming ? "cube.fill" : "cube")
        .accessibilityLabel(bridge.streaming ? "3D printer, live" : "3D printer")
    }
  }
}
