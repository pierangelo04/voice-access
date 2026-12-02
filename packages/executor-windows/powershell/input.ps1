#Requires -Version 5.1
<#
.SYNOPSIS
  Low-level mouse/keyboard input for voice-access (Windows).
  Uses user32 SendInput via Add-Type — no third-party tools, no admin
  rights needed for normal apps.

.DESCRIPTION
  One command per invocation; arguments come from the TypeScript
  PowerShellAdapter, never from the user directly:
    input.ps1 move <x> <y>
    input.ps1 click <x> <y> <left|right|middle> <clicks>
    input.ps1 scroll <x> <y> <deltaX> <deltaY>   (wheel units, + = up/right)
    input.ps1 type <base64 UTF-16LE text>
    input.ps1 key <virtual-key decimal> <modifier VKs csv, or 0>
    input.ps1 drag <x> <y> <x2> <y2>
    input.ps1 screensize                          (prints JSON)

  Text travels base64-encoded so quoting can never break it. Typing uses
  KEYEVENTF_UNICODE, so accents and emoji work regardless of layout.
  NOTE: this script was written and reviewed on Linux and has NOT been
  run on Windows yet — see packages/executor-windows/README.md.
#>
$ErrorActionPreference = "Stop"

Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class WinInput {
    [StructLayout(LayoutKind.Sequential)]
    public struct INPUT { public uint type; public InputUnion u; }
    [StructLayout(LayoutKind.Explicit)]
    public struct InputUnion {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
    }
    [StructLayout(LayoutKind.Sequential)]
    public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Sequential)]
    public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
    [DllImport("user32.dll", SetLastError = true)]
    public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int X, int Y);
    public const uint INPUT_MOUSE = 0;
    public const uint INPUT_KEYBOARD = 1;
    public const uint MOUSEEVENTF_MOVE = 0x0001;
    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP = 0x0004;
    public const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
    public const uint MOUSEEVENTF_RIGHTUP = 0x0010;
    public const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
    public const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
    public const uint MOUSEEVENTF_WHEEL = 0x0800;
    public const uint MOUSEEVENTF_HWHEEL = 0x1000;
    public const uint KEYEVENTF_KEYUP = 0x0002;
    public const uint KEYEVENTF_UNICODE = 0x0004;
    public static int SizeOfInput() { return Marshal.SizeOf(typeof(INPUT)); }
}
"@

function Send-MouseInput([int]$dx, [int]$dy, [uint32]$data, [uint32]$flags) {
    $in = New-Object WinInput+INPUT
    $in.type = [WinInput]::INPUT_MOUSE
    $in.u.mi.dx = $dx; $in.u.mi.dy = $dy
    $in.u.mi.mouseData = $data; $in.u.mi.dwFlags = $flags
    [void][WinInput]::SendInput(1, @($in), [WinInput]::SizeOfInput())
}

function Send-KeyInput([uint16]$vk, [uint32]$flags) {
    $in = New-Object WinInput+INPUT
    $in.type = [WinInput]::INPUT_KEYBOARD
    $in.u.ki.wVk = $vk; $in.u.ki.dwFlags = $flags
    [void][WinInput]::SendInput(1, @($in), [WinInput]::SizeOfInput())
}

function Send-Char([char]$ch) {
    $in = New-Object WinInput+INPUT
    $in.type = [WinInput]::INPUT_KEYBOARD
    $in.u.ki.wScan = [uint16]$ch; $in.u.ki.dwFlags = [WinInput]::KEYEVENTF_UNICODE
    [void][WinInput]::SendInput(1, @($in), [WinInput]::SizeOfInput())
    $in.u.ki.dwFlags = [WinInput]::KEYEVENTF_UNICODE -bor [WinInput]::KEYEVENTF_KEYUP
    [void][WinInput]::SendInput(1, @($in), [WinInput]::SizeOfInput())
}

function Click-At([int]$x, [int]$y, [string]$button, [int]$clicks) {
    [void][WinInput]::SetCursorPos($x, $y)
    switch ($button) {
        "right"  { $down = [WinInput]::MOUSEEVENTF_RIGHTDOWN; $up = [WinInput]::MOUSEEVENTF_RIGHTUP }
        "middle" { $down = [WinInput]::MOUSEEVENTF_MIDDLEDOWN; $up = [WinInput]::MOUSEEVENTF_MIDDLEUP }
        default  { $down = [WinInput]::MOUSEEVENTF_LEFTDOWN; $up = [WinInput]::MOUSEEVENTF_LEFTUP }
    }
    for ($i = 0; $i -lt $clicks; $i++) {
        Send-MouseInput 0 0 0 $down
        Start-Sleep -Milliseconds 10
        Send-MouseInput 0 0 0 $up
        if ($i -lt $clicks - 1) { Start-Sleep -Milliseconds 50 }
    }
}

$cmd = $args[0]
switch ($cmd) {
    "move" {
        [void][WinInput]::SetCursorPos([int]$args[1], [int]$args[2])
    }
    "click" {
        Click-At ([int]$args[1]) ([int]$args[2]) $args[3] ([int]$args[4])
    }
    "scroll" {
        [void][WinInput]::SetCursorPos([int]$args[1], [int]$args[2])
        $deltaX = [int]$args[3]; $deltaY = [int]$args[4]
        if ($deltaY -ne 0) {
            $data = [BitConverter]::ToUInt32([BitConverter]::GetBytes($deltaY), 0)
            Send-MouseInput 0 0 $data ([WinInput]::MOUSEEVENTF_WHEEL)
        }
        if ($deltaX -ne 0) {
            $data = [BitConverter]::ToUInt32([BitConverter]::GetBytes($deltaX), 0)
            Send-MouseInput 0 0 $data ([WinInput]::MOUSEEVENTF_HWHEEL)
        }
    }
    "type" {
        $text = [System.Text.Encoding]::Unicode.GetString(
            [System.Convert]::FromBase64String($args[1]))
        foreach ($ch in $text.ToCharArray()) { Send-Char $ch }
    }
    "key" {
        $vk = [uint16]([int]$args[1])
        $mods = @()
        if ($args[2] -and $args[2] -ne "0") {
            $mods = $args[2] -split "," | ForEach-Object { [uint16]([int]$_) }
        }
        foreach ($m in $mods) { Send-KeyInput $m 0 }
        Send-KeyInput $vk 0
        Start-Sleep -Milliseconds 10
        Send-KeyInput $vk ([WinInput]::KEYEVENTF_KEYUP)
        for ($i = $mods.Count - 1; $i -ge 0; $i--) {
            Send-KeyInput $mods[$i] ([WinInput]::KEYEVENTF_KEYUP)
        }
    }
    "drag" {
        [void][WinInput]::SetCursorPos([int]$args[1], [int]$args[2])
        Send-MouseInput 0 0 0 ([WinInput]::MOUSEEVENTF_LEFTDOWN)
        Start-Sleep -Milliseconds 50
        [void][WinInput]::SetCursorPos([int]$args[3], [int]$args[4])
        Start-Sleep -Milliseconds 50
        Send-MouseInput 0 0 0 ([WinInput]::MOUSEEVENTF_LEFTUP)
    }
    "screensize" {
        Add-Type -AssemblyName System.Windows.Forms
        $s = [System.Windows.Forms.SystemInformation]::VirtualScreen
        @{ width = $s.Width; height = $s.Height } | ConvertTo-Json -Compress
    }
    default { throw "unknown input command: $cmd" }
}
