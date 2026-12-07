import Foundation
import CoreGraphics
import CoreImage
import CoreMedia
import ScreenCaptureKit
import ApplicationServices
import AppKit

// ============================================================================
// Binary framing over stdout:
//   [1 byte type: 0x01 = JPEG frame, 0x02 = JSON event]
//   [4 bytes big-endian uint32 payload length]
//   [payload bytes]
// ============================================================================

final class StdoutWriter {
    static let shared = StdoutWriter()
    private let queue = DispatchQueue(label: "mac.remote.stdout")
    private let handle = FileHandle.standardOutput

    func sendFrame(_ jpegData: Data) {
        sendPacket(type: 0x01, payload: jpegData)
    }

    func sendEvent(_ dict: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: dict) else { return }
        sendPacket(type: 0x02, payload: data)
    }

    private func sendPacket(type: UInt8, payload: Data) {
        queue.sync {
            var header = Data(capacity: 5)
            header.append(type)
            var len = UInt32(payload.count).bigEndian
            withUnsafeBytes(of: &len) { header.append(contentsOf: $0) }
            try? handle.write(contentsOf: header)
            try? handle.write(contentsOf: payload)
        }
    }
}

// ============================================================================
// Screen Capture via ScreenCaptureKit (hardware-accelerated scaling & Metal JPEG)
// ============================================================================

final class ScreenStreamer: NSObject, SCStreamOutput, SCStreamDelegate {
    private var stream: SCStream?
    private let videoQueue = DispatchQueue(label: "mac.remote.video", qos: .userInteractive)
    private let ciContext = CIContext(options: [.useSoftwareRenderer: false])
    private let colorSpace = CGColorSpaceCreateDeviceRGB()

    private var jpegQuality: CGFloat = 0.55
    private var isEncoding = false
    private let encodeLock = NSLock()

    func start(fps: Int, maxWidth: Int, quality: Double) async {
        await stop()

        self.jpegQuality = CGFloat(max(0.15, min(0.95, quality)))

        do {
            let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
            guard let display = content.displays.first else {
                StdoutWriter.shared.sendEvent(["type": "helper_error", "message": "No display found"])
                return
            }

            let filter = SCContentFilter(display: display, excludingWindows: [])
            let config = SCStreamConfiguration()

            let logicalW = CGFloat(display.width)
            let logicalH = CGFloat(display.height)
            let targetW = min(Int(logicalW), max(320, maxWidth))
            let targetH = max(180, Int(round(logicalH * (CGFloat(targetW) / logicalW))))
            // Ensure even dimensions
            config.width = targetW - (targetW % 2)
            config.height = targetH - (targetH % 2)
            config.minimumFrameInterval = CMTime(value: 1, timescale: CMTimeScale(max(1, min(60, fps))))
            config.pixelFormat = kCVPixelFormatType_32BGRA
            config.showsCursor = true
            config.queueDepth = 3

            let newStream = SCStream(filter: filter, configuration: config, delegate: self)
            try newStream.addStreamOutput(self, type: .screen, sampleHandlerQueue: videoQueue)
            try await newStream.startCapture()
            self.stream = newStream

            StdoutWriter.shared.sendEvent([
                "type": "stream_started",
                "displayWidth": Int(logicalW),
                "displayHeight": Int(logicalH),
                "streamWidth": config.width,
                "streamHeight": config.height,
                "fps": fps
            ])
        } catch {
            StdoutWriter.shared.sendEvent([
                "type": "helper_error",
                "code": "CAPTURE_FAILED",
                "message": "屏幕捕获启动失败（请确认已授予屏幕录制权限）: \(error.localizedDescription)"
            ])
        }
    }

    func stop() async {
        if let active = self.stream {
            self.stream = nil
            try? await active.stopCapture()
            StdoutWriter.shared.sendEvent(["type": "stream_stopped"])
        }
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen else { return }
        guard CMSampleBufferIsValid(sampleBuffer) else { return }
        guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }

        encodeLock.lock()
        if isEncoding {
            encodeLock.unlock()
            return
        }
        isEncoding = true
        encodeLock.unlock()

        defer {
            encodeLock.lock()
            isEncoding = false
            encodeLock.unlock()
        }

