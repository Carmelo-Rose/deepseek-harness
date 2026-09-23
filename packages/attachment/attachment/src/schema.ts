/** Value-schema properties for the common fields shown with a durable image attachment. */

/**
 * Shared value-schema properties for image attachment metadata.
 * Consumers may add result-specific optional fields or strengthen `name`.
 */
export const IMAGE_ATTACHMENT_REF_BASE_SCHEMA_PROPERTIES = {
  attachmentId: { type: 'string', required: true },
  mediaType: { type: 'string', enum: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'], required: true },
  bytes: { type: 'integer', required: true },
  width: { type: 'integer', required: true },
  height: { type: 'integer', required: true },
  name: { type: 'string' },
} as const
