// ReflexAX — macOS accessibility helper for WASPID Reflex.
//
// A JSON-lines RPC server over stdin/stdout. It perceives applications through the
// macOS Accessibility API and performs *semantic* actions on elements (AXPress,
// setting AXValue, selecting menu items, adjusting scroll bars).
//
// Non-negotiable (§18): this helper never moves or warps the native pointer, never
// synthesizes global pointer events, and never activates another app to take focus.
// The only keyboard delivery is to a specific process whose focused element is the
// validated target (window-targeted delivery, backend level 4).

import AppKit
import ApplicationServices
import Foundation
import Vision

let VERSION = "1.2.0"

// MARK: - Output

let outLock = NSLock()
func emit(_ obj: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: obj, options: []) else { return }
    outLock.lock()
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write("\n".data(using: .utf8)!)
    outLock.unlock()
}

// MARK: - Element registry (stable refs while an element lives)

final class ElementKey: Hashable {
    let el: AXUIElement
    init(_ el: AXUIElement) { self.el = el }
    static func == (a: ElementKey, b: ElementKey) -> Bool { CFEqual(a.el, b.el) }
    func hash(into h: inout Hasher) { h.combine(CFHash(el)) }
}

var refByKey: [ElementKey: Int] = [:]
var keyByRef: [Int: ElementKey] = [:]
var lastSeen: [Int: Int] = [:]
var nextRef = 1
var generation = 0

func refFor(_ el: AXUIElement) -> String {
    let k = ElementKey(el)
    if let r = refByKey[k] {
        lastSeen[r] = generation
        return "ax:\(r)"
    }
    let r = nextRef
    nextRef += 1
    refByKey[k] = r
    keyByRef[r] = k
    lastSeen[r] = generation
    return "ax:\(r)"
}

func element(for ref: String) -> AXUIElement? {
    guard ref.hasPrefix("ax:"), let n = Int(ref.dropFirst(3)) else { return nil }
    return keyByRef[n]?.el
}

func pruneRegistry() {
    // Forget elements not seen in the last 4 snapshots (bounded memory).
    let cutoff = generation - 4
    for (r, g) in lastSeen where g < cutoff {
        if let k = keyByRef[r] { refByKey.removeValue(forKey: k) }
        keyByRef.removeValue(forKey: r)
        lastSeen.removeValue(forKey: r)
    }
}

// MARK: - AX helpers

func attr(_ el: AXUIElement, _ name: String) -> AnyObject? {
    var v: AnyObject?
    let err = AXUIElementCopyAttributeValue(el, name as CFString, &v)
    return err == .success ? v : nil
}

func str(_ v: AnyObject?) -> String? {
    if let s = v as? String { return s }
    if let n = v as? NSNumber { return n.stringValue }
    if let a = v as? NSAttributedString { return a.string }
    return nil
}

func bool(_ v: AnyObject?) -> Bool? { (v as? NSNumber)?.boolValue }

func point(_ v: AnyObject?) -> CGPoint? {
    guard let v = v, CFGetTypeID(v) == AXValueGetTypeID() else { return nil }
    var p = CGPoint.zero
    return AXValueGetValue(v as! AXValue, .cgPoint, &p) ? p : nil
}

func size(_ v: AnyObject?) -> CGSize? {
    guard let v = v, CFGetTypeID(v) == AXValueGetTypeID() else { return nil }
    var s = CGSize.zero
    return AXValueGetValue(v as! AXValue, .cgSize, &s) ? s : nil
}

func children(_ el: AXUIElement) -> [AXUIElement] {
    if let c = attr(el, kAXVisibleChildrenAttribute as String) as? [AXUIElement], !c.isEmpty { return c }
    return (attr(el, kAXChildrenAttribute as String) as? [AXUIElement]) ?? []
}

func actionNames(_ el: AXUIElement) -> [String] {
    var names: CFArray?
    guard AXUIElementCopyActionNames(el, &names) == .success, let arr = names as? [String] else { return [] }
    return arr
}

func isSettable(_ el: AXUIElement, _ name: String) -> Bool {
    var settable: DarwinBoolean = false
    return AXUIElementIsAttributeSettable(el, name as CFString, &settable) == .success && settable.boolValue
}

let attrNames: [String] = [
    kAXRoleAttribute, kAXSubroleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute,
    "AXPlaceholderValue", kAXHelpAttribute, kAXIdentifierAttribute, kAXEnabledAttribute, kAXFocusedAttribute,
    kAXSelectedAttribute, kAXExpandedAttribute, kAXPositionAttribute, kAXSizeAttribute, kAXTitleUIElementAttribute,
    kAXRoleDescriptionAttribute,
] as [String]

func multi(_ el: AXUIElement) -> [String: AnyObject] {
    var values: CFArray?
    var out: [String: AnyObject] = [:]
    let err = AXUIElementCopyMultipleAttributeValues(el, attrNames as CFArray, AXCopyMultipleAttributeOptions(rawValue: 0), &values)
    guard err == .success, let arr = values as? [AnyObject] else { return out }
    for (i, name) in attrNames.enumerated() where i < arr.count {
        let v = arr[i]
        // Errors come back as AXValue of type axError; skip them.
        if CFGetTypeID(v) == AXValueGetTypeID(), AXValueGetType(v as! AXValue) == .axError { continue }
        out[name] = v
    }
    return out
}

