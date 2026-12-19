/// <reference types="bun" />
import { ComputerUseError, type ErrorCode } from "../core/types.ts";

export type UiaCommand =
  | "list_windows"
  | "get_tree"
  | "invoke"
  | "set_value"
  | "perform_secondary_action"
  | "activate"
  | "focus"
  | "scroll";

export interface UiaRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface UiaElementRecord {
  index: number;
  role: string;
  name: string;
  bounds?: UiaRect;
  actions?: string[];
  value?: string;
  editable?: boolean;
}

export interface UiaWindowRecord {
  id: number;
  app: string;
  title: string;
  bounds: UiaRect;
  visible: boolean;
  minimized: boolean;
}

export interface UiaTreeResult {
  window?: {
    id?: number;
    app?: string;
    title?: string;
    bounds?: UiaRect | null;
  };
  tree: string;
  elements: UiaElementRecord[];
  focused_element?: string;
  selected_text?: string;
  document_text?: string;
}

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

export interface EncodedPowerShellOptions {
  timeoutMs?: number;
  sta?: boolean;
  powershellPath?: string;
  env?: Record<string, string>;
}

export interface EncodedPowerShellResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export function buildEncodedPowerShell(script: string): string {
  return Buffer.from(script, "utf16le").toString("base64");
}

export function decodeEncodedPowerShell(encoded: string): string {
  return Buffer.from(encoded, "base64").toString("utf16le");
}

export function buildUiaBridgeRequestJson(command: UiaCommand, params: Record<string, unknown> = {}): string {
  return JSON.stringify({ command, params });
}

/**
 * PowerShell 5.1 UI Automation bridge. Reads a JSON request from stdin (or
 * CUA_UIA_REQUEST_JSON / CUA_UIA_REQUEST_FILE / argv[0]) and writes one JSON
 * response line: { ok: true, result: ... } or { ok: false, error: ... }.
 */
