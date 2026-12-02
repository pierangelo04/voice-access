#Requires -Version 5.1
<#
.SYNOPSIS
  UI Automation queries for voice-access (Windows): find elements by
  name, list visible elements, foreground app. Output is JSON, text only
  — no screenshots, no message contents.

.DESCRIPTION
  Commands (arguments from the TypeScript PowerShellAdapter):
    uia.ps1 find <base64 UTF-16LE name>   (prints one element JSON, or "null")
    uia.ps1 list <max>                    (prints a JSON array)
    uia.ps1 foreground                    (prints {"app":…,"windowTitle":…})

  Element JSON: {"name":…,"controlType":…,"x":…,"y":…,"width":…,"height":…}
  with coordinates of the element's bounding rectangle.
  NOTE: this script was written and reviewed on Linux and has NOT been
  run on Windows yet — see packages/executor-windows/README.md.
#>
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

function Get-ForegroundWindow {
    $focused = [System.Windows.Automation.AutomationElement]::FocusedElement
    if ($null -eq $focused) { return $null }
    $walker = [System.Windows.Automation.TreeWalker]::ControlView
    $el = $focused
    while ($null -ne $el -and $el.Current.ControlType -ne [System.Windows.Automation.ControlType]::Window) {
        $el = $walker.GetParent($el)
    }
    return $el
}

function ConvertTo-ElementJson($el) {
    $r = $el.Current.BoundingRectangle
    @{
        name = $el.Current.Name
        controlType = $el.Current.ControlType.ProgrammaticName -replace "^ControlType\.", ""
        x = [int]$r.X; y = [int]$r.Y
        width = [int]$r.Width; height = [int]$r.Height
    } | ConvertTo-Json -Compress
}

function Test-HasRect($el) {
    $r = $el.Current.BoundingRectangle
    return ($r.Width -gt 0 -and $r.Height -gt 0)
}

$cmd = $args[0]
switch ($cmd) {
    "foreground" {
        $window = Get-ForegroundWindow
        $app = $null; $title = $null
        if ($null -ne $window) {
            $title = $window.Current.Name
            $proc = Get-Process -Id $window.Current.ProcessId -ErrorAction SilentlyContinue
            if ($null -ne $proc) { $app = $proc.ProcessName }
        }
        @{ app = $app; windowTitle = $title } | ConvertTo-Json -Compress
    }
    "find" {
        $name = [System.Text.Encoding]::Unicode.GetString(
            [System.Convert]::FromBase64String($args[1]))
        $root = [System.Windows.Automation.AutomationElement]::RootElement
        $cond = New-Object System.Windows.Automation.PropertyCondition(
            [System.Windows.Automation.AutomationElement]::NameProperty, $name)
        $found = $root.FindFirst(
            [System.Windows.Automation.TreeScope]::Descendants, $cond)
        if ($null -ne $found -and (Test-HasRect $found)) {
            ConvertTo-ElementJson $found
            exit 0
        }
        # Fallback: case-insensitive substring over all descendants.
        $all = $root.FindAll(
            [System.Windows.Automation.TreeScope]::Descendants,
            [System.Windows.Automation.Condition]::TrueCondition)
        foreach ($el in $all) {
            if ($el.Current.Name -and $el.Current.Name -like "*$name*" -and (Test-HasRect $el)) {
                ConvertTo-ElementJson $el
                exit 0
            }
        }
        "null"
    }
    "list" {
        $max = 50
        if ($args[1]) { $max = [int]$args[1] }
        $window = Get-ForegroundWindow
        if ($null -eq $window) {
            $window = [System.Windows.Automation.AutomationElement]::RootElement
        }
        $all = $window.FindAll(
            [System.Windows.Automation.TreeScope]::Descendants,
            [System.Windows.Automation.Condition]::TrueCondition)
        $out = @()
        foreach ($el in $all) {
            if ($out.Count -ge $max) { break }
            if ($el.Current.Name -and (Test-HasRect $el)) {
                $r = $el.Current.BoundingRectangle
                $out += @{
                    name = $el.Current.Name
                    controlType = $el.Current.ControlType.ProgrammaticName -replace "^ControlType\.", ""
                    x = [int]$r.X; y = [int]$r.Y
                    width = [int]$r.Width; height = [int]$r.Height
                }
            }
        }
        if ($out.Count -eq 0) { "[]" } else { $out | ConvertTo-Json -Compress }
    }
    default { throw "unknown uia command: $cmd" }
}
