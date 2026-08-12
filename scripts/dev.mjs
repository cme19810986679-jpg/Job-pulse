import { spawn } from "node:child_process";
import http from "node:http";
import net from "node:net";

const run = (command, args, options = {}) => {
  if (process.platform === "win32") {
    const cmd = `${command}.cmd ${args.join(" ")}`.trim();
    return spawn(process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", cmd], {
      stdio: "inherit",
      shell: false,
      ...options
    });
  }

  return spawn(command, args, { stdio: "inherit", shell: false, ...options });
};

const findAvailablePort = (startPort = 5173) =>
  new Promise((resolve, reject) => {
    const tryPort = (port) => {
      const server = net.createServer();
      server.once("error", (error) => {
        if (error.code === "EADDRINUSE") {
          tryPort(port + 1);
        } else {
          reject(error);
        }
      });
      server.once("listening", () => {
        server.close(() => resolve(port));
      });
      server.listen(port, "127.0.0.1");
    };
    tryPort(startPort);
  });

const waitForVite = (port) =>
  new Promise((resolve, reject) => {
    const started = Date.now();
    const check = () => {
      const req = http.get(`http://127.0.0.1:${port}`, (res) => {
        res.resume();
        resolve();
      });
      req.on("error", () => {
        if (Date.now() - started > 30000) {
          reject(new Error("Vite did not start within 30 seconds"));
        } else {
          setTimeout(check, 500);
        }
      });
    };
    check();
  });

const tsc = run("tsc", ["-p", "tsconfig.electron.json"]);
tsc.on("exit", async (code) => {
  if (code !== 0) process.exit(code ?? 1);

  const port = await findAvailablePort();
  const devServerUrl = `http://127.0.0.1:${port}`;
  const vite = run("vite", ["--host", "127.0.0.1"], {
    env: { ...process.env, VITE_PORT: String(port) }
  });
  const stop = () => vite.kill();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  try {
    await waitForVite(port);
    const electron = run("electron", ["."], {
      env: { ...process.env, VITE_DEV_SERVER_URL: devServerUrl }
    });
    electron.on("exit", (electronCode) => {
      vite.kill();
      process.exit(electronCode ?? 0);
    });
  } catch (error) {
    console.error(error);
    vite.kill();
    process.exit(1);
  }
});