export const UIA_BRIDGE_SCRIPT = String.raw`$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Write-Result($value) {
  $json = $value | ConvertTo-Json -Depth 20 -Compress
  [Console]::Out.WriteLine($json)
}

function Fail([string]$code, [string]$message) {
  Write-Result @{ ok = $false; error = @{ code = $code; message = $message } }
  exit 0
}

function Get-Param($obj, [string]$name, $default) {
  if ($null -eq $obj) { return $default }
  $prop = $obj.PSObject.Properties[$name]
  if ($null -eq $prop) { return $default }
  if ($null -eq $prop.Value) { return $default }
  return $prop.Value
}

function Get-AppPath([int]$processId) {
  if ($processId -le 0) { return "process:" + $processId }
  try {
    $proc = Get-Process -Id $processId -ErrorAction Stop
    $module = $proc.MainModule
    if ($null -ne $module -and -not [string]::IsNullOrEmpty($module.FileName)) {
      return [string]$module.FileName
    }
  } catch { }
  return "process:" + $processId
}

function Convert-Rect($rect) {
  if ($null -eq $rect) { return $null }
  if ($rect.IsEmpty) { return $null }
  if ($rect.Width -le 0 -or $rect.Height -le 0) { return $null }
  return @{
    x = [int][math]::Round($rect.X)
    y = [int][math]::Round($rect.Y)
    width = [int][math]::Round($rect.Width)
    height = [int][math]::Round($rect.Height)
  }
}

function Get-WindowElement([long]$hwnd) {
  if ($hwnd -eq 0) { return $null }
  try {
    return [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$hwnd)
  } catch {
    return $null
  }
}

function Get-UiaSnapshot($root, [int]$maxNodes, [int]$maxDepth) {
  $elements = New-Object System.Collections.ArrayList
  $actual = New-Object System.Collections.ArrayList
  $lines = New-Object System.Collections.ArrayList
  $focused = $null
  $selectedText = $null
  $documentText = $null
  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
  $stack = New-Object System.Collections.Stack
  $stack.Push(@{ el = $root; depth = 0; prefix = "" })
  $index = 0
  while ($stack.Count -gt 0 -and $index -lt $maxNodes) {
    $item = $stack.Pop()
    $el = $item.el
    $depth = [int]$item.depth
    $prefix = [string]$item.prefix
    $currentIndex = $index
    $index = $index + 1
    try {
      $name = [string]$el.Current.Name
      $role = [string]$el.Current.ControlType.ProgrammaticName
      $role = $role -replace "^ControlType\.", ""
      $bounds = Convert-Rect ($el.Current.BoundingRectangle)
      $actions = New-Object System.Collections.ArrayList
      $value = $null
      $editable = $false

      $pattern = $null
      if ($el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) {
        $actions.Add("invoke") | Out-Null
      }
      $pattern = $null
      if ($el.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pattern)) {
        $actions.Add("toggle") | Out-Null
      }
      $pattern = $null
      if ($el.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$pattern)) {
        $actions.Add("select") | Out-Null
      }
      $pattern = $null
      if ($el.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$pattern)) {
        $actions.Add("expand") | Out-Null
        $actions.Add("collapse") | Out-Null
      }
      $pattern = $null
      if ($el.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)) {
        $actions.Add("set_value") | Out-Null
        try {
          $value = [string]$pattern.Current.Value
          $editable = -not $pattern.Current.IsReadOnly
        } catch { }
      }
      $pattern = $null
      if ($el.TryGetCurrentPattern([System.Windows.Automation.RangeValuePattern]::Pattern, [ref]$pattern)) {
        if (-not $actions.Contains("set_value")) { $actions.Add("set_value") | Out-Null }
        $actions.Add("range_value") | Out-Null
        try {
          if ($null -eq $value) { $value = [string]$pattern.Current.Value }
          $editable = -not $pattern.Current.IsReadOnly
        } catch { }
      }
      $pattern = $null
      if ($el.TryGetCurrentPattern([System.Windows.Automation.ScrollPattern]::Pattern, [ref]$pattern)) {
        $actions.Add("scroll") | Out-Null
      }
      $pattern = $null
      if ($el.TryGetCurrentPattern([System.Windows.Automation.ScrollItemPattern]::Pattern, [ref]$pattern)) {
        $actions.Add("scroll_into_view") | Out-Null
      }
      $pattern = $null
      if ($el.TryGetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern, [ref]$pattern)) {
        $actions.Add("window") | Out-Null
      }
      $pattern = $null
      if ($el.TryGetCurrentPattern([System.Windows.Automation.SelectionPattern]::Pattern, [ref]$pattern)) {
        $actions.Add("selection") | Out-Null
      }
      $pattern = $null
      if ($el.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$pattern)) {
        $actions.Add("text") | Out-Null
        try {
          if ([string]::IsNullOrEmpty($selectedText)) {
            $ranges = $pattern.GetSelection()
            if ($null -ne $ranges -and $ranges.Length -gt 0) {
              $selectionText = [string]$ranges[0].GetText(-1)
              if (-not [string]::IsNullOrEmpty($selectionText)) { $selectedText = $selectionText }
            }
          }
        } catch { }
        try {
          if ([string]::IsNullOrEmpty($documentText) -and ($role -eq "Document" -or $role -eq "Edit")) {
            $text = [string]$pattern.DocumentRange.GetText(200000)
            if (-not [string]::IsNullOrEmpty($text)) { $documentText = $text }
          }
        } catch { }
      }

      $cleanName = $name -replace "[\r\n]+", " "
      if ($cleanName.Length -gt 200) { $cleanName = $cleanName.Substring(0, 200) }
      $label = $role.ToLowerInvariant() + ' "' + $cleanName + '" [' + $currentIndex + ']'
      $lines.Add($prefix + $label) | Out-Null

      $record = @{
        index = $currentIndex
        role = $role
        name = $name
        bounds = $bounds
        actions = @($actions.ToArray())
        value = $value
        editable = $editable
      }
      $elements.Add($record) | Out-Null
      $actual.Add($el) | Out-Null

      if ($null -eq $focused) {
        try {
          if ($el.Current.HasKeyboardFocus) { $focused = $label }
        } catch { }
      }

      if ($depth + 1 -le $maxDepth) {
        $children = New-Object System.Collections.ArrayList
        $child = $null
        try { $child = $walker.GetFirstChild($el) } catch { $child = $null }
        $guard = 0
        while ($null -ne $child -and $guard -lt 512) {
          $children.Add($child) | Out-Null
          try { $child = $walker.GetNextSibling($child) } catch { $child = $null }
          $guard = $guard + 1
        }
        $childPrefix = $prefix + "  "
        for ($ci = $children.Count - 1; $ci -ge 0; $ci--) {
          $stack.Push(@{ el = $children[$ci]; depth = $depth + 1; prefix = $childPrefix })
        }
      }
    } catch { }
  }
  return @{
    Elements = $elements
    Actual = $actual
    Lines = $lines
    Focused = $focused
    SelectedText = $selectedText
    DocumentText = $documentText
  }
}

function Get-WindowSnapshot($p) {
  $hwnd = [long](Get-Param $p "windowId" 0)
  $root = Get-WindowElement $hwnd
  if ($null -eq $root) { return $null }
  $maxNodes = [int](Get-Param $p "maxNodes" 4000)
  $maxDepth = [int](Get-Param $p "maxDepth" 64)
  $snap = Get-UiaSnapshot $root $maxNodes $maxDepth
  return @{ Hwnd = $hwnd; Root = $root; Snapshot = $snap }
}

function Get-TargetFromSnapshot($snapshot, [int]$idx) {
  if ($idx -lt 0 -or $idx -ge $snapshot.Actual.Count) { return $null }
  return $snapshot.Actual[$idx]
}

function Assert-TargetIdentity($snapshot, [int]$idx, $p) {
  $expectedName = Get-Param $p "expectedName" $null
  $expectedRole = Get-Param $p "expectedRole" $null
  if ($null -eq $expectedName -and $null -eq $expectedRole) { return }
  if ($idx -lt 0 -or $idx -ge $snapshot.Elements.Count) { Fail "element_stale" ("element index " + $idx + " is stale") }
  $meta = $snapshot.Elements[$idx]
  if ($null -ne $expectedName -and ([string]$meta.name) -ne ([string]$expectedName)) {
    Fail "element_stale" ("element at index " + $idx + " changed since observation")
  }
  if ($null -ne $expectedRole -and ([string]$meta.role) -ne ([string]$expectedRole)) {
    Fail "element_stale" ("element at index " + $idx + " changed role since observation")
  }
}

try {
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  $win32Source = @'
using System;
using System.Runtime.InteropServices;
public static class CuaWin32 {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int cmd);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
}
'@
  Add-Type -TypeDefinition $win32Source

  $raw = $null
  if (-not [string]::IsNullOrEmpty($env:CUA_UIA_REQUEST_JSON)) {
    $raw = $env:CUA_UIA_REQUEST_JSON
  } elseif (-not [string]::IsNullOrEmpty($env:CUA_UIA_REQUEST_FILE)) {
    $raw = [System.IO.File]::ReadAllText($env:CUA_UIA_REQUEST_FILE, [System.Text.Encoding]::UTF8)
  } elseif ($args.Count -gt 0 -and -not [string]::IsNullOrEmpty([string]$args[0])) {
    $raw = [System.IO.File]::ReadAllText([string]$args[0], [System.Text.Encoding]::UTF8)
  } else {
    $raw = [Console]::In.ReadToEnd()
  }
  if ([string]::IsNullOrWhiteSpace($raw)) { Fail "invalid_params" "empty UIA request" }
  $req = $raw | ConvertFrom-Json
  $cmd = [string](Get-Param $req "command" "")
  $p = Get-Param $req "params" $null

  if ($cmd -eq "list_windows") {
    $root = [System.Windows.Automation.AutomationElement]::RootElement
    $children = $root.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
    $windows = New-Object System.Collections.ArrayList
    foreach ($el in $children) {
      try {
        $hwnd = [long]$el.Current.NativeWindowHandle
        if ($hwnd -eq 0) { continue }
        $procId = [int]$el.Current.ProcessId
        $bounds = Convert-Rect ($el.Current.BoundingRectangle)
        if ($null -eq $bounds) { $bounds = @{ x = 0; y = 0; width = 0; height = 0 } }
        $item = @{
          id = $hwnd
          app = (Get-AppPath $procId)
          title = [string]$el.Current.Name
          bounds = $bounds
          visible = [bool][CuaWin32]::IsWindowVisible([IntPtr]$hwnd)
          minimized = [bool][CuaWin32]::IsIconic([IntPtr]$hwnd)
        }
        $windows.Add($item) | Out-Null
      } catch { }
    }
    Write-Result @{ ok = $true; result = @{ windows = @($windows.ToArray()) } }
    exit 0
  }

  if ($cmd -eq "get_tree") {
    $hwnd = [long](Get-Param $p "windowId" 0)
    $root = Get-WindowElement $hwnd
    if ($null -eq $root) { Fail "window_not_found" ("window " + $hwnd + " was not found") }
    $maxNodes = [int](Get-Param $p "maxNodes" 1500)
    $maxDepth = [int](Get-Param $p "maxDepth" 64)
    $snap = Get-UiaSnapshot $root $maxNodes $maxDepth
    $procId = [int]$root.Current.ProcessId
    $winInfo = @{
      id = $hwnd
      app = (Get-AppPath $procId)
      title = [string]$root.Current.Name
      bounds = Convert-Rect ($root.Current.BoundingRectangle)
    }
    $result = @{
      window = $winInfo
      tree = (@($snap.Lines) -join [string][char]10)
      elements = @($snap.Elements.ToArray())
      focused_element = $snap.Focused
      selected_text = $snap.SelectedText
      document_text = $snap.DocumentText
    }
    Write-Result @{ ok = $true; result = $result }
    exit 0
  }

  if ($cmd -eq "invoke") {
    $info = Get-WindowSnapshot $p
    if ($null -eq $info) { Fail "window_not_found" "window was not found" }
    $idx = [int](Get-Param $p "index" -1)
    $target = Get-TargetFromSnapshot $info.Snapshot $idx
    if ($null -eq $target) { Fail "element_not_found" ("element index " + $idx + " was not found") }
    Assert-TargetIdentity $info.Snapshot $idx $p
    $pattern = $null
    if ($target.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) {
      $pattern.Invoke()
      Write-Result @{ ok = $true; result = @{ action = "invoke"; index = $idx } }
    } elseif ($target.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$pattern)) {
      $pattern.Select()
      Write-Result @{ ok = $true; result = @{ action = "select"; index = $idx } }
    } elseif ($target.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pattern)) {
      $pattern.Toggle()
      Write-Result @{ ok = $true; result = @{ action = "toggle"; index = $idx } }
    } elseif ($target.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$pattern)) {
      $pattern.Expand()
      Write-Result @{ ok = $true; result = @{ action = "expand"; index = $idx } }
    } else {
      Fail "unsupported" "element does not support invoke"
    }
    exit 0
  }

  if ($cmd -eq "set_value") {
    $info = Get-WindowSnapshot $p
    if ($null -eq $info) { Fail "window_not_found" "window was not found" }
    $idx = [int](Get-Param $p "index" -1)
    $target = Get-TargetFromSnapshot $info.Snapshot $idx
    if ($null -eq $target) { Fail "element_not_found" ("element index " + $idx + " was not found") }
    Assert-TargetIdentity $info.Snapshot $idx $p
    $value = [string](Get-Param $p "value" "")
    $pattern = $null
    if ($target.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)) {
      $pattern.SetValue($value)
      Write-Result @{ ok = $true; result = @{ action = "set_value"; index = $idx } }
    } elseif ($target.TryGetCurrentPattern([System.Windows.Automation.RangeValuePattern]::Pattern, [ref]$pattern)) {
      try { $numeric = [double]$value } catch { Fail "invalid_params" ("value is not numeric: " + $value) }
      $pattern.SetValue($numeric)
      Write-Result @{ ok = $true; result = @{ action = "set_value"; index = $idx } }
    } else {
      Fail "unsupported" "element does not support set_value"
    }
    exit 0
  }

  if ($cmd -eq "perform_secondary_action") {
    $info = Get-WindowSnapshot $p
    if ($null -eq $info) { Fail "window_not_found" "window was not found" }
    $idx = [int](Get-Param $p "index" -1)
    $target = Get-TargetFromSnapshot $info.Snapshot $idx
    if ($null -eq $target) { Fail "element_not_found" ("element index " + $idx + " was not found") }
    Assert-TargetIdentity $info.Snapshot $idx $p
    $action = ([string](Get-Param $p "action" "")).ToLowerInvariant()
    $pattern = $null
    if ($action -eq "invoke" -or $action -eq "click" -or $action -eq "press" -or $action -eq "default") {
      if ($target.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) {
        $pattern.Invoke()
      } elseif ($target.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pattern)) {
        $pattern.Toggle()
      } elseif ($target.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$pattern)) {
        $pattern.Select()
      } else {
        Fail "unsupported" ("element does not support action: " + $action)
      }
    } elseif ($action -eq "toggle") {
      if (-not $target.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pattern)) { Fail "unsupported" "element does not support toggle" }
      $pattern.Toggle()
    } elseif ($action -eq "select") {
      if (-not $target.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$pattern)) { Fail "unsupported" "element does not support select" }
      $pattern.Select()
    } elseif ($action -eq "expand") {
      if (-not $target.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$pattern)) { Fail "unsupported" "element does not support expand" }
      $pattern.Expand()
    } elseif ($action -eq "collapse") {
      if (-not $target.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$pattern)) { Fail "unsupported" "element does not support collapse" }
      $pattern.Collapse()
    } elseif ($action -eq "focus") {
      $target.SetFocus()
    } elseif ($action -eq "scroll_into_view" -or $action -eq "scrollintoview") {
      if (-not $target.TryGetCurrentPattern([System.Windows.Automation.ScrollItemPattern]::Pattern, [ref]$pattern)) { Fail "unsupported" "element does not support scroll_into_view" }
      $pattern.ScrollIntoView()
    } elseif ($action -eq "close") {
      if (-not $target.TryGetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern, [ref]$pattern)) { Fail "unsupported" "element does not support close" }
      $pattern.Close()
    } elseif ($action -eq "minimize") {
      if (-not $target.TryGetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern, [ref]$pattern)) { Fail "unsupported" "element does not support minimize" }
      $pattern.SetWindowVisualState([System.Windows.Automation.WindowVisualState]::Minimized)
    } elseif ($action -eq "maximize") {
      if (-not $target.TryGetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern, [ref]$pattern)) { Fail "unsupported" "element does not support maximize" }
      $pattern.SetWindowVisualState([System.Windows.Automation.WindowVisualState]::Maximized)
    } elseif ($action -eq "restore" -or $action -eq "normal") {
      if (-not $target.TryGetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern, [ref]$pattern)) { Fail "unsupported" "element does not support restore" }
      $pattern.SetWindowVisualState([System.Windows.Automation.WindowVisualState]::Normal)
    } else {
      Fail "invalid_params" ("unsupported secondary action: " + $action)
    }
    Write-Result @{ ok = $true; result = @{ action = $action; index = $idx } }
    exit 0
  }

  if ($cmd -eq "activate" -or $cmd -eq "focus") {
    $hwnd = [long](Get-Param $p "windowId" 0)
    $root = Get-WindowElement $hwnd
    if ($null -eq $root) { Fail "window_not_found" ("window " + $hwnd + " was not found") }
    $idxParam = Get-Param $p "index" $null
    if ($null -ne $idxParam) {
      $maxNodes = [int](Get-Param $p "maxNodes" 4000)
      $maxDepth = [int](Get-Param $p "maxDepth" 64)
      $snap = Get-UiaSnapshot $root $maxNodes $maxDepth
      $idx = [int]$idxParam
      $target = Get-TargetFromSnapshot $snap $idx
      if ($null -eq $target) { Fail "element_not_found" ("element index " + $idx + " was not found") }
      $target.SetFocus()
      Write-Result @{ ok = $true; result = @{ action = "focus"; index = $idx } }
      exit 0
    }
    $ptr = [IntPtr]$hwnd
    try {
      if ([CuaWin32]::IsIconic($ptr)) {
        [CuaWin32]::ShowWindow($ptr, 9) | Out-Null
      } else {
        [CuaWin32]::ShowWindow($ptr, 5) | Out-Null
      }
      [CuaWin32]::BringWindowToTop($ptr) | Out-Null
      [CuaWin32]::SetForegroundWindow($ptr) | Out-Null
    } catch { }
    try {
      $winPattern = $null
      if ($root.TryGetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern, [ref]$winPattern)) {
        $winPattern.SetWindowVisualState([System.Windows.Automation.WindowVisualState]::Normal)
      }
    } catch { }
    try { $root.SetFocus() } catch { }
    if ([CuaWin32]::GetForegroundWindow() -ne $ptr) {
      Fail "window_changed" ("window " + $hwnd + " did not become the foreground window")
    }
    Write-Result @{ ok = $true; result = @{ action = $cmd; windowId = $hwnd } }
    exit 0
  }

  if ($cmd -eq "scroll") {
    $info = Get-WindowSnapshot $p
    if ($null -eq $info) { Fail "window_not_found" "window was not found" }
    $snap = $info.Snapshot
    $target = $info.Root
    $idxParam = Get-Param $p "index" $null
    if ($null -ne $idxParam) {
      $idx = [int]$idxParam
      $target = Get-TargetFromSnapshot $snap $idx
      if ($null -eq $target) { Fail "element_not_found" ("element index " + $idx + " was not found") }
    }
    $pattern = $null
    if (-not $target.TryGetCurrentPattern([System.Windows.Automation.ScrollPattern]::Pattern, [ref]$pattern)) {
      $pattern = $null
      for ($i = 0; $i -lt $snap.Actual.Count; $i++) {
        $candidate = $snap.Actual[$i]
        $candidatePattern = $null
        if ($candidate.TryGetCurrentPattern([System.Windows.Automation.ScrollPattern]::Pattern, [ref]$candidatePattern)) {
          $pattern = $candidatePattern
          break
        }
      }
    }
    if ($null -eq $pattern) { Fail "unsupported" "no scrollable element was found" }

    $direction = ([string](Get-Param $p "direction" "")).ToLowerInvariant()
    $amountName = ([string](Get-Param $p "amount" "small")).ToLowerInvariant()
    $hValue = Get-Param $p "horizontal" $null
    $vValue = Get-Param $p "vertical" $null
    $hAmount = [System.Windows.Automation.ScrollAmount]::NoAmount
    $vAmount = [System.Windows.Automation.ScrollAmount]::NoAmount

    $inc = [System.Windows.Automation.ScrollAmount]::SmallIncrement
    $dec = [System.Windows.Automation.ScrollAmount]::SmallDecrement
    if ($amountName -eq "large" -or $amountName -eq "large_increment") {
      $inc = [System.Windows.Automation.ScrollAmount]::LargeIncrement
    }
    if ($amountName -eq "large_decrement") { $dec = [System.Windows.Automation.ScrollAmount]::LargeDecrement }
    if ($amountName -eq "small_decrement") { $dec = [System.Windows.Automation.ScrollAmount]::SmallDecrement }

    if ($direction -eq "down") { $vAmount = $inc }
    elseif ($direction -eq "up") { $vAmount = $dec }
    elseif ($direction -eq "right") { $hAmount = $inc }
    elseif ($direction -eq "left") { $hAmount = $dec }
    else {
      if ($null -ne $vValue) {
        $s = ([string]$vValue).ToLowerInvariant()
        if ($s -eq "large_increment" -or $s -eq "large") { $vAmount = [System.Windows.Automation.ScrollAmount]::LargeIncrement }
        elseif ($s -eq "small_increment" -or $s -eq "small") { $vAmount = [System.Windows.Automation.ScrollAmount]::SmallIncrement }
        elseif ($s -eq "large_decrement") { $vAmount = [System.Windows.Automation.ScrollAmount]::LargeDecrement }
        elseif ($s -eq "small_decrement") { $vAmount = [System.Windows.Automation.ScrollAmount]::SmallDecrement }
        elseif ($s -eq "no_amount" -or $s -eq "none") { $vAmount = [System.Windows.Automation.ScrollAmount]::NoAmount }
        else { Fail "invalid_params" ("unsupported vertical scroll amount: " + $s) }
      }
      if ($null -ne $hValue) {
        $s = ([string]$hValue).ToLowerInvariant()
        if ($s -eq "large_increment" -or $s -eq "large") { $hAmount = [System.Windows.Automation.ScrollAmount]::LargeIncrement }
        elseif ($s -eq "small_increment" -or $s -eq "small") { $hAmount = [System.Windows.Automation.ScrollAmount]::SmallIncrement }
        elseif ($s -eq "large_decrement") { $hAmount = [System.Windows.Automation.ScrollAmount]::LargeDecrement }
        elseif ($s -eq "small_decrement") { $hAmount = [System.Windows.Automation.ScrollAmount]::SmallDecrement }
        elseif ($s -eq "no_amount" -or $s -eq "none") { $hAmount = [System.Windows.Automation.ScrollAmount]::NoAmount }
        else { Fail "invalid_params" ("unsupported horizontal scroll amount: " + $s) }
      }
    }
    $pattern.Scroll($hAmount, $vAmount)
    Write-Result @{ ok = $true; result = @{ action = "scroll"; direction = $direction } }
    exit 0
  }

  Fail "invalid_params" ("unsupported UIA command: " + $cmd)
} catch {
  $message = [string]$_.Exception.Message
  $resp = @{ ok = $false; error = @{ code = "internal"; message = $message } }
  [Console]::Out.WriteLine(($resp | ConvertTo-Json -Depth 10 -Compress))
  exit 0
}`;