// MARK: - Role mapping

func mapRole(_ role: String, _ subrole: String?) -> String? {
    switch role {
    case "AXButton", "AXMenuButton", "AXDisclosureTriangle": return "button"
    case "AXPopUpButton": return "combobox"
    case "AXComboBox": return "combobox"
    case "AXCheckBox": return subrole == "AXSwitch" ? "switch" : "checkbox"
    case "AXRadioButton": return subrole == "AXTabButton" ? "tab" : "radio"
    case "AXLink": return "link"
    case "AXTextField": return subrole == "AXSearchField" ? "searchbox" : "textbox"
    case "AXTextArea": return "textbox"
    case "AXSecureTextField": return "textbox"
    case "AXSearchField": return "searchbox"
    case "AXSlider": return "slider"
    case "AXIncrementor", "AXStepper": return "spinbutton"
    case "AXMenuItem", "AXMenuBarItem": return "menuitem"
    case "AXRow", "AXOutlineRow": return "row"
    case "AXCell": return "cell"
    case "AXTabGroup": return "tablist"
    case "AXHeading": return "heading"
    case "AXStaticText": return "text"
    case "AXImage": return "image"
    case "AXScrollArea": return "scrollarea"
    case "AXToolbar": return "toolbar"
    case "AXSheet", "AXDialog": return "dialog"
    case "AXList": return "list"
    case "AXTable", "AXOutline", "AXGrid": return "table"
    case "AXColorWell", "AXDateField", "AXTimeField": return "button"
    default: return nil
    }
}

let containerRoles: Set<String> = ["AXGroup", "AXSplitGroup", "AXLayoutArea", "AXLayoutItem", "AXWebArea", "AXScrollArea",
                                   "AXTabGroup", "AXToolbar", "AXSheet", "AXDialog", "AXList", "AXTable", "AXOutline",
                                   "AXGrid", "AXRow", "AXOutlineRow", "AXColumn", "AXSplitter", "AXBrowser", "AXDrawer",
                                   "AXWindow", "AXGenericElement", "AXCell", "AXLandmarkMain", "AXLandmarkNavigation"]

// MARK: - Snapshot

/// A snapshot never holds the helper for long: past this moment the walk stops and returns what it has
/// (an app that is busy or answers slowly must not freeze Reflex).
var walkDeadline = Date.distantFuture

struct Walk {
    var timedOut = false
    var count = 0
    var elements: [[String: Any]] = []
    var text: [String] = []
    var focused: String?
    /// The page address of the first web area (browsers), when the app exposes it.
    var url: String?
}

func labelOf(_ m: [String: AnyObject]) -> String {
    if let t = str(m[kAXTitleAttribute as String]), !t.isEmpty { return t }
    if let tui = m[kAXTitleUIElementAttribute as String], CFGetTypeID(tui) == AXUIElementGetTypeID() {
        if let t = str(attr(tui as! AXUIElement, kAXValueAttribute as String)) ?? str(attr(tui as! AXUIElement, kAXTitleAttribute as String)), !t.isEmpty { return t }
    }
    if let d = str(m[kAXDescriptionAttribute as String]), !d.isEmpty { return d }
    return ""
}

