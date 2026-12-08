import { spawn } from "node:child_process";
import type { Config } from "./config.js";

export interface RunResult {
  code: number | null;
  timedOut: boolean;
  stderrTail: string;
}

/**
 * Lance une commande dans un conteneur jetable :
 * pas de réseau, système de fichiers en lecture seule (sauf /work et /tmp),
 * aucune capacité Linux, mémoire et CPU limités, détruit à la fin (--rm).
 */
export function runInSandbox(
  cfg: Config,
  jobDir: string,
  cmd: string[],
  timeoutSec: number,
  onStdout?: (chunk: string) => void,
): Promise<RunResult> {
  const name = `fileo-job-${jobDir.split("/").pop()}-${Date.now()}`;
  const args = [
    "run", "--rm", "--name", name,
    "--network", "none",
    "--read-only", "--tmpfs", "/tmp:rw,size=512m",
    "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
    "--pids-limit", "256",
    "--memory", cfg.engineMemory, "--memory-swap", cfg.engineMemory,
    "--cpus", cfg.engineCpus,
    "--user", "1000:1000",
    "-v", `${jobDir}:/work`,
    "-w", "/work",
    cfg.engineImage,
    ...cmd,
  ];
  return new Promise((resolve) => {
    const child = spawn("docker", args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      spawn("docker", ["kill", name], { stdio: "ignore" });
    }, timeoutSec * 1000);
    child.stdout.on("data", (d: Buffer) => onStdout?.(d.toString()));
    child.stderr.on("data", (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-2000);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, timedOut, stderrTail: stderr });
    });
  });
}

/** Durée d'une vidéo en secondes (ffprobe dans le même bac à sable). */
export async function probeDuration(cfg: Config, jobDir: string, input: string): Promise<number> {
  let out = "";
  const r = await runInSandbox(
    cfg,
    jobDir,
    ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", input],
    60,
    (c) => (out += c),
  );
  if (r.code !== 0) throw new Error("ffprobe a échoué");
  const d = Number(out.trim());
  if (!Number.isFinite(d) || d <= 0) throw new Error("durée illisible");
  return d;
}