const ERROR_CODES = new Set<ErrorCode>([
  "invalid_params",
  "not_found",
  "window_not_found",
  "window_changed",
  "bounds_changed",
  "coordinate_unavailable",
  "element_not_found",
  "element_stale",
  "not_approved",
  "blocked_target",
  "stopped_by_user",
  "turn_ended",
  "locked_desktop",
  "unsupported",
  "timeout",
  "unknown_outcome",
  "internal",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractJsonObject(output: string): JsonValue {
  const trimmed = output.trim();
  if (!trimmed) {
    throw new ComputerUseError("internal", "bridge produced no output");
  }
  try {
    return JSON.parse(trimmed) as JsonValue;
  } catch {
    // Fall through to line/substring scanning.
  }
  const lines = trimmed.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i]?.trim() ?? "";
    if (!line.startsWith("{") || !line.endsWith("}")) continue;
    try {
      return JSON.parse(line) as JsonValue;
    } catch {
      // Keep scanning older lines.
    }
  }
  const first = trimmed.indexOf("{");
  const last = trimmed.lastIndexOf("}");
  if (first >= 0 && last > first) {
    try {
      return JSON.parse(trimmed.slice(first, last + 1)) as JsonValue;
    } catch {
      // Fall through to the explicit error.
    }
  }
  throw new ComputerUseError("internal", `bridge output was not valid JSON: ${trimmed.slice(0, 500)}`);
}