func walk(_ el: AXUIElement, depth: Int, maxDepth: Int, maxNodes: Int, context: String?, path: String, w: inout Walk) {
    if w.count >= maxNodes || depth > maxDepth || w.timedOut { return }
    if w.count % 20 == 0 && Date() > walkDeadline { w.timedOut = true; return }
    w.count += 1
    let m = multi(el)
    let role = str(m[kAXRoleAttribute as String]) ?? ""
    let subrole = str(m[kAXSubroleAttribute as String])
    var label = labelOf(m)
    let mapped = mapRole(role, subrole)
    var ctx = context
    var childPath = path

    if let mapped = mapped {
        let pos = point(m[kAXPositionAttribute as String])
        let sz = size(m[kAXSizeAttribute as String])
        let secret = role == "AXSecureTextField" || subrole == "AXSecureTextField"
        var valueStr: String? = nil
        if !secret, let v = m[kAXValueAttribute as String] {
            if let s = str(v) { valueStr = String(s.prefix(400)) }
        }
        if mapped == "text" {
            // Static text: contributes to visible text; only emitted as an element when it has content.
            let t = valueStr ?? label
            if !t.isEmpty { w.text.append(String(t.prefix(200))) }
            label = t
            valueStr = nil
        }
        let visible = (sz?.width ?? 0) > 0 && (sz?.height ?? 0) > 0
        if visible && (mapped != "text" || !label.isEmpty) {
            let ref = refFor(el)
            var states: [String: Any] = ["enabled": bool(m[kAXEnabledAttribute as String]) ?? true, "visible": true]
            if bool(m[kAXFocusedAttribute as String]) == true { states["focused"] = true; w.focused = ref }
            if let s = bool(m[kAXSelectedAttribute as String]) { states["selected"] = s }
            if let e = bool(m[kAXExpandedAttribute as String]) { states["expanded"] = e }
            if mapped == "checkbox" || mapped == "radio" || mapped == "switch", let v = m[kAXValueAttribute as String] as? NSNumber {
                states["checked"] = v.intValue == 1
                valueStr = nil
            }
            let editable = ["textbox", "searchbox", "combobox"].contains(mapped) && role != "AXPopUpButton" && isSettable(el, kAXValueAttribute as String)
            if editable { states["editable"] = true }
            if secret { states["secret"] = true }
            let actions = actionNames(el)
            var caps: [String] = []
            if actions.contains("AXPress") || actions.contains("AXPick") { caps.append("press") }
            if editable { caps.append("set_text"); caps.append("key_command") }
            if role == "AXPopUpButton" || role == "AXComboBox" { caps.append("select") }
            if mapped == "row" || mapped == "cell" { caps.append("press") }
            if actions.contains("AXShowMenu") { caps.append("show_menu") }
            if mapped == "scrollarea" { caps.append("scroll") }
            var e: [String: Any] = [
                "ref": ref, "role": mapped, "label": label, "states": states, "capabilities": caps,
                "path": "\(path)/\(mapped)[\(label.prefix(40))]", "depth": depth,
            ]
            if let p = pos, let s = sz { e["bounds"] = ["x": p.x, "y": p.y, "w": s.width, "h": s.height] }
            if let v = valueStr, !v.isEmpty { e["value"] = v }
            if let ph = str(m["AXPlaceholderValue"]), !ph.isEmpty { e["placeholder"] = ph }
            if let h = str(m[kAXHelpAttribute as String]), !h.isEmpty, h != label { e["description"] = String(h.prefix(160)) }
            if let c = ctx, !c.isEmpty, c != label { e["context"] = c }
            if mapped == "heading" && !label.isEmpty { w.text.append(label) }
            w.elements.append(e)
        }
        if ["dialog", "toolbar", "tablist", "table", "list"].contains(mapped), !label.isEmpty { ctx = label }
        childPath = "\(path)/\(mapped)"
    } else if role == "AXGroup" || role == "AXWebArea" {
        if !label.isEmpty { ctx = label; childPath = "\(path)/group[\(label.prefix(30))]" }
        if role == "AXWebArea", w.url == nil, let u = attr(el, "AXURL") {
            if let url = u as? URL { w.url = url.absoluteString } else if let s = str(u) { w.url = s }
        }
    }

    // Leaf controls: don't descend (their children are decoration).
    if let mapped = mapped, ["button", "checkbox", "radio", "switch", "textbox", "searchbox", "link", "slider", "text", "image", "menuitem"].contains(mapped), role != "AXLink" {
        return
    }
    if role == "AXPopUpButton" || role == "AXColumn" { return }  // a column repeats its rows' cells
    var kids = children(el)
    if role == "AXTable" || role == "AXOutline" {
        // Long lists (hundreds of notes, messages, files): the rows on screen are what matter — reading
        // every row makes big apps slow to observe.
        let visible = axArray(attr(el, kAXVisibleRowsAttribute as String))
        if !visible.isEmpty { kids = visible }
        if kids.count > 40 { kids = Array(kids.prefix(40)) }
    } else if role == "AXList" && kids.count > 60 {
        kids = Array(kids.prefix(60))
    }
    for child in kids {
        if w.count >= maxNodes { break }
        walk(child, depth: depth + 1, maxDepth: maxDepth, maxNodes: maxNodes, context: ctx, path: childPath, w: &w)
    }
}

func appElement(_ pid: pid_t) -> AXUIElement {
    let app = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(app, 0.6)
    return app
}

func focusedWindow(_ app: AXUIElement) -> AXUIElement? {
    if let w = attr(app, kAXFocusedWindowAttribute as String), CFGetTypeID(w) == AXUIElementGetTypeID() { return (w as! AXUIElement) }
    if let w = attr(app, kAXMainWindowAttribute as String), CFGetTypeID(w) == AXUIElementGetTypeID() { return (w as! AXUIElement) }
    if let ws = attr(app, kAXWindowsAttribute as String) as? [AXUIElement], let first = ws.first { return first }
    return nil
}

func snapshot(pid: pid_t, maxNodes: Int, maxDepth: Int, budgetMs: Int = 2500) -> [String: Any] {
    generation += 1
    walkDeadline = Date().addingTimeInterval(Double(budgetMs) / 1000)
    defer { walkDeadline = Date.distantFuture }
    let app = appElement(pid)
    // Chromium/Electron apps only build their AX tree when asked.
    AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue)
    AXUIElementSetAttributeValue(app, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
    let running = NSRunningApplication(processIdentifier: pid)
    var result: [String: Any] = [
        "app": ["pid": pid, "name": running?.localizedName ?? "", "bundleId": running?.bundleIdentifier ?? "",
                "version": (running?.bundleURL.flatMap { Bundle(url: $0)?.infoDictionary?["CFBundleShortVersionString"] as? String }) ?? ""],
    ]
    guard let win = focusedWindow(app) else {
        result["window"] = ["title": ""]
        result["elements"] = []
        result["text"] = ""
        return result
    }
    let title = str(attr(win, kAXTitleAttribute as String)) ?? ""
    var wdict: [String: Any] = ["title": title]
    if let p = point(attr(win, kAXPositionAttribute as String)), let s = size(attr(win, kAXSizeAttribute as String)) {
        wdict["bounds"] = ["x": p.x, "y": p.y, "w": s.width, "h": s.height]
    }
    result["window"] = wdict
    var w = Walk()
    walk(win, depth: 0, maxDepth: maxDepth, maxNodes: maxNodes, context: nil, path: "window", w: &w)
    result["elements"] = w.elements
    result["text"] = w.text.prefix(120).joined(separator: "\n")
    result["truncated"] = w.count >= maxNodes || w.timedOut
    if w.timedOut { result["slow"] = true }
    if let url = w.url { result["url"] = url } else if let url = attr(win, "AXDocument").flatMap(str) { result["url"] = url }
    pruneRegistry()
    return result
}

