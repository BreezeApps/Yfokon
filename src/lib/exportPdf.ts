import { type ReactElement } from "react";
import { type DocumentProps } from "@react-pdf/renderer";
import { savePdf } from "@platform/system";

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