        let ciImage = CIImage(cvPixelBuffer: pixelBuffer)
        let options: [CIImageRepresentationOption: Any] = [
            kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: jpegQuality
        ]
        if let jpegData = ciContext.jpegRepresentation(of: ciImage, colorSpace: colorSpace, options: options) {
            StdoutWriter.shared.sendFrame(jpegData)
        }
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        StdoutWriter.shared.sendEvent([
            "type": "helper_error",
            "code": "STREAM_STOPPED",
            "message": error.localizedDescription
        ])
    }
}

// ============================================================================
// Input Injection via CoreGraphics (CGEvent)
// ============================================================================

final class InputController {
    private var lastPosition: CGPoint

    init() {
        self.lastPosition = CGEvent(source: nil)?.location ?? CGPoint(x: 100, y: 100)
    }

    private func mainDisplayBounds() -> CGRect {
        return CGDisplayBounds(CGMainDisplayID())
    }

    private func currentMousePoint() -> CGPoint {
        if let loc = CGEvent(source: nil)?.location {
            lastPosition = loc
        }
        return lastPosition
    }

    private func clampToMainDisplay(_ pt: CGPoint) -> CGPoint {
        let bounds = mainDisplayBounds()
        let x = max(bounds.minX, min(bounds.maxX - 1, pt.x))
        let y = max(bounds.minY, min(bounds.maxY - 1, pt.y))
        return CGPoint(x: x, y: y)
    }

    private func resolvePoint(x: Double?, y: Double?) -> CGPoint {
        if let nx = x, let ny = y {
            let bounds = mainDisplayBounds()
            let pt = CGPoint(
                x: bounds.minX + CGFloat(max(0.0, min(1.0, nx))) * bounds.width,
                y: bounds.minY + CGFloat(max(0.0, min(1.0, ny))) * bounds.height
            )
            lastPosition = clampToMainDisplay(pt)
            return lastPosition
        }
        return currentMousePoint()
    }