/** Parses a bridge response line and returns its result, throwing typed errors for ok=false. */
export function parseBridgeResponse(output: string): JsonValue {
  const parsed = extractJsonObject(output);
  if (!isRecord(parsed) || typeof parsed.ok !== "boolean") {
    throw new ComputerUseError("internal", "bridge response must be an object with an ok boolean");
  }
  if (!parsed.ok) {
    const error = isRecord(parsed.error) ? parsed.error : {};
    const rawCode = typeof error.code === "string" ? error.code : "internal";
    const code: ErrorCode = ERROR_CODES.has(rawCode as ErrorCode) ? (rawCode as ErrorCode) : "internal";
    const message =
      typeof error.message === "string" && error.message.length > 0
        ? error.message
        : "bridge command failed";
    throw new ComputerUseError(code, message);
  }
  const result = parsed.result;
  if (result === undefined) {
    throw new ComputerUseError("internal", "bridge response is missing a result");
  }
  return result;
}

export function parseUiaBridgeOutput(stdout: string): JsonValue {
  return parseBridgeResponse(stdout);
}

function parseRect(value: unknown): UiaRect | undefined {
  if (!isRecord(value)) return undefined;
  const { x, y, width, height } = value;
  if (
    typeof x !== "number" ||
    typeof y !== "number" ||
    typeof width !== "number" ||
    typeof height !== "number" ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height)
  ) {
    return undefined;
  }
  return { x, y, width, height };
}

