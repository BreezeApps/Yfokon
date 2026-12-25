import { type ReactElement } from "react";
import { type DocumentProps } from "@react-pdf/renderer";
import { save } from "@tauri-apps/plugin-dialog";
import { writeFile } from "@tauri-apps/plugin-fs";
import { getDownloadPath } from "./downloadPath";

/**
 * Asks where to save the PDF, then generates and writes it. The PDF library is heavy, so it is only
 * loaded here, when it is needed.
 * @param {string} name - Suggested file name, without its extension.
 * @param createDocument - Builds the document, called once the user has chosen a file.
 */
export async function exportPdf(
  name: string,
  createDocument: () => Promise<ReactElement<DocumentProps>>,
) {
  const fileName = `${name.replace(/[\\/:*?"<>|]/g, "_")}.pdf`;
  const filePath = await save({
    filters: [{ name: "PDF", extensions: ["pdf"] }],
    defaultPath: await getDownloadPath(fileName),
  });
  if (!filePath) return;

  const [{ pdf }, document] = await Promise.all([
    import("@react-pdf/renderer"),
    createDocument(),
  ]);
  const blob = await pdf(document).toBlob();
  await writeFile(filePath, new Uint8Array(await blob.arrayBuffer()));
}