// MARK: - Actions

func axErr(_ e: AXError) -> String {
    switch e {
    case .success: return "ok"
    case .actionUnsupported: return "action unsupported"
    case .attributeUnsupported: return "attribute unsupported"
    case .cannotComplete: return "app did not respond"
    case .invalidUIElement: return "element is gone"
    case .notImplemented: return "not implemented by the app"
    case .apiDisabled: return "accessibility permission missing"
    default: return "AX error \(e.rawValue)"
    }
}

func failure(_ e: AXError) -> String {
    switch e {
    case .invalidUIElement: return "target_changed"
    case .actionUnsupported, .attributeUnsupported, .notImplemented: return "unsupported"
    default: return "failed"
    }
}

func perform(_ el: AXUIElement, _ action: String) -> [String: Any] {
    let e = AXUIElementPerformAction(el, action as CFString)
    return e == .success ? ["ok": true, "detail": action] : ["ok": false, "detail": axErr(e), "failure": failure(e)]
}

func press(_ el: AXUIElement, variant: String) -> [String: Any] {
    let actions = actionNames(el)
    if variant == "secondary" {
        return actions.contains("AXShowMenu") ? perform(el, "AXShowMenu") : ["ok": false, "detail": "no context menu", "failure": "unsupported"]
    }
    let name = actions.contains("AXPress") ? "AXPress" : actions.contains("AXPick") ? "AXPick" : actions.contains("AXConfirm") ? "AXConfirm" : nil
    if let name = name {
        var r = perform(el, name)
        if variant == "double", (r["ok"] as? Bool) == true { r = perform(el, name) }
        return r
    }
    // Rows/cells: selecting is their semantic "press".
    if isSettable(el, kAXSelectedAttribute as String) {
        let e = AXUIElementSetAttributeValue(el, kAXSelectedAttribute as CFString, kCFBooleanTrue)
        return e == .success ? ["ok": true, "detail": "selected"] : ["ok": false, "detail": axErr(e), "failure": failure(e)]
    }
    // Text or an image inside a button or link (common on web pages): press the control that contains it.
    var parent = attr(el, kAXParentAttribute as String)
    for _ in 0..<3 {
        guard let p = parent, CFGetTypeID(p) == AXUIElementGetTypeID() else { break }
        let pe = p as! AXUIElement
        if actionNames(pe).contains("AXPress") { return perform(pe, "AXPress") }
        parent = attr(pe, kAXParentAttribute as String)
    }
    return ["ok": false, "detail": "element has no press action", "failure": "unsupported"]
}

func setValue(_ el: AXUIElement, _ value: String) -> [String: Any] {
    let role = str(attr(el, kAXRoleAttribute as String)) ?? ""
    if role == "AXSecureTextField" { return ["ok": false, "detail": "secret field", "failure": "failed"] }
    guard isSettable(el, kAXValueAttribute as String) else { return ["ok": false, "detail": "field is not settable", "failure": "unsupported"] }
    let e = AXUIElementSetAttributeValue(el, kAXValueAttribute as CFString, value as CFString)
    return e == .success ? ["ok": true, "detail": "value set"] : ["ok": false, "detail": axErr(e), "failure": failure(e)]
}

func menuItems(_ el: AXUIElement, depth: Int = 0) -> [AXUIElement] {
    if depth > 4 { return [] }
    var out: [AXUIElement] = []
    for c in children(el) {
        let r = str(attr(c, kAXRoleAttribute as String)) ?? ""
        if r == "AXMenuItem" { out.append(c) } else { out += menuItems(c, depth: depth + 1) }
    }
    return out
}

func normalized(_ s: String) -> String {
    s.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
}

func selectOption(_ el: AXUIElement, _ option: String) -> [String: Any] {
    let role = str(attr(el, kAXRoleAttribute as String)) ?? ""
    let want = normalized(option)
    if role == "AXComboBox" && isSettable(el, kAXValueAttribute as String) { return setValue(el, option) }
    if role == "AXPopUpButton" || role == "AXMenuButton" {
        let open = AXUIElementPerformAction(el, kAXPressAction as CFString)
        if open != .success { return ["ok": false, "detail": axErr(open), "failure": failure(open)] }
        var items: [AXUIElement] = []
        for _ in 0..<10 {
            Thread.sleep(forTimeInterval: 0.05)
            items = menuItems(el)
            if !items.isEmpty { break }
        }
        let titles = items.map { normalized(str(attr($0, kAXTitleAttribute as String)) ?? "") }
        var idx = titles.firstIndex(of: want)
        if idx == nil { idx = titles.firstIndex(where: { $0.hasPrefix(want) }) }
        if idx == nil { idx = titles.firstIndex(where: { $0.contains(want) }) }
        guard let i = idx else {
            AXUIElementPerformAction(el, kAXCancelAction as CFString)
            return ["ok": false, "detail": "no option “\(option)”", "failure": "failed"]
        }
        return perform(items[i], kAXPressAction as String)
    }
    // Radio groups / lists: find a child whose title matches and press/select it.
    for c in children(el) {
        let t = normalized(labelOf(multi(c)))
        if t == want || t.hasPrefix(want) {
            return press(c, variant: "primary")
        }
    }
    return ["ok": false, "detail": "can't choose options in this control", "failure": "unsupported"]
}

