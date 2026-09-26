# ReflexUIA.ps1 — Windows UI Automation helper for WASPID Reflex.
#
# JSON-lines RPC over stdin/stdout, run as a persistent process by the Reflex app
# (powershell.exe -NoProfile -ExecutionPolicy Bypass -File ReflexUIA.ps1).
#
# Perceives the foreground application through UI Automation and performs semantic
# actions via UIA patterns (Invoke, Value, Toggle, SelectionItem, ExpandCollapse, Scroll).
# Non-negotiable (§18): never moves the native pointer, never sends global input,
# never takes the foreground. The only keystroke delivery is PostMessage to the
# validated target control's own window handle (backend level 4).

$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class ReflexWin32 {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);
  [DllImport("user32.dll")] public static extern IntPtr SetProcessDpiAwarenessContext(IntPtr value);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
  public static uint IdleMs() {
    LASTINPUTINFO l = new LASTINPUTINFO(); l.cbSize = (uint)Marshal.SizeOf(l);
    if (!GetLastInputInfo(ref l)) return 0;
    return (uint)Environment.TickCount - l.dwTime;
  }
  public static string Title(IntPtr h) { var sb = new StringBuilder(512); GetWindowText(h, sb, 512); return sb.ToString(); }
}
"@

# Per-monitor DPI awareness: bounding rectangles come back in physical pixels; the app converts to DIPs.
try { [void][ReflexWin32]::SetProcessDpiAwarenessContext([IntPtr](-4)) } catch { }

$AE = [System.Windows.Automation.AutomationElement]
$CT = [System.Windows.Automation.ControlType]

$script:refs = @{}        # int -> AutomationElement
$script:byRuntime = @{}   # runtime id -> int
$script:seen = @{}        # int -> generation
$script:nextRef = 1
$script:generation = 0

function Get-Ref($el) {
  $rid = ($el.GetRuntimeId() -join '.')
  if ($script:byRuntime.ContainsKey($rid)) {
    $r = $script:byRuntime[$rid]
  } else {
    $r = $script:nextRef; $script:nextRef++
    $script:byRuntime[$rid] = $r
  }
  $script:refs[$r] = $el
  $script:seen[$r] = $script:generation
  return "uia:$r"
}

function Get-El([string]$ref) {
  if ($ref -notmatch '^uia:(\d+)$') { return $null }
  $n = [int]$Matches[1]
  if ($script:refs.ContainsKey($n)) { return $script:refs[$n] }
  return $null
}

function Prune {
  $cutoff = $script:generation - 4
  foreach ($k in @($script:seen.Keys)) {
    if ($script:seen[$k] -lt $cutoff) {
      $script:refs.Remove($k); $script:seen.Remove($k)
    }
  }
  if ($script:byRuntime.Count -gt 20000) { $script:byRuntime.Clear() }
}

function Map-Role($ct) {
  switch ($ct.ProgrammaticName) {
    'ControlType.Button' { 'button' } 'ControlType.SplitButton' { 'button' } 'ControlType.Hyperlink' { 'link' }
    'ControlType.Edit' { 'textbox' } 'ControlType.ComboBox' { 'combobox' } 'ControlType.List' { 'list' }
    'ControlType.ListItem' { 'option' } 'ControlType.CheckBox' { 'checkbox' } 'ControlType.RadioButton' { 'radio' }
    'ControlType.Tab' { 'tablist' } 'ControlType.TabItem' { 'tab' } 'ControlType.Menu' { 'menu' }
    'ControlType.MenuItem' { 'menuitem' } 'ControlType.MenuBar' { 'menubar' } 'ControlType.DataItem' { 'row' }
    'ControlType.TreeItem' { 'treeitem' } 'ControlType.Tree' { 'tree' } 'ControlType.Table' { 'table' }
    'ControlType.DataGrid' { 'table' } 'ControlType.HeaderItem' { 'columnheader' } 'ControlType.Text' { 'text' }
    'ControlType.Image' { 'image' } 'ControlType.Slider' { 'slider' } 'ControlType.Spinner' { 'spinbutton' }
    'ControlType.ToolBar' { 'toolbar' } 'ControlType.Window' { 'dialog' } 'ControlType.Group' { 'group' }
    'ControlType.StatusBar' { 'status' } 'ControlType.Pane' { 'pane' } 'ControlType.Document' { 'textbox' }
    default { $null }
  }
}

