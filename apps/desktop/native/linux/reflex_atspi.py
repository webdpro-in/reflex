#!/usr/bin/env python3
"""reflex_atspi.py — Linux AT-SPI helper for WASPID Reflex.

JSON-lines RPC over stdin/stdout. Perceives the active application through AT-SPI2
(the accessibility bus used by GTK, Qt, Firefox, Chromium and LibreOffice) and
performs semantic actions: Action.do_action, EditableText.set_text_contents,
Selection, Value.

Non-negotiable (§18): never moves the native pointer, never generates global input,
never raises or focuses other windows.

Requires: python3-gi (PyGObject) with the Atspi 2.0 typelib (gir1.2-atspi-2.0).
"""

import json
import sys
import time

try:
    import gi

    gi.require_version("Atspi", "2.0")
    from gi.repository import Atspi  # type: ignore

    AVAILABLE = True
    IMPORT_ERROR = ""
except Exception as exc:  # pragma: no cover - depends on the system
    AVAILABLE = False
    IMPORT_ERROR = str(exc)

VERSION = "1.0.0"
refs = {}
by_key = {}
seen = {}
state = {"next": 1, "gen": 0}

ROLE_MAP = {
    "push button": "button", "toggle button": "button", "button": "button", "link": "link",
    "text": "textbox", "entry": "textbox", "password text": "textbox", "paragraph": "textbox",
    "combo box": "combobox", "list": "list", "list item": "option", "check box": "checkbox",
    "radio button": "radio", "page tab list": "tablist", "page tab": "tab", "menu": "menu",
    "menu item": "menuitem", "check menu item": "menuitem", "radio menu item": "menuitem",
    "menu bar": "menubar", "table row": "row", "table cell": "cell", "tree item": "treeitem",
    "tree": "tree", "table": "table", "tree table": "table", "column header": "columnheader",
    "label": "text", "static": "text", "heading": "heading", "image": "image", "icon": "image",
    "slider": "slider", "spin button": "spinbutton", "scroll pane": "scrollarea", "tool bar": "toolbar",
    "dialog": "dialog", "alert": "alert", "status bar": "status", "panel": "group", "filler": None,
    "section": None, "document web": None, "frame": None, "form": "form",
    "search box": "searchbox", "switch": "switch", "notification": "alert",
}

LEAF = {"button", "checkbox", "radio", "switch", "textbox", "searchbox", "link", "slider", "text", "image", "menuitem", "combobox"}