export function parseUiaTreeResult(value: unknown): UiaTreeResult {
  if (!isRecord(value) || typeof value.tree !== "string" || !Array.isArray(value.elements)) {
    throw new ComputerUseError("internal", "invalid UIA tree result");
  }
  const elements: UiaElementRecord[] = [];
  value.elements.forEach((entry, position) => {
    if (!isRecord(entry)) {
      throw new ComputerUseError("internal", `invalid UIA element at position ${position}`);
    }
    const index = typeof entry.index === "number" ? entry.index : position;
    const role = typeof entry.role === "string" ? entry.role : "";
    const name = typeof entry.name === "string" ? entry.name : "";
    const record: UiaElementRecord = { index, role, name };
    const bounds = parseRect(entry.bounds);
    if (bounds) record.bounds = bounds;
    if (Array.isArray(entry.actions)) {
      record.actions = entry.actions.filter((action): action is string => typeof action === "string");
    }
    if (typeof entry.value === "string") record.value = entry.value;
    if (typeof entry.editable === "boolean") record.editable = entry.editable;
    elements.push(record);
  });
  const result: UiaTreeResult = { tree: value.tree, elements };
  if (isRecord(value.window)) {
    const windowInfo: NonNullable<UiaTreeResult["window"]> = {};
    if (typeof value.window.id === "number") windowInfo.id = value.window.id;
    if (typeof value.window.app === "string") windowInfo.app = value.window.app;
    if (typeof value.window.title === "string") windowInfo.title = value.window.title;
    const bounds = parseRect(value.window.bounds);
    if (bounds) windowInfo.bounds = bounds;
    result.window = windowInfo;
  }
  if (typeof value.focused_element === "string") result.focused_element = value.focused_element;
  if (typeof value.selected_text === "string") result.selected_text = value.selected_text;
  if (typeof value.document_text === "string") result.document_text = value.document_text;
  return result;
}