function New-CacheRequest {
  $cr = New-Object System.Windows.Automation.CacheRequest
  foreach ($p in @($AE::NameProperty, $AE::ControlTypeProperty, $AE::AutomationIdProperty, $AE::BoundingRectangleProperty,
      $AE::IsEnabledProperty, $AE::HasKeyboardFocusProperty, $AE::IsOffscreenProperty, $AE::IsPasswordProperty,
      $AE::HelpTextProperty, $AE::NativeWindowHandleProperty, $AE::IsInvokePatternAvailableProperty,
      $AE::IsValuePatternAvailableProperty, $AE::IsTogglePatternAvailableProperty, $AE::IsSelectionItemPatternAvailableProperty,
      $AE::IsExpandCollapsePatternAvailableProperty, $AE::IsScrollPatternAvailableProperty,
      [System.Windows.Automation.ValuePattern]::ValueProperty, [System.Windows.Automation.ValuePattern]::IsReadOnlyProperty,
      [System.Windows.Automation.TogglePattern]::ToggleStateProperty,
      [System.Windows.Automation.SelectionItemPattern]::IsSelectedProperty,
      [System.Windows.Automation.ExpandCollapsePattern]::ExpandCollapseStateProperty)) {
    $cr.Add($p)
  }
  $cr.TreeFilter = [System.Windows.Automation.Automation]::ControlViewCondition
  $cr.AutomationElementMode = [System.Windows.Automation.AutomationElementMode]::Full
  return $cr
}
$script:cache = New-CacheRequest

function Cached($el, $prop) {
  try { return $el.GetCachedPropertyValue($prop) } catch { return $null }
}

