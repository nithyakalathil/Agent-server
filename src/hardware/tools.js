// Read-only, allow-listed system tools. No shell, fixed binaries, fixed args, no user-supplied arguments.
import { execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs/promises';
import os from 'os';
const run = promisify(execFile);

export const ALLOW = {
  cpu: { bin: 'lscpu', args: [] },
  memory: { bin: 'free', args: ['-b'] },
  disks: { bin: 'lsblk', args: ['-J', '-b', '-o', 'NAME,SIZE,TYPE,MOUNTPOINT,MODEL,ROTA,TRAN'] },
  gpu: { bin: 'lspci', args: [] },
  dmi_memory: { bin: 'dmidecode', args: ['-t', 'memory'], sudo: true }, // needs scoped sudoers rule
};
const BIN_DIRS = ['/usr/bin', '/bin', '/usr/sbin', '/sbin'];
export async function which(bin) {
  for (const d of BIN_DIRS) { try { await fs.access(`${d}/${bin}`, fs.constants.X_OK); return `${d}/${bin}`; } catch { /* next */ } }
  return null;
}
export async function capabilities() {
  const out = {}; for (const [k, t] of Object.entries(ALLOW)) out[k] = !!(await which(t.bin)); return out;
}
export const gb = (b) => +(b / 1024 ** 3).toFixed(1);

// ---------- parsers (pure functions, unit-tested) ----------
export function parseCpu(t) {
  const m = {}; t.split('\n').forEach((l) => { const i = l.indexOf(':'); if (i > 0) m[l.slice(0, i).trim()] = l.slice(i + 1).trim(); });
  return { model: m['Model name'] || null, architecture: m['Architecture'] || null, logicalCpus: Number(m['CPU(s)']) || null,
    coresPerSocket: Number(m['Core(s) per socket']) || null, threadsPerCore: Number(m['Thread(s) per core']) || null, maxMHz: m['CPU max MHz'] ? Number(m['CPU max MHz']) : null };
}
export function parseFree(t) {
  const mem = t.split('\n').find((l) => l.startsWith('Mem:'))?.trim().split(/\s+/).map(Number);
  const swap = t.split('\n').find((l) => l.startsWith('Swap:'))?.trim().split(/\s+/).map(Number);
  if (!mem) return null;
  return { totalGB: gb(mem[1]), availableGB: gb(mem[6] ?? mem[3]), swapGB: swap ? gb(swap[1]) : 0 };
}
export function parseLsblk(t) {
  const devs = (JSON.parse(t).blockdevices || []).filter((d) => d.type === 'disk' && Number(d.size) > 0 && !/^(loop|zram|ram)/.test(d.name));
  return devs.map((d) => ({ name: d.name, sizeGB: gb(Number(d.size)), model: d.model?.trim() || null, transport: d.tran || null,
    kind: d.tran === 'nvme' || d.name.startsWith('nvme') ? 'NVMe SSD' : (d.rota === false || d.rota === '0' || d.rota === 0) ? 'SSD' : 'HDD' }));
}
export function parseGpu(t) {
  return t.split('\n').filter((l) => /VGA|3D controller|Display controller/i.test(l)).map((l) => l.replace(/^\S+\s+[^:]+:\s*/, '').trim());
}
export function parseDmiMemory(t) {
  const maxM = t.match(/Maximum Capacity:\s*(\d+)\s*(GB|MB|TB)/i);
  const mult = { MB: 1 / 1024, GB: 1, TB: 1024 };
  const maxGB = maxM ? Number(maxM[1]) * mult[maxM[2].toUpperCase()] : null;
  const devices = t.split(/\n(?=Memory Device)/).filter((b) => b.startsWith('Memory Device'));
  const slots = devices.map((b) => {
    const size = b.match(/\n\s*Size:\s*(.+)/)?.[1]?.trim() || '';
    const sm = size.match(/^(\d+)\s*(GB|MB)/i);
    return { locator: b.match(/\n\s*Locator:\s*(.+)/)?.[1]?.trim(), sizeGB: sm ? (sm[2].toUpperCase() === 'GB' ? Number(sm[1]) : Number(sm[1]) / 1024) : 0,
      type: b.match(/\n\s*Type:\s*(.+)/)?.[1]?.trim(), speed: b.match(/\n\s*Speed:\s*(.+)/)?.[1]?.trim() };
  });
  const arrays = [...t.matchAll(/Number Of Devices:\s*(\d+)/g)].map((m) => Number(m[1]));
  const totalSlots = arrays.length ? arrays.reduce((a, b) => a + b, 0) : slots.length;
  const used = slots.filter((s) => s.sizeGB > 0);
  return { maxGB, totalSlots, usedSlots: used.length, freeSlots: totalSlots - used.length, installedGB: used.reduce((a, s) => a + s.sizeGB, 0), modules: used };
}
const PARSE = { cpu: parseCpu, memory: parseFree, disks: parseLsblk, gpu: parseGpu, dmi_memory: parseDmiMemory };

export async function runTool(name) {
  const t = ALLOW[name];
  if (!t) throw new Error(`Unauthorized tool: ${name}`);
  const path = await which(t.bin);
  if (!path) return { tool: name, ok: false, error: `${t.bin} is not installed on this system` };
  try {
    const [cmd, args] = t.sudo && process.getuid?.() !== 0 ? ['/usr/bin/sudo', ['-n', path, ...t.args]] : [path, t.args];
    const { stdout } = await run(cmd, args, { timeout: 5000, maxBuffer: 2 ** 20 }); // execFile => shell=false
    const data = PARSE[name](stdout);
    return data == null ? { tool: name, ok: false, error: 'Could not parse command output' } : { tool: name, ok: true, data };
  } catch (e) {
    return { tool: name, ok: false, error: t.sudo ? 'Permission denied: add the sudoers rule from the README to read BIOS memory data' : `Command failed: ${e.message.split('\n')[0]}` };
  }
}
export async function osInfo() {
  let pretty = null; try { pretty = (await fs.readFile('/etc/os-release', 'utf8')).match(/PRETTY_NAME="?([^"\n]+)/)?.[1]; } catch { /* ignore */ }
  return { tool: 'os', ok: true, data: { distro: pretty, kernel: os.release(), hostname: os.hostname() } };
}