func scroll(_ el: AXUIElement, direction: String, amount: Int) -> [String: Any] {
    let actions = actionNames(el)
    let pageAction = direction == "down" ? "AXScrollDownByPage" : direction == "up" ? "AXScrollUpByPage" : direction == "left" ? "AXScrollLeftByPage" : "AXScrollRightByPage"
    if actions.contains(pageAction) { return perform(el, pageAction) }
    let barAttr = (direction == "down" || direction == "up") ? kAXVerticalScrollBarAttribute : kAXHorizontalScrollBarAttribute
    if let bar = attr(el, barAttr as String), CFGetTypeID(bar) == AXUIElementGetTypeID() {
        let b = bar as! AXUIElement
        if let v = attr(b, kAXValueAttribute as String) as? NSNumber, isSettable(b, kAXValueAttribute as String) {
            let delta = Double(max(1, amount)) * 0.08 * ((direction == "down" || direction == "right") ? 1 : -1)
            let nv = max(0, min(1, v.doubleValue + delta))
            let e = AXUIElementSetAttributeValue(b, kAXValueAttribute as CFString, NSNumber(value: nv))
            return e == .success ? ["ok": true, "detail": "scrolled"] : ["ok": false, "detail": axErr(e), "failure": failure(e)]
        }
        let inc = (direction == "down" || direction == "right") ? kAXIncrementAction : kAXDecrementAction
        return perform(b, inc as String)
    }
    return ["ok": false, "detail": "not scrollable via accessibility", "failure": "unsupported"]
}

let keyCodes: [String: CGKeyCode] = [
    "enter": 36, "submit": 36, "escape": 53, "tab_next": 48, "tab_prev": 48, "arrow_up": 126, "arrow_down": 125,
    "arrow_left": 123, "arrow_right": 124, "page_up": 116, "page_down": 121, "home": 115, "end": 119, "delete_backward": 51,
]

func keyCommand(_ el: AXUIElement, pid: pid_t, command: String) -> [String: Any] {
    let actions = actionNames(el)
    switch command {
    case "submit", "enter":
        if actions.contains("AXConfirm") { return perform(el, "AXConfirm") }
    case "escape":
        if actions.contains("AXCancel") { return perform(el, "AXCancel") }
    case "select_all":
        if let v = str(attr(el, kAXValueAttribute as String)), isSettable(el, kAXSelectedTextRangeAttribute as String) {
            var range = CFRange(location: 0, length: (v as NSString).length)
            if let axv = AXValueCreate(.cfRange, &range) {
                let e = AXUIElementSetAttributeValue(el, kAXSelectedTextRangeAttribute as CFString, axv)
                return e == .success ? ["ok": true, "detail": "selected all"] : ["ok": false, "detail": axErr(e), "failure": failure(e)]
            }
        }
    case "delete_backward":
        if let v = str(attr(el, kAXValueAttribute as String)), !v.isEmpty, isSettable(el, kAXValueAttribute as String) {
            return setValue(el, String(v.dropLast()))
        }
    case "arrow_up", "arrow_down":
        let inc = command == "arrow_up" ? kAXIncrementAction : kAXDecrementAction
        if actions.contains(inc as String) { return perform(el, inc as String) }
    default:
        break
    }
    // Level 4: window-targeted delivery to this process only, and only when the
    // validated target already has keyboard focus inside its app.
    guard bool(attr(el, kAXFocusedAttribute as String)) == true else {
        return ["ok": false, "detail": "target is not focused in its app", "failure": "unsupported"]
    }
    guard let code = keyCodes[command] else { return ["ok": false, "detail": "no key mapping", "failure": "unsupported"] }
    let src = CGEventSource(stateID: .privateState)
    guard let down = CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: true),
          let up = CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: false) else {
        return ["ok": false, "detail": "could not create key event", "failure": "failed"]
    }
    if command == "tab_prev" { down.flags = .maskShift; up.flags = .maskShift }
    down.postToPid(pid)
    up.postToPid(pid)
    return ["ok": true, "detail": "key delivered to \(pid)", "backend": "window_events"]
}

// MARK: - Typing (window-targeted keystrokes, never global)

/// Virtual key codes for characters that need a real key (not a unicode string).
let controlKeys: [Character: CGKeyCode] = ["\n": 36, "\r": 36, "\t": 48, "\u{1b}": 53, "\u{8}": 51]

func postKey(_ pid: pid_t, _ code: CGKeyCode, flags: CGEventFlags = []) -> Bool {
    let src = CGEventSource(stateID: .privateState)
    guard let down = CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: true),
          let up = CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: false) else { return false }
    down.flags = flags
    up.flags = flags
    down.postToPid(pid)
    up.postToPid(pid)
    return true
}

