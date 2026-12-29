// pdfmake and its fonts, imported when a PDF is first made: a chunk of their own.
export type PdfKit = typeof import("@/lib/pdf");

export const pdfKit = (): Promise<PdfKit> => import("@/lib/pdf");
