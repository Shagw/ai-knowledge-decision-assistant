import { getDocumentProxy, extractText } from 'unpdf';
import { config } from '../config.js';
import { Errors } from '../errors.js';

/**
 * Validate a PDF buffer against the mandatory limits and extract per-page text.
 * Throws AppError with a user-facing message on any violation.
 * @returns {Promise<{pageCount:number, pages:string[]}>}
 */
export async function parsePdf(buffer, filename = 'document.pdf') {
  const { maxBytesPerPdf, maxPagesPerPdf } = config.limits;

  if (!buffer || buffer.length === 0) throw Errors.badRequest('EMPTY_FILE', `"${filename}" is empty.`);
  if (buffer.length > maxBytesPerPdf) {
    throw Errors.tooLarge(`"${filename}" is ${(buffer.length / 1048576).toFixed(1)} MB; the limit is 10 MB per PDF.`);
  }
  // Magic-bytes check (extensions and MIME types are client-controlled).
  if (buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
    throw Errors.unprocessable('INVALID_PDF', `"${filename}" is not a valid PDF file.`);
  }

  let pdf;
  try {
    pdf = await getDocumentProxy(new Uint8Array(buffer));
  } catch (e) {
    const encrypted = /password/i.test(String(e?.message));
    throw Errors.unprocessable(
      encrypted ? 'ENCRYPTED_PDF' : 'INVALID_PDF',
      encrypted ? `"${filename}" is password-protected. Please upload an unprotected PDF.` : `"${filename}" could not be read — the file appears to be corrupted.`
    );
  }

  if (pdf.numPages > maxPagesPerPdf) {
    throw Errors.unprocessable('TOO_MANY_PAGES', `"${filename}" has ${pdf.numPages} pages; the limit is ${maxPagesPerPdf} pages per PDF.`);
  }

  let pages;
  try {
    const out = await extractText(pdf, { mergePages: false });
    pages = out.text.map((t) => normalize(t));
  } catch {
    throw Errors.unprocessable('PDF_PROCESSING_FAILED', `Text could not be extracted from "${filename}".`);
  }

  if (pages.every((p) => p.trim().length === 0)) {
    throw Errors.unprocessable(
      'NO_TEXT',
      `"${filename}" contains no extractable text (it may be a scanned image). OCR is not supported in this MVP.`
    );
  }
  return { pageCount: pdf.numPages, pages };
}

function normalize(text) {
  return String(text || '')
    .replace(/ /g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