func postText(_ pid: pid_t, _ text: String) -> Bool {
    let src = CGEventSource(stateID: .privateState)
    for ch in text {
        if let code = controlKeys[ch] {
            guard postKey(pid, code) else { return false }
        } else {
            let utf16 = Array(String(ch).utf16)
            guard let down = CGEvent(keyboardEventSource: src, virtualKey: 0, keyDown: true),
                  let up = CGEvent(keyboardEventSource: src, virtualKey: 0, keyDown: false) else { return false }
            down.keyboardSetUnicodeString(stringLength: utf16.count, unicodeString: utf16)
            up.keyboardSetUnicodeString(stringLength: utf16.count, unicodeString: utf16)
            down.postToPid(pid)
            up.postToPid(pid)
        }
        // Apps process key events asynchronously; a tiny gap keeps order and avoids dropped keys.
        usleep(4000)
    }
    return true
}

/// AX arrays sometimes arrive as generic CF arrays: keep only real elements.
func axArray(_ v: AnyObject?) -> [AXUIElement] {
    guard let arr = v as? [AnyObject] else { return [] }
    return arr.filter { CFGetTypeID($0) == AXUIElementGetTypeID() }.map { $0 as! AXUIElement }
}

let textRoles: Set<String> = ["AXTextArea", "AXTextField", "AXComboBox", "AXSearchField"]

/// Insert text at the caret of a text element through Accessibility: exact, instant, and it works while
/// the app is in the background (no focus change, no keystrokes). False when the element doesn't support it.
func insertText(_ el: AXUIElement, _ text: String) -> Bool {
    if text.contains(where: { controlKeys[$0] != nil }) { return false }
    let role = str(attr(el, kAXRoleAttribute as String)) ?? ""
    guard textRoles.contains(role), isSettable(el, kAXSelectedTextAttribute as String) else { return false }
    let before = str(attr(el, kAXValueAttribute as String))
    guard AXUIElementSetAttributeValue(el, kAXSelectedTextAttribute as CFString, text as CFString) == .success else { return false }
    // Some fields accept the call and ignore it: only count it when the value really changed.
    if let b = before, let after = str(attr(el, kAXValueAttribute as String)) { return after != b }
    return true
}

