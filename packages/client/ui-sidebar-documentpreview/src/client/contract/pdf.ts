/**
 * PDF facing: re-exports the pdf domain's shared registration and lazy body so
 * sibling domains and the preview owner depend on contract/ instead of pdf/.
 */
export { pdfBodyRegistration } from '../pdf/index.ts'
export { LazyPdfBody } from '../pdf/LazyPdfBody.tsx'
