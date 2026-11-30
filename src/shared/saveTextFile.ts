import { save as showSaveDialog } from "@tauri-apps/plugin-dialog";
import { writeFile } from "@tauri-apps/plugin-fs";

/** Opens the native save dialog and writes text to the chosen local file. */
export async function saveTextFile(
  contents: string,
  defaultPath: string,
  fileType: string,
  extension: string,
): Promise<"saved" | "cancelled"> {
  const path = await showSaveDialog({
    defaultPath,
    filters: [{ name: fileType, extensions: [extension] }],
  });
  if (!path) return "cancelled";
  await writeFile(path, new TextEncoder().encode(contents));
  return "saved";
}