function Snapshot($req) {
  $script:generation++
  $max = if ($req.maxNodes) { [int]$req.maxNodes } else { 1500 }
  $hwnd = if ($req.hwnd) { [IntPtr][long]$req.hwnd } else { [ReflexWin32]::GetForegroundWindow() }
  $root = $AE::FromHandle($hwnd)
  $procId = 0; [void][ReflexWin32]::GetWindowThreadProcessId($hwnd, [ref]$procId)
  $proc = $null; try { $proc = Get-Process -Id $procId } catch { }
  $rect = New-Object ReflexWin32+RECT; [void][ReflexWin32]::GetWindowRect($hwnd, [ref]$rect)
  $script:cache.Push()
  try {
    $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  } finally { $script:cache.Pop() }
  $out = New-Object System.Collections.Generic.List[object]
  $texts = New-Object System.Collections.Generic.List[string]
  $i = 0
  foreach ($el in $all) {
    if ($i -ge $max) { break }
    $i++
    $ct = Cached $el $AE::ControlTypeProperty
    if ($null -eq $ct) { continue }
    $role = Map-Role $ct
    if ($null -eq $role) { continue }
    $r = Cached $el $AE::BoundingRectangleProperty
    if ($null -eq $r -or $r.IsEmpty -or $r.Width -le 0 -or $r.Height -le 0) { continue }
    if ((Cached $el $AE::IsOffscreenProperty) -eq $true) { continue }
    $name = [string](Cached $el $AE::NameProperty)
    $scrollable = (Cached $el $AE::IsScrollPatternAvailableProperty) -eq $true
    if ($role -eq 'pane') { if ($scrollable) { $role = 'scrollarea' } elseif ($name) { $role = 'group' } else { continue } }
    if ($role -eq 'text') { if ($name) { $texts.Add($name) } else { continue } }
    $secret = (Cached $el $AE::IsPasswordProperty) -eq $true
    $states = @{ enabled = ((Cached $el $AE::IsEnabledProperty) -ne $false); visible = $true }
    if ((Cached $el $AE::HasKeyboardFocusProperty) -eq $true) { $states.focused = $true }
    if ($secret) { $states.secret = $true }
    $caps = New-Object System.Collections.Generic.List[string]
    $hasValue = (Cached $el $AE::IsValuePatternAvailableProperty) -eq $true
    $readOnly = (Cached $el ([System.Windows.Automation.ValuePattern]::IsReadOnlyProperty)) -eq $true
    if ((Cached $el $AE::IsInvokePatternAvailableProperty) -eq $true) { $caps.Add('press') }
    if ((Cached $el $AE::IsTogglePatternAvailableProperty) -eq $true) {
      $caps.Add('press')
      $ts = Cached $el ([System.Windows.Automation.TogglePattern]::ToggleStateProperty)
      if ($null -ne $ts) { $states.checked = ($ts.ToString() -eq 'On') }
    }
    if ((Cached $el $AE::IsSelectionItemPatternAvailableProperty) -eq $true) {
      $caps.Add('press')
      $sel = Cached $el ([System.Windows.Automation.SelectionItemPattern]::IsSelectedProperty)
      if ($null -ne $sel) { $states.selected = [bool]$sel }
    }
    if ((Cached $el $AE::IsExpandCollapsePatternAvailableProperty) -eq $true) {
      $ec = Cached $el ([System.Windows.Automation.ExpandCollapsePattern]::ExpandCollapseStateProperty)
      if ($null -ne $ec) { $states.expanded = ($ec.ToString() -eq 'Expanded') }
      if ($role -eq 'combobox') { $caps.Add('select') }
    }
    if ($hasValue -and -not $readOnly -and ($role -eq 'textbox' -or $role -eq 'combobox')) { $caps.Add('set_text'); $caps.Add('key_command'); $states.editable = $true }
    if ($scrollable) { $caps.Add('scroll') }
    $e = @{
      ref = (Get-Ref $el); role = $role; label = $name; states = $states; capabilities = $caps.ToArray()
      bounds = @{ x = $r.X; y = $r.Y; w = $r.Width; h = $r.Height }
      path = "window/$role[$($name.Substring(0, [Math]::Min(40, $name.Length)))]"; depth = 1
    }
    if ($hasValue -and -not $secret) {
      $v = [string](Cached $el ([System.Windows.Automation.ValuePattern]::ValueProperty))
      if ($v) { $e.value = $v.Substring(0, [Math]::Min(400, $v.Length)) }
    }
    $help = [string](Cached $el $AE::HelpTextProperty)
    if ($help -and $help -ne $name) { $e.description = $help }
    $hw = Cached $el $AE::NativeWindowHandleProperty
    if ($hw -and [int]$hw -ne 0) { $e.hwnd = [int]$hw }
    $out.Add($e)
  }
  Prune
  return @{
    ok = $true
    app = @{ pid = [int]$procId; name = $(if ($proc) { $proc.ProcessName } else { '' }); bundleId = $(if ($proc -and $proc.Path) { $proc.Path } else { '' }) }
    window = @{ title = [ReflexWin32]::Title($hwnd); hwnd = [long]$hwnd; bounds = @{ x = $rect.Left; y = $rect.Top; w = $rect.Right - $rect.Left; h = $rect.Bottom - $rect.Top } }
    elements = $out.ToArray()
    text = (($texts | Select-Object -First 120) -join "`n")
    truncated = ($i -ge $max)
  }
}

function Fail($detail, $failure = 'failed') { return @{ ok = $false; detail = $detail; failure = $failure } }

function Try-Pattern($el, $pattern) {
  $p = $null
  if ($el.TryGetCurrentPattern($pattern, [ref]$p)) { return $p }
  return $null
}

