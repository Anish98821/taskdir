// Opens the operating system's own "open file" dialog on the machine running
// taskdir and returns the absolute path the user picked. Browsers never reveal
// a picked file's real path, so the web UI asks the (local) server to show the
// dialog instead. Used to choose a script for a `file` hook.
import { spawn } from "node:child_process";

export type PickResult =
  | { status: "picked"; path: string }
  | { status: "cancelled" }
  | { status: "unavailable"; reason: string };

const TITLE = "Pick a hook script";

// PowerShell + WinForms. Windows only lets the app you're using raise
// windows, so a dialog from this background process would open behind the
// browser. The script shows an invisible owner window, takes the foreground
// for it (tap Alt + attach to the active window's input, the standard
// workaround), then opens the dialog over it. The start folder comes in
// through an env var, so no path is ever spliced into the script.
const WINDOWS_SCRIPT = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class TaskdirForeground {
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr pid);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern void SwitchToThisWindow(IntPtr h, bool altTab);
  // This process's own dialog with that title (never another taskdir's).
  static IntPtr Mine(string title) {
    uint me = (uint)System.Diagnostics.Process.GetCurrentProcess().Id;
    IntPtr h = IntPtr.Zero;
    while ((h = FindWindowEx(IntPtr.Zero, h, "#32770", title)) != IntPtr.Zero) {
      uint pid;
      GetWindowThreadProcessId(h, out pid);
      if (pid == me) return h;
    }
    return IntPtr.Zero;
  }
  // Finds our dialog and pulls it to the front; true once it's there.
  public static bool Raise(string title) {
    IntPtr h = Mine(title);
    if (h == IntPtr.Zero) return false;
    if (GetForegroundWindow() == h) return true;
    Take(h);
    SwitchToThisWindow(h, true);
    return GetForegroundWindow() == h;
  }
  public static void Take(IntPtr h) {
    keybd_event(0x12, 0, 0, UIntPtr.Zero);
    keybd_event(0x12, 0, 2, UIntPtr.Zero);
    uint fg = GetWindowThreadProcessId(GetForegroundWindow(), IntPtr.Zero);
    uint me = GetCurrentThreadId();
    if (fg != me) AttachThreadInput(fg, me, true);
    BringWindowToTop(h);
    SetForegroundWindow(h);
    if (fg != me) AttachThreadInput(fg, me, false);
  }
}
'@
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.FormBorderStyle = 'None'
$owner.Opacity = 0
$owner.StartPosition = 'CenterScreen'
$owner.Size = New-Object System.Drawing.Size(1, 1)
$d = New-Object System.Windows.Forms.OpenFileDialog
$d.Title = '${TITLE}'
$d.InitialDirectory = $env:TASKDIR_PICK_DIR
$d.Filter = 'Scripts|*.js;*.mjs;*.cjs;*.ts;*.py;*.sh;*.bash;*.ps1;*.rb;*.cmd;*.bat|All files|*.*'
# Once the dialog exists, keep pulling it to the front (for up to ~3s) until
# Windows lets it stay there; the timer ticks inside the dialog's modal loop.
$script:ticks = 0
$raise = New-Object System.Windows.Forms.Timer
$raise.Interval = 100
$raise.Add_Tick({
  $script:ticks++
  if ([TaskdirForeground]::Raise('${TITLE}') -or $script:ticks -gt 30) { $raise.Stop() }
})
$owner.Add_Shown({
  [TaskdirForeground]::Take($owner.Handle)
  $raise.Start()
  if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($d.FileName) }
  $owner.Close()
})
[System.Windows.Forms.Application]::Run($owner)
`;

// A dialog nobody answers is closed after this long, so it can't block
// "browse…" forever.
const DIALOG_TIMEOUT_MS = 5 * 60 * 1000;

interface Run {
  code: number | null;
  stdout: string;
  missing: boolean; // the program isn't installed
}

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv): Promise<Run> {
  return new Promise((resolve) => {
    let stdout = "";
    let child;
    try {
      child = spawn(cmd, args, { env, stdio: ["ignore", "pipe", "ignore"], windowsHide: false });
    } catch {
      resolve({ code: null, stdout: "", missing: true });
      return;
    }
    const timer = setTimeout(() => child.kill(), DIALOG_TIMEOUT_MS);
    timer.unref?.();
    child.stdout?.on("data", (d: Buffer) => (stdout += d.toString("utf8")));
    child.on("error", (e: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      resolve({ code: null, stdout: "", missing: e.code === "ENOENT" });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, missing: false });
    });
  });
}

function picked(out: string): PickResult {
  const p = out.replace(/\r?\n$/, "").trim();
  return p ? { status: "picked", path: p } : { status: "cancelled" };
}

let inFlight: Promise<PickResult> | null = null;

export const BUSY_MESSAGE =
  'a file dialog is already open: look for the "Pick a hook script" window';

// One dialog at a time: a second request while one is open gets "busy".
export function isDialogOpen(): boolean {
  return inFlight !== null;
}

export async function pickFile(startDir: string): Promise<PickResult> {
  if (inFlight) return { status: "unavailable", reason: BUSY_MESSAGE };
  inFlight = openDialog(startDir).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function openDialog(startDir: string): Promise<PickResult> {
  const env = { ...process.env, TASKDIR_PICK_DIR: startDir };

  if (process.platform === "win32") {
    // -EncodedCommand takes UTF-16LE base64, sidestepping all quoting.
    const encoded = Buffer.from(WINDOWS_SCRIPT, "utf16le").toString("base64");
    const r = await run(
      "powershell",
      ["-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
      env,
    );
    if (r.missing) return { status: "unavailable", reason: "PowerShell was not found" };
    return picked(r.stdout);
  }

  if (process.platform === "darwin") {
    const script = `POSIX path of (choose file with prompt "${TITLE}" default location (POSIX file (system attribute "TASKDIR_PICK_DIR")))`;
    const r = await run("osascript", ["-e", script], env);
    if (r.missing) return { status: "unavailable", reason: "osascript was not found" };
    // Cancelling exits non-zero (error -128) with nothing on stdout.
    return r.code === 0 ? picked(r.stdout) : { status: "cancelled" };
  }

  // Linux / BSD: zenity, then kdialog.
  const z = await run("zenity", ["--file-selection", `--title=${TITLE}`, `--filename=${startDir}/`], env);
  if (!z.missing) return z.code === 0 ? picked(z.stdout) : { status: "cancelled" };
  const k = await run("kdialog", ["--title", TITLE, "--getopenfilename", startDir], env);
  if (!k.missing) return k.code === 0 ? picked(k.stdout) : { status: "cancelled" };
  return { status: "unavailable", reason: "no file dialog program found (install zenity or kdialog)" };
}