/// Type text into an app. With a ref, that element is the target (focused first, inside its app only);
/// without one, the app's own focused element is. Text goes in through Accessibility when the element
/// supports it; otherwise as keystrokes addressed to that app's process only — never global input, and
/// the app doesn't have to be in front (macOS delivers them to the app's focused element).
func typeText(pid: pid_t, ref: String?, text: String) -> [String: Any] {
    guard pid > 0, NSRunningApplication(processIdentifier: pid) != nil else { return ["ok": false, "detail": "app is not running", "failure": "target_changed"] }
    var target: AXUIElement?
    if let ref = ref, let el = element(for: ref) {
        if (str(attr(el, kAXRoleAttribute as String)) ?? "") == "AXSecureTextField" { return ["ok": false, "detail": "secret field", "failure": "failed"] }
        if isSettable(el, kAXFocusedAttribute as String) {
            AXUIElementSetAttributeValue(el, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        }
        target = el
    } else if let f = attr(appElement(pid), kAXFocusedUIElementAttribute as String), CFGetTypeID(f) == AXUIElementGetTypeID() {
        let fe = f as! AXUIElement
        // Never type into a password field that happens to be focused.
        if (str(attr(fe, kAXRoleAttribute as String)) ?? "") == "AXSecureTextField" {
            return ["ok": false, "detail": "the focused field is a password field", "failure": "failed"]
        }
        target = fe
    }
    if let t = target, insertText(t, text) { return ["ok": true, "detail": "inserted \(text.count) characters", "backend": "accessibility"] }
    return postText(pid, text) ? ["ok": true, "detail": "typed \(text.count) characters", "backend": "window_events"] : ["ok": false, "detail": "could not create key events", "failure": "failed"]
}

/// A new blank document in the app: its own File menu item (New Note, New Document, New…), pressed through
/// Accessibility, or ⌘N sent to that app only. Works while the app is in the background.
func newDocument(pid: pid_t) -> [String: Any] {
    guard pid > 0, NSRunningApplication(processIdentifier: pid) != nil else { return ["ok": false, "detail": "app is not running", "failure": "target_changed"] }
    let app = appElement(pid)
    let bar = attr(app, kAXMenuBarAttribute as String)
    if let b = bar, CFGetTypeID(b) == AXUIElementGetTypeID() {
        let tops = axArray(attr(b as! AXUIElement, kAXChildrenAttribute as String))
        // "File" (or the menu right after the app menu in other languages).
        let file = tops.first { (str(attr($0, kAXTitleAttribute as String)) ?? "") == "File" } ?? (tops.count > 1 ? tops[1] : nil)
        if let f = file {
            let items = axArray(attr(f, kAXChildrenAttribute as String)).flatMap { axArray(attr($0, kAXChildrenAttribute as String)) }
            let title = { (e: AXUIElement) in (str(attr(e, kAXTitleAttribute as String)) ?? "").trimmingCharacters(in: .whitespaces) }
            let enabled = { (e: AXUIElement) in bool(attr(e, kAXEnabledAttribute as String)) ?? true }
            for name in ["New Note", "New Document", "New Blank Document", "New Text Document", "New File", "New", "New…"] {
                if let it = items.first(where: { title($0) == name && enabled($0) }) {
                    let e = AXUIElementPerformAction(it, kAXPressAction as CFString)
                    if e == .success { return ["ok": true, "detail": "File › \(name)", "backend": "accessibility"] }
                }
            }
        }
    }
    return postKey(pid, 45, flags: .maskCommand) ? ["ok": true, "detail": "sent ⌘N", "backend": "window_events"] : ["ok": false, "detail": "could not create key events", "failure": "failed"]
}

let namedKeys: [String: CGKeyCode] = [
    "a": 0, "b": 11, "c": 8, "d": 2, "e": 14, "f": 3, "g": 5, "h": 4, "i": 34, "j": 38, "k": 40, "l": 37, "m": 46, "n": 45,
    "o": 31, "p": 35, "q": 12, "r": 15, "s": 1, "t": 17, "u": 32, "v": 9, "w": 13, "x": 7, "y": 16, "z": 6,
    "[": 33, "]": 30, "enter": 36, "return": 36, "tab": 48, "escape": 53, "space": 49, "delete": 51, "left": 123, "right": 124,
    "up": 126, "down": 125, "f5": 96,
]

/// A keyboard shortcut delivered to one app (e.g. cmd+[ for Back in a browser).
func hotkey(pid: pid_t, keys: String) -> [String: Any] {
    var flags: CGEventFlags = []
    var key = ""
    for part in keys.lowercased().split(separator: "+").map(String.init) {
        switch part {
        case "cmd", "command": flags.insert(.maskCommand)
        case "shift": flags.insert(.maskShift)
        case "alt", "option": flags.insert(.maskAlternate)
        case "ctrl", "control": flags.insert(.maskControl)
        default: key = part
        }
    }
    guard let code = namedKeys[key] else { return ["ok": false, "detail": "unknown key \(key)", "failure": "unsupported"] }
    guard pid > 0, NSRunningApplication(processIdentifier: pid) != nil else { return ["ok": false, "detail": "app is not running", "failure": "target_changed"] }
    return postKey(pid, code, flags: flags) ? ["ok": true, "detail": "sent \(keys)", "backend": "window_events"] : ["ok": false, "detail": "could not create key events", "failure": "failed"]
}

// MARK: - User activity (for yielding and the focus rule)

var clickLog: [[String: Any]] = []
var lastButtons = 0
var clickTimer: Timer?

func primaryHeight() -> CGFloat { NSScreen.screens.first?.frame.height ?? 0 }

func startClickWatch() {
    if clickTimer != nil { return }
    clickTimer = Timer.scheduledTimer(withTimeInterval: 1.0 / 30.0, repeats: true) { _ in
        let b = NSEvent.pressedMouseButtons
        if (b & 1) == 1 && (lastButtons & 1) == 0 {
            let loc = NSEvent.mouseLocation
            clickLog.append(["x": loc.x, "y": primaryHeight() - loc.y, "t": Date().timeIntervalSince1970 * 1000])
            if clickLog.count > 40 { clickLog.removeFirst(clickLog.count - 40) }
        }
        lastButtons = b
    }
}

func stopClickWatch() {
    clickTimer?.invalidate()
    clickTimer = nil
    clickLog.removeAll()
}

// MARK: - OCR (Vision, on-device)

func ocr(path: String) -> [String: Any] {
    guard let img = NSImage(contentsOfFile: path), let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
        return ["ok": false, "detail": "cannot read image"]
    }
    let req = VNRecognizeTextRequest()
    req.recognitionLevel = .accurate
    req.usesLanguageCorrection = true
    let handler = VNImageRequestHandler(cgImage: cg, options: [:])
    do { try handler.perform([req]) } catch { return ["ok": false, "detail": "\(error)"] }
    var lines: [[String: Any]] = []
    for obs in req.results ?? [] {
        guard let top = obs.topCandidates(1).first else { continue }
        let b = obs.boundingBox
        lines.append(["text": top.string, "confidence": top.confidence,
                      "box": ["x": b.origin.x, "y": 1 - b.origin.y - b.height, "w": b.width, "h": b.height]])
    }
    return ["ok": true, "lines": lines, "width": cg.width, "height": cg.height]
}

// MARK: - Commands

func frontmost() -> [String: Any] {
    guard let app = NSWorkspace.shared.frontmostApplication else { return ["ok": false] }
    var out: [String: Any] = ["ok": true, "pid": app.processIdentifier, "name": app.localizedName ?? "", "bundleId": app.bundleIdentifier ?? ""]
    let ax = appElement(app.processIdentifier)
    if let w = focusedWindow(ax) {
        out["windowTitle"] = str(attr(w, kAXTitleAttribute as String)) ?? ""
        if let p = point(attr(w, kAXPositionAttribute as String)), let s = size(attr(w, kAXSizeAttribute as String)) {
            out["windowBounds"] = ["x": p.x, "y": p.y, "w": s.width, "h": s.height]
        }
    }
    return out
}