export function parseUiaWindowsResult(value: unknown): UiaWindowRecord[] {
  if (!isRecord(value) || !Array.isArray(value.windows)) {
    throw new ComputerUseError("internal", "invalid UIA list_windows result");
  }
  const windows: UiaWindowRecord[] = [];
  value.windows.forEach((entry, position) => {
    if (!isRecord(entry)) {
      throw new ComputerUseError("internal", `invalid UIA window at position ${position}`);
    }
    if (typeof entry.id !== "number" || typeof entry.app !== "string" || typeof entry.title !== "string") {
      throw new ComputerUseError("internal", `invalid UIA window fields at position ${position}`);
    }
    const bounds = parseRect(entry.bounds) ?? { x: 0, y: 0, width: 0, height: 0 };
    windows.push({
      id: entry.id,
      app: entry.app,
      title: entry.title,
      bounds,
      visible: entry.visible === true,
      minimized: entry.minimized === true,
    });
  });
  return windows;
}

/**
 * Spawns powershell.exe with an encoded script and JSON stdin. Exported so the
 * capture bridge can reuse the same timeout/error handling.
 */
export async function runEncodedPowerShell(
  script: string,
  stdinText: string,
  options: EncodedPowerShellOptions = {},
): Promise<EncodedPowerShellResult> {
  if (process.platform !== "win32") {
    throw new ComputerUseError("unsupported", "PowerShell bridge is only available on Windows");
  }
  const timeoutMs = options.timeoutMs ?? 15_000;
  const encoded = buildEncodedPowerShell(script);
  const args = ["-NoProfile", "-NonInteractive"];
  if (options.sta) args.push("-STA");
  args.push("-EncodedCommand", encoded);
  const env: Record<string, string | undefined> = { ...process.env, ...options.env };

  let proc: Bun.Subprocess<"pipe", "pipe", "pipe">;
  try {
    proc = Bun.spawn({
      cmd: [options.powershellPath ?? "powershell.exe", ...args],
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ComputerUseError("internal", `failed to start powershell.exe: ${message}`);
  }

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      proc.kill();
    } catch {
      // Process may already have exited.
    }
  }, timeoutMs);

  try {
    try {
      proc.stdin.write(stdinText);
      proc.stdin.end();
    } catch {
      // The process may have exited before reading stdin; its output decides.
    }
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (timedOut) {
      throw new ComputerUseError("timeout", `PowerShell bridge timed out after ${timeoutMs}ms`);
    }
    return { stdout, stderr, exitCode };
  } finally {
    clearTimeout(timer);
  }
}

export interface RunUiaBridgeOptions extends EncodedPowerShellOptions {}

export async function runUiaBridge(
  command: UiaCommand,
  params: Record<string, unknown> = {},
  options: RunUiaBridgeOptions = {},
): Promise<JsonValue> {
  if (process.platform !== "win32") {
    throw new ComputerUseError("unsupported", "UI Automation bridge is only available on Windows");
  }
  const requestJson = buildUiaBridgeRequestJson(command, params);
  const { stdout, stderr, exitCode } = await runEncodedPowerShell(UIA_BRIDGE_SCRIPT, requestJson, options);
  let result: JsonValue;
  try {
    result = parseBridgeResponse(stdout);
  } catch (error) {
    if (exitCode !== 0 && !stdout.trim()) {
      const detail = stderr.trim().slice(0, 2000);
      throw new ComputerUseError("internal", `PowerShell UIA bridge exited with ${exitCode}: ${detail}`);
    }
    throw error;
  }
  return result;
}
