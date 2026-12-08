export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export async function pickFolder(title: string, initialDir?: string): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  return tauriInvoke<string | null>("pick_folder", {
    title,
    initialDir: initialDir || null,
  });
}

export async function pickFile(
  title: string,
  filterName: string,
  filterSpec: string,
  initialDir?: string
): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  return tauriInvoke<string | null>("pick_file", {
    title,
    filterName,
    filterSpec,
    initialDir: initialDir || null,
  });
}

export async function saveFileDialog(
  title: string,
  defaultName: string,
  filterName: string,
  filterSpec: string,
  initialDir?: string
): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  return tauriInvoke<string | null>("save_file_dialog", {
    title,
    defaultName,
    filterName,
    filterSpec,
    initialDir: initialDir || null,
  });
}

export async function openInExplorer(path: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await tauriInvoke<void>("open_in_explorer", { path });
}
