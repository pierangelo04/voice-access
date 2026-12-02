/**
 * Copy powershell/*.ps1 into dist/powershell/ after `tsc`, so the built
 * package ships the scripts next to dist/src/ (the PowerShellAdapter
 * finds them there). Run by `npm run build`.
 */
import { cpSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
mkdirSync(join(root, "dist", "powershell"), { recursive: true });
cpSync(join(root, "powershell"), join(root, "dist", "powershell"), {
  recursive: true,
});
console.log("copied powershell/ -> dist/powershell/");