function Do-Press($el, $variant) {
  if ($variant -eq 'secondary') { return Fail 'context menus need Guide mode' 'unsupported' }
  $times = if ($variant -eq 'double') { 2 } else { 1 }
  for ($t = 0; $t -lt $times; $t++) {
    $inv = Try-Pattern $el ([System.Windows.Automation.InvokePattern]::Pattern)
    if ($inv) { $inv.Invoke(); continue }
    $tog = Try-Pattern $el ([System.Windows.Automation.TogglePattern]::Pattern)
    if ($tog) { $tog.Toggle(); continue }
    $si = Try-Pattern $el ([System.Windows.Automation.SelectionItemPattern]::Pattern)
    if ($si) { $si.Select(); continue }
    $ec = Try-Pattern $el ([System.Windows.Automation.ExpandCollapsePattern]::Pattern)
    if ($ec) {
      if ($ec.Current.ExpandCollapseState -eq [System.Windows.Automation.ExpandCollapseState]::Expanded) { $ec.Collapse() } else { $ec.Expand() }
      continue
    }
    return Fail 'element has no press pattern' 'unsupported'
  }
  return @{ ok = $true; detail = 'pressed' }
}

function Do-SetValue($el, [string]$value) {
  if ($el.Current.IsPassword) { return Fail 'secret field' }
  $vp = Try-Pattern $el ([System.Windows.Automation.ValuePattern]::Pattern)
  if (-not $vp) { return Fail 'field has no value pattern' 'unsupported' }
  if ($vp.Current.IsReadOnly) { return Fail 'field is read-only' }
  $vp.SetValue($value)
  return @{ ok = $true; detail = 'value set' }
}

function Do-Select($el, [string]$option) {
  $want = $option.Trim().ToLowerInvariant()
  $ec = Try-Pattern $el ([System.Windows.Automation.ExpandCollapsePattern]::Pattern)
  if ($ec) { try { $ec.Expand(); Start-Sleep -Milliseconds 120 } catch { } }
  $cond = New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::ListItem)
  $items = $el.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
  $best = $null
  foreach ($it in $items) {
    $n = $it.Current.Name.Trim().ToLowerInvariant()
    if ($n -eq $want) { $best = $it; break }
    if (-not $best -and $n.StartsWith($want)) { $best = $it }
  }
  if (-not $best) {
    $vp = Try-Pattern $el ([System.Windows.Automation.ValuePattern]::Pattern)
    if ($vp -and -not $vp.Current.IsReadOnly) { $vp.SetValue($option); return @{ ok = $true; detail = 'value set' } }
    if ($ec) { try { $ec.Collapse() } catch { } }
    return Fail "no option '$option'"
  }
  $si = Try-Pattern $best ([System.Windows.Automation.SelectionItemPattern]::Pattern)
  if ($si) { $si.Select() } else {
    $inv = Try-Pattern $best ([System.Windows.Automation.InvokePattern]::Pattern)
    if ($inv) { $inv.Invoke() } else { return Fail 'option cannot be selected' 'unsupported' }
  }
  if ($ec) { try { $ec.Collapse() } catch { } }
  return @{ ok = $true; detail = "selected $option" }
}

function Do-Scroll($el, $direction, $amount) {
  $sp = Try-Pattern $el ([System.Windows.Automation.ScrollPattern]::Pattern)
  if (-not $sp) { return Fail 'not scrollable' 'unsupported' }
  $n = [Math]::Max(1, [int]$amount)
  $inc = [System.Windows.Automation.ScrollAmount]::SmallIncrement
  $dec = [System.Windows.Automation.ScrollAmount]::SmallDecrement
  $none = [System.Windows.Automation.ScrollAmount]::NoAmount
  for ($k = 0; $k -lt $n; $k++) {
    switch ($direction) {
      'down' { $sp.Scroll($none, $inc) } 'up' { $sp.Scroll($none, $dec) }
      'right' { $sp.Scroll($inc, $none) } 'left' { $sp.Scroll($dec, $none) }
    }
  }
  return @{ ok = $true; detail = 'scrolled' }
}