    func moveAbs(x: Double, y: Double) {
        let pt = resolvePoint(x: x, y: y)
        if let ev = CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: pt, mouseButton: .left) {
            ev.post(tap: .cghidEventTap)
        }
    }

    func moveRel(dx: Double, dy: Double) {
        let cur = currentMousePoint()
        let next = clampToMainDisplay(CGPoint(x: cur.x + CGFloat(dx), y: cur.y + CGFloat(dy)))
        lastPosition = next
        if let ev = CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: next, mouseButton: .left) {
            ev.post(tap: .cghidEventTap)
        }
    }

    func mouseDown(button: String, x: Double?, y: Double?) {
        let pt = resolvePoint(x: x, y: y)
        let isRight = (button == "right")
        let evType: CGEventType = isRight ? .rightMouseDown : .leftMouseDown
        let btn: CGMouseButton = isRight ? .right : .left
        if let ev = CGEvent(mouseEventSource: nil, mouseType: evType, mouseCursorPosition: pt, mouseButton: btn) {
            ev.post(tap: .cghidEventTap)
        }
    }

    func mouseUp(button: String, x: Double?, y: Double?) {
        let pt = resolvePoint(x: x, y: y)
        let isRight = (button == "right")
        let evType: CGEventType = isRight ? .rightMouseUp : .leftMouseUp
        let btn: CGMouseButton = isRight ? .right : .left
        if let ev = CGEvent(mouseEventSource: nil, mouseType: evType, mouseCursorPosition: pt, mouseButton: btn) {
            ev.post(tap: .cghidEventTap)
        }
    }

    func mouseDragAbs(button: String, x: Double, y: Double) {
        let pt = resolvePoint(x: x, y: y)
        let isRight = (button == "right")
        let evType: CGEventType = isRight ? .rightMouseDragged : .leftMouseDragged
        let btn: CGMouseButton = isRight ? .right : .left
        if let ev = CGEvent(mouseEventSource: nil, mouseType: evType, mouseCursorPosition: pt, mouseButton: btn) {
            ev.post(tap: .cghidEventTap)
        }
    }

    func mouseDragRel(button: String, dx: Double, dy: Double) {
        let cur = currentMousePoint()
        let next = clampToMainDisplay(CGPoint(x: cur.x + CGFloat(dx), y: cur.y + CGFloat(dy)))
        lastPosition = next
        let isRight = (button == "right")
        let evType: CGEventType = isRight ? .rightMouseDragged : .leftMouseDragged
        let btn: CGMouseButton = isRight ? .right : .left
        if let ev = CGEvent(mouseEventSource: nil, mouseType: evType, mouseCursorPosition: next, mouseButton: btn) {
            ev.post(tap: .cghidEventTap)
        }
    }

    func mouseClick(button: String, clicks: Int, x: Double?, y: Double?) {
        let pt = resolvePoint(x: x, y: y)
        let isRight = (button == "right")
        let downType: CGEventType = isRight ? .rightMouseDown : .leftMouseDown
        let upType: CGEventType = isRight ? .rightMouseUp : .leftMouseUp
        let btn: CGMouseButton = isRight ? .right : .left

        for i in 1...max(1, min(3, clicks)) {
            if let down = CGEvent(mouseEventSource: nil, mouseType: downType, mouseCursorPosition: pt, mouseButton: btn),
               let up = CGEvent(mouseEventSource: nil, mouseType: upType, mouseCursorPosition: pt, mouseButton: btn) {
                down.setIntegerValueField(.mouseEventClickState, value: Int64(i))
                up.setIntegerValueField(.mouseEventClickState, value: Int64(i))
                down.post(tap: .cghidEventTap)
                up.post(tap: .cghidEventTap)
            }
        }
    }

    func scroll(dx: Int32, dy: Int32) {
        if let ev = CGEvent(
            scrollWheelEvent2Source: nil,
            units: .pixel,
            wheelCount: 2,
            wheel1: dy,
            wheel2: dx,
            wheel3: 0
        ) {
            ev.post(tap: .cghidEventTap)
        }
    }

    func keyPress(key: String, modifiers: [String]) {
        guard let keyCode = Self.keyCodeMap[key.lowercased()] else { return }
        var flags: CGEventFlags = []
        for mod in modifiers {
            switch mod.lowercased() {
            case "cmd", "command", "meta": flags.insert(.maskCommand)
            case "ctrl", "control": flags.insert(.maskControl)
            case "alt", "opt", "option": flags.insert(.maskAlternate)
            case "shift": flags.insert(.maskShift)
            default: break
            }
        }

        if let down = CGEvent(keyboardEventSource: nil, virtualKey: keyCode, keyDown: true),
           let up = CGEvent(keyboardEventSource: nil, virtualKey: keyCode, keyDown: false) {
            down.flags = flags
            up.flags = flags
            down.post(tap: .cghidEventTap)
            up.post(tap: .cghidEventTap)
        }
    }

    func typeText(_ text: String) {
        guard !text.isEmpty else { return }
        // Paste via clipboard to reliably support Chinese, Emoji, and all macOS apps
        DispatchQueue.main.async {
            let pb = NSPasteboard.general
            let previousString = pb.string(forType: .string)
            pb.clearContents()
            pb.setString(text, forType: .string)

            // Cmd + V (keyCode 9 = 'v')
            if let down = CGEvent(keyboardEventSource: nil, virtualKey: 9, keyDown: true),
               let up = CGEvent(keyboardEventSource: nil, virtualKey: 9, keyDown: false) {
                down.flags = .maskCommand
                up.flags = .maskCommand
                down.post(tap: .cghidEventTap)
                up.post(tap: .cghidEventTap)
            }

            if let prev = previousString {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
                    if pb.string(forType: .string) == text {
                        pb.clearContents()
                        pb.setString(prev, forType: .string)
                    }
                }
            }
        }
    }

    static let keyCodeMap: [String: CGKeyCode] = [
        "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9,
        "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17,
        "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26,
        "-": 27, "8": 28, "0": 29, "]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35,
        "enter": 36, "return": 36,
        "l": 37, "j": 38, "'": 39, "k": 40, ";": 41, "\\": 42, ",": 43, "/": 44, "n": 45, "m": 46, ".": 47,
        "tab": 48, "space": 49, "`": 50,
        "backspace": 51, "delete": 51, "esc": 53, "escape": 53,
        "forwarddelete": 117,
        "home": 115, "end": 119, "pageup": 116, "pagedown": 121,
        "left": 123, "arrowleft": 123,
        "right": 124, "arrowright": 124,
        "down": 125, "arrowdown": 125,
        "up": 126, "arrowup": 126,
        "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97,
        "f7": 98, "f8": 100, "f9": 101, "f10": 109, "f11": 103, "f12": 111
    ]
}