def emit(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def key_of(acc):
    try:
        app = acc.get_application()
        return f"{app.get_process_id() if app else 0}:{acc.get_index_in_parent()}:{acc.get_role_name()}:{acc.get_name()}:{hash(acc)}"
    except Exception:
        return str(id(acc))


def ref_for(acc):
    k = key_of(acc)
    r = by_key.get(k)
    if r is None:
        r = state["next"]
        state["next"] += 1
        by_key[k] = r
    refs[r] = acc
    seen[r] = state["gen"]
    return f"at:{r}"


def get(ref):
    if not isinstance(ref, str) or not ref.startswith("at:"):
        return None
    try:
        return refs.get(int(ref[3:]))
    except ValueError:
        return None


def prune():
    cutoff = state["gen"] - 4
    for r in [r for r, g in seen.items() if g < cutoff]:
        refs.pop(r, None)
        seen.pop(r, None)
    if len(by_key) > 20000:
        by_key.clear()


def has_state(acc, st):
    try:
        return acc.get_state_set().contains(st)
    except Exception:
        return False


def active_window():
    desktop = Atspi.get_desktop(0)
    for i in range(desktop.get_child_count()):
        app = desktop.get_child_at_index(i)
        if app is None:
            continue
        for j in range(app.get_child_count()):
            win = app.get_child_at_index(j)
            if win is not None and has_state(win, Atspi.StateType.ACTIVE):
                return app, win
    return None, None


def extents(acc):
    try:
        comp = acc.get_component_iface()
        if comp is None:
            return None
        e = comp.get_extents(Atspi.CoordType.SCREEN)
        return {"x": e.x, "y": e.y, "w": e.width, "h": e.height}
    except Exception:
        return None


def action_names(acc):
    try:
        act = acc.get_action_iface()
        if act is None:
            return []
        return [act.get_action_name(i) for i in range(act.get_n_actions())]
    except Exception:
        return []


def text_value(acc):
    try:
        t = acc.get_text_iface()
        if t is not None:
            return t.get_text(0, min(t.get_character_count(), 400))
    except Exception:
        pass
    try:
        v = acc.get_value_iface()
        if v is not None:
            return str(v.get_current_value())
    except Exception:
        pass
    return None


def walk(acc, depth, max_depth, max_nodes, ctx, path, out, texts, counter):
    if counter[0] >= max_nodes or depth > max_depth or acc is None:
        return
    counter[0] += 1
    try:
        role_name = acc.get_role_name()
        name = acc.get_name() or ""
        desc = acc.get_description() or ""
    except Exception:
        return
    role = ROLE_MAP.get(role_name)
    if role_name in ("entry", "text") and has_state(acc, Atspi.StateType.SINGLE_LINE) and "search" in name.lower():
        role = "searchbox"
    child_ctx = ctx
    child_path = path
    if role:
        box = extents(acc)
        showing = has_state(acc, Atspi.StateType.SHOWING) and has_state(acc, Atspi.StateType.VISIBLE)
        if box and box["w"] > 0 and box["h"] > 0 and showing:
            secret = role_name == "password text"
            label = name or desc
            value = None if secret else text_value(acc)
            if role == "text":
                label = label or (value or "")
                value = None
                if label:
                    texts.append(label[:200])
            if role != "text" or label:
                states = {"enabled": has_state(acc, Atspi.StateType.ENABLED) or has_state(acc, Atspi.StateType.SENSITIVE), "visible": True}
                if has_state(acc, Atspi.StateType.FOCUSED):
                    states["focused"] = True
                if has_state(acc, Atspi.StateType.CHECKABLE) or role in ("checkbox", "radio", "switch"):
                    states["checked"] = has_state(acc, Atspi.StateType.CHECKED)
                if has_state(acc, Atspi.StateType.SELECTABLE):
                    states["selected"] = has_state(acc, Atspi.StateType.SELECTED)
                if has_state(acc, Atspi.StateType.EXPANDABLE):
                    states["expanded"] = has_state(acc, Atspi.StateType.EXPANDED)
                editable = has_state(acc, Atspi.StateType.EDITABLE)
                if editable:
                    states["editable"] = True
                if secret:
                    states["secret"] = True
                acts = action_names(acc)
                caps = []
                if acts:
                    caps.append("press")
                if editable:
                    caps += ["set_text", "key_command"]
                if role == "combobox":
                    caps.append("select")
                if role == "scrollarea":
                    caps.append("scroll")
                el = {
                    "ref": ref_for(acc), "role": role, "label": label, "states": states, "capabilities": caps,
                    "bounds": box, "path": f"{path}/{role}[{label[:40]}]", "depth": depth,
                }
                if value:
                    el["value"] = value[:400]
                if desc and desc != label:
                    el["description"] = desc[:160]
                if ctx and ctx != label:
                    el["context"] = ctx
                if role == "heading" and label:
                    texts.append(label)
                out.append(el)
            if role in ("dialog", "toolbar", "tablist", "table", "group", "form") and name:
                child_ctx = name
            child_path = f"{path}/{role}"
        if role in LEAF and role != "combobox":
            return
    try:
        n = acc.get_child_count()
    except Exception:
        return
    for i in range(min(n, 500)):
        if counter[0] >= max_nodes:
            break
        try:
            child = acc.get_child_at_index(i)
        except Exception:
            continue
        walk(child, depth + 1, max_depth, max_nodes, child_ctx, child_path, out, texts, counter)


def snapshot(req):
    state["gen"] += 1
    app, win = active_window()
    if win is None:
        return {"ok": True, "app": {"name": "", "pid": 0}, "window": {"title": ""}, "elements": [], "text": ""}
    out, texts, counter = [], [], [0]
    walk(win, 0, int(req.get("maxDepth", 40)), int(req.get("maxNodes", 1500)), None, "window", out, texts, counter)
    prune()
    return {
        "ok": True,
        "app": {"name": app.get_name() or "", "pid": app.get_process_id(), "bundleId": app.get_toolkit_name() or ""},
        "window": {"title": win.get_name() or "", "bounds": extents(win)},
        "elements": out,
        "text": "\n".join(texts[:120]),
        "truncated": counter[0] >= int(req.get("maxNodes", 1500)),
    }


def fail(detail, failure="failed"):
    return {"ok": False, "detail": detail, "failure": failure}


def do_press(acc, variant):
    names = action_names(acc)
    if variant == "secondary":
        for i, n in enumerate(names):
            if n in ("showmenu", "show menu", "popup", "menu"):
                return {"ok": bool(acc.get_action_iface().do_action(i)), "detail": "menu"}
        return fail("no context menu action", "unsupported")
    preferred = ["click", "press", "activate", "jump", "toggle", "open", "select"]
    idx = next((names.index(p) for p in preferred if p in names), 0 if names else None)
    if idx is None:
        sel = acc.get_parent().get_selection_iface() if acc.get_parent() else None
        if sel is not None:
            return {"ok": bool(sel.select_child(acc.get_index_in_parent())), "detail": "selected"}
        return fail("no action", "unsupported")
    times = 2 if variant == "double" else 1
    ok = True
    for _ in range(times):
        ok = ok and bool(acc.get_action_iface().do_action(idx))
    return {"ok": ok, "detail": names[idx]}


def do_set(acc, value):
    if acc.get_role_name() == "password text":
        return fail("secret field")
    et = acc.get_editable_text_iface()
    if et is None:
        return fail("not editable", "unsupported")
    ok = et.set_text_contents(value)
    return {"ok": bool(ok), "detail": "value set"} if ok else fail("app refused the text")


def do_select(acc, option):
    want = option.strip().lower()
    stack = [acc]
    found = None
    while stack and found is None:
        a = stack.pop()
        try:
            for i in range(min(a.get_child_count(), 400)):
                c = a.get_child_at_index(i)
                if c is None:
                    continue
                n = (c.get_name() or "").strip().lower()
                if c.get_role_name() in ("menu item", "list item", "check menu item", "radio menu item") and (n == want or n.startswith(want)):
                    found = c
                    break
                stack.append(c)
        except Exception:
            continue
    if found is None:
        return fail(f"no option '{option}'")
    return do_press(found, "primary")


def do_scroll(acc, direction, amount):
    # Scroll via the scroll pane's scrollbar value.
    for i in range(acc.get_child_count()):
        c = acc.get_child_at_index(i)
        if c is None or c.get_role_name() != "scroll bar":
            continue
        vertical = has_state(c, Atspi.StateType.VERTICAL)
        if vertical != (direction in ("up", "down")):
            continue
        v = c.get_value_iface()
        if v is None:
            continue
        step = max(v.get_minimum_increment(), (v.get_maximum_value() - v.get_minimum_value()) * 0.08)
        sign = 1 if direction in ("down", "right") else -1
        nv = min(v.get_maximum_value(), max(v.get_minimum_value(), v.get_current_value() + sign * step * max(1, amount)))
        return {"ok": bool(v.set_current_value(nv)), "detail": "scrolled"}
    return fail("not scrollable", "unsupported")


def do_key(acc, command):
    if command in ("submit", "enter"):
        names = action_names(acc)
        for i, n in enumerate(names):
            if n in ("activate", "press", "click"):
                return {"ok": bool(acc.get_action_iface().do_action(i)), "detail": "activated"}
    if command == "delete_backward":
        t = text_value(acc) or ""
        return do_set(acc, t[:-1])
    return fail(f"{command} needs real keyboard focus", "unsupported")


def do_type(acc, text):
    """Insert text at the caret of an editable control (AT-SPI EditableText). Never synthesizes global input."""
    if acc is None:
        _app, win = active_window()
        acc = focused_in(win) if win is not None else None
    if acc is None:
        return fail("no focused text field to type into", "unsupported")
    if acc.get_role_name() == "password text":
        return fail("the focused field is a password field")
    plain = text.rstrip("\n")
    try:
        et = acc.get_editable_text_iface()
    except Exception:
        et = None
    if et is None:
        return fail("this control doesn't accept typed text", "unsupported")
    try:
        ti = acc.get_text_iface()
        pos = ti.get_caret_offset() if ti is not None else -1
        if pos < 0 and ti is not None:
            pos = ti.get_character_count()
        ok = et.insert_text(max(0, pos), plain, len(plain.encode("utf-8")))
    except Exception as exc:
        return fail(str(exc))
    if text.endswith("\n"):
        do_key(acc, "enter")
    return {"ok": bool(ok), "detail": f"typed {len(plain)} characters"}


def focused_in(root, depth=0):
    if root is None or depth > 40:
        return None
    try:
        if has_state(root, Atspi.StateType.FOCUSED):
            return root
        for i in range(root.get_child_count()):
            f = focused_in(root.get_child_at_index(i), depth + 1)
            if f is not None:
                return f
    except Exception:
        return None
    return None


def handle(req):
    cmd = req.get("cmd")
    if cmd == "ping":
        return {"ok": True, "version": VERSION, "available": AVAILABLE, "error": IMPORT_ERROR}
    if not AVAILABLE:
        return fail("AT-SPI is not available: install python3-gi and gir1.2-atspi-2.0", "unsupported")
    if cmd == "trust":
        return {"ok": True, "trusted": True}
    if cmd == "frontmost":
        app, win = active_window()
        if win is None:
            return {"ok": True, "pid": 0, "name": ""}
        return {"ok": True, "pid": app.get_process_id(), "name": app.get_name() or "", "windowTitle": win.get_name() or "", "windowBounds": extents(win)}
    if cmd == "snapshot":
        return snapshot(req)
    if cmd == "selectedText":
        return {"ok": True, "text": ""}
    if cmd == "activity":
        return {"ok": True, "keyIdle": 999, "mouseIdle": 999}
    if cmd == "clicks":
        return {"ok": True, "clicks": []}
    if cmd == "typeText":
        return do_type(get(req.get("ref")) if req.get("ref") else None, str(req.get("text", "")))
    if cmd == "hotkey":
        return fail("keyboard shortcuts are not delivered on Linux; Reflex uses on-screen controls instead", "unsupported")
    acc = get(req.get("ref"))
    if acc is None:
        return fail("element is gone", "target_changed")
    try:
        acc.get_role_name()
    except Exception:
        return fail("element is gone", "target_changed")
    if cmd == "press":
        return do_press(acc, req.get("variant", "primary"))
    if cmd == "setValue":
        return do_set(acc, str(req.get("value", "")))
    if cmd == "select":
        return do_select(acc, str(req.get("option", "")))
    if cmd == "scroll":
        return do_scroll(acc, req.get("direction", "down"), int(req.get("amount", 3)))
    if cmd == "key":
        return do_key(acc, req.get("command", ""))
    return fail(f"unknown command {cmd}")


def main():
    emit({"event": "ready", "version": VERSION, "available": AVAILABLE})
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        rid = None
        try:
            req = json.loads(line)
            rid = req.get("id")
            res = handle(req)
        except Exception as exc:  # never crash the helper
            res = fail(str(exc))
        res["id"] = rid
        emit(res)


if __name__ == "__main__":
    main()