$VK = @{ enter = 0x0D; submit = 0x0D; escape = 0x1B; arrow_up = 0x26; arrow_down = 0x28; arrow_left = 0x25; arrow_right = 0x27; page_up = 0x21; page_down = 0x22; home = 0x24; end = 0x23; delete_backward = 0x08 }

function Do-Key($el, $command) {
  if ($command -eq 'select_all' -or $command -eq 'undo' -or $command -eq 'tab_next' -or $command -eq 'tab_prev') { return Fail "$command needs real keyboard focus" 'unsupported' }
  if ($command -eq 'delete_backward') {
    $vp = Try-Pattern $el ([System.Windows.Automation.ValuePattern]::Pattern)
    if ($vp -and -not $vp.Current.IsReadOnly) { $v = $vp.Current.Value; if ($v.Length -gt 0) { $vp.SetValue($v.Substring(0, $v.Length - 1)) }; return @{ ok = $true; detail = 'deleted' } }
  }
  # Level 4: post the key to the target control's own window handle. No foreground change.
  $hw = $el.Current.NativeWindowHandle
  if (-not $hw -or $hw -eq 0) { return Fail 'target has no window handle for targeted delivery' 'unsupported' }
  if (-not $VK.ContainsKey($command)) { return Fail 'no key mapping' 'unsupported' }
  $vk = [IntPtr]$VK[$command]
  [void][ReflexWin32]::PostMessage([IntPtr]$hw, 0x0100, $vk, [IntPtr]1)          # WM_KEYDOWN
  if ($command -eq 'enter' -or $command -eq 'submit') { [void][ReflexWin32]::PostMessage([IntPtr]$hw, 0x0102, $vk, [IntPtr]1) }  # WM_CHAR
  [void][ReflexWin32]::PostMessage([IntPtr]$hw, 0x0101, $vk, [IntPtr]0xC0000001) # WM_KEYUP
  return @{ ok = $true; detail = 'key posted to target window'; backend = 'window_events' }
}

# Type text into the target (or the app's focused) control: ValuePattern append when the control
# supports it, otherwise WM_CHAR posted to that control's own window handle. Never global input.
function Do-TypeText($el, [string]$text) {
  if (-not $el) { $el = $AE::FocusedElement }
  if (-not $el) { return Fail 'no focused control to type into' 'unsupported' }
  if ($el.Current.IsPassword) { return Fail 'the focused field is a password field' }
  $plain = $text -replace "[\r\n\t\x1b\x08]", ''
  $vp = Try-Pattern $el ([System.Windows.Automation.ValuePattern]::Pattern)
  if ($vp -and -not $vp.Current.IsReadOnly -and $plain -eq $text) {
    $vp.SetValue($vp.Current.Value + $text)
    return @{ ok = $true; detail = 'text appended' }
  }
  $hw = $el.Current.NativeWindowHandle
  if (-not $hw -or $hw -eq 0) { $hw = [long][ReflexWin32]::GetForegroundWindow() }
  foreach ($ch in $text.ToCharArray()) {
    $code = [int][char]$ch
    if ($code -eq 10) { $code = 13 }
    if ($code -eq 13 -or $code -eq 27 -or $code -eq 8 -or $code -eq 9) {
      [void][ReflexWin32]::PostMessage([IntPtr]$hw, 0x0100, [IntPtr]$code, [IntPtr]1)
      [void][ReflexWin32]::PostMessage([IntPtr]$hw, 0x0102, [IntPtr]$code, [IntPtr]1)
      [void][ReflexWin32]::PostMessage([IntPtr]$hw, 0x0101, [IntPtr]$code, [IntPtr]0xC0000001)
    } else {
      [void][ReflexWin32]::PostMessage([IntPtr]$hw, 0x0102, [IntPtr]$code, [IntPtr]1)   # WM_CHAR
    }
    Start-Sleep -Milliseconds 4
  }
  return @{ ok = $true; detail = "typed $($text.Length) characters"; backend = 'window_events' }
}

