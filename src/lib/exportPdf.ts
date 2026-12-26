import { type ReactElement } from "react";
import { type DocumentProps } from "@react-pdf/renderer";
import { savePdf } from "@platform/system";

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
  await savePdf(fileName, async () => {
    const [{ pdf }, document] = await Promise.all([
      import("@react-pdf/renderer"),
      createDocument(),
    ]);
    return await pdf(document).toBlob();
  });
}
