import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const electronDist = path.join(projectRoot, "node_modules", "electron", "dist");
const timestamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+/, "").replace("T", "-");
const releaseRoot = path.join(projectRoot, "release");
const outputDir = path.join(releaseRoot, `Job-Pulse-win-x64-${timestamp}`);
const appDir = path.join(outputDir, "resources", "app");

const requiredPaths = [
  path.join(projectRoot, "dist", "index.html"),
  path.join(projectRoot, "dist-electron", "electron", "main.js"),
  path.join(electronDist, "electron.exe"),
  path.join(projectRoot, "node_modules", "sql.js")
];

for (const requiredPath of requiredPaths) {
  if (!fs.existsSync(requiredPath)) {
    throw new Error(`Missing required build input: ${requiredPath}`);
  }
}

fs.mkdirSync(releaseRoot, { recursive: true });
fs.cpSync(electronDist, outputDir, { recursive: true });
fs.renameSync(path.join(outputDir, "electron.exe"), path.join(outputDir, "Job-Pulse.exe"));

fs.mkdirSync(appDir, { recursive: true });
for (const dir of ["dist", "dist-electron"]) {
  fs.cpSync(path.join(projectRoot, dir), path.join(appDir, dir), { recursive: true });
}
fs.mkdirSync(path.join(appDir, "node_modules"), { recursive: true });
fs.cpSync(path.join(projectRoot, "node_modules", "sql.js"), path.join(appDir, "node_modules", "sql.js"), {
  dereference: true,
  recursive: true
});

for (const file of ["package.json", ".env.example"]) {
  const source = path.join(projectRoot, file);
  if (fs.existsSync(source)) {
    fs.copyFileSync(source, path.join(appDir, file));
  }
}

console.log(outputDir);