function Frontmost {
  $h = [ReflexWin32]::GetForegroundWindow()
  $procId = 0; [void][ReflexWin32]::GetWindowThreadProcessId($h, [ref]$procId)
  $p = $null; try { $p = Get-Process -Id $procId } catch { }
  $rect = New-Object ReflexWin32+RECT; [void][ReflexWin32]::GetWindowRect($h, [ref]$rect)
  return @{ ok = $true; pid = [int]$procId; hwnd = [long]$h; name = $(if ($p) { $p.ProcessName } else { '' }); bundleId = $(if ($p -and $p.Path) { $p.Path } else { '' });
    windowTitle = [ReflexWin32]::Title($h); windowBounds = @{ x = $rect.Left; y = $rect.Top; w = $rect.Right - $rect.Left; h = $rect.Bottom - $rect.Top } }
}

function Handle($req) {
  switch ($req.cmd) {
    'ping' { return @{ ok = $true; version = '1.1.0' } }
    'trust' { return @{ ok = $true; trusted = $true } }
    'frontmost' { return Frontmost }
    'snapshot' { return Snapshot $req }
    'selectedText' {
      $f = $AE::FocusedElement
      if (-not $f -or $f.Current.IsPassword) { return @{ ok = $true; text = '' } }
      $tp = Try-Pattern $f ([System.Windows.Automation.TextPattern]::Pattern)
      if (-not $tp) { return @{ ok = $true; text = '' } }
      $sel = $tp.GetSelection()
      $t = if ($sel.Length -gt 0) { $sel[0].GetText(4000) } else { '' }
      return @{ ok = $true; text = $t }
    }
    'activity' {
      $idle = [ReflexWin32]::IdleMs() / 1000.0
      return @{ ok = $true; keyIdle = $idle; mouseIdle = $idle }
    }
    'clicks' {
      $state = [ReflexWin32]::GetAsyncKeyState(0x01)
      $p = New-Object ReflexWin32+POINT; [void][ReflexWin32]::GetCursorPos([ref]$p)
      $pressed = (($state -band 0x8000) -ne 0) -or (($state -band 0x1) -ne 0)
      $clicks = @()
      if ($pressed) { $clicks = @(@{ x = $p.X; y = $p.Y; t = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); physical = $true }) }
      return @{ ok = $true; clicks = $clicks }
    }
    'activate' {
      if ($req.hwnd) { return @{ ok = [ReflexWin32]::SetForegroundWindow([IntPtr][long]$req.hwnd) } }
      return @{ ok = $false }
    }
    'typeText' {
      $el = $null
      if ($req.ref) { $el = Get-El ([string]$req.ref) }
      return Do-TypeText $el ([string]$req.text)
    }
    'hotkey' { return Fail 'keyboard shortcuts are not delivered on Windows; Reflex uses on-screen controls instead' 'unsupported' }
    default {
      $el = Get-El ([string]$req.ref)
      if (-not $el) { return Fail 'element is gone' 'target_changed' }
      try { [void]$el.Current.ControlType } catch { return Fail 'element is gone' 'target_changed' }
      switch ($req.cmd) {
        'press' { return Do-Press $el $req.variant }
        'setValue' { return Do-SetValue $el ([string]$req.value) }
        'select' { return Do-Select $el ([string]$req.option) }
        'scroll' { return Do-Scroll $el $req.direction $req.amount }
        'key' { return Do-Key $el $req.command }
        default { return Fail "unknown command $($req.cmd)" }
      }
    }
  }
}

[Console]::Out.WriteLine((@{ event = 'ready'; version = '1.0.0' } | ConvertTo-Json -Compress))
[Console]::Out.Flush()
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if (-not $line.Trim()) { continue }
  $id = $null
  try {
    $req = $line | ConvertFrom-Json
    $id = $req.id
    $res = Handle $req
  } catch {
    $res = @{ ok = $false; detail = $_.Exception.Message; failure = 'failed' }
  }
  $res.id = $id
  [Console]::Out.WriteLine(($res | ConvertTo-Json -Compress -Depth 8))
  [Console]::Out.Flush()
}