// ============================================================================
// Main Entry: Read NDJSON commands from stdin
// ============================================================================

let streamer = ScreenStreamer()
let input = InputController()

func checkPermissions(prompt: Bool) {
    let axOptions = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: prompt] as CFDictionary
    let accessibility = AXIsProcessTrustedWithOptions(axOptions)
    let screenRecording: Bool
    if prompt {
        screenRecording = CGRequestScreenCaptureAccess()
    } else {
        screenRecording = CGPreflightScreenCaptureAccess()
    }
    let bounds = CGDisplayBounds(CGMainDisplayID())
    StdoutWriter.shared.sendEvent([
        "type": "permissions",
        "accessibility": accessibility,
        "screenRecording": screenRecording,
        "displayWidth": Int(bounds.width),
        "displayHeight": Int(bounds.height)
    ])
}

func handleCommand(_ json: [String: Any]) {
    guard let cmd = json["cmd"] as? String else { return }

    switch cmd {
    case "check_permissions":
        let prompt = (json["prompt"] as? Bool) ?? false
        checkPermissions(prompt: prompt)

    case "start_stream":
        let fps = (json["fps"] as? Int) ?? 15
        let maxWidth = (json["maxWidth"] as? Int) ?? 1280
        let quality = (json["quality"] as? Double) ?? 0.55
        Task {
            await streamer.start(fps: fps, maxWidth: maxWidth, quality: quality)
        }

    case "stop_stream":
        Task {
            await streamer.stop()
        }

    case "mouse_move_abs":
        if let x = json["x"] as? Double, let y = json["y"] as? Double {
            input.moveAbs(x: x, y: y)
        }

    case "mouse_move_rel":
        if let dx = json["dx"] as? Double, let dy = json["dy"] as? Double {
            input.moveRel(dx: dx, dy: dy)
        }

    case "mouse_down":
        let button = (json["button"] as? String) ?? "left"
        input.mouseDown(button: button, x: json["x"] as? Double, y: json["y"] as? Double)

    case "mouse_up":
        let button = (json["button"] as? String) ?? "left"
        input.mouseUp(button: button, x: json["x"] as? Double, y: json["y"] as? Double)

    case "mouse_drag_abs":
        let button = (json["button"] as? String) ?? "left"
        if let x = json["x"] as? Double, let y = json["y"] as? Double {
            input.mouseDragAbs(button: button, x: x, y: y)
        }

    case "mouse_drag_rel":
        let button = (json["button"] as? String) ?? "left"
        if let dx = json["dx"] as? Double, let dy = json["dy"] as? Double {
            input.mouseDragRel(button: button, dx: dx, dy: dy)
        }

    case "mouse_click":
        let button = (json["button"] as? String) ?? "left"
        let clicks = (json["clicks"] as? Int) ?? 1
        input.mouseClick(button: button, clicks: clicks, x: json["x"] as? Double, y: json["y"] as? Double)

    case "scroll":
        let dx = Int32((json["dx"] as? Double) ?? Double((json["dx"] as? Int) ?? 0))
        let dy = Int32((json["dy"] as? Double) ?? Double((json["dy"] as? Int) ?? 0))
        input.scroll(dx: dx, dy: dy)

    case "key_press":
        if let key = json["key"] as? String {
            let modifiers = (json["modifiers"] as? [String]) ?? []
            input.keyPress(key: key, modifiers: modifiers)
        }

    case "type_text":
        if let text = json["text"] as? String {
            input.typeText(text)
        }

    default:
        break
    }
}

DispatchQueue.global(qos: .userInteractive).async {
    while let line = readLine(strippingNewline: true) {
        guard !line.isEmpty,
              let data = line.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            continue
        }
        handleCommand(obj)
    }
    exit(0)
}

StdoutWriter.shared.sendEvent(["type": "helper_ready"])
RunLoop.main.run()