func handle(_ req: [String: Any]) -> [String: Any] {
    let cmd = req["cmd"] as? String ?? ""
    switch cmd {
    case "ping":
        return ["ok": true, "version": VERSION]
    case "trust":
        let prompt = req["prompt"] as? Bool ?? false
        let opts = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: prompt] as CFDictionary
        return ["ok": true, "trusted": AXIsProcessTrustedWithOptions(opts)]
    case "frontmost":
        return frontmost()
    case "snapshot":
        guard let pid = req["pid"] as? Int else { return ["ok": false, "detail": "pid required"] }
        var r = snapshot(pid: pid_t(pid), maxNodes: req["maxNodes"] as? Int ?? 1500, maxDepth: req["maxDepth"] as? Int ?? 40, budgetMs: req["budgetMs"] as? Int ?? 2500)
        r["ok"] = true
        return r
    case "press", "setValue", "select", "scroll", "key", "action", "describe":
        guard let ref = req["ref"] as? String, let el = element(for: ref) else {
            return ["ok": false, "detail": "element is gone", "failure": "target_changed"]
        }
        // Re-validate that the element still exists before acting (§18 target verification).
        if attr(el, kAXRoleAttribute as String) == nil { return ["ok": false, "detail": "element is gone", "failure": "target_changed"] }
        switch cmd {
        case "press": return press(el, variant: req["variant"] as? String ?? "primary")
        case "setValue": return setValue(el, req["value"] as? String ?? "")
        case "select": return selectOption(el, req["option"] as? String ?? "")
        case "scroll": return scroll(el, direction: req["direction"] as? String ?? "down", amount: req["amount"] as? Int ?? 3)
        case "key":
            var pid: pid_t = 0
            AXUIElementGetPid(el, &pid)
            return keyCommand(el, pid: pid, command: req["command"] as? String ?? "")
        case "action":
            let name = req["name"] as? String ?? ""
            let allowed: Set<String> = ["AXShowMenu", "AXIncrement", "AXDecrement", "AXConfirm", "AXCancel", "AXRaise", "AXPick", "AXPress"]
            return allowed.contains(name) ? perform(el, name) : ["ok": false, "detail": "action not allowed", "failure": "unsupported"]
        default:
            let m = multi(el)
            var d: [String: Any] = ["ok": true, "label": labelOf(m), "role": str(m[kAXRoleAttribute as String]) ?? "", "enabled": bool(m[kAXEnabledAttribute as String]) ?? true]
            if let p = point(m[kAXPositionAttribute as String]), let s = size(m[kAXSizeAttribute as String]) { d["bounds"] = ["x": p.x, "y": p.y, "w": s.width, "h": s.height] }
            return d
        }
    case "apps":
        // Regular (Dock) apps that are running, so a just-opened app can be found even if it's behind a dialog.
        let apps = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }.map { a -> [String: Any] in
            ["pid": a.processIdentifier, "name": a.localizedName ?? "", "bundleId": a.bundleIdentifier ?? "", "active": a.isActive]
        }
        return ["ok": true, "apps": apps]
    case "typeText":
        guard let pid = req["pid"] as? Int else { return ["ok": false, "detail": "pid required"] }
        return typeText(pid: pid_t(pid), ref: req["ref"] as? String, text: req["text"] as? String ?? "")
    case "hotkey":
        guard let pid = req["pid"] as? Int else { return ["ok": false, "detail": "pid required"] }
        return hotkey(pid: pid_t(pid), keys: req["keys"] as? String ?? "")
    case "newDocument":
        guard let pid = req["pid"] as? Int else { return ["ok": false, "detail": "pid required"] }
        return newDocument(pid: pid_t(pid))
    case "selectedText":
        let sys = AXUIElementCreateSystemWide()
        AXUIElementSetMessagingTimeout(sys, 0.5)
        if let f = attr(sys, kAXFocusedUIElementAttribute as String), CFGetTypeID(f) == AXUIElementGetTypeID() {
            let fe = f as! AXUIElement
            if (str(attr(fe, kAXRoleAttribute as String)) ?? "") == "AXSecureTextField" { return ["ok": true, "text": ""] }
            return ["ok": true, "text": str(attr(fe, kAXSelectedTextAttribute as String)) ?? ""]
        }
        return ["ok": true, "text": ""]
    case "activity":
        let key = CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: .keyDown)
        let mouse = CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: .leftMouseDown)
        return ["ok": true, "keyIdle": key, "mouseIdle": mouse]
    case "watchClicks":
        if req["on"] as? Bool ?? false { startClickWatch() } else { stopClickWatch() }
        return ["ok": true]
    case "clicks":
        let since = req["since"] as? Double ?? 0
        return ["ok": true, "clicks": clickLog.filter { ($0["t"] as? Double ?? 0) >= since }]
    case "activate":
        // Give focus back to the app the user was in (after the task bar closes). Never used to take focus.
        guard let pid = req["pid"] as? Int, let app = NSRunningApplication(processIdentifier: pid_t(pid)) else { return ["ok": false] }
        return ["ok": app.activate(options: [])]
    case "ocr":
        return ocr(path: req["path"] as? String ?? "")
    case "screens":
        return ["ok": true, "screens": NSScreen.screens.map { s in
            ["x": s.frame.origin.x, "y": primaryHeight() - s.frame.origin.y - s.frame.height, "w": s.frame.width, "h": s.frame.height, "scale": s.backingScaleFactor]
        }]
    default:
        return ["ok": false, "detail": "unknown command \(cmd)"]
    }
}

// MARK: - Main loop

setvbuf(stdout, nil, _IOLBF, 0)
// No single Accessibility call may block for long, whichever app is slow to answer (default is ~6 s).
AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 1.0)
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)

DispatchQueue.global(qos: .userInitiated).async {
    while let line = readLine(strippingNewline: true) {
        guard let data = line.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
        let id = obj["id"] ?? NSNull()
        DispatchQueue.main.async {
            var res = handle(obj)
            res["id"] = id
            emit(res)
        }
    }
    DispatchQueue.main.async { exit(0) }
}

emit(["event": "ready", "version": VERSION])
app.run()
