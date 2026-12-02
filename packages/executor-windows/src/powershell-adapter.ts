/**
 * Real Windows adapter: drives the screen by shelling out to PowerShell.
 *
 * - `powershell/input.ps1` — user32 SendInput (mouse, keyboard, scroll,
 *   drag) and the virtual screen size. No third-party tools, no admin
 *   rights for normal apps.
 * - `powershell/uia.ps1` — UI Automation: find an element by name, list
 *   visible elements, foreground app/window.
 * - `powershell/open-app.ps1` — Start-Process, then Start-menu / Store
 *   apps via Get-StartApps.
 *
 * Every call spawns a fresh `powershell.exe` (Add-Type compiles the
 * SendInput P/Invoke each time, ~200–500 ms). That is slow next to the
 * <500 ms end-to-end target, but correct and simple for v1; a persistent
 * PowerShell session is the obvious next optimisation (see README).
 *
 * This adapter only runs on Windows: on any other OS every method rejects
 * with a clear error instead of failing obscurely on a missing binary.
 * Strings that cross into PowerShell (typed text, app and element names)
 * travel base64-encoded UTF-16LE so quoting can never break them.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { Modifier } from "@voice-access/executor-core";
import type {
  ForegroundApp,
  PlatformAdapter,
  ScreenElement,
  ScreenSize,
} from "./adapter.js";
import { keyCodeFor, modifierVkFor } from "./keymap.js";

const execFileAsync = promisify(execFile);

/** 1 executor scroll unit = 12 wheel units (WHEEL_DELTA is 120/notch). */
const WHEEL_UNITS_PER_EXECUTOR_UNIT = 12;

function b64(text: string): string {
  return Buffer.from(text, "utf16le").toString("base64");
}

export class PowerShellAdapter implements PlatformAdapter {
  readonly name = "powershell";
  private readonly scriptDir: string;

  /**
   * @param scriptDir folder with input.ps1 / uia.ps1 / open-app.ps1.
   * Defaults to the package's `powershell/` folder, found from both the
   * source layout (`src/…` → `../powershell`) and the build layout
   * (`dist/src/…` → `../../powershell`, scripts copied by `npm run build`).
   */
  constructor(scriptDir?: string) {
    this.scriptDir =
      scriptDir ?? PowerShellAdapter.findScriptDir() ?? "";
    if (!this.scriptDir) {
      throw new Error(
        "PowerShellAdapter: could not find powershell/ scripts folder " +
          "(expected input.ps1 next to the package)",
      );
    }
  }

  private static findScriptDir(): string | null {
    const here = dirname(fileURLToPath(import.meta.url));
    for (const candidate of [
      join(here, "..", "powershell"),
      join(here, "..", "..", "powershell"),
    ]) {
      if (existsSync(join(candidate, "input.ps1"))) return candidate;
    }
    return null;
  }

  async move(x: number, y: number): Promise<void> {
    await this.run("input.ps1", ["move", String(x), String(y)]);
  }

  async click(
    x: number,
    y: number,
    button: "left" | "right" | "middle" = "left",
    clicks = 1,
  ): Promise<void> {
    await this.run("input.ps1", [
      "click",
      String(x),
      String(y),
      button,
      String(clicks),
    ]);
  }

  async typeText(text: string): Promise<void> {
    await this.run("input.ps1", ["type", b64(text)]);
  }

  async keyPress(key: string, modifiers: Modifier[] = []): Promise<void> {
    const vk = keyCodeFor(key);
    if (vk === null) throw new Error(`unknown key: "${key}"`);
    const modVks: number[] = [];
    for (const m of modifiers) {
      if (m === "fn") {
        throw new Error(`"fn" modifier has no Windows equivalent`);
      }
      const modVk = modifierVkFor(m);
      if (modVk === null) throw new Error(`unknown modifier: "${m}"`);
      modVks.push(modVk);
    }
    await this.run("input.ps1", [
      "key",
      String(vk),
      modVks.length > 0 ? modVks.join(",") : "0",
    ]);
  }

  async scroll(
    x: number,
    y: number,
    deltaX = 0,
    deltaY = 0,
  ): Promise<void> {
    await this.run("input.ps1", [
      "scroll",
      String(x),
      String(y),
      String(Math.round(deltaX * WHEEL_UNITS_PER_EXECUTOR_UNIT)),
      String(Math.round(deltaY * WHEEL_UNITS_PER_EXECUTOR_UNIT)),
    ]);
  }

  async drag(x: number, y: number, x2: number, y2: number): Promise<void> {
    await this.run("input.ps1", [
      "drag",
      String(x),
      String(y),
      String(x2),
      String(y2),
    ]);
  }

  async openApp(app: string): Promise<void> {
    await this.run("open-app.ps1", [b64(app)]);
  }

  async screenSize(): Promise<ScreenSize> {
    const out = await this.run("input.ps1", ["screensize"]);
    return parseJson<ScreenSize>(out, "screen size");
  }

  async findElement(name: string): Promise<ScreenElement | null> {
    const out = await this.run("uia.ps1", ["find", b64(name)]);
    const trimmed = out.trim();
    if (trimmed === "" || trimmed === "null") return null;
    return parseJson<ScreenElement>(trimmed, "element");
  }

  async listElements(max = 50): Promise<ScreenElement[]> {
    const out = await this.run("uia.ps1", ["list", String(max)]);
    return parseJson<ScreenElement[]>(out.trim(), "element list");
  }

  async foregroundApp(): Promise<ForegroundApp> {
    const out = await this.run("uia.ps1", ["foreground"]);
    return parseJson<ForegroundApp>(out.trim(), "foreground app");
  }

  private async run(script: string, args: string[]): Promise<string> {
    if (process.platform !== "win32") {
      throw new Error(
        `PowerShellAdapter runs only on Windows: powershell.exe is not available on ${process.platform}`,
      );
    }
    const scriptPath = join(this.scriptDir, script);
    try {
      const { stdout } = await execFileAsync(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          scriptPath,
          ...args,
        ],
        { timeout: 30_000, maxBuffer: 1024 * 1024, windowsHide: true },
      );
      return stdout;
    } catch (error) {
      const stderr =
        error instanceof Error &&
        "stderr" in error &&
        typeof (error as { stderr?: unknown }).stderr === "string"
          ? ((error as { stderr: string }).stderr.trim() ?? "")
          : "";
      throw new Error(
        `powershell ${script} ${args[0] ?? ""} failed` +
          (stderr ? `: ${stderr.slice(0, 300)}` : `: ${errorMessage(error)}`),
      );
    }
  }
}

function parseJson<T>(text: string, what: string): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`could not parse ${what} from PowerShell: ${text.slice(0, 200)}`);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
